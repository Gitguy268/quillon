//! Starts language servers and agents and passes their messages to the page. The page names
//! one by id; which program that is, and with which arguments, is decided here.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::workspace::{Res, Workspace, find_tool, text, tool};

const MAX_MESSAGE: usize = 256 * 1024 * 1024;

/// For each language, the servers that will do, best first.
const SERVERS: &[(&str, &[&[&str]])] = &[
    ("typescript", &[&["tsc", "--lsp", "--stdio"], &["tsgo", "--lsp", "--stdio"], &["typescript-language-server", "--stdio"]]),
    ("python", &[&["basedpyright-langserver", "--stdio"], &["pyright-langserver", "--stdio"], &["pylsp"]]),
    ("rust", &[&["rust-analyzer"]]),
    ("go", &[&["gopls"]]),
    ("cpp", &[&["clangd"]]),
    ("swift", &[&["sourcekit-lsp"]]),
    ("html", &[&["vscode-html-language-server", "--stdio"]]),
    ("css", &[&["vscode-css-language-server", "--stdio"]]),
    ("json", &[&["vscode-json-language-server", "--stdio"]]),
];

struct Agent {
    id: &'static str,
    name: &'static str,
    /// The program the user installs and signs in to.
    cli: &'static str,
    /// npm package, version and the variable that points it at `cli`; `None` if the program
    /// speaks the protocol itself.
    adapter: Option<(&'static str, &'static str, &'static str)>,
}

const AGENTS: &[Agent] = &[
    Agent { id: "claude", name: "Claude Code", cli: "claude", adapter: Some(("@agentclientprotocol/claude-agent-acp", "0.119.2", "CLAUDE_CODE_EXECUTABLE")) },
    Agent { id: "codex", name: "Codex", cli: "codex", adapter: Some(("@agentclientprotocol/codex-acp", "2.18.0", "CODEX_PATH")) },
    Agent { id: "opencode", name: "opencode", cli: "opencode", adapter: None },
];

#[derive(Clone, Copy, PartialEq)]
enum Framing {
    /// `Content-Length` headers, for language servers.
    Headers,
    /// One message per line, for agents.
    Lines,
}

struct Running {
    child: Child,
    stdin: Arc<Mutex<ChildStdin>>,
    framing: Framing,
}

#[derive(Default)]
pub struct Processes(Mutex<HashMap<u32, Running>>);

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum FromProcess {
    Message { text: String },
    Exit { reason: String },
}

fn read_message(r: &mut impl BufRead, framing: Framing) -> std::io::Result<Option<String>> {
    let bad = |m: &str| std::io::Error::other(m.to_string());
    let mut line = String::new();
    if framing == Framing::Lines {
        loop {
            line.clear();
            if r.read_line(&mut line)? == 0 {
                return Ok(None);
            }
            // Some programs print a stray line of their own; only objects are messages.
            if line.trim_start().starts_with('{') {
                return Ok(Some(line.trim().to_string()));
            }
        }
    }
    let mut length = None;
    loop {
        line.clear();
        if r.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        match line.trim_end() {
            "" if length.is_some() => break,
            header => {
                if let Some((k, v)) = header.split_once(':')
                    && k.eq_ignore_ascii_case("content-length")
                {
                    length = v.trim().parse::<usize>().ok();
                }
            }
        }
    }
    let length = length.filter(|n| *n <= MAX_MESSAGE).ok_or_else(|| bad("message too large"))?;
    let mut body = vec![0; length];
    r.read_exact(&mut body)?;
    String::from_utf8(body).map(Some).map_err(|_| bad("message is not UTF-8"))
}

fn frame(message: &str, framing: Framing) -> Vec<u8> {
    match framing {
        Framing::Headers => format!("Content-Length: {}\r\n\r\n{message}", message.len()).into_bytes(),
        Framing::Lines => format!("{message}\n").into_bytes(),
    }
}

fn adapters_dir(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_data_dir().map_err(text)?.join("agents"))
}

fn adapter_script(dir: &Path, package: &str) -> PathBuf {
    dir.join("node_modules").join(package).join("dist/index.js")
}

fn adapter_ready(dir: &Path, package: &str, version: &str) -> bool {
    let manifest = std::fs::read(dir.join("node_modules").join(package).join("package.json")).unwrap_or_default();
    let manifest: serde_json::Value = serde_json::from_slice(&manifest).unwrap_or_default();
    manifest["version"] == version && adapter_script(dir, package).exists()
}

