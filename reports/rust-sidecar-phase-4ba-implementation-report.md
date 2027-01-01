# Phase 4ba implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4az](rust-sidecar-phase-4az-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#one-commit-per-linked-creation-cycle)

## Outcome

Rust can verify four or more linked creation cycles with one new
commit per cycle between observations. Previously, four groups
triggered a conflict even after returning to an unchanged `main`.
Restart also failed after a checkout in four groups or two checkouts
in five groups.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange.rs, exchange/shared.rs and new exchange/checkout.rs | Prove the permanent parents together before replaying their commits. Keep final renames pending when they depend on a later tip. Verify each checkout, creation and move against its own log. |
| profile/history/rename/exchange/intermediate.rs | Skip redundant exploration when every remaining order has already proved the dependent creation. |
| tests/primary/commits/renames/multiple_cycles.rs | Exercise preview expiry, restore after one or two checkouts, inherited file contents, a forged sibling and a child claiming another group's commit. |
| tests/primary/commits/renames/multiple_shared.rs | Check four and six cycles with stationary children, including a return to a parent at its new commit. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify that the Node reference preserves the archive and checkout after a restart conflict with four linked cycles and one commit each. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 199 tests passed across nine files including 79 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 38 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 332 primary tests including 278 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 360 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 730 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4az versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
