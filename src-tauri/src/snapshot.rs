//! Remembers the folder as it was before an agent's turn, so every change can be reviewed and
//! undone, also changes made by commands the agent ran. The copies live in a git store in
//! Quillon's own data folder; the project's repository, if any, is never touched.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::files::{relative, walk, write_atomic};
use crate::git::run;
use crate::workspace::{Res, Workspace, inside, text, tool};

/// Larger files are left out: copying gigabytes of data before each turn helps nobody.
const MAX_FILE: u64 = 5 * 1024 * 1024;

/// Two git commands at once would fight over the store's index.
static BUSY: Mutex<()> = Mutex::new(());

struct Store<'a> {
    root: &'a Path,
    dir: PathBuf,
}

impl Store<'_> {
    fn git(&self, args: &[&str]) -> Res<Command> {
        let mut c = tool("git", self.root)?;
        c.env("GIT_DIR", &self.dir).env("GIT_WORK_TREE", self.root);
        c.args(["-c", "core.autocrlf=false", "-c", "core.fsmonitor=false", "-c", "core.safecrlf=false", "--literal-pathspecs"]).args(args);
        Ok(c)
    }

    fn take(&self) -> Res<String> {
        if !self.dir.join("HEAD").exists() {
            std::fs::create_dir_all(&self.dir).map_err(text)?;
            run(self.git(&["init", "-q"])?)?;
        }
        // Left behind if the computer stopped in the middle of an earlier snapshot.
        let lock = self.dir.join("index.lock");
        if lock.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|e| e.as_secs() > 600)) {
            let _ = std::fs::remove_file(lock);
        }
        let info = self.dir.join("info");
        std::fs::create_dir_all(&info).map_err(text)?;
        // Bytes as they are: no line-ending changes and no filter programs from the project.
        std::fs::write(info.join("attributes"), "* -text -filter -ident -working-tree-encoding\n").map_err(text)?;
        let mut exclude = String::from("node_modules/\n._*\n.DS_Store\n");
        for e in walk(self.root).build().flatten() {
            if e.file_type().is_some_and(|t| t.is_file()) && e.metadata().is_ok_and(|m| m.len() > MAX_FILE) {
                exclude += &format!("/{}\n", escape(&relative(self.root, e.path())));
            }
        }
        std::fs::write(info.join("exclude"), exclude).map_err(text)?;
        run(self.git(&["add", "-A", "--ignore-errors", "."])?)?;
        Ok(String::from_utf8_lossy(&run(self.git(&["write-tree"])?)?).trim().to_string())
    }

    /// Drops copies from old turns. The latest ones stay, because the store's index lists them.
    fn clean(&self) -> Res<()> {
        run(self.git(&["prune", "--expire=1.month.ago"])?).map(drop)
    }

    fn changes(&self, base: &str) -> Res<Vec<Change>> {
        let now = self.take()?;
        let out = run(self.git(&["diff-tree", "-r", "-z", "--no-renames", "--name-status", base, &now])?)?;
        let out = String::from_utf8_lossy(&out).into_owned();
        let mut parts = out.split('\0');
        let mut all = Vec::new();
        while let (Some(state), Some(path)) = (parts.next(), parts.next()) {
            let state = match state { "A" => "new", "D" => "deleted", _ => "changed" };
            all.push(Change { path: path.into(), state });
        }
        Ok(all)
    }

    /// The bytes a file had, or `None` if it did not exist.
    fn original(&self, base: &str, path: &str) -> Res<Option<Vec<u8>>> {
        let listed = run(self.git(&["ls-tree", "-z", base, "--", path])?)?;
        if listed.is_empty() { Ok(None) } else { run(self.git(&["cat-file", "blob", &format!("{base}:{path}")])?).map(Some) }
    }
}

fn escape(path: &str) -> String {
    path.chars().flat_map(|c| if "\\*?[ ".contains(c) { vec!['\\', c] } else { vec![c] }).collect()
}

fn store<'a>(app: &AppHandle, root: &'a Path) -> Res<Store<'a>> {
    let mut h = DefaultHasher::new();
    root.hash(&mut h);
    let dir = app.path().app_data_dir().map_err(text)?.join("snapshots").join(format!("{:x}", h.finish()));
    Ok(Store { root, dir })
}

