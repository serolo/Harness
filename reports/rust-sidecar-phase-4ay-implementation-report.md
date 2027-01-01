# Phase 4ay implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ax](rust-sidecar-phase-4ax-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#multiple-circular-creation-dependencies)

## Outcome

Rust now accepts three linked creation cycles without a new commit
between observations. Before this change, a valid history with an
unchanged HEAD produced a conflict and a checkout before restart
failed to reopen. Both cases now pass. The old archive preview still
expires, and a forged source in the middle cycle still invalidates
the entire observation.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/shared.rs | Follow dependencies between final renames along open chains. Verify required creations and visits before completing the remaining moves. A final checkout of a locally proven permanent branch can use the completed history when the previous checkout lies outside the exchange and no moving branch needs creation evidence. |
| tests/primary/commits/renames/multiple_cycles.rs | Exercise an unchanged HEAD reflog, preview expiry, a fresh archive, a checkout followed by restart and restore, inherited tips and a forged source. |
| tests/primary/commits/renames/multiple_shared.rs | Link three chains and six swaps through one temporary name. Verify all nine permanent branches and their 18 children after restart. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | The Node reference preserves the checkout and archived registration on conflict without publishing events. |

The first version delayed a move needed to free the destination of an
attached rename. Four prior tests caught this regression. Replay now
keeps these moves available when advancing the checked-out branch.
The revised code passed independent review and all four tests.

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 197 tests passed across nine files including 77 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 22 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 316 primary tests including 262 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 344 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 714 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4ax versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
