# Phase 4az implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ay](rust-sidecar-phase-4ay-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#multiple-circular-creation-dependencies)

## Outcome

Rust now verifies larger groups of linked creation cycles with no
new commits between observations. Four and five cycles previously
failed with an unchanged HEAD and after checkout. The new cases verify
that a stale preview expires, a new archive succeeds, and restart
restores the correct checkout and inherited commits. Six cycles with
stationary children already worked and now have explicit coverage.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/shared.rs | During final replay, try moves that leave a needed source in place first. Keep every alternative within the same budget. Check whether the remaining checkouts can use a completed history and still validate each HEAD record. |
| tests/primary/commits/renames/multiple_cycles.rs | Verify four and five groups in different orders, including two switches before restart. Reject a forged sibling and a checkout claiming the deleted owner's tip. |
| tests/primary/commits/renames/multiple_shared.rs | Check six chains, twelve swaps and 36 stationary children after checkout and restart. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Exercise five linked groups in the Node reference and confirm conflict preserves the archive and checkout without publishing events. |

The first fix handled one final checkout. A five-group test that
switched from `main` to `red-a` at the older commit and then to
`blue-old` at the replacement commit still failed at restart.
Replay now checks the remaining switches on entry to the group.
It can use one completed order for a sequence of final movers only
if each target and commit match. Other activity keeps the normal
replay path. The ordinary HEAD checks still run in both cases.

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 198 tests passed across nine files including 78 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 31 tests passed across multiple_cycles, multiple_shared, shared_cycles and shared_intermediates. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 325 primary tests including 271 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 353 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 723 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion. Histories that exceed the limit still fail closed.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4ay versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