fn command_for(app: &AppHandle, root: &Path, kind: &str, id: &str) -> Res<(Command, Framing)> {
    if kind == "server" {
        let (_, options) = SERVERS.iter().find(|s| s.0 == id).ok_or("Unknown language server.")?;
        for option in *options {
            // The project's own copy first, so the editor and the build agree.
            let own = root.join("node_modules/.bin").join(option[0]);
            let name = if own.exists() { own.to_string_lossy().into_owned() } else { option[0].to_string() };
            if let Ok(mut c) = tool(&name, root) {
                // Only TypeScript 7 and later is itself a language server.
                if option[0] == "tsc" && !tool(&name, root)?.arg("--version").output().is_ok_and(|o| {
                    let v = String::from_utf8_lossy(&o.stdout).into_owned();
                    v.trim().strip_prefix("Version ").and_then(|v| v.split('.').next()?.parse::<u32>().ok()) >= Some(7)
                }) {
                    continue;
                }
                c.args(&option[1..]);
                return Ok((c, Framing::Headers));
            }
        }
        return Err("not installed".into());
    }
    let agent = AGENTS.iter().find(|a| a.id == id).ok_or("Unknown agent.")?;
    let mut c = match agent.adapter {
        None => {
            let mut c = tool(agent.cli, root)?;
            c.arg("acp");
            c
        }
        Some((package, _, variable)) => {
            let cli = find_tool(agent.cli, root).ok_or_else(|| format!("{} is not installed.", agent.name))?;
            let mut c = tool("node", root)?;
            c.arg(adapter_script(&adapters_dir(app)?, package)).env(variable, cli);
            c
        }
    };
    // Set when Quillon itself was started from Claude Code; it would refuse to start inside itself.
    c.env_remove("CLAUDECODE");
    Ok((c, Framing::Lines))
}

#[tauri::command(async)]
pub fn process_start(app: AppHandle, ws: State<Workspace>, all: State<Processes>, kind: String, id: String, channel: Channel<FromProcess>) -> Res<u32> {
    let root = ws.trusted_root()?;
    let (mut command, framing) = command_for(&app, &root, &kind, &id)?;
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let mut child = command.spawn().map_err(|e| format!("{id} could not start: {e}"))?;
    let stdin = Arc::new(Mutex::new(child.stdin.take().unwrap()));
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let mut stderr = child.stderr.take().unwrap();
    let handle = ws.next_id();
    all.0.lock().unwrap().insert(handle, Running { child, stdin, framing });

    // The last part of what it complained about, to show if it stops.
    let tail = Arc::new(Mutex::new(Vec::new()));
    let keep = tail.clone();
    let errors = std::thread::spawn(move || {
        let mut buf = [0; 4096];
        while let Ok(n @ 1..) = stderr.read(&mut buf) {
            let mut t = keep.lock().unwrap();
            t.extend_from_slice(&buf[..n]);
            let extra = t.len().saturating_sub(2000);
            t.drain(..extra);
        }
    });
    std::thread::spawn(move || {
        while let Ok(Some(text)) = read_message(&mut stdout, framing) {
            if channel.send(FromProcess::Message { text }).is_err() {
                break;
            }
        }
        // Its output is closed or unreadable, so it is of no more use.
        if let Some(r) = app.state::<Processes>().0.lock().unwrap().remove(&handle) {
            stop(r);
        }
        let _ = errors.join();
        let reason = String::from_utf8_lossy(&tail.lock().unwrap()).trim().to_string();
        let _ = channel.send(FromProcess::Exit { reason });
    });
    Ok(handle)
}

#[tauri::command(async)]
pub fn process_send(all: State<Processes>, handle: u32, message: String) -> Res<()> {
    let (stdin, framing) = {
        let map = all.0.lock().unwrap();
        let r = map.get(&handle).ok_or("It is no longer running.")?;
        (r.stdin.clone(), r.framing)
    };
    let mut stdin = stdin.lock().unwrap();
    stdin.write_all(&frame(&message, framing)).and_then(|()| stdin.flush()).map_err(text)
}

#[tauri::command(async)]
pub fn process_stop(all: State<Processes>, handle: u32) {
    let running = all.0.lock().unwrap().remove(&handle);
    if let Some(r) = running {
        stop(r);
    }
}

