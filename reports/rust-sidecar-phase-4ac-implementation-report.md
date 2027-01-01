# Phase 4ac implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4ab](rust-sidecar-phase-4ab-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#reused-names-linking-separate-swaps)

## Outcome

Rust now recovers a branch created from the new owner of a name after a
swap, even when the child takes part in another swap before the next
observation. Two fixtures failed before this change. One never switched
branches. The other committed on the child and restarted. Recovery now
restores the correct checkout, file contents and four branch tips.

A separate test showed that HEAD already records commits made on a temporary
name. The child keeps the earlier commit even if the parent advances again.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| File | Change |
| --- | --- |
| profile/history/rename/moves.rs | Index both temporary and final destinations by exact name and commit. A previously verified original tip takes precedence when both owners share it. |
| profile/history/rename/exchange.rs | Follow the incoming owner and the branch that must vacate the name. Require both moves in the same possible checkout history. |
| tests/primary/commits/renames/linked_swaps.rs | Add five tests and extend the cycle test to include a reused name. Check rejection of a source that arrives after the dependent checkout. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm that Node reports a conflict on restart, leaves the registration archived and preserves the checkout without publishing events. |

The spike working agreement and parity guide describe the ordering checks.
Only synthetic tests run additional Git commands. The daily shell, schema,
journals, native permissions and transport remain unchanged.

## Verification

Parallel subagents handled implementation, test design, review and verification
because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 15 linked-swap tests passed. |
| Independent Git, filesystem and storage review | Passed. The final ref alone cannot authorize a checkout. |
| Node reference | 176 tests passed across nine files including 56 project-folder tests. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 190 primary tests including 139 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 218 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and offline SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 588 tests passed with four default skips. The two Node comparisons ran separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence and both exited with status 0. |

## Limits and rollback

Phase 4 remains open. The daily shell still uses Node. Validation reused
installed Node 22 dependencies. The historical gate script is absent in
this checkout. The original migration suite, a clean installation run,
private walkthroughs and human security review remain pending before activation.

To roll back, restore the Phase 4ab versions of moves.rs and exchange.rs,
revert the linked-swap and Node test additions and restore the previous
documentation. No data conversion is needed.
