# Tauri 16 disposable Settings behavior implementation report

## Scope

Implemented [Tauri 16](../plans/tauri-16-disposable-settings-behavior-plan.md) in the existing
disposable Tauri development shell. Production Tauri remains **NO-GO**.

## Implementation

| Task | Delivered behavior |
| --- | --- |
| Completion sound preview | The shared Settings panel waits for the latest saved selection. Rust accepts only the frozen completion-sound enum from the live synthetic main window. AppKit replaces or stops the current sound on the main thread. Playback errors leave the committed preference visible. |
| Registered test project Settings | The optional launcher-owned project appears in Settings → Projects. Rust and Node validate the current registration. Shared and local Settings are scoped to that registration, changes serialize against removal, and a fresh registration starts from defaults. |
| Keep on archive | Settings → Git controls the existing deletion preference. Both archive routes require a current confirmation lease. Keep preserves checkout identity and dirty changes, revokes terminal access, and permits verified in-place restore through **Archived workspaces** in the seeded project's sidebar. |
| Verification tools | The native debug-bundle runner uses the real renderer for sound, archive, and restore, then uses a separate registration fixture with the fixed picker substitute. The runner also covers interrupted disposal at a committed retained archive. |

If the terminal exit cannot be verified, archive keeps the row and files intact and leaves PTY
access fenced until recovery. A successful drain followed by cancellation or a failed archive
commit restores the active workspace's eligibility. Retained rows remain fenced between archive
and restore. Invalid retained checkout identity fails closed in recovery and restore.

## Verification

| Check | Result |
| --- | --- |
| Independent deterministic acceptance | 332 passing tests across 11 files. Coverage includes authenticated Settings isolation, stale confirmation rejection, retained file identity, archived terminal denial, and legacy journal rejection. |
| Independent code review | Passed on recheck after moving archived rows inside the project disclosure, adding in-app lifecycle errors, fixing the smoke script lint, and testing native playback replacement and stop with a deterministic adapter. |
| Independent native evidence check | Verified all three native result records and their launcher assertions, all six regression markers, and the protected file checks. The main session separately observed the AppKit picker and checked disposal. |
| Focused renderer disclosure and error test | Passed with the new test for project collapse, restore confirmation cancellation, and in-app restore conflict. |
| Fast repository gates | Format, lint, typecheck, and dispatch isolation passed in the independent review or verifier run. |
| Full repository gate | Passed on rerun with 3,009 tests across 263 files, the Electron build, dispatch isolation, and dependency verification. The initial run exposed an unchanged timer-sensitive scheduled-task FIFO test and the new restore test's immediate retry. The restore test now waits for cancellation to settle. The repository dependency audit remains advisory. |
| Tauri typecheck and Rust gates | Tauri TypeScript checks, Rust formatting, Clippy with warnings denied, and all 44 Rust tests passed. |
| Existing macOS smoke tests | Settings, workspace lifecycle, registration, renderer and terminal, imported profile, and imported repository smoke commands all passed. Both imported modes are covered using disposable data. |
| Frozen boundaries | The shared contracts, Electron main and preload, packaging, database schema and migrations, and Tauri capability and permission files match entry HEAD `af35da7ce309b90cf3a092aad5413fe372baca92`. Production root `src-tauri` is absent. |

## Native evidence

The packaged arm64 run passed the sound and retention scenario. AppKit accepted the selected
preview and released it after `None`. The renderer showed the dirty-worktree deletion warning,
cancelled deletion, confirmed Keep, and restored the retained workspace through the sidebar. The
launcher compared tracked and untracked bytes and the checkout device/inode at both archive and
restart checkpoints and after restore. The archived workspace denied terminal access on both
sidecar generations, and the restored workspace reopened its terminal. The source profile digest
was unchanged, owned processes exited, and the disposable fixture was removed.

The second packaged run used the fixed picker substitute to exercise registration. The renderer
saved distinct values in the seeded and registered project scopes. Both values survived reload and
sidecar restart. Removing and registering the fixture again created a fresh scope with defaults.
The fixture repository and source profile digests were unchanged, and the launcher removed the
fixture. The driver explicitly selects each project before editing or verifying it, since the
sidebar may list the newer registration first.

The third packaged run sent `SIGTERM` to its own launcher at the retained archive checkpoint.
The source profile and checkout proof matched, owned processes exited, and the launcher removed
the entire retained fixture.

The separate current-build AppKit picker check used the actual macOS Open sheet. Cancelling left
only the seeded project listed. Selecting the launcher-owned checkout made the registered project
and its Settings visible. The app exited and the launcher deleted the fixture. No human audible
check was recorded.

## Orchestration and human review

Parallel subagents implemented the Settings and retained-worktree services and authored the
deterministic regressions. Separate agents reviewed the changes and ran deterministic acceptance.
The main session integrated the renderer, native broker and AppKit preview, smoke driver, and docs.

Named human review of the Tauri 16 audio, Settings, and retained-worktree authority boundary is
pending. The implementation and automated review do not change the production decision.