fn check(base: &str) -> Res<()> {
    if base.len() >= 40 && base.bytes().all(|b| b.is_ascii_hexdigit()) { Ok(()) } else { Err("Unknown snapshot.".into()) }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Change {
    path: String,
    state: &'static str,
}

#[tauri::command(async)]
pub fn snapshot_take(app: AppHandle, ws: State<Workspace>) -> Res<String> {
    let root = ws.trusted_root()?;
    let _one = BUSY.lock().unwrap();
    let store = store(&app, &root)?;
    let base = store.take()?;
    // Not worth stopping a turn for: the next one tries again.
    let _ = store.clean();
    Ok(base)
}

#[tauri::command(async)]
pub fn snapshot_changes(app: AppHandle, ws: State<Workspace>, base: String) -> Res<Vec<Change>> {
    check(&base)?;
    let root = ws.trusted_root()?;
    let _one = BUSY.lock().unwrap();
    store(&app, &root)?.changes(&base)
}

#[tauri::command(async)]
pub fn snapshot_original(app: AppHandle, ws: State<Workspace>, base: String, path: String) -> Res<String> {
    check(&base)?;
    let root = ws.trusted_root()?;
    let bytes = store(&app, &root)?.original(&base, &path)?.unwrap_or_default();
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Puts one file back. A file the agent made goes to the trash.
#[tauri::command(async)]
pub fn snapshot_restore(app: AppHandle, ws: State<Workspace>, base: String, path: String) -> Res<()> {
    check(&base)?;
    let root = ws.trusted_root()?;
    let target = inside(&root, &root.join(&path))?;
    match store(&app, &root)?.original(&base, &path)? {
        Some(bytes) => write_atomic(&target, &bytes),
        None if target.exists() => trash::delete(&target).map_err(text),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_every_kind_of_change() {
        let (project, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let root = project.path();
        let write = |p: &str, b: &[u8]| std::fs::write(root.join(p), b).unwrap();
        write("a.txt", b"one\r\ntwo\n");
        write("gone.txt", b"bye");
        write("same.txt", b"same");
        write(".gitignore", b"secret\n");
        write("secret", b"1");
        write("big [1].bin", &vec![1; MAX_FILE as usize + 1]);
        write(".gitattributes", b"* text eol=lf\n");
        let s = Store { root, dir: data.path().join("s") };
        let base = s.take().unwrap();
        assert_eq!(s.changes(&base).unwrap(), []);
        write("a.txt", b"one\r\n2\n");
        write("new file.txt", b"hi");
        write("secret", b"2");
        write("big [1].bin", &vec![2; MAX_FILE as usize + 1]);
        std::fs::remove_file(root.join("gone.txt")).unwrap();
        let got = s.changes(&base).unwrap();
        let got: Vec<_> = got.iter().map(|c| (c.path.as_str(), c.state)).collect();
        assert_eq!(got, [("a.txt", "changed"), ("gone.txt", "deleted"), ("new file.txt", "new")]);
        assert_eq!(s.original(&base, "a.txt").unwrap().unwrap(), b"one\r\ntwo\n");
        assert_eq!(s.original(&base, "new file.txt").unwrap(), None);
        assert!(!root.join(".git").exists());
    }

    #[test]
    fn old_copies_are_cleaned_up() {
        let (project, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let s = Store { root: project.path(), dir: data.path().join("store") };
        let file = project.path().join("a.txt");
        std::fs::write(&file, "first").unwrap();
        let first = s.take().unwrap();
        std::fs::write(&file, "second version").unwrap();
        let second = s.take().unwrap();
        assert_eq!(s.original(&first, "a.txt").unwrap().unwrap(), b"first");

        let long_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(60 * 24 * 3600);
        for e in ignore::WalkBuilder::new(s.dir.join("objects")).build().flatten().filter(|e| e.path().is_file()) {
            #[cfg(unix)]
            std::fs::set_permissions(e.path(), std::os::unix::fs::PermissionsExt::from_mode(0o644)).unwrap();
            let Ok(f) = std::fs::File::options().write(true).open(e.path()) else { return }; // Read-only on Windows.
            f.set_modified(long_ago).unwrap();
        }
        assert_eq!(s.take().unwrap(), second);
        s.clean().unwrap();
        assert!(s.original(&first, "a.txt").is_err());
        assert_eq!(s.original(&second, "a.txt").unwrap().unwrap(), b"second version");
    }
}
