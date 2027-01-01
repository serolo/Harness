# Phase 4bg implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4bf](rust-sidecar-phase-4bf-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#multiple-interleaved-commits-per-parent)

## Outcome

Rust now replays repeated commits on two parents per cycle when the
first checkout visits a child under a private temporary name. In four
linked cycles with sixteen commits, this visit previously caused restart
to fail. The same history without the initial visit succeeded. Both
histories now restore all seventeen children at their expected commits.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/checkout.rs and shared.rs | Match a first child checkout against eligible names inherited from initial parent tips before scanning later commits. After proving the parents, use the existing bounded search to reach the requested name. Ordinary replay checks the actual owner and commit. |
| tests/primary/commits/renames/multiple_cycles/interleaved.rs and new interleaved/repeated.rs | Alternate north and east twice each across four cycles in changing order. Verify the initial child and both generations by commit ID and README after restore. Reject substituting a later child of the same parent during observation and restart. |
| tests/primary/commits/renames/multiple_shared.rs | Verify stationary children over two commits per parent across four cycles and three commits per parent across three cycles. Confirm the old archive preview expires. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Visit each parent's first child after the second commit. Verify the Node reference preserves the archive and checkout on restart conflict. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 205 tests passed across nine files including 85 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 70 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 364 primary tests including 310 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 392 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 762 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4bf versions of checkout.rs and shared.rs
and revert the corresponding tests and documentation. No data conversion is needed.
