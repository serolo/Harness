# Database lifetime on quit

Plan in [shutdown-db-lifecycle-plan.md](../plans/shutdown-db-lifecycle-plan.md). Executed sequentially.

## Tasks and acceptance criteria

- [x] Reproduced both IPC errors by cancelling a window close during quit. The original log did not establish what kept the window alive.
- [x] Keep SQLite usable until all windows close. Hold repeated quit requests during cleanup and defer the final quit until the next event-loop turn.
- [x] Block Dock reopening during cleanup and preserve ordinary macOS window reopening.
- [x] Drain queued turn writes before destroying SQLite. A delayed recorder previously finished after shutdown returned.

## Files changed

- Added `src/main/shutdown.ts`, `src/main/shutdown.test.ts`, `e2e/shutdown.spec.ts` and `src/main/AGENTS.md`.
- Updated `src/main/index.ts` and `src/main/harness/{supervisor.ts,supervisor.test.ts,AGENTS.md}`.

## Validation gate results

- Formatting, lint, type checking, build and dispatch isolation passed.
- Unit tests passed with 2,275 passing and 3 skipped. The suite includes repeated quit, cleanup failure and delayed turn persistence. Neither original driver error appeared in the log.

## Issues and deviations

The initial Electron test exposed a hang on immediate quit retry. Scheduling the retry with setImmediate resolved it. Supervisor test logs revealed the additional write race. Used Git 2.50.1 from Fork for the gates because the system Git fails unrelated workspace repair tests.

## Heightened-scrutiny review of database lifetime and IPC

Checked database teardown ordering, process cleanup, startup recovery, and the development reset path. Renderer isolation, the IPC error boundary, process launch permissions and schema are unchanged. No migration required. The signed update installer was not exercised in this local run.

## Ready for review

All blocking gates passed, including dependency verification. The advisory npm audit listed 51 findings. Two runs of the Electron startup, IPC, shutdown and interrupted chat recovery tests passed all 12 cases against the final build.
