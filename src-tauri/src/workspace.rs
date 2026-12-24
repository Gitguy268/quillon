//! The open folder, whether it is trusted, and where Quillon keeps its own data.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

pub type Res<T> = Result<T, String>;

pub fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Default)]
pub struct Workspace {
    root: Mutex<Option<PathBuf>>,
    trusted: Mutex<bool>,
    watcher: Mutex<Option<notify::RecommendedWatcher>>,
    next_id: AtomicU32,
}

impl Workspace {
    pub fn root(&self) -> Res<PathBuf> {
        self.root.lock().unwrap().clone().ok_or_else(|| "Open a folder first.".into())
    }

    /// The root, only if the user trusts it. Everything that can run code from the folder
    /// (terminal, language servers, agents and git, whose config can name programs) starts here.
    pub fn trusted_root(&self) -> Res<PathBuf> {
        let root = self.root()?;
        if *self.trusted.lock().unwrap() { Ok(root) } else { Err("Trust this folder first.".into()) }
    }

    pub fn next_id(&self) -> u32 {
        self.next_id.fetch_add(1, Ordering::Relaxed) + 1
    }

    /// Resolves `path` and refuses anything outside the open folder, also through links.
    pub fn inside(&self, path: &str) -> Res<PathBuf> {
        inside(&self.root()?, Path::new(path))
    }
}

pub fn inside(root: &Path, path: &Path) -> Res<PathBuf> {
    let outside = || format!("{} is outside the open folder.", path.display());
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(outside());
    }
    // The file may not exist yet: resolve the nearest folder that does.
    let mut have = path;
    let mut rest = Vec::new();
    let mut full = loop {
        match have.canonicalize() {
            Ok(p) => break p,
            // A broken link exists but does not resolve; writing would follow it.
            Err(_) if have.is_symlink() => return Err(outside()),
            Err(_) => {
                rest.push(have.file_name().ok_or_else(outside)?);
                have = have.parent().ok_or_else(outside)?;
            }
        }
    };
    full.extend(rest.iter().rev());
    if full.starts_with(root.canonicalize().map_err(text)?) { Ok(full) } else { Err(outside()) }
}

/// Paths go to the page with forward slashes and without Windows' `\\?\` prefix.
pub fn show(path: &Path) -> String {
    let s = path.to_string_lossy();
    if cfg!(windows) { s.trim_start_matches(r"\\?\").replace('\\', "/") } else { s.into_owned() }
}

/// The PATH of the user's login shell: an app opened from Finder or a launcher gets a bare one.
pub fn tool_path() -> &'static OsString {
    static PATH: OnceLock<OsString> = OnceLock::new();
    PATH.get_or_init(|| {
        let own = std::env::var_os("PATH").unwrap_or_default();
        if cfg!(windows) {
            return own;
        }
        let shell = portable_pty::CommandBuilder::new_default_prog().get_shell();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let out = Command::new(shell)
                .args(["-ilc", "printf '\\n<quillon>%s</quillon>' \"$(printenv PATH)\""])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output();
            let _ = tx.send(out);
        });
        let Ok(Ok(out)) = rx.recv_timeout(Duration::from_secs(8)) else { return own };
        let out = String::from_utf8_lossy(&out.stdout).into_owned();
        let found = out.rsplit_once("<quillon>").and_then(|(_, r)| r.split_once("</quillon>")).map(|(p, _)| p);
        match found {
            Some(p) if !p.is_empty() => {
                let all = std::env::split_paths(p).chain(std::env::split_paths(&own)).collect::<Vec<_>>();
                std::env::join_paths(all).unwrap_or(own)
            }
            _ => own,
        }
    })
}

pub fn find_tool(name: &str, cwd: &Path) -> Option<PathBuf> {
    which::which_in(name, Some(tool_path()), cwd).ok()
}

/// A command for an installed tool, run in `cwd` without opening a console window on Windows.
pub fn tool(name: &str, cwd: &Path) -> Res<Command> {
    let program = find_tool(name, cwd).ok_or_else(|| format!("{name} is not installed."))?;
    let mut c = Command::new(program);
    c.current_dir(cwd).env("PATH", tool_path()).stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    Ok(c)
}

