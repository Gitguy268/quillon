<div align="center">

<img src="src-tauri/icons/icon.svg" width="112" alt="">

# Quillon

A small, calm desktop IDE for macOS, Windows and Linux.

[Install](#install) | [Four styles](#four-styles) | [What it does](#what-it-does) | [Agents](#agents) | [Shortcuts](#shortcuts) | [Tested](#tested) | [Limits](#limits) | [Build it yourself](#build-it-yourself)

[![Builds](https://github.com/Gitguy268/quillon/actions/workflows/build.yml/badge.svg)](https://github.com/Gitguy268/quillon/actions/workflows/build.yml)
[![Release](https://img.shields.io/github/v/release/Gitguy268/quillon)](https://github.com/Gitguy268/quillon/releases/latest)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![Systems: macOS, Windows, Linux](https://img.shields.io/badge/systems-macOS%20%7C%20Windows%20%7C%20Linux-blue)

<img src="docs/calm.webp" width="860" alt="Quillon in the Calm style: a TypeScript file fills the window, with a search field and a Run button in the bar above it">

</div>

I made Quillon because I wanted an editor that starts with just my code, finds everything from one box, and lets me check what a coding agent did before I keep it. It is built with Tauri, Svelte and CodeMirror. The Mac app is 8.4 MB.

Nothing you type is sent anywhere by Quillon itself: there is no account and no telemetry.

## Install

Download the file for your system from the [latest release](https://github.com/Gitguy268/quillon/releases/latest). The builds are not signed with a paid certificate, so macOS and Windows warn you the first time.

| System | File | First start |
|---|---|---|
| macOS 13 or newer, Apple silicon | `aarch64.dmg` | Drag Quillon to Applications and open it once. Then go to System Settings, Privacy & Security, and choose Open Anyway. |
| macOS 13 or newer, Intel | `x64.dmg` | Same as above |
| Windows 10 or 11 | `x64-setup.exe` | Choose More info, then Run anyway |
| Debian, Ubuntu | `amd64.deb` | `sudo apt install ./Quillon_*_amd64.deb` |
| Other Linux | `amd64.AppImage` | `chmod +x` the file and start it |

`SHA256SUMS` in the release has the checksums. The Rolling Release has a build of the newest commit.

## Four styles

You pick one at the first start and can change it at any time in the settings. They are the same app with other panels open.

| Style | For |
|---|---|
| Calm | Only your code. Panels come when you call them. |
| Familiar | Files on the left, tabs above, terminal below. |
| Beginner | A large Run button, starter projects and errors explained in plain words. |
| Agent first | You describe the change, then review it beside the chat. |

<details>
<summary>Pictures of Familiar and Beginner</summary>

<img src="docs/familiar.webp" width="860" alt="The Familiar style in dark: file tree on the left, two tabs, and a terminal below that ran npm run start">

<img src="docs/beginner.webp" width="860" alt="The Beginner style in light: a large yellow Run button, the file tree, and the output of the program below the code">

</details>

## What it does

- One box for files, commands and text in the whole project
- Tabs, two files side by side, multiple cursors, find and replace, and open files that come back after a restart
- Files save by themselves. If another program changed a file you were editing, Quillon asks which version to keep.
- One Run button that recognises npm, pnpm, yarn and bun scripts, Cargo, Go, Swift, Make and single files
- A real terminal with tabs
- Git: changes, compare, commit, branches, pull and push
- Light, dark, or the same as the system
- Suggestions while typing from a small model on your own computer, if you switch them on

A folder you open for the first time is not trusted yet. You can read and edit, but nothing from it runs until you press Trust.

<img src="docs/search.webp" width="860" alt="The search box in dark, showing six lines in four files that contain the word ripe">

### Code help

Completion, errors, documentation on hover, go to definition, references, rename and formatting come from language servers. If one is missing, Quillon shows the command that installs it and runs it when you agree.

| Language | Server |
|---|---|
| TypeScript, JavaScript | TypeScript 7 or newer, or `typescript-language-server` |
| Python | basedpyright, pyright or pylsp |
| Rust | rust-analyzer |
| Go | gopls |
| C, C++ | clangd |
| Swift | sourcekit-lsp |
| HTML, CSS, JSON | `vscode-langservers-extracted` |

Many more languages have coloured code only.

### Suggestions while typing

These come from `qwen2.5-coder:1.5b-base` through [Ollama](https://ollama.com). They are off until you switch them on in the settings. The model is a download of about 1 GB and only starts when you click. Tab takes a suggestion, Escape dismisses it.

## Agents

<img src="docs/agent.webp" width="860" alt="The Agent first style: a chat on the left with a list of two changed files, and on the right the changed file with removed lines in red and added lines in green">

Quillon works with the Claude Code, Codex or opencode you already have installed, with your own account. It talks to them through the [Agent Client Protocol](https://agentclientprotocol.com). Claude Code and Codex need a small adapter, which Quillon installs with npm after you click Set up; that needs Node.js 22 or newer.

Before every question Quillon takes a snapshot of the folder in its own data folder, apart from your git repository. When the agent is done you see each change and choose Keep or Undo, per change, per file or for everything. This also covers files an agent changed with a shell command. Files that git ignores and files over 5 MB are not in the snapshot, so changes to those cannot be undone here.

## Shortcuts

On Windows and Linux, use Ctrl where it says Cmd.

| Keys | Action |
|---|---|
| Cmd+P | Search files, commands and text |
| Cmd+Shift+P | All commands |
| Cmd+Shift+F | Text in all files |
| Cmd+R | Run or stop |
| Ctrl+` | Terminal |
| Cmd+B | Files |
| Cmd+Shift+G | Changes |
| Cmd+J | Agent |
| Cmd+\ | Move the file to the other side |
| F12, or Cmd+click | Go to definition |
| Shift+F12 | Find references |
| F2 | Rename everywhere |
| Shift+Alt+F | Format |
| Cmd+, | Settings |

## Tested

Version 0.1.0:

| Tested | How |
|---|---|
| Open, trust, edit, save, search, run, terminal, commit, TypeScript errors, quit with unsaved text | A script drives the real app, on my Mac and in CI on macOS, Windows and Linux |
| Claude Code, Codex and opencode | One small edit with each in the real app on my Mac, then undone from the review |
| Errors from TypeScript, Python, Rust and C, and a rename across a closed file in TypeScript | Real language servers in the real app on my Mac |
| Suggestions | Two real suggestions from Ollama on my Mac |
| Review, conflicts, split view, restart and trust | 15 interface tests in WebKit |

| Not tested | |
|---|---|
| Windows and Linux by hand | Only by the script in CI |
| Agents and suggestions on Windows and Linux | |
| The Go, Swift, HTML, CSS and JSON servers | |
| Very large projects | |
| Screen readers | |

On my Mac (M4, 16 GB) the release build shows a small project about 1 second after it starts, and 1.9 seconds the very first time. With one file open it uses about 225 MB of memory, web view included.

The pictures show the real interface with a small test project. The agent's answer in them is scripted.

## Limits

- No debugger, no VS Code extensions, no remote folders, no notebooks and no vim keys.
- No automatic updates. Download the new version yourself.
- One folder per window.

## Build it yourself

You need [Node.js 22 or newer](https://nodejs.org), [Rust](https://rustup.rs) and the [system packages Tauri needs](https://tauri.app/start/prerequisites/).

```sh
git clone https://github.com/Gitguy268/quillon
cd quillon
npm ci
npm run tauri build
```

`npm run tauri dev` starts it while you work on it. [CONTRIBUTING.md](CONTRIBUTING.md) has the tests and a map of the code.

## Licence

[MIT](LICENSE). The fonts and libraries in the app have their own licences: see [NOTICE](NOTICE) and [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt). Quillon is not affiliated with the makers of Claude Code, Codex, opencode or Ollama.
