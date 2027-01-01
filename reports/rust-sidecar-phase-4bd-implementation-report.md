# Phase 4bd implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4bc](rust-sidecar-phase-4bc-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#mixed-commit-counts-across-linked-creation-cycles)

## Outcome

Rust can now replay linked cycles that advance by different amounts
between observations. Visiting an unchanged parent and returning to
main before any commits previously caused a conflict with stationary
children and a restart failure with renamed children. The same histories
passed when the visit was omitted. Both variants now pass.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/checkout.rs | Allow an initial visit at the parent’s original tip. Select the bounded parent search only when the remaining records are compatible with permanent owners and at least one linked parent advances. Ordinary replay still verifies each record in order. |
| tests/primary/commits/renames/multiple_cycles/generations.rs | Exercise 2, 4, 1 and 3 commits with an optional fifth unchanged cycle. Verify restored tips and contents. Reject a checkout naming a child from another cycle while retaining the original hashes. |
| tests/primary/commits/renames/multiple_shared.rs | Visit an unchanged parent before four other cycles advance by 3, 2, 1 and 4 commits. Check stationary children after reopening. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Check that the Node reference preserves the archive and checkout on restart conflict with mixed counts. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 202 tests passed across nine files including 82 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 57 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 351 primary tests including 297 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 379 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 749 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

Two reference runs overlapped with other suites and hit the five-second
timeout on registration and then on the mixed-count case. The complete
reference suite passed in isolation with the same timeout. The mixed
case took 3.45 seconds.

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4bc versions of the listed checkout module
and revert the corresponding tests and documentation. No data conversion is needed.
