use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

use grep_regex::RegexMatcherBuilder;
use grep_searcher::{BinaryDetection, SearcherBuilder, sinks::UTF8};
use ignore::WalkState;
use serde::Serialize;
use tauri::State;

use crate::files::{relative, walk};
use crate::workspace::{Res, Workspace};

const MAX_MATCHES: usize = 500;
const MAX_LINE: usize = 240;

/// The newest search; older ones notice and stop.
static LATEST: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize, Debug)]
pub struct Match {
    path: String,
    line: u64,
    text: String,
}

/// Plain text, not a pattern. Upper case in the query makes it case-sensitive.
#[tauri::command(async)]
pub fn search_text(ws: State<Workspace>, query: String) -> Res<Vec<Match>> {
    search(&ws.root()?, &query)
}

fn search(root: &std::path::Path, query: &str) -> Res<Vec<Match>> {
    let id = LATEST.fetch_add(1, Relaxed) + 1;
    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(true)
        .case_smart(true)
        .line_terminator(Some(b'\n'))
        .build(query)
        .map_err(|_| "This text cannot be searched.")?;
    let found = Mutex::new(Vec::new());
    walk(root).build_parallel().run(|| {
        let mut searcher = SearcherBuilder::new().binary_detection(BinaryDetection::quit(0)).build();
        let (matcher, found) = (&matcher, &found);
        Box::new(move |entry| {
            let Ok(entry) = entry else { return WalkState::Continue };
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                return WalkState::Continue;
            }
            let mut go_on = true;
            // A file that cannot be read is left out, as in any search tool.
            let _ = searcher.search_path(matcher, entry.path(), UTF8(|line, text| {
                let mut all = found.lock().unwrap();
                if all.len() < MAX_MATCHES {
                    let text = text.trim().chars().take(MAX_LINE).collect();
                    all.push(Match { path: relative(root, entry.path()), line, text });
                }
                go_on = all.len() < MAX_MATCHES && LATEST.load(Relaxed) == id;
                Ok(go_on)
            }));
            if go_on { WalkState::Continue } else { WalkState::Quit }
        })
    });
    let mut all = found.into_inner().unwrap();
    all.sort_by(|a, b| (&a.path, a.line).cmp(&(&b.path, b.line)));
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_plain_text_and_skips_ignored_files() {
        let dir = tempfile::tempdir().unwrap();
        for (name, body) in [("a.rs", "x\nlet a = f(b);\n"), ("b.log", "f(b)"), (".gitignore", "*.log\n"), ("c.txt", "F(B)")] {
            std::fs::write(dir.path().join(name), body).unwrap();
        }
        std::fs::create_dir(dir.path().join("node_modules")).unwrap();
        std::fs::write(dir.path().join("node_modules/d.js"), "f(b)").unwrap();
        let hits = |q| search(dir.path(), q).unwrap().iter().map(|m| (m.path.clone(), m.line)).collect::<Vec<_>>();
        assert_eq!(hits("f(b)"), [("a.rs".to_string(), 2), ("c.txt".to_string(), 1)]);
        assert_eq!(hits("F(B)"), [("c.txt".to_string(), 1)]);
    }
}
