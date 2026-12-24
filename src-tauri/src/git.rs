use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use serde::Serialize;
use tauri::State;

use crate::workspace::{Res, Workspace, text, tool};

fn git(root: &Path, args: &[&str]) -> Res<Command> {
    let mut c = tool("git", root)?;
    // No password prompt: there is no terminal to answer it in, so it would hang.
    c.env("GIT_TERMINAL_PROMPT", "0").env("GIT_OPTIONAL_LOCKS", "0").arg("--literal-pathspecs").args(args);
    Ok(c)
}

pub fn run(mut c: Command) -> Res<Vec<u8>> {
    let out = c.output().map_err(text)?;
    if out.status.success() {
        return Ok(out.stdout);
    }
    let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
    Err(if err.is_empty() { String::from_utf8_lossy(&out.stdout).trim().to_string() } else { err })
}

#[derive(Serialize, Debug, PartialEq)]
pub struct FileState {
    /// Relative to the top of the repository.
    path: String,
    staged: bool,
    unstaged: bool,
    /// new, changed, deleted or conflict
    state: &'static str,
}

#[derive(Serialize, Debug, Default)]
pub struct Status {
    repo: bool,
    top: String,
    branch: String,
    upstream: bool,
    ahead: u32,
    behind: u32,
    files: Vec<FileState>,
}

fn parse_status(out: &str) -> Status {
    let mut s = Status { repo: true, ..Default::default() };
    let mut parts = out.split('\0');
    while let Some(line) = parts.next() {
        let (kind, rest) = line.split_once(' ').unwrap_or((line, ""));
        match kind {
            "#" => match rest.split_once(' ') {
                Some(("branch.head", b)) => s.branch = b.into(),
                Some(("branch.upstream", _)) => s.upstream = true,
                Some(("branch.ab", ab)) => {
                    let mut n = ab.split(' ').map(|n| n.trim_start_matches(['+', '-']).parse().unwrap_or(0));
                    s.ahead = n.next().unwrap_or(0);
                    s.behind = n.next().unwrap_or(0);
                }
                _ => {}
            },
            // Fixed fields come before the path, which may itself contain spaces.
            "1" | "2" | "u" => {
                let fields = match kind { "1" => 8, "2" => 9, _ => 10 };
                let xy = &rest[..2];
                let Some(path) = rest.splitn(fields, ' ').nth(fields - 1) else { continue };
                if kind == "2" {
                    parts.next(); // the old name
                }
                let state = match xy {
                    _ if kind == "u" => "conflict",
                    _ if xy.contains('D') => "deleted",
                    _ if xy.starts_with('A') => "new",
                    _ => "changed",
                };
                s.files.push(FileState { path: path.into(), staged: !xy.starts_with('.') && kind != "u", unstaged: !xy.ends_with('.'), state });
            }
            "?" => s.files.push(FileState { path: rest.into(), staged: false, unstaged: true, state: "new" }),
            _ => {}
        }
    }
    s
}

#[tauri::command(async)]
pub fn git_status(ws: State<Workspace>) -> Res<Status> {
    status(&ws.trusted_root()?)
}

fn status(root: &Path) -> Res<Status> {
    let Ok(top) = top(root) else { return Ok(Status::default()) };
    let out = run(git(root, &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"])?)?;
    Ok(Status { top, ..parse_status(&String::from_utf8_lossy(&out)) })
}

/// The committed text of a file, empty if it is new.
#[tauri::command(async)]
pub fn git_original(ws: State<Workspace>, path: String) -> Res<String> {
    let c = git(&ws.trusted_root()?, &["cat-file", "blob", &format!("HEAD:{path}")])?;
    Ok(run(c).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default())
}

fn top(root: &Path) -> Res<String> {
    Ok(String::from_utf8_lossy(&run(git(root, &["rev-parse", "--show-toplevel"])?)?).trim().to_string())
}

fn stage(root: &Path, paths: &[String], on: bool) -> Res<()> {
    let mut c = git(Path::new(&top(root)?), if on { &["add", "-A", "--"] } else { &["reset", "-q", "--"] })?;
    c.args(paths);
    run(c).map(drop)
}

#[tauri::command(async)]
pub fn git_stage(ws: State<Workspace>, paths: Vec<String>, on: bool) -> Res<()> {
    stage(&ws.trusted_root()?, &paths, on)
}

fn commit(root: &Path, message: &str) -> Res<()> {
    let mut c = git(root, &["commit", "-q", "-F", "-"])?;
    let mut child = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(text)?;
    child.stdin.take().unwrap().write_all(message.as_bytes()).map_err(text)?;
    let out = child.wait_with_output().map_err(text)?;
    if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&[out.stdout, out.stderr].concat()).trim().to_string()) }
}

