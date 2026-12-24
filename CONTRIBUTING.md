# Contributing

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately: see [SECURITY.md](SECURITY.md).

## Problems and ideas

Open an [issue](https://github.com/Gitguy268/quillon/issues/new/choose) with your system and the version of Quillon. Issues are public, so only share code you may share.

## Making a change

1. Fork the repository and create a branch from `main`.
2. Install [Node.js 22 or newer](https://nodejs.org), [Rust](https://rustup.rs) and the [system packages Tauri needs](https://tauri.app/start/prerequisites/).
3. Start the app:

   ```sh
   npm ci
   npm run tauri dev
   ```

4. Run the checks:

   ```sh
   npm run check
   npm test
   cargo test --manifest-path src-tauri/Cargo.toml
   npx playwright install webkit
   npm run build && npm run test:ui
   npm run tauri -- build --debug --no-bundle --features e2e
   npm run test:app -- src-tauri/target/debug/quillon --server
   ```

5. Open a pull request with the template filled in.

## Where things are

| Folder | What is in it |
|---|---|
| `src-tauri/src` | Files, search, terminal, git and the programs Quillon starts |
| `src/lib` | State and logic of the interface |
| `src/ui` | The parts you see |
| `tests` | `ui.mjs` runs the interface in WebKit with a stand-in for the Rust side, `app.mjs` drives the real app |

## Ground rules

- Nothing from a folder may run before the user trusts it.
- Saving never overwrites a change made by another program without asking.
- The interface never tells the Rust side which program to start, only its id.
- After adding or updating a dependency, run `node scripts/licences.mjs` and check that its licence allows this use.
