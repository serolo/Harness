# Phase 4w implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4v](rust-sidecar-phase-4v-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#new-branches-in-chains-and-swaps)

## Outcome

The isolated Rust observer now follows new branches through rename chains
and swaps with existing branches between observations. A restart test
checks both histories after commits and a swap through a temporary name.
The restored project follows the final checkout. Inactive chains invalidate
the prior archive preview even when the HEAD log stays unchanged.

## Implementation

Rust paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Change |
| --- | --- |
| profile/history/rename.rs and rename/moves.rs | Identify new logs by creation evidence and match the prior owners of reused names with surviving logs. Check both refs and reflogs. |
| profile/history/rename/exchange.rs | Require a valid creation source before a new branch can move or be checked out. Follow blocking moves to a vacancy and replay them in reverse order. |
| profile/history/rename/replay.rs | Track new and existing branches separately. Bound source lookups by the next checkout of each independent branch. |
| tests/primary/commits/renames.rs and renames/new_exchange.rs | Register nine Git tests covering restart, inactive chains, source ordering, overwrites and damaged creation evidence. |
| src/main/tauri/devShellProjectFolder.test.ts at repository root | Check that the daily Node reference still preserves the archived row and emits no workspace events on conflict. |

The spike working agreement and runtime parity guide describe the scope and
reproduction steps. Only disposable test repositories receive Git commands
for the new scenarios. No schema, journal, transport, native permission or
daily runtime changes were needed.

## Verification

Parallel subagents handled parsing, initial tests, review and independent
verification because the team tool was unavailable. The restart case failed
before integration. Review exposed further cases involving a moved source
and a checkout preceding the source rename. Each failed before its fix.
Counts overlap.

| Check | Result |
| --- | --- |
| Independent Git, filesystem and storage review | Passed after the checkout ordering fix. |
| Focused Git suite | 92 passed including all nine new tests. |
| Independent locked Cargo runs | 135 primary tests and 38 workspace tests passed. |
| Compatibility | 163 storage and 15 reads tests passed including Node comparisons. Route inventory and offline SQLite capture matched the pinned baseline. |
| TypeScript | 170 reference tests passed including 50 project-folder tests. All 203 combined diff and runtime transport tests passed. Targeted ESLint and Prettier passed. |
| Daily build | Staging and npm run check passed with 532 tests. Vite warned about chunk size and Browserslist flagged old browser data. |
| Rust | Locked Cargo check, rustfmt and Clippy passed. 533 tests passed with four default skips covering two subprocess entry points and two Node comparisons exercised separately. |
| Desktop | npm run dev and npm run tauri:dev each reached renderer bootstrap and exited with status 0. |

## Limits and rollback

A new branch needs an unused original name and a surviving creation log.
Reusing another branch's name requires evidence that the prior owner moved.
Two unobserved creations cannot validate one another. Forced overwrites
and unsupported histories still produce a conflict.

The daily application continues to use Node. Phase 4 remains open.
The historical migration suite is absent from this checkout. A full run
in a fresh copy, private walkthroughs and human security approval remain
outstanding before activation.

To roll back, restore Phase 4v rename detection and replay, remove the new
test module and revert the matching Node fixture and documentation changes.
No data conversion is required.
