# Tauri development shell

Run `npm run dev` at the repository root. See the [daily development guide](../../README.md) for setup, command aliases, safety boundaries and checks.

The renderer starts in src/main.tsx and installs the Tauri transport before loading React. The native broker in src-tauri supervises the sidecar. Keep capabilities minimal. The ordinary launcher supplies a synthetic project and removes its session at exit. Migration-only modes have no entry point in the daily commands.