#[tauri::command(async)]
pub fn git_commit(ws: State<Workspace>, message: String) -> Res<()> {
    commit(&ws.trusted_root()?, &message)
}

#[tauri::command(async)]
pub fn git_branches(ws: State<Workspace>) -> Res<Vec<String>> {
    let out = run(git(&ws.trusted_root()?, &["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"])?)?;
    Ok(String::from_utf8_lossy(&out).lines().map(String::from).collect())
}

#[tauri::command(async)]
pub fn git_switch(ws: State<Workspace>, name: String, create: bool) -> Res<()> {
    if name.starts_with('-') {
        return Err("A branch name cannot start with a dash.".into());
    }
    let args: &[&str] = if create { &["switch", "-q", "-c", &name] } else { &["switch", "-q", &name] };
    run(git(&ws.trusted_root()?, args)?).map(drop)
}

#[tauri::command(async)]
pub fn git_sync(ws: State<Workspace>, action: String) -> Res<()> {
    let args: &[&str] = match action.as_str() {
        "init" => &["init", "-q", "-b", "main"],
        // Only when nothing has to be merged; anything harder belongs in the terminal.
        "pull" => &["pull", "-q", "--ff-only"],
        "push" => &["push", "-q", "-u", "origin", "HEAD"],
        _ => return Err("Unknown action.".into()),
    };
    run(git(&ws.trusted_root()?, args)?).map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_status_lines() {
        let z = "0000000000000000000000000000000000000000";
        let out = [
            "# branch.oid abc".to_string(),
            "# branch.head main".into(),
            "# branch.upstream origin/main".into(),
            "# branch.ab +2 -1".into(),
            format!("1 .M N... 100644 100644 100644 {z} {z} a file.txt"),
            format!("1 A. N... 000000 100644 100644 {z} {z} new.rs"),
            format!("2 R. N... 100644 100644 100644 {z} {z} R100 to.rs"),
            "from.rs".into(),
            format!("u UU N... 100644 100644 100644 100644 {z} {z} {z} both.rs"),
            "? é.md".into(),
        ]
        .join("\0");
        let s = parse_status(&out);
        assert_eq!((s.branch.as_str(), s.upstream, s.ahead, s.behind), ("main", true, 2, 1));
        let got: Vec<_> = s.files.iter().map(|f| (f.path.as_str(), f.staged, f.unstaged, f.state)).collect();
        assert_eq!(got, [
            ("a file.txt", false, true, "changed"),
            ("new.rs", true, false, "new"),
            ("to.rs", true, false, "changed"),
            ("both.rs", false, true, "conflict"),
            ("é.md", false, true, "new"),
        ]);
    }

    #[test]
    fn stage_unstage_and_commit() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(!status(root).unwrap().repo);
        for args in [&["init", "-q", "-b", "main"][..], &["config", "user.name", "T"], &["config", "user.email", "t@example.com"], &["config", "commit.gpgsign", "false"]] {
            run(git(root, args).unwrap()).unwrap();
        }
        std::fs::write(root.join("a*b.txt"), "1").unwrap_or_else(|_| std::fs::write(root.join("ab.txt"), "1").unwrap());
        std::fs::write(root.join("other.txt"), "1").unwrap();
        let s = status(root).unwrap();
        let first = vec![s.files[0].path.clone()];
        stage(root, &first, true).unwrap();
        assert_eq!(status(root).unwrap().files.iter().filter(|f| f.staged).count(), 1);
        stage(root, &first, false).unwrap();
        assert!(status(root).unwrap().files.iter().all(|f| !f.staged), "works before the first commit");
        stage(root, &first, true).unwrap();
        commit(root, "Add one\n\n# not a comment").unwrap();
        assert_eq!(status(root).unwrap().files.len(), 1);
    }
}
