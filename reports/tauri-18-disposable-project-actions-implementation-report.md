# Tauri 18 disposable Project Actions implementation report

## Scope

The [Tauri 18 plan](../plans/tauri-18-disposable-project-actions-plan.md) adds an optional **Run**
tool to the existing renderer. Start it from the regular macOS login with
`npm run tauri:dev -- --fixture-runs`. In **Settings → Projects → Actions**, Single replaces
the current run in that workspace, and Concurrent allows the two different built-in actions to
overlap. The Run tool displays their fixed output and provides Stop. Production Tauri remains
**NO-GO**.

## Implementation

- Rust pins a private launcher marker and admits only `run:list`, `run:start`, and `run:stop`
  for the synthetic main window. The authenticated sidecar bootstrap carries the opt-in.
  Imported profiles, project registration, GitHub authentication, and agent sign-in are separate
  modes. The three broker capabilities and the frozen shared contracts are unchanged.
- The sidecar resolves the active synthetic checkout under the workspace mutation lock, checks
  the current registration and checkout identity, and reads the committed run mode. Each action
  starts a bounded child of the pinned Node runtime with fixed arguments and environment.
  The child shares the sidecar process group, starts no descendants, and produces one known line.
- Exit precedes replacement in Single mode. Concurrent limits each action to one live run in a
  workspace. Stop, stream cancellation, archive, and shutdown reap owned runs. A stale
  cancellation cannot target a replacement generation or crash the sidecar after the original
  run completes. Restart preserves preference state within the disposable session and starts
  with no live runs. Fixture actions grant no path, shell, arbitrary script, or credential access.
- The shared Run panel displays failure and allows a retry. Closing the pane or changing
  workspaces cancels the owned view's streams. The Electron settings and interactive terminal
  action paths keep their existing behavior.

## Verification and review

- The packaged arm64 proof exercises Settings, Single replacement, Concurrent overlap, Stop,
  pane-close cancellation, archive fencing, restore, and sidecar crash with a live action.
  Launcher observations confirm two live children during overlap, one at the crash checkpoint,
  and no action children on the replacement generation. The mode survives restart and reload.
- A separate packaged run interrupts the launcher while both actions are live. The launcher
  verifies owned process exit, an unchanged source profile, and removal of the disposable
  fixture for both shutdown paths.
- The full test suite exercises the same-workspace replacement order and late-cancellation race.
  The packaged renderer proves the visible replacement result and concurrent overlap.
- The repository gates passed with 3,032 tests. Tauri TypeScript checks, Rust formatting,
  Clippy with warnings denied, and 47 Rust tests passed. The dependency audit reported
  non-blocking findings.
- The existing Settings behavior smoke passed. Port 1433 was in use, so the renderer, terminal,
  and workspace lifecycle regression checks passed against the packaged debug app with the flag
  off. The check used the existing smoke assertions and selected the packaged executable for
  that run.
- Independent verification of the native evidence and named human review of the process and
  workspace boundary are pending.
