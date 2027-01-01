# Phase 4au implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4at](rust-sidecar-phase-4at-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#multiple-shared-intermediate-branches)

## Outcome

Rust can verify multiple shared intermediate branches in one observation.
The baseline restored three swaps when the intermediates advanced in
sequence. It rejected a valid history when two creation records named
each other, even though a temporary owner supplied the first commit.

For example, the permanent `bridge` starts from a temporary `relay`.
After that visitor leaves, the permanent `relay` starts from `bridge`.
Both branches supply children in two swaps and an open chain. A direct
creation requires a vacancy while the source exists. A helper branch
can retain that commit until the name becomes free.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/exchange/intermediate.rs and exchange/shared.rs | Keep evidence of exact intermediate tips in each possible order of moves. Distinguish direct use from a helper retaining a previous visit. |
| profile/history/rename/replay.rs and replay/sources.rs | Record locally verified creation tips after a complete replay. Avoid resolving those names a second time as a cycle. Still check final refs and logs. |
| tests/primary/commits/renames.rs and new renames/multiple_shared.rs | Cover independent advances, restart, a forged source from a sibling swap, unchanged HEAD and stale archive previews. |
| tests/primary/commits/renames/shared_intermediates.rs | Exercise two shared names with direct and indirect sources, wrong tips and unavailable names, with and without a later checkout. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node conflict preserves the archive and checkout without publishing events. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 194 tests passed across nine files including 74 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | 33 tests passed, including ten variants of shared intermediates that refer to each other. |
| Independent review | Git, filesystem and storage review passed with no remaining blockers. |
| Independent locked Cargo runs | 302 primary tests including 248 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 330 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 700 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4at versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
