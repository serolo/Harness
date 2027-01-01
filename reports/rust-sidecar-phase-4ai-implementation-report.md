# Phase 4ai implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ah](rust-sidecar-phase-4ah-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#temporary-name-reuse-in-standalone-renames)

## Outcome

Standalone branches with separate original and final names can now take
turns using the same temporary name between observations. A standalone
branch can also share a temporary name with an open chain or swap. The
restart fixture commits on two branches while each holds `shared`, restores
the project on `second`, then switches to `first` and verifies both files
and commits.

The old observer rejected valid independent moves and restart. It also
rejected a newly created child taking its source's temporary name after
a round trip. These cases now pass. A forged sequence that needs two
simultaneous owners still fails during observation and restart.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs and moves/group.rs | Find exact temporary names shared by multiple histories. Keep original and final names reserved, check path and case collisions and group the linked moves with their creation dependencies. |
| profile/history/rename/replay.rs | Parse standalone logs once and replay shared owners together. Leave unrelated moves on the independent path. |
| tests/primary/commits/renames/multiple.rs, mixed.rs and bridged_swaps.rs | Cover standalone reuse, restart, swap interactions and rejection of aliases and impossible ownership. |
| tests/primary/commits/renames/fresh_sources.rs | Check new branches, returns to original names, an open chain, stale previews and endpoint collisions. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm that the daily Node shell reports a restart conflict and retains the archive and checkout without publishing workspace events. |

The spike working agreement and runtime parity guide describe the checks.
Only disposable fixtures run extra Git commands. Native permissions,
transport, journals, schema and daily runtime ownership are unchanged.

## Verification

Parallel subagents handled production changes, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | 44 tests passed across multiple, mixed, bridged_swaps and fresh_sources. |
| Independent Git, filesystem and storage review | Passed. Ownership, endpoint, namespace and creation checks remain in force. |
| Node reference | 182 tests passed across nine files including 62 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 223 primary tests including 172 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 251 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and offline SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 621 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and exited with status 0. |

## Limits and rollback

Only exact intermediate names can be shared. Original and final names
remain reserved. The existing shared replay limit of 1,048,576 stored branch
offsets per expansion applies. Phase 4 remains open and the daily shell
uses Node. Checks reused installed Node 22 dependencies. The historical
gate script is absent here. The original migration suite, a fresh installation
run, private walkthroughs and human security review remain pending before
activation.

To roll back, restore the Phase 4ah versions of moves.rs, moves/group.rs
and replay.rs and revert the corresponding tests and documentation. No
data conversion is needed.
