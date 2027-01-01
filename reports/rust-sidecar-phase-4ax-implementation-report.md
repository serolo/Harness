# Phase 4ax implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4aw](rust-sidecar-phase-4aw-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#multiple-circular-creation-dependencies)

## Outcome

The Phase 4aw restart failure is fixed. Three groups can reuse the
same temporary branch name and each advance only its permanent
`north` before observation. Rust restores the archive on `blue-old`
and verifies the commits inherited by each group's children.

Before the fix the new test failed at the second bootstrap. Replay
exceeded 31,775 positions while resolving `blue-north`. In a diagnostic
run with the fix that step used 13,056 positions and the largest
expansion used 22,464. The replay limit is unchanged.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange.rs | Distinguish a request for a name, an attached change and final validation. |
| profile/history/rename/exchange/shared.rs and intermediate.rs | Delay a final silent rename if its source has no other user and its destination supplies no creation or current request. Keep creation steps, necessary vacancies and intermediate sources in replay. Require all remaining moves at completion. |
| tests/primary/commits/renames/multiple_cycles.rs | Reproduce the one-commit failure, check the old tip on checkout of a deferred destination in the two-commit case and reject a forged middle cycle at observation and restart. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 196 tests passed across nine files including 76 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 18 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 312 primary tests including 258 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 340 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 710 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4aw versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
