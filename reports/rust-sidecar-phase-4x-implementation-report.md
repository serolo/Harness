# Phase 4x implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4w](rust-sidecar-phase-4w-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#multiple-new-branches-in-one-observation)

## Outcome

The isolated Rust observer now follows multiple branches created between
reads, including when one new branch starts from another before either
is checked out. In the restart fixture, first and second receive distinct
commits and exchange names through holding. Restoring the project follows
the final checkout and switching back verifies the other history. Inactive
chains and swaps invalidate stale archive previews even with unchanged HEAD.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs and replay.rs | Group chains and swaps linked by an exact original branch name and starting commit. Keep unrelated histories separate. |
| profile/history/rename/exchange.rs | Follow creation records back to a verified source. Resolve source moves and occupied names iteratively, preserving checkout order and rejecting cycles. |
| tests/primary/commits/renames.rs and renames/multi_exchange.rs | Register ten new Git tests including restart, stale previews, mismatched tips, forged origins and incomplete logs. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node reference reports a restart conflict, preserves the archived row and emits no events. |

The spike working agreement and runtime parity guide document the behavior.
New Git commands run only in disposable fixtures. No schema, journal,
permissions, transport or daily runtime changes were needed.

## Verification

Parallel subagents handled the initial replay logic, test design, review
and independent verification because the team tool was unavailable.
The first three valid histories failed before implementation. Independent
review identified another valid case where an inactive rename supplied
the source for a separate swap. The regression failed before grouping
the histories. Checking out the other swap participant exposed a second
ordering issue fixed by resolving the source move before freeing the name.
Counts overlap.

| Check | Result |
| --- | --- |
| Independent Git, filesystem and storage review | Passed after the linked history and vacancy fixes. |
| Focused Git suite | All 102 rename tests passed, including ten new cases. |
| Reference suite | 171 tests passed across nine files including 51 project-folder tests. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 145 primary and 38 workspace tests passed. |
| Compatibility | 173 storage and 15 reads tests passed with Node comparisons enabled. Route inventory and offline SQLite capture matched. All 203 combined diff and runtime transport tests passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 543 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and both exited with status 0. |

## Limits and rollback

The new proof applies to participants in chains and swaps. Each requires
a fresh original name and a surviving creation record. A shared tip alone
cannot establish a dependency. Creation cycles without an independent
source, forced overwrites and inconsistent histories remain conflicts.

The daily shell continues to use Node. Phase 4 remains open. This run
used the installed Node 22 dependencies. The historical gate script is
absent in this checkout. A full fresh-copy run, private walkthroughs and
human security review remain outstanding before activation.

To roll back, restore Phase 4w exchange validation, grouping and replay,
remove the new test module and revert the matching reference test and
documentation changes. No data conversion is required.
