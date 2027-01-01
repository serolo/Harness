# Phase 4v implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4u](rust-sidecar-phase-4u-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#branches-created-and-renamed-between-reads)

## Outcome

The isolated Rust observer now follows branches created and renamed before
the next read. The restart fixture creates draft, commits, renames it to
review, commits again, renames it to release/topic and commits once more.
The replacement worker restores on release/topic with the verified final
commit and file contents. A separate fixture verifies that an inactive
creation and rename alongside another rename and a merged deletion
invalidate the old archive preview.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename.rs and rename/moves.rs | Recognize fresh logs with a single creation record. Recover the original name from the first rename and check each commit, move and final ref. |
| profile/history.rs and history/rename/replay.rs | Reuse existing branch ownership and HEAD checks. Validate the origin before first checkout or after replay for inactive branches. Keep unverified creations from supplying one another's origins. |
| tests/primary/commits/renames.rs and renames/new_branch.rs | Add eight Git tests covering restart, round trips, mixed changes, source chronology, circular origins, name conflicts and tampered evidence. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node shell reports a conflict and preserves the archived row without emitting workspace events. |

The spike working agreement and runtime parity guide document the checks.
Only the fixture owner runs new Git operations. There are no changes to
renderer permissions, IPC, schema, journals or the daily runtime.

## Verification

Parallel subagents handled log parsing, initial fixtures, review and
independent verification because the team tool was unavailable. Both valid
initial fixtures failed before integration. Review identified another failure
when an attached new branch was renamed after switching away and then
used as an inactive creation source. The fix records its named tips after
validating the origin. The regression passed. Counts below overlap.

| Check | Result |
| --- | --- |
| Audit4v Git, filesystem and storage review | Passed on re-review after the inactive source fix. |
| Verify4v independent checks | 126 primary and 38 workspace tests passed. |
| Focused Git tests | All 83 rename tests passed including eight new cases. |
| Compatibility | 154 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 169 reference tests passed including 49 project-folder tests. Combined diff and runtime transport passed 203 tests. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 524 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

These new histories require fresh names and a surviving creation log.
Two unobserved creations cannot establish each other's origins. The daily
application uses Node and Phase 4 remains open. The historical migration
suite is absent in this checkout. A fresh-copy full rerun, private
walkthroughs and human security approval remain outstanding before activation.

To roll back, restore Phase 4u history validation and rename replay and
revert the corresponding tests and documentation. No data conversion is
needed.
