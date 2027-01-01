# Phase 4as implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ar](rust-sidecar-phase-4ar-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#indirect-creation-in-mixed-chains-and-swaps)

## Outcome

A fresh branch can now inherit a commit through intermediate branches
when it swaps names with a recreated branch. Replay also handles an
inactive chain that uses two intermediates and invalidates a stale
archive preview without a checkout change.

The previous observer rejected a valid restart when a temporary visitor
had used the intermediate name at a different commit. It also accepted
a forged source after the named parent had advanced. In the regression,
`bridge` advances while `beta` is still occupied. A branch called
`saved` retains the old commit. The fresh `beta` can start at that
commit from `saved`, or from `bridge` if its name became free before
`bridge` advanced.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/replay.rs | Track the immediate parent and requested commit before reducing creation chains. Check dependent creations when an ordinary parent advances. |
| profile/history/rename/exchange.rs, exchange/shared.rs and new exchange/intermediate.rs | Retain evidence of intermediate creation in each possible order of moves. Check the source and the last temporary use of the name together. |
| tests/primary/commits/renames.rs and new renames/indirect_mixed.rs | Cover restart, multiple intermediates, inactive moves, forged cycles and unavailable names. |
| tests/primary/commits/renames/mixed_recreated.rs | Check creation before and after a parent advances, including commits made on the intermediate branch. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Verify direct and indirect Node restart conflicts preserve the archive and checkout without emitting events. |

The spike working agreement and runtime parity guide document the
cases. Extra Git commands run only in disposable tests. Launch paths,
permissions, transport, schema and pinned fixtures are unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 192 tests passed across nine files including 72 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | 24 tests passed, including restart through two borrowed intermediates and six scenarios for a parent that advances. |
| Independent review | Git, filesystem and storage review passed after the revision below. |
| Independent locked Cargo runs | 293 primary tests including 239 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 321 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 691 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

Independent review found the same ordering problem one step earlier
when an intermediate branch's own parent advanced while a temporary
visitor still held the intermediate name. A regression test reproduced
the issue. Replay now checks the immediate parent of each tracked
intermediate before that parent advances.

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4ar versions of the listed rename modules,
remove the new intermediate module and revert the corresponding tests
and documentation. No data conversion is needed.
