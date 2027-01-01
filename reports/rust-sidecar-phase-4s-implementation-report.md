# Phase 4s implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4r](rust-sidecar-phase-4r-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#multiple-intermediate-names-in-closed-cycles)

## Outcome

The isolated Rust observer now accepts closed branch rotations in which
several branches move through temporary names at the same time. Each
branch can pass through multiple fresh names. Each cycle must independently
show how at least one name became vacant.

The restart fixture failed before integration. After the change, the worker
restored the project on alpha after three branches moved through five
temporary names. The test checked the commit and file contents on each
final branch. A separate inactive swap expired an archive preview even
when HEAD and the commit IDs stayed unchanged.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs | After taking open chains, follow each remaining cycle once from any endpoint. Require a closed walk and at least one participating log with multiple moves. The existing replay checks each move and commit. |
| tests/primary/commits/renames.rs and renames/indirect_cycles.rs | Cover interleaved commits and checkouts, restart, stale previews, missing and forged HEAD records, and conflicting temporary names. |
| tests/primary/commits/renames/disjoint.rs | Verify that a valid cycle with several intermediate names cannot hide a second cycle lacking evidence of a vacancy. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm that the daily Node shell reports a conflict, preserves the archived row and emits no workspace events. |

The spike working agreement and parity guide describe the new rule.
No Git execution, renderer capability, IPC route, permission, schema
or journal format changed.

## Verification

Parallel subagents handled parsing, initial test authoring, review and
independent verification because the team tool was unavailable. Counts
are per run and overlap.

| Check | Result |
| --- | --- |
| Audit4s Git and filesystem security review | Passed with no blocking findings. |
| Verify4s independent checks | 105 primary and 38 workspace tests passed. |
| Focused Git tests | All 62 rename tests passed. |
| Compatibility | 133 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 166 reference tests passed including 46 project-folder tests. Combined diff and runtime transport passed 203 tests. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 503 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

Temporary names must stay unique across all participating histories.
Case and parent/child conflicts remain unsupported. Existing repository
and log limits apply. The daily runtime still uses Node. Phase 4 remains
open. The historical ci/harness-gates.sh script is absent. Private
walkthroughs, a fresh-copy full rerun and human security approval remain
outstanding before activation.

To roll back, restore Phase 4r cycle detection in moves.rs and revert
the related fixtures and documentation. No data conversion is needed.
