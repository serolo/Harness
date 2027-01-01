# Phase 4at implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4as](rust-sidecar-phase-4as-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#shared-intermediates-across-chains-and-swaps)

## Outcome

Rust follows a creation dependency shared by multiple rename chains
and swaps in one observation. One swap temporarily occupies `bridge`.
Another supplies its permanent owner's commit through a visit to
`relay`. Both swaps can create branches from that commit. An open
chain can also depend on it through a second intermediate, `saved`.

The baseline rejected valid inactive swaps and failed to restore a
swap alongside an open chain after restart. It missed the link between
a temporary visitor and an intermediate created at a different commit.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/moves/group.rs and rename/replay.rs | Follow shared creation records back to their sources. Replay consumers with the branches that occupied and supplied the name. |
| profile/history/rename/exchange/intermediate.rs | Check initial creation even when the children inherit a later commit. |
| tests/primary/commits/renames.rs and new renames/shared_intermediates.rs | Cover preview expiry, restart with distinct child commits, a forged cycle and a parent advancing between creations. |
| tests/primary/commits/renames/indirect_mixed.rs | Verify one order of moves across two swaps with and without a third chain. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the Node restart conflict preserves the archive and checkout without publishing events. |

The spike working agreement and runtime parity guide document the cases.
Extra Git commands run only in disposable tests. Launch paths, permissions,
transport, schema and pinned fixtures remain unchanged.

## Verification

Review identified a bypass when both swaps inherited a later commit.
The forged creation named a source that had already moved away.
Replay now checks the intermediate's initial creation and requires
HEAD evidence for later commits.

Parallel subagents handled production code, initial regression tests,
review and independent verification because the team tool was unavailable.
Counts overlap.

| Check | Result |
| --- | --- |
| Node reference | 193 tests passed across nine files including 73 project-folder tests. Targeted ESLint and Prettier passed. |
| Focused Rust | 29 tests passed, including the eight variants of the shared creation timing check. |
| Independent review | Git, filesystem and storage review passed after the revision above. |
| Independent locked Cargo runs | 298 primary tests including 244 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 326 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 696 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | Both development commands reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

Replay still requires surviving creation and rename records. Intermediate
positions count toward the existing limit of 1,048,576 stored offsets
per expansion.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. This checkout lacks the historical gate script.
The original migration suite, fresh installation, private walkthroughs
and human security review remain pending before activation.

To roll back, restore the Phase 4as versions of the listed rename modules
and revert the corresponding tests and documentation. No data conversion is needed.
