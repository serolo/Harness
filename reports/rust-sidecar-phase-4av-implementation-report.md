# Phase 4av implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4au](rust-sidecar-phase-4au-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#circular-creation-across-three-or-more-shared-intermediates)

## Outcome

Rust can verify circular creation records involving three or more shared
intermediate branches across rename chains and swaps, including cases
where the children keep their names.

The baseline already handled cycles reached through a renamed child.
It rejected a valid observation when two swaps used `north` and `east`
temporarily and an open chain supplied `west`. The permanent `north`
started from the temporary `west`, then `east` from `north` and the
permanent `west` from `east`. None of the six children moved, so the
previous traversal missed the evidence for that first creation.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves/group.rs | Index every creation at a borrowed name once and connect the branches that supplied and used it. |
| profile/history/rename/exchange/intermediate.rs | Validate each permanent owner in the group even when no child moved. Keep the creation order and exact commit checks. |
| tests/primary/commits/renames.rs and new renames/shared_cycles.rs | Cover three distinct commits after restart, four-name cycles in both lexical orders, stale previews and a forged source. |
| tests/primary/commits/renames/multiple_shared.rs | Exercise direct and retained sources, wrong commits and expired visits with and without a final checkout. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node restart conflict preserves the archive and checkout without publishing events. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 195 tests passed across nine files including 75 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | Three- and four-name cycles passed, including eight variants where the children keep their names. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 306 primary tests including 252 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 334 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 704 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4au versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
