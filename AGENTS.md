# Harness Tauri daily checkout

This local development snapshot runs Tauri only. Use Node 22 and npm. Both development commands use scripts/dev.mjs with no flags. Keep that entry point limited to launcher-owned synthetic sessions. Do not add credentials, remote operations or personal project access to the disposable launch.

Keep the renderer behind the installed Tauri transport. Do not expose Node globals, raw IPC or new native permissions. Keep src/shared append-only. The supervised Node sidecar owns SQLite, execution and the existing session limits. Preserve startup recovery, explicit Resume, independent seed claims, cleanup and terminal confirmation. Keep the real-shell warning visible. Maintain schema migrations and rollback notes for any database changes.

Run npm run check and a locked Cargo check before handing off changes. Add tests for new behavior and review changes to native capabilities, process execution, storage or transport independently. The daily suite does not replace the original migration checks. Historical proof inputs and reports live in the original isolated checkout. Never repin them to match this derivative. No production release, root src-tauri or main merge.

## Rust migration reference checks

Keep Phase 0 capture tooling in `scripts/runtime-parity/` outside the Tauri runtime. The daily suite replays synthetic observations. Run the [separate SQLite capture](scripts/runtime-parity/README.md) after changes to ordinary chat or persistence. Review coverage and fixture differences against the pinned baseline before updating either file.
