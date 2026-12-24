use std::collections::BTreeSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::time::Duration;

use ignore::{DirEntry, WalkBuilder};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::workspace::{Res, Workspace, inside, show, text};

const MAX_FILE: u64 = 20 * 1024 * 1024;
const MAX_LISTED: usize = 100_000;
const TEMP_PREFIX: &str = ".quillon-";

fn is_clutter(name: &str) -> bool {
    name == ".git" || name == ".DS_Store" || name.starts_with("._") || name.starts_with(TEMP_PREFIX)
}

/// Walks what a person would call the project: no ignored files, no `node_modules`.
pub fn walk(root: &Path) -> WalkBuilder {
    let mut w = WalkBuilder::new(root);
    w.hidden(false).require_git(false).filter_entry(|e: &DirEntry| {
        let name = e.file_name().to_string_lossy();
        e.depth() == 0 || !(is_clutter(&name) || name == "node_modules")
    });
    w
}

pub fn relative(root: &Path, path: &Path) -> String {
    show(path.strip_prefix(root).unwrap_or(path))
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    path: String,
    dir: bool,
}

#[tauri::command(async)]
pub fn list_dir(ws: State<Workspace>, path: String) -> Res<Vec<Entry>> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(ws.inside(&path)?).map_err(text)? {
        let e = e.map_err(text)?;
        let name = e.file_name().to_string_lossy().into_owned();
        if !is_clutter(&name) {
            out.push(Entry { dir: e.path().is_dir(), path: show(&e.path()), name });
        }
    }
    out.sort_by_key(|e| (!e.dir, e.name.to_lowercase()));
    Ok(out)
}

/// Every project file, relative to the root, for the search box.
#[tauri::command(async)]
pub fn list_files(ws: State<Workspace>) -> Res<Vec<String>> {
    let root = ws.root()?;
    Ok(walk(&root)
        .build()
        .flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .take(MAX_LISTED)
        .map(|e| relative(&root, e.path()))
        .collect())
}

fn version(bytes: &[u8]) -> String {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:x}", h.finish())
}

#[derive(Serialize)]
pub struct Loaded {
    path: String,
    text: String,
    /// The editor works with plain newlines. A file that mixes both kinds is saved with the
    /// kind it uses most.
    crlf: bool,
    version: String,
}

/// Reading is allowed anywhere: "go to definition" often leads into a library.
#[tauri::command(async)]
pub fn read_file(path: String) -> Res<Loaded> {
    let full = Path::new(&path).canonicalize().map_err(|_| format!("{path} no longer exists."))?;
    if std::fs::metadata(&full).map_err(text)?.len() > MAX_FILE {
        return Err("This file is larger than 20 MB, which the editor does not open.".into());
    }
    let bytes = std::fs::read(&full).map_err(text)?;
    if bytes.contains(&0) {
        return Err("This is not a text file.".into());
    }
    let version = version(&bytes);
    let body = String::from_utf8(bytes).map_err(|_| "This file is not UTF-8 text, so saving it could damage it.")?;
    let crlf = body.matches("\r\n").count() * 2 > body.matches('\n').count();
    Ok(Loaded { path: show(&full), text: body, crlf, version })
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Saved {
    Saved { version: String },
    /// The file on disk is not the one the editor read. Nothing was written.
    Conflict,
}

#[tauri::command(async)]
pub fn write_file(ws: State<Workspace>, path: String, text: String, crlf: bool, expected: Option<String>) -> Res<Saved> {
    save(&ws.inside(&path)?, &text, crlf, expected.as_deref())
}

pub fn save(path: &Path, body: &str, crlf: bool, expected: Option<&str>) -> Res<Saved> {
    let on_disk = match std::fs::read(path) {
        Ok(b) => Some(version(&b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(text(e)),
    };
    if on_disk.as_deref() != expected {
        return Ok(Saved::Conflict);
    }
    let bytes = if crlf { body.replace('\n', "\r\n") } else { body.to_string() }.into_bytes();
    write_atomic(path, &bytes)?;
    Ok(Saved::Saved { version: version(&bytes) })
}

/// Writes beside the target and renames, so a crash or full disk cannot leave half a file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Res<()> {
    let dir = path.parent().ok_or("This path has no folder.")?;
    std::fs::create_dir_all(dir).map_err(text)?;
    let mut builder = tempfile::Builder::new();
    builder.prefix(TEMP_PREFIX);
    // Temporary files are private by default; a new source file should get normal rights.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(std::fs::Permissions::from_mode(0o666));
    }
    let mut tmp = builder.tempfile_in(dir).map_err(text)?;
    tmp.write_all(bytes).map_err(text)?;
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.permissions().readonly() {
            return Err(format!("{} is read-only.", show(path)));
        }
        let _ = tmp.as_file().set_permissions(meta.permissions());
    }
    tmp.as_file().sync_all().map_err(text)?;
    tmp.persist(path).map_err(|e| text(e.error))?;
    Ok(())
}

