# Phase 4ao implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4an](rust-sidecar-phase-4an-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#renaming-a-recreated-branch)

## Outcome

Rust follows a branch deleted, recreated and renamed between observations.
The original ref and reflog must disappear. The final ref and log must
have new identities and the log must show the replacement's creation
and subsequent moves. The original commit must remain merged.

The baseline rejected an inactive move and failed to recover after commits
on both sides of a rename. The new fixtures verify that the stale archive
preview expires, restart restores the final checkout and a child retains
the earlier commit. They also exercise recreation from an earlier child,
a return to the original name and a swap.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history.rs and history/recreation.rs | Check original and final file identities across paths. Preserve deletion checks when the original name is filled again. |
| profile/history/rename.rs, rename/moves.rs and moves/group.rs | Identify a recreation by its creation record and first rename. Replay the prior owner and replacement together. |
| profile/history/rename/replay.rs and replay/sources.rs | Keep the replacement's initial name and tip available for source checks in the correct order. |
| profile/history/rename/exchange.rs and exchange/shared.rs | Track recreation separately for each feasible order of moves. Require an attached original to switch away before the replacement can supply a tip. |
| tests/primary/commits/renames.rs and renames/recreated_moves.rs | Exercise valid moves, restart, checkout order, invalid sources, missing departure and unmerged loss. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node shell keeps the archive and checkout intact on restart conflict without publishing events. |

The spike working agreement and runtime parity guide document reproduction.
Only disposable tests run extra Git commands. Native permissions, launch,
transport, schema, journals and pinned fixtures are unchanged.

## Verification

Initial review found an ordering error. Following a replacement's source
too early allowed its new tip to supply the checkout that freed the old
name. The first fix missed a child that later moved into that name. Both
cases reproduced in regression tests. Replay now checks availability for
each candidate order and retains the starting tip after a verified move.

Parallel subagents handled production changes, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 39 recreation, new branch and temporary name tests passed. |
| Node reference | 188 tests passed across nine files including 68 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent review | The revised Git, filesystem and storage changes passed with no remaining blockers. |
| Independent locked Cargo runs | 269 primary tests including 215 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 297 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 667 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

The observer needs the replacement's surviving creation and rename log.
Shared replay counts the added recreation positions toward its existing
limit of 1,048,576 stored offsets per expansion.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. The historical gate script is absent here. The
original migration suite, fresh installation, private walkthroughs and
human security review remain pending before activation.

To roll back, restore the Phase 4an versions of the listed history and
rename modules and revert the corresponding tests and documentation.
No data conversion is needed.
