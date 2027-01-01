# Phase 4ak implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4aj](rust-sidecar-phase-4aj-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#borrowing-deleted-branch-names)

## Outcome

A surviving branch can temporarily take the exact name of a deleted
branch between observations. The observer requires removal of both the
original ref and reflog. It still checks that the deleted tip is reachable
from the final checkout and that the branch was eligible for deletion.

Before this change, Rust rejected an inactive rename through a deleted
name, a restart on the renamed survivor and a swap followed by another
borrower. The fixtures now pass. An inactive rename expires the archive
preview. Restart restores the surviving branch with the commit it made
under the borrowed name. A swap and a newly created branch can take turns
using that name even if they start at the same tip.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history.rs | Collect paired removals and their sealed tip digests before replay. Verify reachability once the final attached tip is known. Both ordinary history and rename history perform the check. |
| profile/history/rename/replay.rs, moves.rs and moves/group.rs | Exclude verified rename sources from deletions, release exact names for intermediate visits only and include even a single borrower in shared replay. |
| profile/history/rename/exchange.rs and exchange/shared.rs | Accept the deleted owner at its sealed tip only until the first move into its name. Require surviving logs for commits and attached renames. |
| tests/primary/commits/renames.rs, renames/deleted_names.rs, deletion.rs and endpoints.rs | Cover reuse, stale previews, restart, repeated borrowing, unmerged loss, aliases, impossible return of a deleted owner and reserved names. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Exercise the daily Node restart conflict with and without borrowing. The archive and final checkout survive without workspace events. |

The spike working agreement and parity guide describe the checks. Only
disposable test repositories receive extra Git commands. Native permissions,
process launch, transport, schema, journals and pinned fixtures are unchanged.

## Verification

Parallel subagents handled production changes, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 16 deletion, deleted name and endpoint tests passed. |
| Node reference | 184 tests passed across nine files including 64 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent review | Git, filesystem and storage review passed. No blockers. |
| Independent locked Cargo runs | 234 primary tests including 183 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 262 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 632 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap with the supervised Node sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

This change covers intermediate names only. A deleted ref cannot supply
a new commit without a surviving log. Shared replay retains its limit of
1,048,576 stored branch offsets per expansion.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. The historical gate script is absent here. The
original migration suite, a fresh installation run, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4aj versions of history.rs, replay.rs,
moves.rs, moves/group.rs, exchange.rs and exchange/shared.rs, then revert
the corresponding tests and documentation. No data conversion is needed.
