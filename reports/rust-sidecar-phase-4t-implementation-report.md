# Phase 4t implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4s](rust-sidecar-phase-4s-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#renames-alongside-merged-deletions)

## Outcome

The Rust prototype can observe a branch rename and the deletion of a
different merged branch between reads. Only the deleted branch must be
merged into the final checkout. A renamed branch can retain divergent work.

Two valid fixtures failed before integration. After the change a replacement
worker restored the project on published after the owner left old/topic,
renamed draft, committed and deleted old/topic. An inactive swap with two
nested deletions invalidated an archive preview even though HEAD had no
new records. A new preview allowed archiving.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history.rs | Share the deletion checks across ordinary and rename observations. Verify paired ref and log loss, surviving directory identities, protected branches and ancestry. |
| profile/history/rename/replay.rs | Check visits to a deleted branch against its previously verified tip. Exclude only proven rename sources from deletion checks and bind the final tip to the observed ref. |
| profile/history/rename.rs and profile/primary_delta.rs | Admit verified removals and pruned directories. Require the exact empty packed-refs header for deletions and preserve config checks. |
| tests/primary/commits/renames.rs and renames/deletion.rs | Add five tests for restart, stale previews, divergent surviving work, protected branches and invalid evidence. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node shell still reports a conflict, preserves the archived registration and emits no events. |

The spike working agreement and runtime parity guide document the behavior.
Only the fixture owner performs Git mutations. The observer adds no Git
execution, renderer capability, IPC route, permission or migration.

## Verification

Parallel subagents handled the shared deletion logic, initial tests, review
and independent verification because the team tool was unavailable. Counts
are per run and overlap.

| Check | Result |
| --- | --- |
| Audit4t Git and filesystem security review | Passed with no blocking findings. |
| Verify4t independent checks | 110 primary and 38 workspace tests passed. |
| Focused Git tests | All 67 rename tests passed including the five mixed deletion cases. |
| Compatibility | 138 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 167 reference tests passed including 47 project-folder tests. Combined diff and runtime transport passed 203 tests. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 508 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

A deleted branch must have a previously verified tip. Without the branch
log the observer cannot verify new commits on that branch. Phase 4 remains
open and the daily runtime still uses Node. The historical ci/harness-gates.sh
script is absent. Private walkthroughs, a fresh-copy full rerun and human
security approval remain outstanding before activation.

To roll back, restore Phase 4s history, rename replay and primary metadata
checks and revert the corresponding tests and documentation. No persistent
data conversion is needed.
