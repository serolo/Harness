# Phase 4ad implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ac](rust-sidecar-phase-4ac-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#renamed-branches-between-swaps)

## Outcome

Rust now follows one or more newly created and renamed branches connecting
two swaps between observations. In the restart case, the first swap supplies
a branch called `bridge`. Git renames it to `relay`, then creates `child`
from that name. A commit made on `child` survives the second swap and the
worker restores the archived project on `second` with the expected file
contents and branch tips.

Before this change the worker rejected both the restart and a sequence
with no checkouts. The latter now expires the old preview and accepts a
fresh archive request.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs and new moves/group.rs | Track exact names and commits in both directions. Include a newly renamed branch in shared replay only if a swap supplies it and a swap depends on it. Check name and path collisions before merging histories. |
| profile/history/rename/replay.rs | Replay each selected log once with the swaps it connects. |
| tests/primary/commits/renames.rs and new renames/bridged_swaps.rs | Cover inactive moves, restart, two successive renamed branches, forged cycles, case aliases, premature checkout and conflicting temporary paths. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Exercise both direct and indirect sources. Node still reports a restart conflict, leaves the registration archived and emits no workspace events. |

The spike working agreement and runtime parity guide describe the checks.
Only synthetic tests run additional Git commands. There are no changes to
native permissions, transport, journals, schema or daily runtime ownership.

## Verification

Parallel subagents handled production changes, initial test design, review
and verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | Six tests passed. The two original recovery cases failed before the fix. |
| Node reference | 177 tests passed across nine files including 57 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent Git, filesystem and storage review | Passed. Exact source matching, path checks and checkout ordering remain in force. |
| Independent locked Cargo runs | 196 primary tests including 145 rename cases, plus 38 workspace tests, passed. |
| Compatibility | 224 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and offline SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 594 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and exited with status 0. |

## Limits and rollback

This change covers connecting branches with distinct names along their
rename path. A branch that returns to an earlier name still uses independent
replay. Phase 4 remains open and the daily shell uses Node. The checks reused
installed Node 22 dependencies. The historical gate script is absent here.
The original migration suite, a clean installation run, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4ac versions of moves.rs and replay.rs,
remove moves/group.rs and the bridged_swaps test module and declaration,
then revert the Node fixture and documentation changes. No data conversion
is needed.
