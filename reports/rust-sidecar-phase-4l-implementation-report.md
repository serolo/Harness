# Phase 4l implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4k](rust-sidecar-phase-4k-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#external-local-branch-renames)

## Outcome

The isolated Rust prototype follows multiple distinct local branch renames
between observations. Branches can start at the same commit, change names
more than once, receive independent commits and switch between active and
inactive states. Recovery follows the final checkout. A stale archive
confirmation expires even if the active branch did not move.

The restart test renames alpha and beta, commits on each and restores the
project on ready/alpha. It then switches to ready/beta and verifies the
different README contents and commit IDs. Another test moves three branches,
recreates a shared namespace and returns one branch to its original name.

## Changes

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Changes |
| --- | --- |
| profile/history/rename.rs | Collect all moved log identities before checking HEAD. Validate the combined ref and log changes, preserving directories containing stationary branches. |
| profile/history/rename/replay.rs | Track each branch's current name, tip and remaining records. Map each checkout to a single branch history. Check every remaining queue before accepting the observation. |
| tests/primary/commits/renames.rs and renames/multiple.rs | Seven new tests exercise valid moves and reject a forged second log, ambiguous names, protected branches and directory replacement. |

The Node test in src/main/tauri/devShellProjectFolder.test.ts confirms the
daily shell still refuses to reopen after two branch moves and preserves
the archived registration. The daily runtime, renderer API, managed journal
and database schema are unchanged.

## Verification

Parallel subagents handled replay, initial tests, Git and filesystem review
and independent verification. The team tool was unavailable. Branch listing
and restart both failed before integration. All 25 rename tests passed after
integration.

| Check | Result |
| --- | --- |
| Audit4l | Git and filesystem security review passed with no blocking findings. |
| Verify4l | 68 primary and 38 workspace tests passed independently. The filters overlap. |
| Compatibility | 96 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 159 reference tests passed across nine files including 39 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed including 532 tests and the frontend build. Browser data and chunk size warnings remain. |
| Rust | 466 passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and exited with status 0. |

## Limits and rollback

The fixture owner performs the moves on previously observed local branches.
Each name must identify one history throughout the observation. This excludes
name swaps, reuse of a temporary name by another branch and case-insensitive
or parent/child conflicts across histories. Inactive moves have no HEAD
record to establish their relative order. Protected branches remain reserved.

Phase 4 remains open. The historical gate script and private walkthroughs
are absent. A fresh-copy full rerun and human security approval are still
outstanding before activation.

To roll back, restore the Phase 4k rename observer and replay module and
remove the multiple-branch tests and documentation changes. No migration
is needed.
