# Harness for Tauri development

This local Mac checkout starts the T59 renderer in Tauri with a supervised Node sidecar. Both development commands open the same app.

```sh
cd ~/Harness-Tauri/Harness
nvm use
npm run dev
```

Use Node 22 with npm, Rust and the Apple command line tools. If Node 22 is already active, skip `nvm use`. The first launch may compile Rust dependencies. Close any other development shell using port 1433 first.

Select **Development** to explore the app. Start with the sidebar, Files → Combined, Settings and chat. Record what you expected, what happened and the shortest steps to reproduce in [GAPS.md](GAPS.md). Save notes outside the disposable project before quitting with ⌘Q.

## What works in this checkout

The session uses synthetic project data. Preferences, chat and workspace state are temporary. Chat is simulated. Real Claude and Codex execution, persistent project storage, Browser and Claude in Chrome are unavailable. The terminal runs a real local shell with your account privileges. Do not enter credentials or run untrusted commands. The diagnostic switch and sample creation controls have been removed.

| Command | Purpose |
| --- | --- |
| `npm run dev` or `npm run tauri:dev` | Launch the Tauri development app with no flags |
| `npm run check` | Typecheck both processes, run the focused daily tests and build the renderer |
| `npm run tauri:dev:stage` | Prepare the checksum-verified Node runtime and native dependencies |
| `cargo check --locked --manifest-path spikes/tauri-dev-shell/src-tauri/Cargo.toml` | Check the Rust shell |

This machine has the dependencies and sidecar staged. To restore the frontend dependencies, use `npm ci --ignore-scripts`. The separate stage prepares SQLite and PTY bindings for its pinned runtime. Initial installation and staging may need network access when caches are missing.

## Scope

This independent source snapshot derives from the private T59 successor, based on c120d486. It has no remote. The original migration tree retains the historical proof inputs, comparison tools and approval records. The daily checks cover the launch policy, shared contracts and Tauri transport. They do not satisfy the original release gate. Production Tauri remains NO-GO.
