# Phase 4an implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4am](rust-sidecar-phase-4am-implementation-report.md) · [Reproduction](../scripts/runtime-parity/README.md#creation-chains-through-a-recreated-parent)

## Outcome

Rust can now follow a creation chain that returns to a deleted and
recreated branch name. For example, the user creates `child` from `topic`,
deletes `topic` and creates it again from `child`. The original tip of
`topic` explains how the child could exist before the replacement.
The observer still verifies the replacement's creation record, commits
and final ref, and checks that the deleted tip remains merged.

The previous observer rejected inactive recreation and failed to recover
a longer chain after restart. It also rejected a renamed child and a chain
with two recreated names. The regression tests now pass. A stale archive
preview expires even without a HEAD change. Restart preserves separate
commits on the child and the recreated branch.

## Implementation

Rust paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/creation.rs | Reject direct self-sources before resolving chains. Stop following a repeated name when a verified recreation has the exact prior tip needed by a child. |
| profile/history.rs | Share the check against the original ref digest between checkout validation and creation chains. |
| profile/history/rename/replay.rs | Use the same evidence when combining ordinary and renamed sources and when restoring histories after temporary visits. |
| tests/primary/commits/creation_chain.rs | Exercise inactive reuse, restart, wrong commits, an unrelated cycle and a direct self-source. |
| tests/primary/commits/renames/recreated.rs | Exercise a renamed child with and without an intervening borrower, and two recreated names with different original tips. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node shell keeps the archive and final checkout on restart conflict without emitting workspace events. |

The spike working agreement and parity guide describe the evidence.
Only disposable tests run extra Git commands. Native permissions, process
launch, transport, schema, journals and pinned fixtures are unchanged.

## Verification

Parallel subagents handled production changes, initial tests, review and
verification because the team tool was unavailable. Counts overlap.

| Check | Result |
| --- | --- |
| Focused Rust | All 21 creation chain and recreation tests passed. |
| Independent review | Git, filesystem and storage review passed with no blocking findings. |
| Node reference | 187 tests passed across nine files including 67 project-folder cases. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 259 primary tests including 205 rename tests, plus 38 workspace tests, passed. |
| Compatibility | 287 storage and 15 reads tests passed with Node comparisons enabled. All 203 combined diff and runtime transport tests passed. The route inventory and synthetic SQLite capture matched. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. The full suite passed 657 tests. Four default skips cover two private subprocess entry points and two Node comparisons run separately. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap with the supervised sidecar in sequence. Both exited with status 0 and the development port was free. |

## Limits and rollback

A direct self-source or a cycle without a verified matching old tip
still fails. A merged ancestor alone cannot establish the starting tip.

Phase 4 remains open. The daily shell uses Node. Checks reused installed
Node 22 dependencies. The historical gate script is absent here. The
original migration suite, fresh installation, private walkthroughs and
human security review remain pending before activation.

To roll back, restore the Phase 4am versions of history.rs, creation.rs
and rename/replay.rs and revert the associated tests and documentation.
No data conversion is needed.
