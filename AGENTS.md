# Harness Local development

Work in `apps/local` for the standalone macOS Tauri app. Use Node 22 and npm for tooling. Keep `npm run dev`, `npm run tauri:dev` and `npm run local` on the same no-flag launcher in `scripts/dev.mjs`. Build the embedded debug app with locked Cargo dependencies. Keep runtime startup independent of Node, sidecar staging and development servers.

Keep the renderer behind the typed Local Tauri transport. Do not expose Node globals, raw IPC or new native permissions. Preserve the native picker, checkout identity checks, workspace persistence, edit conflicts and unsaved-change prompts. Keep the real-shell warning, explicit agent launch, fixed provider commands, session limits and quit confirmation. Never use real accounts, profiles or personal projects for automated smoke tests. Use disposable roots and synthetic CLI fixtures. Keep `src/shared` append-only.

Run `npm run check`, then locked Cargo check and test with `--manifest-path apps/local/src-tauri/Cargo.toml`. Add regression tests for changes. Independently review any changes to native capabilities, process execution, storage or transport before merging. No production release, installation, root src-tauri or main merge.

## Historical preview and migration evidence

The [checkpoint guide](plans/harness-local-standalone.md) identifies the separate synthetic preview, Node sidecar, runtime parity tooling and archived tests. Reproduce those workflows at the exact checkpoint in isolation. Do not connect them to Local, repin baselines or grant the preview real credentials, remote access or personal projects. Preserve its supervised SQLite ownership, schema and rollback notes, startup recovery, explicit Resume, independent seed claims, cleanup and terminal confirmation. Local checks do not replace historical proof gates.
