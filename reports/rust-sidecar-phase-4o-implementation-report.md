# Phase 4o implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4n](rust-sidecar-phase-4n-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#independent-branch-rename-cycles)

## Outcome

The isolated Rust observer can follow several independent branch rotations
between reads. Each rotation has its own temporary name. Moves, commits
and checkouts can interleave. The observer rejects the entire update if
any cycle lacks evidence.

The daily shell still uses Node. Its project-folder test records the
existing restart conflict after two interleaved swaps. The registration
stays archived and no workspace event fires.

## Implementation and acceptance

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Verified behavior |
| --- | --- |
| profile/history/rename.rs and rename/moves.rs | Follow each vacancy from a temporary move until it closes. Every moved log must belong to exactly one cycle. Reject shared, case-equivalent and parent/child names across cycles. |
| profile/history/rename/replay.rs | Track feasible positions separately per cycle. Check the outgoing and incoming branches against HEAD at each switch and require every cycle to finish. |
| tests/primary/commits/renames.rs and renames/disjoint.rs | Restore on the last checkout after a three-way rotation interleaved with a swap and four commits. Retire a preview after three inactive swaps at equal tips. Reject forged evidence on read and restart. |
| tests/primary/commits/renames/cycles.rs | Clarify that the older negative fixture reuses a temporary name. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify the daily shell's conflict and archived row. |

The spike working agreement and runtime parity guide document the new
rule and focused checks. No new Git commands run in the observer.
No renderer, IPC, permission, database or journal changes were needed.

## Verification

Parallel subagents handled parsing, test authoring, review and independent
verification because the team tool was unavailable. The first focused run
already included the implementation. No failing baseline was recorded.

| Check | Result |
| --- | --- |
| Audit4o Git and filesystem security review | Passed with no blocking findings. |
| Verify4o independent checks | 84 primary and 38 workspace tests passed. |
| Focused Git tests | 41 rename tests passed including all four disjoint-cycle tests. |
| Compatibility | 112 storage and 15 reads tests passed including Node comparisons. The route ledger and offline capture matched. |
| TypeScript | 162 reference tests passed including 42 project-folder tests. Combined diff and runtime transport passed 203 tests. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 482 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and both exited with status 0. |

The filters overlap. Counts are per run.

## Limits and rollback

All moved names in an occupied-name exchange must form closed cycles.
Mixing a cycle with a separate move to a new name remains unsupported.
Existing repository and log bounds apply. Phase 4 remains open.
The historical ci/harness-gates.sh script is absent. Private walkthroughs,
a fresh-copy full rerun and human security approval remain outstanding
before activation.

To roll back, restore the Phase 4n single-cycle parser and replay, remove
the disjoint-cycle tests and revert the accompanying documentation and
Node test. No persistent data conversion is needed.
