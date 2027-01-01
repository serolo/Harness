# Phase 4p implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4o](rust-sidecar-phase-4o-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#mixed-cycles-and-independent-branch-renames)

## Outcome

The isolated Rust observer accepts closed branch rotations alongside
independent renames, including a rename back to the original name.
Commits and switches may cross between histories. All evidence must
validate before the observer accepts any change.

Two valid cases failed before integration. After the change, a replacement
worker restored the project on published/topic and retained the distinct
commit and file contents on gamma. In a separate repository an inactive
swap, move and round trip left HEAD unchanged but invalidated the archive
preview. A fresh preview allowed archiving.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename.rs | Separate moves that reuse occupied names from independent moves. Check unique endpoints, reject open chains and verify vacancies in both refs and reflogs. |
| profile/history/rename/replay.rs | Give each name one owner across cycles and independent branches. Include temporary names when checking case and parent/child conflicts. Follow the owner through HEAD and check that all histories finish. |
| tests/primary/commits/renames.rs and renames/mixed.rs | Add five Git tests for restart, stale previews, forged logs, open chains and temporary-name collisions. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node shell still reports a conflict, leaves the row archived and emits no workspace event on restart. |

The spike working agreement and runtime parity guide describe mixed
observations. The change adds no Git execution, renderer capability,
IPC route, permission, database migration or journal format.

## Verification

Parallel subagents handled partitioning, initial tests, security review
and independent checks because the team tool was unavailable. Test
filters overlap, so each row reports its own counts.

| Check | Result |
| --- | --- |
| Audit4p Git and filesystem security review | Passed with no blocking findings. |
| Verify4p independent checks | 89 primary and 38 workspace tests passed. |
| Focused Git tests | 46 rename tests passed including all five mixed cases. |
| Compatibility | 117 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 163 reference tests passed including 43 project-folder tests. Combined diff and runtime transport passed 203 tests. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 487 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

An open chain that moves one branch into another branch's former name
still fails validation. Shared temporary names remain ambiguous even
when the owner completed one move before starting another. The existing
repository and log limits still apply.

Phase 4 remains open and the daily runtime still uses Node. The historical
ci/harness-gates.sh script is absent. Private walkthroughs, a fresh-copy
full rerun and human security approval remain outstanding before activation.

To roll back, restore the Phase 4o grouping and replay logic, remove the
mixed tests and revert the corresponding documentation and Node reference
test. No persistent data conversion is needed.
