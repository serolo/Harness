# Phase 4m implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4l](rust-sidecar-phase-4l-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#external-local-branch-renames)

## Outcome

The isolated Rust prototype recognizes an exchange of two existing local
branch names through a fresh temporary name. The fixture owner moves alpha
to temporary, beta to alpha and temporary to beta. Rust checks both branch
logs and HEAD before accepting the checkout. It follows commits and switches
during the exchange, restores the project on the final branch and retires
old archive confirmations even when both tips match.

## Implementation

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Changes |
| --- | --- |
| profile/history/rename.rs and rename/moves.rs | Recognize reciprocal log identities. Check the two move records in one log and one in the other, the independent temporary name and both original and final tips. |
| profile/history/rename/swap.rs | Track the possible positions in the three moves. An inactive branch may move without a HEAD record. Every commit and attached move must have matching HEAD evidence. Both logs must be fully consumed. |
| profile/history/rename/replay.rs | Match each checkout to the owner of the name at that point. Preserve the ordinary branch validation path and final HEAD checks. |
| tests/primary/commits/renames.rs and renames/swaps.rs | Six tests cover active and inactive exchanges, restart, interleaved commits and switches, stale previews and rejected evidence. |

The reference test in src/main/tauri/devShellProjectFolder.test.ts confirms
that the daily Node shell still refuses reopening and preserves the archived
row. No command to run a swap was added. The renderer, daily runtime,
managed journal and schema are unchanged.

## Verification

Parallel subagents handled branch log validation, initial tests, security
review and independent verification. The team tool was unavailable. Before
integration, both active and inactive swaps returned conflicts and restart
failed. All 31 rename tests passed after integration.

| Check | Result |
| --- | --- |
| Audit4m | Git and filesystem security review passed with no blocking findings. |
| Verify4m | 74 primary and 38 workspace tests passed independently. The filters overlap. |
| Compatibility | 102 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 160 reference tests passed across nine files including 40 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed including 532 tests and the frontend build. Browser data and chunk size warnings remain. |
| Rust | 472 passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and exited with status 0. |

## Limits and rollback

The exchange must involve exactly two previously observed branches, one
fresh temporary name and three moves. Additional branch renames in the same
observation, larger cycles, protected names and ambiguous aliases remain
unsupported. The daily application still uses Node. Phase 4 remains open.
The historical gate script and private walkthroughs are absent. A fresh-copy
full rerun and human approval remain outstanding before activation.

To roll back, restore the Phase 4l rename observer, move parser and replay
logic and remove the swap module, tests and associated documentation.
No database or journal migration is required.
