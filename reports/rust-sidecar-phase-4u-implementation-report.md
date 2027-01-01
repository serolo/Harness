# Phase 4u implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4t](rust-sidecar-phase-4t-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#branch-creation-alongside-renames-and-deletions)

## Outcome

The isolated Rust observer accepts new local branches alongside renames,
swaps and merged deletions between reads. The restart test restores the
project on next/topic after the owner renames draft to published, commits,
creates next/topic, deletes done and commits again. Both surviving branches
retain their own tips and files. An inactive swap with two new branches
and a deletion invalidates an archive preview even with unchanged HEAD.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history.rs | Share the creation scan and HEAD tracking. Require a creation record supported by a sealed tip, an attached tip or a verified rename under the specified name. Only an attached tip can prove a source named HEAD. |
| profile/history/rename/replay.rs | Verify inactive moves as needed on first checkout. Retain earlier named tips for branches created before a later switch. Validate never-checked-out branches only after replay completes. |
| profile/history/rename/exchange.rs | Check each possible swap or chain history separately. Allow a consumed move to establish an earlier named source without making the old name available for checkout. |
| profile/history/rename.rs | Admit new refs, logs and directories only after history validation. Preserve mode and surviving directory checks. |
| tests/primary/commits/renames.rs and renames/creation.rs | Add eight Git tests for restart, previews, source names and chronology, including malformed and circular evidence. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node shell still reports a conflict, preserves its archived row and emits no workspace events. |

The spike working agreement and parity guide document the behavior.
Only the fixture owner performs Git mutations. No new renderer capability,
IPC route, permission, schema or journal format was introduced.

## Verification

Parallel subagents handled shared creation checks, initial fixtures, review
and independent verification because the team tool was unavailable.
The valid restart and inactive swap cases failed before integration.
Review identified an additional failing case when a temporary source
disappeared before an intervening switch and commit. Replay now retains
the original source tip in both independent and swap histories. The
reverse test rejects a later attached rename as proof of an earlier
checkout. Counts below overlap.

| Check | Result |
| --- | --- |
| Audit4u Git and filesystem security review | Passed on re-review after the chronology fix. |
| Verify4u independent checks | 118 primary and 38 workspace tests passed. |
| Focused Git tests | All 75 rename tests passed including eight mixed creation cases. |
| Compatibility | 146 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 168 reference tests passed including 48 project-folder tests. Combined diff and runtime transport passed 203 tests. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 516 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

Two unobserved new refs cannot establish one another's provenance. Renames
and deletions still require prior evidence for their original branches.
The daily application uses Node and Phase 4 remains open. The historical
ci/harness-gates.sh script is absent. Private walkthroughs, a fresh-copy
full rerun and human security approval remain outstanding before activation.

To roll back, restore Phase 4t history, rename validation and replay, then
revert the corresponding tests and documentation. No persistent data
conversion is required.
