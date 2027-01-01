# Phase 4bb implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ba](rust-sidecar-phase-4ba-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#two-commits-per-linked-creation-cycle)

## Outcome

Rust can verify a child created between two parent commits, checked
out under its original name and later renamed while another branch
takes its old name. The child keeps the first commit even when checkout
occurs after the second. Restart restores the correct checkout and
both generations of file contents.

Four linked groups previously exhausted the replay budget at the first
parent checkout. The search could recognize the child's final name,
but it missed a valid checkout before the rename. Histories with two
different parents advancing already worked.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/checkout.rs and shared.rs | Recognize a pending child's original name and exact parent commit when selecting a search order. Keep ordinary replay responsible for verifying each creation, switch, commit and rename. |
| tests/primary/commits/renames/multiple_cycles.rs | Exercise four and five groups, checkouts before and after the second commit, restored contents and rejection of forged checkout and creation records. |
| tests/primary/commits/renames/multiple_shared.rs | Check six groups with an early and late child each, both keeping their names. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify that the daily Node reference preserves the archived registration and checkout on restart conflict. |

The initial six-group fixture included extra siblings and reached 293
primary entries. The profile rejected it before replay. The focused
fixture keeps the two children per cycle that distinguish the commits.
The 256-entry primary cap is unchanged.

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 200 tests passed across nine files including 80 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 46 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 340 primary tests including 286 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 368 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 738 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4ba versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
