# Phase 4ah implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ag](rust-sidecar-phase-4ag-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#temporary-name-reuse-in-open-chains)

## Outcome

An open rename chain can now reuse an exact temporary name after its
previous owner leaves it. A branch can return to the name itself, pass
it to another branch in the chain or share it with a separate chain or
swap. Rust verifies the order of the moves together.

The old observer rejected a valid sequence where `alpha` passed through
`shared` on its way to `published` and `beta` then took `shared` before
becoming `alpha`. The restart fixture verifies the two commits made under
`shared` and the restored file. A forged history requiring both branches
to hold the name at the same time fails during observation and restart.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs and moves/group.rs | Include open chains in the existing shared replay path. Keep exact spelling, endpoint, protected name and namespace checks. |
| tests/primary/commits/renames/indirect.rs and cycles.rs | Cover same-owner returns, successive owners, restart and impossible orderings. Preserve case, path and protected name rejection. |
| tests/primary/commits/renames/mixed.rs | Check stale previews with a chain and a swap in either order. Verify a new branch can inherit and later reuse a temporary name from another chain. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node shell reports a restart conflict, retains the archived row and checkout and emits no workspace events. |

The spike working agreement and parity guide describe the change. Only
disposable fixtures run extra Git commands. Native permissions, transport,
schema, journals and daily runtime ownership are unchanged.

## Verification

Parallel subagents handled grouping, initial tests, review and verification
because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 24 indirect, cycle and mixed cases passed. Exact reuse failed before the fix. |
| Independent Git, filesystem and storage review | Passed. Open chains still require a fresh destination and a vacated source. |
| Independent locked Cargo runs | 217 primary tests including 166 rename tests, plus 38 workspace tests, passed. |
| Node reference | 181 tests passed across nine files including 61 project-folder cases. Targeted ESLint and Prettier passed. |
| Compatibility | 245 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and offline SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 615 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and exited with status 0. |

## Limits and rollback

Standalone independent renames still cannot share temporary names with
other histories. The existing shared replay limit of 1,048,576 stored branch
offsets per expansion applies. Phase 4 remains open and the daily shell
uses Node. Checks reused installed Node 22 dependencies. The historical
gate script is absent here. The original migration suite, a fresh installation
run, private walkthroughs and human security review remain pending before
activation.

To roll back, restore the Phase 4ag versions of moves.rs and moves/group.rs
and revert the corresponding tests and documentation. No data conversion
is needed.
