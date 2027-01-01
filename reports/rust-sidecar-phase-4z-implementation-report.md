# Phase 4z implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4y](rust-sidecar-phase-4y-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#new-branches-as-rename-sources)

## Outcome

A newly created branch can now supply its temporary or final name after
an independent rename, even if the user never checks out that branch.
The restart fixture creates a child while its parent is named review.
The parent becomes published, then the child receives a commit. The Rust
worker restores the child and verifies its content and both branch tips.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename/replay.rs and new replay/sources.rs | Order independent creations by their sources. Verify exact names and commits at checkout. Defer proofs that need an exchange until the required checkout or completion. |
| tests/primary/commits/renames.rs and new renames/fresh_sources.rs | Check restart, stale previews, multi-hop dependencies, swaps, later commits, round trips and invalid histories. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Confirm the daily Node reference reports a conflict and preserves the archived registration without events. |

The spike working agreement and runtime parity guide document the scope.
New Git commands run only in disposable fixtures. The daily runtime,
permissions, transport, schema and journals are unchanged.

## Verification

Parallel subagents handled initial implementation, fixture design, review
and independent verification because the team tool was unavailable.
Five valid histories failed before implementation. A further regression
required following an unvisited chain back to a temporary swap name.
Independent review identified a valid silent round trip blocked by the
next checkout. The fix keeps that limit on speculative probes and verifies
later HEAD alignment when a checkout requires the temporary name.
Counts overlap.

| Check | Result |
| --- | --- |
| Focused tests | All 11 new Rust cases passed, including positive and negative round trips. |
| Independent Git, filesystem and storage review | Passed on re-review. |
| Node reference | 173 tests passed across nine files including 53 project-folder tests. Targeted ESLint and Prettier passed. |
| Independent locked Cargo runs | 164 primary tests including 113 rename cases, plus 38 workspace tests, passed. |
| Compatibility | 192 storage and 15 reads tests passed with Node comparisons enabled. The route inventory and offline SQLite capture matched. All 203 combined diff and runtime transport tests passed. |
| Daily build | Staging and npm run check passed with 532 tests. The build warned about browser data age and chunk size. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 562 tests passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev each reached renderer bootstrap and exited with status 0. |

## Limits and rollback

The new source rule covers independent renames. A newly created owner
inside a swap still needs HEAD evidence to supply its later names to
another independent branch. This slice keeps the daily shell on Node.
Phase 4 remains open. The checks used installed Node 22 dependencies.
The historical gate script is absent here. A full fresh-copy run, private
walkthroughs and human security review remain outstanding before activation.

To roll back, restore Phase 4y rename replay, remove the source helper and
new test module, and revert the matching reference test and documentation
changes. No data conversion is required.
