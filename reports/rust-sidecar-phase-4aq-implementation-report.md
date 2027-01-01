# Phase 4aq implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ap](rust-sidecar-phase-4ap-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#mixed-fresh-and-recreated-branches)

## Outcome

Rust follows fresh and recreated branches through the same rename
chain or swap between observations. A recreated `alpha` can take the
unused name `beta`, commit there and move to `holding`. A fresh `beta`
can then start from `holding`, commit and move to `alpha`. After
`holding` moves to `beta`, restart restores the later commit on
`alpha` and the earlier commit on `beta`.

The initial inactive regression failed with a conflict because replay
reserved the new branch's starting name before creation. Fixing vacancy
tracking exposed a second failure in three-branch chains. Following
creation records through a borrowed name too early made two branches
appear to depend on each other. Replay now checks which branch actually
supplied that name and commit in each possible order.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves.rs and replay.rs | Identify temporary visits by other branches and keep borrowed starting names available for source checks. |
| profile/history/rename/exchange.rs and exchange/shared.rs | Track when a fresh branch can take a borrowed name. Require a vacancy and verified source before ownership. |
| profile/history/rename/replay/sources.rs | Retain starting tips for inactive children after the moves have been verified. |
| tests/primary/commits/renames.rs and new renames/mixed_recreated.rs | Cover inactive moves, preview expiry, swap recovery and conflicting ownership. |
| tests/primary/commits/renames/multiple_recreated.rs | Vary which of three branches was previously observed, with and without checkout. Reject a later visit as evidence for an earlier checkout. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Exercise the daily Node restart conflict with a fresh or recreated second branch. Verify archive, checkout and event behavior. |

The spike working agreement and runtime parity guide document the
cases. The change adds no Git commands outside disposable tests.
Schema, permissions, launch paths, transport and pinned fixtures remain
unchanged.

## Verification

Parallel subagents handled production code, regression tests, review
and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | 13 mixed and multiple recreation tests passed, including six mixed three-branch variants. |
| Independent review | Git, filesystem and storage review passed with no blockers. |
| Independent locked Cargo runs | 282 primary tests including 228 rename tests, plus 38 workspace tests, passed. |
| Node reference | All 190 tests passed across nine files, including 70 project-folder cases. Targeted ESLint and Prettier passed. |
| Compatibility | 310 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 680 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

A registration test exceeded its five-second timeout while Rust suites
ran concurrently. The entire Node reference suite passed after the Rust
tests ended. The same registration test took 987 ms with unchanged settings.

## Limits and rollback

Replay requires surviving creation and rename records. Only a previously
observed branch can supply a sealed tip before deletion. Creation slots
count toward the existing limit of 1,048,576 stored offsets per expansion.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4ap versions of the five rename modules
and revert the corresponding tests and documentation. No data conversion
is needed.
