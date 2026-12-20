# Tauri 14 synthetic project registration implementation report

## Scope and decision

Implemented the [Tauri 14 plan](../plans/tauri-14-synthetic-project-registration-parity-plan.md)
in the existing disposable renderer. The launcher enables the flow only with
`npm run tauri:dev -- --project-registration`. **Production Tauri remains NO-GO.**

## Evidence

| Check | Result |
| --- | --- |
| Launcher and native picker | The offline opt-in creates one private Git checkout. The packaged arm64 app opened the actual AppKit sheet, left the list unchanged on cancellation, and registered the approved checkout after selection. |
| Grant boundary | Rust binds the one-use selector to the main window and current sidecar generation. Tests reject cancellation replays, foreign owners, altered fixture identity, and both imported modes. The sidecar independently verifies the fixture before DB mutation. |
| Registration durability | Authenticated sidecar tests passed for concurrent calls, retry after a failed database insert, and fresh list after restart. The native scripted sidebar proof also confirmed visibility after reload. |
| Removal | The packaged arm64 app retained the row on confirmation cancellation and removed it after explicit confirmation. A read-only check of its disposable SQLite database found one soft-removed row, and the fixture file matched its starting bytes. Sidecar tests proved active-workspace denial and preservation of archived workspace and chat history. |
| Cleanup | The scripted proof verified unchanged source profile and full fixture repository digests. Both scripted and packaged UI runs removed their fixture roots and reaped their owned processes. |
| Independent review | Independent code review and local validation passed for the broker, launcher, sidecar, and renderer confirmation. |
| Named human security review | Sebastian Romero approved the Tauri 14 disposable project registration boundary on 2026-11-26. |

## Validation

- `npm run tauri:dev:project:smoke`, `npm run tauri:dev:smoke`, and
  `npm run tauri:dev:workspace:smoke` passed on native arm64. The project smoke substitutes only
  the picker response and drives the real registration and removal controls.
- The final full repository gate passed all 2,933 tests across 260 files, formatting, lint,
  typecheck, Electron build, dispatch isolation, and dependency verification. The dependency
  audit reported advisory findings. The first run hit the existing scheduled-task FIFO timing
  failure, which passed in isolation and on the full rerun.
- Tauri development-shell Rust format, strict Clippy, and all 37 tests passed. The nested Tauri
  capability file, shared IPC contracts, Electron preload, main, database, and packaging files
  match the proof baseline. Root `src-tauri` is absent.

## Deviation found during native testing

The macOS WebView did not present the existing JavaScript removal confirmation. The existing
sidebar now uses Harness's in-app dialog when its runtime requests one. Electron retains its
native confirmation, with both paths covered by focused sidebar tests. Imported modes and clone
remain outside this disposable proof.
