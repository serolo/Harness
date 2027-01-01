# Phase 4aa implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4z](rust-sidecar-phase-4z-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#new-swap-participants-as-branch-sources)

## Outcome

A newly created branch in a swap can supply a temporary or final name to
an independent child before anyone checks out the parent. The restart
fixture creates a child from holding, completes the swap and commits on the
child. The replacement Rust worker restores the child with the expected
file and verifies the child and both parent histories. Inactive children
invalidate stale archive previews even when HEAD stays unchanged.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange.rs | Verify the source in each possible sequence of moves. Check the incoming branch and owners that had to move away. Return new branch logs for inactive lookups only after the exchange finishes. |
| profile/history/rename/replay.rs and replay/sources.rs | Find the exchange before consuming pending child records. Follow required independent renames without letting circular dependencies establish a source. |
| tests/primary/commits/renames.rs and new renames/swap_sources.rs | Exercise restart, inactive and renamed children, distinct tips, two new participants, temporary names, round trips and invalid evidence. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify that the daily Node shell reports a restart conflict, preserves the archived registration and emits no workspace events. |

The spike working agreement and runtime parity guide describe these checks.
New Git commands run only in disposable fixtures. This slice leaves the
daily runtime, permissions, schema, journals and transport unchanged.

## Verification

Parallel subagents handled exchange validation, initial tests, review
and independent verification because the team tool was unavailable.
Three valid histories failed before implementation. Review identified
two additional cases where the source changed names and returned before
checkout. One involved an intermediate branch and the other involved
the branch vacating the destination. Both failed before the fix.
Counts overlap.

| Check | Result |
| --- | --- |
| Focused tests | All 11 new Rust tests passed. |
| Independent Git, filesystem and storage review | Passed on re-review. |
| Node reference | 174 tests passed across nine files including 54 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 175 primary tests including 124 rename cases, plus 38 workspace tests, passed. |
| Compatibility | 203 storage and 15 reads tests passed with Node comparisons enabled. The route inventory and offline SQLite capture matched. All 203 combined diff and runtime transport tests passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 573 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev each reached renderer bootstrap and exited with status 0. |

## Limits and rollback

This slice covers independent children. It does not generalize temporary
name dependencies between two separate swaps. The daily shell continues
to use Node and Phase 4 remains open. The checks used installed Node 22
dependencies. The historical gate script is absent here. A full fresh-copy
run, private walkthroughs and human security review remain outstanding
before activation.

To roll back, restore Phase 4z exchange and source replay, remove the new
test module and revert the matching Node reference test and documentation
changes. No data conversion is required.
