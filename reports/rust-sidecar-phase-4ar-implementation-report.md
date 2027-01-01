# Phase 4ar implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4aq](rust-sidecar-phase-4aq-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#multiple-mixed-chains-and-swaps)

## Outcome

Rust verifies two fresh and two recreated branches moving together
between observations. The baseline handled an inactive chain alongside
a swap and restored four distinct commits after two linked swaps.
It also accepted a forged creation from a temporary source that had
already disappeared before the new name became free.

The regression uses a recreated `alpha` holding `beta` and a recreated
`gamma` visiting `relay`. For a fresh `beta` to start from `relay`,
both the exact commit on `relay` and a vacancy at `beta` must exist
at the same point in a possible order of moves. The tests cover a
commit made during the visit and a branch created silently between
two commits. A later commit must leave the child at the earlier tip.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves/group.rs | Connect swaps by commits made under a shared name as well as by rename arrivals. |
| profile/history/rename/replay.rs | Distinguish direct sources from chains through an intermediate branch that can outlive its source. |
| profile/history/rename/exchange.rs and exchange/shared.rs | Check source availability and vacancy together. Preserve feasible creations before an attached commit changes the tip. |
| tests/primary/commits/renames.rs and new renames/multi_mixed.rs | Verify inactive preview expiry, restart with four distinct commits and rejection of a wrong source tip. |
| tests/primary/commits/renames/mixed_recreated.rs | Exercise valid and impossible creation intervals and a silent creation between commits. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node restart conflict preserves the archived workspace and checkout without publishing events. |

The spike working agreement and runtime parity guide document the new
cases. Extra Git commands run only in disposable tests. Permissions,
schema, launch paths, transport and pinned fixtures are unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | All 191 tests passed across nine files, including 71 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | All 18 mixed and multiple recreation tests passed, including six variants of the timing regression. |
| Independent review | Git, filesystem and storage review passed after the revision described below. |
| Independent locked Cargo runs | 287 primary tests including 233 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 315 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 685 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

Independent review found that creating a later branch named `relay`
at an unrelated commit bypassed the timing check. This reproduced in
a regression test. Replay now checks the source name and commit together
and retains the distinction between temporary visits and later owners.

## Limits and rollback

The observer needs surviving creation and rename records. The timing
check applies to direct sources within a shared exchange for
branches whose creation needs a vacancy. The existing limit of 1,048,576
stored offsets per expansion still applies.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4aq versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion
is needed.
