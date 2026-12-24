//! Suggestions while typing, from a small model that Ollama runs on this computer.

use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};

use crate::workspace::{Res, text};

const OLLAMA: &str = "http://127.0.0.1:11434";
pub const MODEL: &str = "qwen2.5-coder:1.5b-base";

fn agent(limit: Duration) -> ureq::Agent {
    ureq::Agent::config_builder().timeout_global(Some(limit)).proxy(None).build().into()
}

#[derive(Serialize)]
pub struct Local {
    running: bool,
    model: bool,
    name: &'static str,
}

#[tauri::command(async)]
pub fn complete_status() -> Local {
    let tags = agent(Duration::from_secs(2)).get(format!("{OLLAMA}/api/tags")).call().ok();
    let tags: Option<Value> = tags.and_then(|mut r| r.body_mut().read_json().ok());
    let model = tags.as_ref().and_then(|t| t["models"].as_array()).is_some_and(|m| m.iter().any(|m| m["name"] == MODEL));
    Local { running: tags.is_some(), model, name: MODEL }
}

#[tauri::command(async)]
pub fn complete(before: String, after: String) -> Res<String> {
    let body = json!({
        "model": MODEL,
        "prompt": before,
        "suffix": after,
        "stream": false,
        "keep_alive": "10m",
        "options": { "num_predict": 48, "num_ctx": 4096, "temperature": 0, "stop": ["\n\n", "<|", "\r"] },
    });
    // The first request also loads the model, which can take a while from a slow disk.
    let mut reply = agent(Duration::from_secs(60)).post(format!("{OLLAMA}/api/generate")).send_json(body).map_err(text)?;
    let reply: Value = reply.body_mut().read_json().map_err(text)?;
    Ok(reply["response"].as_str().unwrap_or_default().to_string())
}