#[tauri::command(async)]
pub fn create_entry(ws: State<Workspace>, path: String, dir: bool) -> Res<()> {
    let p = ws.inside(&path)?;
    if p.exists() {
        return Err(format!("{} already exists.", show(&p)));
    }
    if dir { std::fs::create_dir_all(&p).map_err(text) } else { write_atomic(&p, b"") }
}

/// The entry itself, not what a link points to.
fn entry(root: &Path, path: &str) -> Res<PathBuf> {
    let p = Path::new(path);
    let (dir, name) = p.parent().zip(p.file_name()).ok_or("This path has no name.")?;
    let full = inside(root, dir)?.join(name);
    if full == root { Err("This is the open folder itself.".into()) } else { Ok(full) }
}

#[tauri::command(async)]
pub fn rename_entry(ws: State<Workspace>, from: String, to: String) -> Res<()> {
    let root = ws.root()?;
    let (from, to) = (entry(&root, &from)?, entry(&root, &to)?);
    // On a case-insensitive disk "Readme" and "README" are the same file, and that rename is fine.
    let same = to.canonicalize().ok().is_some_and(|t| from.canonicalize().ok() == Some(t));
    if to.symlink_metadata().is_ok() && !same {
        return Err(format!("{} already exists.", show(&to)));
    }
    std::fs::rename(from, to).map_err(text)
}

#[tauri::command(async)]
pub fn trash_entry(ws: State<Workspace>, path: String) -> Res<()> {
    trash::delete(entry(&ws.root()?, &path)?).map_err(|e| format!("Could not move it to the trash: {e}"))
}

#[derive(Serialize, Clone, Default)]
struct Changed {
    paths: BTreeSet<String>,
    git: bool,
}

/// Emits `files-changed` a moment after things settle, so a build does not flood the page.
pub fn watch(app: &AppHandle, root: &Path) -> notify::Result<notify::RecommendedWatcher> {
    let (tx, rx) = channel();
    let mut watcher = notify::recommended_watcher(move |e| {
        let _ = tx.send(e);
    })?;
    watcher.watch(root, RecursiveMode::Recursive)?;
    let (app, root) = (app.clone(), root.to_path_buf());
    std::thread::spawn(move || {
        let mut found = Changed::default();
        loop {
            match rx.recv_timeout(Duration::from_millis(150)) {
                Ok(Ok(event)) if !event.kind.is_access() => {
                    for p in event.paths {
                        sort_change(&root, &p, &mut found);
                    }
                }
                Ok(_) => {}
                Err(RecvTimeoutError::Timeout) => {
                    if found.git || !found.paths.is_empty() {
                        let _ = app.emit("files-changed", std::mem::take(&mut found));
                    }
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });
    Ok(watcher)
}

fn sort_change(root: &Path, path: &Path, found: &mut Changed) {
    let parts: Vec<_> = path.strip_prefix(root).unwrap_or(path).iter().map(|c| c.to_string_lossy()).collect();
    if parts.first().is_some_and(|p| p == ".git") {
        // Only what moves a branch or the staged list. The rest is git's own housekeeping.
        found.git |= parts.get(1).is_some_and(|p| matches!(p.as_ref(), "HEAD" | "index" | "refs" | "packed-refs"));
    } else if !parts.iter().any(|p| matches!(p.as_ref(), "node_modules" | "target") || is_clutter(p)) {
        found.paths.insert(show(path));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_never_overwrites_an_outside_change() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("new/a.txt");
        let Saved::Saved { version: v1 } = save(&file, "one\n", false, None).unwrap() else { panic!() };
        std::fs::write(&file, "theirs\n").unwrap();
        assert_eq!(save(&file, "mine\n", false, Some(&v1)).unwrap(), Saved::Conflict);
        assert_eq!(save(&file, "mine\n", false, None).unwrap(), Saved::Conflict);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "theirs\n");
        std::fs::remove_file(&file).unwrap();
        assert_eq!(save(&file, "mine\n", false, Some(&v1)).unwrap(), Saved::Conflict, "deleted elsewhere");
        assert!(!file.exists());
    }

    #[test]
    fn save_keeps_line_endings_and_rights() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("run.sh");
        std::fs::write(&file, "a\r\nb\r\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let l = read_file(show(&file)).unwrap();
        assert!(l.crlf);
        save(&file.canonicalize().unwrap(), "a\nc\n", true, Some(&l.version)).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"a\r\nc\r\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o755);
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1, "no temporary file left");
    }

    #[test]
    fn refuses_what_it_would_damage() {
        let dir = tempfile::tempdir().unwrap();
        for bytes in [&b"\x89PNG\0\0"[..], &b"caf\xe9"[..]] {
            let f = dir.path().join("f");
            std::fs::write(&f, bytes).unwrap();
            assert!(read_file(show(&f)).is_err());
        }
    }
}
