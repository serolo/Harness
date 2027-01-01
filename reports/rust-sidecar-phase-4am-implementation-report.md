# Phase 4am implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4al](rust-sidecar-phase-4al-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#branch-deletion-and-recreation)

## Outcome

Rust recognizes deletion and recreation of a local branch between reads,
including when both owners have the same name and commit. The old archive
preview expires even when HEAD stays unchanged. A rename or swap can use
the name between owners. After restart the project follows the recreated
branch and preserves commits on the temporary borrower.

The previous observer rejected direct recreation, switching to a recreated
branch at a different tip and restart after an intervening rename. A forged
self-checkout exposed a gap during implementation. Both replay paths now
require an actual departure before the old checkout can be replaced.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/recreation.rs and creation.rs | Identify replaced refs and reflogs by file identity, exclude relocated logs and parse each new creation from the start. |
| profile/history.rs and primary_delta.rs | Keep the original tip for deletion and ancestry checks. Verify new sources, commits and final refs. Apply the existing config and packed ref checks even when no branch path disappears. |
| profile/history/rename/replay.rs and exchange/shared.rs | Distinguish visits before deletion from later borrowers and require the recreated owner to account for the final checkout. |
| tests/primary/commits/renames.rs, renames/recreated.rs and deleted_names.rs | Check preview expiry, restart, swaps, equal and different tips, one-sided replacement, invalid sources, directory substitution and impossible checkouts. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Check that the daily Node shell preserves the archive and checkout on restart conflict without publishing workspace events. |

The spike working agreement and parity guide include the new checks.
Only disposable tests run extra Git commands. Native permissions, launch,
transport, schema, journals and pinned fixtures are unchanged.

## Verification

Parallel subagents handled production changes, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 25 recreation, temporary name and standalone deletion checks passed. |
| Node reference | 186 tests passed across nine files including 66 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent review | Git, filesystem and storage review passed. No blocking findings. |
| Independent locked Cargo runs | 254 primary tests including 203 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 282 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 652 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

The replacement must have a fresh ref and ordinary creation log. The
observer still rejects circular source chains. For example, creating a
child from the old branch and then recreating that branch from the child
at the same tip can look circular. Shared replay retains its limit of
1,048,576 stored branch offsets per expansion.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. The historical gate script is absent here. The
original migration suite, fresh installation, private walkthroughs and
human security review remain pending before activation.

To roll back, restore the Phase 4al versions of history.rs, primary_delta.rs,
history/creation.rs and the listed rename modules. Remove the new
recreation module and revert the associated tests and documentation.
No data conversion is needed.
