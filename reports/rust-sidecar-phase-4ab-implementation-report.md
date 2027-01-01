# Phase 4ab implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4aa](rust-sidecar-phase-4aa-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#temporary-names-linking-separate-swaps)

## Outcome

Rust now follows a branch created from a temporary name in another swap.
Both swaps can finish before the next read. The restart fixture commits on
the child and verifies the restored checkout, file contents and four branch
tips. When neither swap affects HEAD, the previous archive preview still
expires.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs | Link swaps by exact temporary name and commit. Keep unrelated groups separate. |
| profile/history/rename/exchange.rs and replay.rs | Prove the supplying move in the same candidate before consuming the dependent checkout or freeing a name. Resolve blocking moves and creation dependencies together and reject cycles. |
| tests/primary/commits/renames.rs and new renames/linked_swaps.rs | Cover two and three swaps, existing and new suppliers, stale previews, restart, round trips and forged evidence. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node shell reports a restart conflict, keeps the archived row and emits no workspace events. |

The spike working agreement and parity guide document the new cases.
Only the disposable fixtures run new Git commands. The daily shell,
permissions, transport, journals and database schema are unchanged.

## Verification

Parallel subagents handled grouping, initial tests, review and verification
because the team tool was unavailable. Both the inactive and restart cases
failed before integration. A separate regression exposed a temporary source
that depended on an independent branch changing names and returning before
checkout. The matching negative case checks that an attached round trip
recorded later cannot supply the earlier checkout. Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | All 175 tests passed across nine files including 55 project-folder cases. Targeted ESLint and Prettier passed. |
| Focused Rust tests | All ten linked-swap cases passed. |
| Independent Git, filesystem and storage review | Passed on re-review. Review found that equal tips could hide a change of owner. The regression failed before replay started checking the attached commit against the proposed owner. |
| Independent locked Cargo runs | 185 primary tests including 134 rename cases, plus 38 workspace tests, passed. |
| Compatibility | 213 storage and 15 reads tests passed with Node comparisons enabled. The route inventory and offline SQLite capture matched. All 203 combined diff and runtime transport tests passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 583 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev each reached renderer bootstrap and exited with status 0. |

## Limits and rollback

This change supports exact temporary names and matching commits. An
arbitrarily reused final name cannot establish a fresh supplier. Phase 4
remains open and the daily shell still uses Node. The checks reused
installed Node 22 dependencies. The historical gate script is absent
here. The historical migration suite, a fresh-copy run, private
walkthroughs and human security review remain outstanding before activation.

To roll back, restore the Phase 4aa versions of moves.rs, exchange.rs and
replay.rs, remove the linked_swaps test module and its declaration, and
revert the matching Node reference test and documentation changes.
No data conversion is required.
