# Phase 4k implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4j](rust-sidecar-phase-4j-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#external-local-branch-renames)

## Outcome

The private Rust prototype follows switches between existing local branches
while one branch changes names. The recovery test archives a project on
topic/draft, renames it to topic/review, switches to main and commits there.
It renames the inactive branch to release/ready, switches back and commits
again. A replacement worker restores the project on release/ready. Switching
back to main recovers its distinct files and commit.

## Implementation

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Changes |
| --- | --- |
| profile/history/rename/moves.rs | Validate the moved log and build an ordered sequence of branch names, tips, renames and commits. |
| profile/history/rename/replay.rs | Match the sequence to HEAD. Verify switches and commits on other existing branches using the ordinary branch history validator. Only inactive renames can occur without matching HEAD evidence. |
| profile/history/rename.rs and profile/primary_delta.rs | Accept the final checked-out branch and verified updates to other branch logs. Recheck the index when switching across commits even if no commit was created. |
| tests/primary/commits/renames.rs and its switches.rs submodule | Seven tests cover restart, changing tips, previews, inactive round trips, repeated names, forged switches, mismatched logs and damaged indexes. |

The project-folder reference in src/main/tauri/devShellProjectFolder.test.ts
checks the daily application's existing refusal to reopen after switching
through renamed branches. It preserves the archived row. The fixture owner
runs Git. No renderer command, managed journal, database schema or daily
runtime changed.

## Verification

Parallel subagents handled moved log validation, initial tests, security
review and verification. The team tool was unavailable. Three valid cases
failed before integration. Additional regression tests reproduced an
inactive rename back to the starting name and a repeated move with the same
names on both sides of checkout. The validator now matches the attached
sequence before consuming inactive moves. All 18 rename tests passed.

| Check | Result |
| --- | --- |
| Audit4k | Git and filesystem review passed. The reviewer identified the repeated move edge case and verified the fix. |
| Verify4k | After the fix, 61 primary and 38 workspace tests passed independently. The filters overlap. |
| Compatibility | 89 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 158 reference tests passed across nine files including 38 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed including 532 tests and the frontend build. Browser data and chunk size warnings remain. |
| Rust | 459 passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and exited with status 0. |

## Limits and rollback

One previously observed branch may move repeatedly between observations.
Other branches in the sequence must already exist and keep their names.
Protected branches, overwrites, merges and detached HEAD remain outside
this workflow. The daily application still uses Node. Phase 4 remains open.
The historical gate script and private walkthroughs are unavailable.
A fresh-copy full rerun and human security approval remain outstanding
before activation.

To roll back, restore the Phase 4j rename and primary delta validators and
remove the moves module, switch tests and related documentation. No schema
or journal migration is needed.