/// Also ends what the program started itself: an adapter runs the agent as its own child.
fn stop(mut r: Running) {
    #[cfg(unix)]
    // SAFETY: signals the process group made for this child, which has not been waited for yet.
    unsafe {
        libc::killpg(r.child.id() as i32, libc::SIGTERM);
    }
    #[cfg(windows)]
    let _ = tool("taskkill", Path::new(".")).and_then(|mut c| c.args(["/T", "/F", "/PID", &r.child.id().to_string()]).output().map_err(text));
    std::thread::spawn(move || {
        for _ in 0..20 {
            if let Ok(Some(_)) = r.child.try_wait() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        #[cfg(unix)]
        // SAFETY: as above.
        unsafe {
            libc::killpg(r.child.id() as i32, libc::SIGKILL);
        }
        let _ = r.child.kill();
        let _ = r.child.wait();
    });
}

pub fn stop_all(all: &Processes) {
    for (_, r) in all.0.lock().unwrap().drain() {
        stop(r);
    }
}

#[derive(Serialize)]
pub struct AgentStatus {
    id: &'static str,
    name: &'static str,
    installed: bool,
    ready: bool,
}

#[tauri::command(async)]
pub fn agent_list(app: AppHandle, ws: State<Workspace>) -> Res<Vec<AgentStatus>> {
    let (root, dir) = (ws.root()?, adapters_dir(&app)?);
    Ok(AGENTS
        .iter()
        .map(|a| AgentStatus {
            id: a.id,
            name: a.name,
            installed: find_tool(a.cli, &root).is_some(),
            ready: a.adapter.is_none_or(|(package, version, _)| adapter_ready(&dir, package, version)),
        })
        .collect())
}

/// Installs the small program between Quillon and an agent. It reuses the agent the user
/// already has, so its own copy (an optional dependency) is left out.
#[tauri::command(async)]
pub fn agent_setup(app: AppHandle, id: String) -> Res<()> {
    let dir = adapters_dir(&app)?;
    let (package, version, _) = AGENTS.iter().find(|a| a.id == id).and_then(|a| a.adapter).ok_or("Nothing to set up.")?;
    std::fs::create_dir_all(&dir).map_err(text)?;
    let node = tool("node", &dir).map_err(|_| "This needs Node.js 22 or newer, from nodejs.org.")?.arg("--version").output().map_err(text)?;
    let node = String::from_utf8_lossy(&node.stdout).trim().to_string();
    if node.trim_start_matches('v').split('.').next().and_then(|m| m.parse::<u32>().ok()) < Some(22) {
        return Err(format!("This needs Node.js 22 or newer. You have {node}."));
    }
    if !dir.join("package.json").exists() {
        std::fs::write(dir.join("package.json"), "{\"private\":true}\n").map_err(text)?;
    }
    let out = tool("npm", &dir)?
        .args(["install", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund", "--save-exact"])
        .arg(format!("{package}@{version}"))
        .output()
        .map_err(text)?;
    if out.status.success() && adapter_ready(&dir, package, version) {
        Ok(())
    } else {
        Err(format!("npm could not install it. {}", String::from_utf8_lossy(&out.stderr).trim()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Hands out one byte at a time, as a slow pipe may.
    struct Drip<'a>(&'a [u8]);
    impl Read for Drip<'_> {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let n = self.0.len().min(buf.len()).min(1);
            buf[..n].copy_from_slice(&self.0[..n]);
            self.0 = &self.0[n..];
            Ok(n)
        }
    }

    #[test]
    fn messages_survive_joining_and_splitting() {
        for framing in [Framing::Headers, Framing::Lines] {
            let sent = [r#"{"a":"é→"}"#, r#"{"b":2}"#];
            let bytes: Vec<u8> = sent.iter().flat_map(|m| frame(m, framing)).collect();
            for r in [&mut BufReader::new(&bytes[..]) as &mut dyn BufRead, &mut BufReader::new(Drip(&bytes))] {
                let mut r = r;
                for m in sent {
                    assert_eq!(read_message(&mut r, framing).unwrap().as_deref(), Some(m));
                }
                assert!(read_message(&mut r, framing).unwrap().is_none());
            }
        }
    }

    #[test]
    fn odd_input_does_not_break_the_reader() {
        let mut lines = BufReader::new(&b"warning: old config\n{\"ok\":1}\n"[..]);
        assert_eq!(read_message(&mut lines, Framing::Lines).unwrap().unwrap(), r#"{"ok":1}"#);
        let mut typed = BufReader::new(&b"Content-Type: x\r\ncontent-length: 2\r\n\r\n{}"[..]);
        assert_eq!(read_message(&mut typed, Framing::Headers).unwrap().unwrap(), "{}");
        let mut huge = BufReader::new(&b"Content-Length: 99999999999\r\n\r\n"[..]);
        assert!(read_message(&mut huge, Framing::Headers).is_err());
    }
}
