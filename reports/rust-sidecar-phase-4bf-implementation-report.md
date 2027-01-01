# Phase 4bf implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4be](rust-sidecar-phase-4be-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#interleaved-commits-across-multiple-parents-per-cycle)

## Outcome

Rust now handles interleaved commits on multiple parents in each
linked creation cycle. Restart previously failed when a child inherited
east's original commit and was checked out under a private temporary
name after north advanced. A child from north's new commit already
worked. Both cases now restore twelve children at their expected commits.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/checkout.rs | Include eligible children of each permanent parent's initial tip when selecting a replay search. Match the source name and commit together. Ordinary replay still validates each creation, checkout and move in order. |
| tests/primary/commits/renames/multiple_cycles/interleaved.rs | Advance north and east across four cycles in different orders. Visit a child before and after east advances. Confirm restored commit IDs and README contents. Reject a forged source claiming north supplied east's later commit during observation and restart. |
| tests/primary/commits/renames/multiple_shared.rs | Rotate through three parents in each cycle before returning to the first. Verify that the previous archive preview expires and all sixteen stationary children survive reopening. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Alternate north and east over 3, 2, 3 and 2 commits per cycle. Verify the Node reference preserves the archived workspace and checkout on restart conflict. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 204 tests passed across nine files including 84 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 65 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 359 primary tests including 305 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 387 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 757 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

The first Node reference run overlapped with Rust suites. One registration
test exceeded its five-second timeout. The complete suite passed in
isolation with the same limit. Registration took 1.04 seconds and the
new project-folder case took 1.89 seconds.

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4be version of checkout.rs
and revert the corresponding tests and documentation. No data conversion is needed.
