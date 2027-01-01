# Phase 4q implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4p](rust-sidecar-phase-4p-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#open-branch-rename-chains)

## Outcome

The isolated Rust observer now follows a sequence of branches moving into
successively vacated names. In the restart test, alpha became new/topic,
beta became alpha and gamma became beta. Before integration the replacement
worker failed to open the project. After integration it restored the project
on beta and the test verified all three commit IDs and file contents.

An inactive pair of chains interleaved with an independent rename left
HEAD unchanged and invalidated the archive preview. A fresh preview allowed
archiving. The daily Node shell still reports a conflict and preserves the
archived registration without emitting events.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename.rs | Group moves sharing either endpoint before validating independent moves. |
| profile/history/rename/moves.rs | Follow each vacancy through the verified logs. Require a fresh first destination and an empty final source in both refs and reflogs for open chains. |
| profile/history/rename/exchange.rs and rename/replay.rs | Generalize cycle.rs to track the rename order for chains and cycles. Include the fresh destination in checkout ownership even if no later commit names it. |
| tests/primary/commits/renames.rs and renames/{chains,cycles,mixed}.rs | Cover restart, stale previews, mixed swaps, indirect moves, forged logs, missing HEAD records, forced overwrites and recreated sources. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Record the daily shell's restart behavior after three successive renames. |

The spike working agreement and parity guide describe the new checks.
The observer adds no Git execution, renderer capability, IPC route,
permission, database migration or journal format.

## Verification

Parallel subagents handled parsing, test authoring, review and independent
verification because the team tool was unavailable. The filters overlap.

| Check | Result |
| --- | --- |
| Audit4q Git and filesystem security review | Passed with no blocking findings. |
| Verify4q independent checks | 94 primary and 38 workspace tests passed. |
| Focused Git tests | All 51 rename tests passed. |
| Compatibility | 122 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 164 reference tests passed including 44 project-folder tests. Combined diff and runtime transport passed 203 tests. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 492 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

Each participating branch can move once in an open chain. Extra moves
through intermediate names within that chain remain unsupported.
Independent renames and closed cycles retain their previous rules.
The daily runtime still uses Node and Phase 4 remains open. The historical
ci/harness-gates.sh script is absent. Private walkthroughs, a fresh-copy
full rerun and human security approval remain outstanding before activation.

To roll back, restore Phase 4p grouping, cycle.rs, parsing and replay,
remove exchange.rs and revert the corresponding tests and documentation.
No persistent data conversion is needed.
