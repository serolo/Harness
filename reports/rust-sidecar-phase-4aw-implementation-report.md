# Phase 4aw implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4av](rust-sidecar-phase-4av-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#multiple-circular-creation-dependencies)

## Outcome

Rust now verifies multiple circular creation dependencies in one
observation, including swaps and open chains linked by temporary names.
Each cycle needs a source at the requested commit in the same feasible
order of moves. A valid cycle cannot rescue a forged sibling.

The previous replay rejected a real Git history with two three-name cycles
and six swaps through one temporary name. It stored positions both before
and after recording permanent owners whose last temporary visitor had
left. Those duplicates consumed space needed for other move orders.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/shared.rs and intermediate.rs | Record available permanent owners before inserting initial and successor positions. Skip exact duplicates. Keep distinct log offsets and creation evidence separate. |
| tests/primary/commits/renames.rs and new renames/multiple_cycles.rs | Exercise independent cycles in both orders, stale previews, forged evidence and three linked cycles with two advances each across restart and restore. |
| tests/primary/commits/renames/multiple_shared.rs | Reproduce the six-swap conflict and check both checkouts and all six permanent tips. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Exercise one and two cycles in the Node reference. Restart still reports a conflict and preserves the archived workspace and checkout without publishing events. |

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
| Focused Rust | All 16 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 310 primary tests including 256 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 338 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 708 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. In an isolated diagnostic copy, changing the three linked
cycles to advance only north in each group exceeded 31,775 positions
at 33 offsets each while replaying on main. Restart still rejects that
valid history. Advancing east and north in every group adds ordering
evidence and the checked-in restart test passes.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4av versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
