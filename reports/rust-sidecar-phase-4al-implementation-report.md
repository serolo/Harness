# Phase 4al implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ak](rust-sidecar-phase-4ak-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#borrowing-newly-created-branch-names)

## Outcome

Rust can now observe a branch moving from `draft` through `future` to
`ready` before a new branch takes the name `future`. A swap and a
separate rename can also borrow the name in sequence. The new branch
needs its own creation record, verified source and matching final ref.
All temporary visits must end before the permanent owner takes the name.

The baseline rejected inactive reuse, restart with commits on both owners
and reuse after a swap. The fixtures now verify stale preview rejection,
separate commits and the restored checkout. The Node reference retains
its archive on restart conflict and leaves the checkout intact.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history.rs and history/creation.rs | Keep direct creation sources until replay identifies borrowed names. Check every ordinary creation independently of prior temporary visits. |
| profile/history/rename/moves.rs and moves/group.rs | Identify intermediate visits, permit exact spelling only and group borrowers for replay. |
| profile/history/rename/replay.rs | Stop creation chains at borrowed names during replay. Restore the full chain for inactive creations after the moves finish. |
| profile/history/rename/exchange.rs and exchange/shared.rs | Track each borrower's final departure. Preserve feasible checkout orders when tips match and validate the new owner's source. |
| tests/primary/commits/renames.rs, renames/created_names.rs, creation.rs and endpoints.rs | Exercise inactive and attached moves, restart, swaps, equal tips, source dependencies, aliases and stationary names. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Exercise the daily shell's restart behavior when a new branch takes a former temporary name. |

The spike working agreement and parity guide describe the checks. Only
disposable test repositories receive extra Git commands. Native permissions,
process launch, transport, journals, schema and pinned fixtures are unchanged.

## Review and verification

Initial review identified a forged history in which a later creation
supplied its own earlier borrower. A second regression exposed a valid
switch between equal-tip owners that replay rejected. Both reproduced
before the fixes. Tests also reject a child checkout that relies on the
later creation too early. Independent Git, filesystem and storage review
passed on the revised code.

Parallel subagents handled production changes, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 18 creation and created name tests passed. |
| Node reference | 185 tests passed across nine files including 65 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 244 primary tests including 193 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 272 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 642 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap with the supervised Node sidecar in sequence. Both exited with status 0. |

## Limits and rollback

This change covers exact intermediate visits before an ordinary creation.
Shared replay retains its limit of 1,048,576 stored branch offsets per
expansion. The observer rejects histories it cannot verify.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. The historical gate script is absent here. The
original migration suite, a fresh installation run, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4ak versions of history.rs, history/creation.rs
and the listed rename modules, then revert the associated tests and
documentation. No data conversion is needed.
