//! Shells and runs on a PTY. Adapted from session-host in github.com/Gitguy268/glyphium (MIT).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use tauri::State;
use tauri::ipc::{Channel, Response};

use crate::workspace::{Res, Workspace, text, tool_path};

/// How much output may wait for the page to draw it. Past this the program itself waits, so a
/// flood of text cannot fill the memory.
const MAX_WAITING: usize = 1024 * 1024;

/// Bytes sent and not yet drawn; `None` once the terminal is closed.
type Waiting = Arc<(Mutex<Option<usize>>, Condvar)>;

pub struct Session {
    input: Sender<Vec<u8>>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    waiting: Waiting,
}

#[derive(Default)]
pub struct Terminals(Mutex<HashMap<u32, Session>>);

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

fn builder(root: &Path, command: Option<&str>) -> CommandBuilder {
    let mut c = match command {
        #[cfg(windows)]
        Some(line) => {
            let mut c = CommandBuilder::new("powershell.exe");
            c.args(["-NoLogo", "-NoProfile", "-Command", &format!("{line}; exit $LASTEXITCODE")]);
            c
        }
        #[cfg(windows)]
        None => {
            let mut c = CommandBuilder::new("powershell.exe");
            c.arg("-NoLogo");
            c
        }
        // Interactive and login, so tools set up in the user's shell files are found.
        #[cfg(not(windows))]
        Some(line) => {
            let mut c = CommandBuilder::new(CommandBuilder::new_default_prog().get_shell());
            c.args(["-ilc", line]);
            c
        }
        #[cfg(not(windows))]
        None => CommandBuilder::new_default_prog(),
    };
    c.cwd(root);
    c.env("PATH", tool_path());
    c.env("TERM", "xterm-256color");
    c.env("COLORTERM", "truecolor");
    c.env("TERM_PROGRAM", "Quillon");
    if cfg!(target_os = "macos") && std::env::var_os("LANG").is_none() {
        c.env("LANG", "en_US.UTF-8");
    }
    c
}

pub fn open(root: &Path, command: Option<&str>, dims: PtySize, on_data: impl Fn(Vec<u8>) + Send + 'static, on_exit: impl FnOnce(Option<u32>) + Send + 'static) -> Res<Session> {
    let pair = native_pty_system().openpty(dims).map_err(text)?;
    let mut child = pair.slave.spawn_command(builder(root, command)).map_err(text)?;
    // The child has its own copy; keeping ours would hide the end of its output.
    drop(pair.slave);
    let killer = child.clone_killer();
    let mut reader = pair.master.try_clone_reader().map_err(text)?;
    let mut writer = pair.master.take_writer().map_err(text)?;

    let waiting: Waiting = Arc::new((Mutex::new(Some(0)), Condvar::new()));
    let (drained_tx, drained_rx) = channel::<()>();
    let w = waiting.clone();
    std::thread::spawn(move || {
        let mut buf = vec![0; 64 * 1024];
        while let Ok(n @ 1..) = reader.read(&mut buf) {
            let guard = w.1.wait_while(w.0.lock().unwrap(), |n| n.is_some_and(|n| n > MAX_WAITING)).unwrap();
            let mut guard = guard;
            let Some(total) = guard.as_mut() else { break };
            *total += n;
            drop(guard);
            on_data(buf[..n].to_vec());
        }
        let _ = drained_tx.send(());
    });
    std::thread::spawn(move || {
        let code = child.wait().ok().map(|s| s.exit_code());
        // What a program prints just before it ends should arrive first. A background job can
        // hold the terminal open, so don't wait for ever.
        let _ = drained_rx.recv_timeout(Duration::from_secs(2));
        on_exit(code);
    });
    let (input, input_rx) = channel::<Vec<u8>>();
    std::thread::spawn(move || {
        while let Ok(bytes) = input_rx.recv() {
            if writer.write_all(&bytes).and_then(|()| writer.flush()).is_err() {
                break;
            }
        }
    });
    Ok(Session { input, master: pair.master, killer, waiting })
}

impl Session {
    fn drawn(&self, bytes: usize) {
        if let Some(n) = self.waiting.0.lock().unwrap().as_mut() {
            *n = n.saturating_sub(bytes);
        }
        self.waiting.1.notify_all();
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        *self.waiting.0.lock().unwrap() = None;
        self.waiting.1.notify_all();
        let _ = self.killer.kill();
    }
}

#[tauri::command(async)]
pub fn terminal_open(ws: State<Workspace>, all: State<Terminals>, command: Option<String>, cols: u16, rows: u16, data: Channel<Response>, exit: Channel<Option<u32>>) -> Res<u32> {
    let session = open(
        &ws.trusted_root()?,
        command.as_deref(),
        size(cols, rows),
        move |bytes| drop(data.send(Response::new(bytes))),
        move |code| drop(exit.send(code)),
    )?;
    let id = ws.next_id();
    all.0.lock().unwrap().insert(id, session);
    Ok(id)
}

#[tauri::command]
pub fn terminal_write(all: State<Terminals>, id: u32, data: String) {
    if let Some(s) = all.0.lock().unwrap().get(&id) {
        let _ = s.input.send(data.into_bytes());
    }
}

#[tauri::command]
pub fn terminal_drawn(all: State<Terminals>, id: u32, bytes: usize) {
    if let Some(s) = all.0.lock().unwrap().get(&id) {
        s.drawn(bytes);
    }
}

#[tauri::command]
pub fn terminal_resize(all: State<Terminals>, id: u32, cols: u16, rows: u16) {
    if let Some(s) = all.0.lock().unwrap().get(&id) {
        let _ = s.master.resize(size(cols, rows));
    }
}

#[tauri::command(async)]
pub fn terminal_close(all: State<Terminals>, id: u32) {
    let session = all.0.lock().unwrap().remove(&id);
    drop(session);
}

pub fn close_all(all: &Terminals) {
    all.0.lock().unwrap().clear();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn a_run_reports_its_output_and_exit_code() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let (done, ended) = mpsc::channel();
        let line = if cfg!(windows) { "echo hello; cmd /c exit 3" } else { "echo hello; exit 3" };
        let s = open(dir.path(), Some(line), size(80, 24), move |b| drop(tx.send(b)), move |c| done.send(c).unwrap()).unwrap();
        // ConPTY asks where the cursor is and waits for the answer before it shows anything.
        if cfg!(windows) {
            s.input.send(b"\x1b[1;1R".to_vec()).unwrap();
        }
        assert_eq!(ended.recv_timeout(Duration::from_secs(30)).unwrap(), Some(3));
        let out: Vec<u8> = rx.try_iter().flatten().collect();
        assert!(String::from_utf8_lossy(&out).contains("hello"));
    }

    #[cfg(unix)]
    #[test]
    fn a_flood_waits_until_it_is_drawn() {
        let dir = tempfile::tempdir().unwrap();
        let got = Arc::new(Mutex::new(0));
        let g = got.clone();
        let s = open(dir.path(), Some("yes"), size(80, 24), move |b| *g.lock().unwrap() += b.len(), |_| {}).unwrap();
        let limit = MAX_WAITING + 64 * 1024;
        let start = std::time::Instant::now();
        while *got.lock().unwrap() <= MAX_WAITING && start.elapsed() < Duration::from_secs(20) {
            std::thread::sleep(Duration::from_millis(20));
        }
        std::thread::sleep(Duration::from_millis(200));
        let first = *got.lock().unwrap();
        assert!(first > MAX_WAITING && first <= limit, "{first}");
        s.drawn(first);
        std::thread::sleep(Duration::from_millis(300));
        assert!(*got.lock().unwrap() > first);
    }
}
