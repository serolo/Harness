# Phase 4be implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4bd](rust-sidecar-phase-4bd-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#interleaved-commits-across-linked-creation-cycles)

## Outcome

Rust now handles commits that alternate between linked creation cycles
while a child is checked out under a private temporary name. Previously,
a checkout of red-holding between the first blue and green commits
failed at restart. Visiting red-child before its rename succeeded.
Both histories now restore all eight children at their expected commits.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/checkout.rs | When choosing a replay search, associate each eligible child's original and private intermediate names with the exact parent and source commit. Ordinary replay still verifies each move in order. |
| tests/primary/commits/renames/multiple_cycles.rs and new multiple_cycles/interleaved.rs | Advance four parents in order A B C D B A D C. Check both generations by commit and README after restore. Substituting another cycle's holding name while preserving hashes fails during observation and restart. |
| tests/primary/commits/renames/multiple_shared.rs | Alternate between different parents over three rounds. Verify that returning to main invalidates the old archive preview and all twelve stationary children survive reopening. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Run interleaved rounds with 2, 3, 1 and 2 commits. Check that the Node reference preserves the archive and checkout on restart conflict. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 203 tests passed across nine files including 83 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 61 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 355 primary tests including 301 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 383 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 753 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4bd version of checkout.rs
and revert the corresponding tests and documentation. No data conversion is needed.
