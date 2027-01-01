# Phase 4af implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ae](rust-sidecar-phase-4ae-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#temporary-name-reuse-within-a-swap)

## Outcome

Within one closed swap or rotation, a branch can revisit a temporary
name and other participants can take turns using it. In the restart
fixture, both branches commit while named `shared`. Rust restores the
project on `alpha` with the second commit's file contents and verifies
that `beta` retains the first commit.

Before this change, Rust rejected a valid inactive swap. Allowing the
spelling alone also admitted a forged history where neither branch
could free the name. Replay now requires an ordering in which every
destination is vacant. Independent review found another failure when
both owners had the same starting commit. The regression failed before
replay checked the attached actions when selecting a creation source.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs | Reserve exact temporary names within a closed cycle before checking global case and path collisions. |
| profile/history/rename/exchange.rs and new exchange/shared.rs | For temporary names with multiple owners, track feasible positions in the logs. Check the current occupant, creation evidence and HEAD order before advancing. Ordinary swaps retain the existing replay path. |
| tests/primary/commits/renames/indirect_cycles.rs | Update the exact-name case and add six tests covering return, restart, impossible occupancy, three owners, a new participant and equal commits. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Check that Node still rejects restart after temporary name reuse and leaves the archived registration and checkout intact without workspace events. |

The spike working agreement and parity guide describe the scope. Only
synthetic tests run additional Git commands. Native permissions, transport,
journals, schema and daily runtime ownership are unchanged.

## Verification

Parallel subagents handled component validation, initial tests, review
and verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All ten indirect cycle tests passed. |
| Independent Git, filesystem and storage review | Passed on re-review after fixing the equal-commit regression. |
| Node reference | 179 tests passed across nine files including 59 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 208 primary tests including 157 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 236 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and offline SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | After formatting two assertions, the full rerun passed locked Cargo check, rustfmt and Clippy. 606 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and exited with status 0. |

## Limits and rollback

Reuse requires exact spelling within one closed cycle. Separate cycles and
open chains retain their existing restrictions. Replay rejects an observation
if the positions explored for a shared name exceed 1,048,576 stored branch
offsets in one expansion. This bounds memory for ambiguous histories.

Phase 4 remains open and the daily shell uses Node. Checks reused installed
Node 22 dependencies. The historical gate script is absent here. The original
migration suite, a fresh installation run, private walkthroughs and human
security review remain pending before activation.

To roll back, restore the Phase 4ae versions of moves.rs and exchange.rs,
remove exchange/shared.rs and revert the matching Rust and Node tests and
documentation changes. No data conversion is needed.
