# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue.

Use GitHub's private reporting form: <https://github.com/Gitguy268/quillon/security/advisories/new>

Say what you found and how to reproduce it, if possible with a small project that causes it. You should get a reply within a week. Please give the fix time to ship before you publish details.

## What Quillon promises

- Opening a folder runs nothing from it. The terminal, Run, git, language servers and agents wait until you press Trust.
- The interface can only read and write files inside the open folder.
- The interface cannot choose which program is started as a language server or agent. That list is in `src-tauri/src/process.rs`.
- There is no telemetry, and Quillon stores no passwords or API keys.

A way around any of these is the most useful report. Once you trust a folder, its code can do whatever you can do yourself; that is not a vulnerability.

## Supported versions

Only the latest release is supported.
