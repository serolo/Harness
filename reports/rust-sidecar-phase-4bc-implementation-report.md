# Phase 4bc implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4bb](rust-sidecar-phase-4bb-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#three-or-more-commits-per-linked-creation-cycle)

## Outcome

Rust now handles an early child checked out at its original name
before it moves through a private holding name and is renamed again.
In four linked cycles with three new commits each, this valid history
previously failed at restart. Four commits per cycle also work when
the first two children are checked out only after the fourth commit.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/shared.rs and checkout.rs | Track the first rename that can wait for each branch. Keep an eligible child at its original name during parent validation when the intermediate names are private, no creation needs their tips and other users of the starting name can wait. Replay still checks the exact source commit and all moves. |
| tests/primary/commits/renames/multiple_cycles.rs and new multiple_cycles/generations.rs | Test four and five groups with successive commits on one parent or commits on three parents. Verify restore, tip identities and file contents. Reject a checkout that substitutes a different child of the same parent. |
| tests/primary/commits/renames/multiple_shared.rs | Verify stationary children created after each of three or four commits and checked again after restart. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify the Node reference keeps the archive and checkout on restart conflict after three commits in each of four linked groups. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 201 tests passed across nine files including 81 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 52 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 346 primary tests including 292 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 374 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 744 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4bb versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
