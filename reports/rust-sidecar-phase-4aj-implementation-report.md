# Phase 4aj implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ai](rust-sidecar-phase-4ai-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#borrowing-original-and-final-branch-names)

## Outcome

Rust now accepts a temporary visit to another branch's original name after
it leaves, or to its final name before it arrives. A third branch can also
borrow a name between the two owners in a swap. All moves must fit one
order consistent with HEAD and the branch logs.

Before the change, inactive reuse and reuse by a newly created branch
returned conflicts. Restart after commits under borrowed names failed.
The regression tests now verify that commits stay with their branches,
restart restores the correct checkout and silent moves expire stale previews.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs | Keep prior and final ref and reflog paths until the observer has verified the moving owners. Continue checking path collisions during parsing. |
| profile/history/rename/moves/group.rs | Release only exact verified endpoints in their respective snapshots. Link logs that visit the same name and reject case and path aliases. |
| profile/history/rename/exchange.rs | Explore feasible orders when a shared name occurs in an intermediate move, including names with an initial owner. |
| tests/primary/commits/renames.rs, renames/endpoints.rs and renames/fresh_sources.rs | Exercise inactive moves, commits, restart, fresh branches, swaps, aliases, overlapping owners and names reserved by stationary refs, creations or deletions. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify that the daily shell keeps the archive and checkout intact and emits no workspace events on restart conflict. |

The spike working agreement and parity guide describe the new checks.
Only disposable tests run extra Git commands. Native permissions, process
launch, transport, journals, schema and pinned fixtures are unchanged.

## Verification

Parallel subagents handled production changes, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All six endpoint tests passed. |
| Independent review | Passed Git, filesystem and storage review, including namespace reservations, exclusive ownership and bounded replay. |
| Independent locked Cargo runs | 229 primary tests including 178 rename tests, plus 38 workspace tests, passed. |
| Node reference | 183 tests passed across nine files, including 63 project-folder cases. Targeted Prettier and ESLint passed. |
| Compatibility | 257 storage and 15 reads tests passed with Node comparisons enabled. The route inventory and synthetic SQLite capture matched. All 203 combined diff and runtime transport tests passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 627 tests. Four default skips cover two private subprocess entry points and the two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap with the supervised Node sidecar in sequence. Both exited with status 0. |

The first formatting check flagged a line wrap in the final test. After
rustfmt, the full daily and compatibility checks passed again.

## Limits and rollback

Reuse requires an exact name and verified moving owners. A deletion or
unrelated creation alone cannot prove the vacancy. Shared replay still
rejects an expansion that exceeds 1,048,576 stored branch offsets.

Phase 4 remains open. The daily shell continues to use Node. Checks used
installed Node 22 dependencies. The historical gate script is absent from
this checkout. The original migration suite, fresh installation, private
walkthroughs and human security review remain pending before activation.

To roll back, restore the Phase 4ai versions of moves.rs, moves/group.rs
and exchange.rs and revert the corresponding tests and documentation.
No data conversion is needed.