fn trust_file(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_config_dir().map_err(text)?.join("trusted-folders.json"))
}

fn trusted_folders(app: &AppHandle) -> Res<BTreeSet<String>> {
    // A missing or damaged list means nothing is trusted, which is the safe reading.
    Ok(std::fs::read(trust_file(app)?).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default())
}

#[derive(Serialize)]
pub struct Opened {
    path: String,
    name: String,
    trusted: bool,
    /// False when the system cannot watch the folder, so outside changes show up late.
    watching: bool,
}

#[tauri::command(async)]
pub fn open_folder(app: AppHandle, ws: State<Workspace>, path: String) -> Res<Opened> {
    let root = Path::new(&path).canonicalize().map_err(|_| format!("{path} cannot be opened."))?;
    if !root.is_dir() {
        return Err(format!("{path} is not a folder."));
    }
    let shown = show(&root);
    let trusted = trusted_folders(&app)?.contains(&shown);
    crate::stop_everything(&app);
    let watcher = crate::files::watch(&app, &root).ok();
    let watching = watcher.is_some();
    *ws.watcher.lock().unwrap() = watcher;
    *ws.trusted.lock().unwrap() = trusted;
    let name = root.file_name().map_or(shown.clone(), |n| n.to_string_lossy().into_owned());
    *ws.root.lock().unwrap() = Some(root);
    Ok(Opened { path: shown, name, trusted, watching })
}

#[tauri::command(async)]
pub fn trust_folder(app: AppHandle, ws: State<Workspace>) -> Res<()> {
    let mut all = trusted_folders(&app)?;
    all.insert(show(&ws.root()?));
    let file = trust_file(&app)?;
    std::fs::create_dir_all(file.parent().unwrap()).map_err(text)?;
    std::fs::write(file, serde_json::to_vec_pretty(&all).map_err(text)?).map_err(text)?;
    *ws.trusted.lock().unwrap() = true;
    Ok(())
}

/// Makes the folder for a starter project. Refuses one that already has something in it.
#[tauri::command(async)]
pub fn create_folder(parent: String, name: String) -> Res<String> {
    let bad = name.trim().is_empty() || name.starts_with('.') || name.contains(['/', '\\', ':']);
    if bad {
        return Err("Use a name without slashes, colons or a leading dot.".into());
    }
    let dir = Path::new(&parent).join(name.trim());
    if dir.exists() {
        return Err(format!("{} already exists.", show(&dir)));
    }
    std::fs::create_dir(&dir).map_err(text)?;
    Ok(show(&dir))
}

/// `quillon <folder>` on the command line.
#[tauri::command]
pub fn start_folder() -> Option<String> {
    let arg = std::env::args_os().nth(1)?;
    let path = PathBuf::from(arg).canonicalize().ok()?;
    path.is_dir().then(|| show(&path))
}

/// Each window is its own process, so one project can never reach into another.
#[tauri::command]
pub fn new_window() -> Res<()> {
    Command::new(std::env::current_exe().map_err(text)?).spawn().map(drop).map_err(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inside_refuses_ways_out() {
        let base = tempfile::tempdir().unwrap();
        let root = base.path().join("project");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(base.path().join("secret"), "x").unwrap();
        assert!(inside(&root, &root.join("src/new/file.rs")).is_ok());
        assert!(inside(&root, &root.join("../secret")).is_err());
        assert!(inside(&root, &base.path().join("secret")).is_err());
        assert!(inside(&root, &base.path().join("project-other/x")).is_err());
        assert!(inside(&root, Path::new("src/main.rs")).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(base.path(), root.join("link")).unwrap();
            std::os::unix::fs::symlink(base.path().join("nothing"), root.join("broken")).unwrap();
            assert!(inside(&root, &root.join("link/secret")).is_err());
            assert!(inside(&root, &root.join("broken")).is_err());
        }
    }
}
