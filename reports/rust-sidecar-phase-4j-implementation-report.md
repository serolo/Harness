# Phase 4j implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4i](rust-sidecar-phase-4i-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#external-local-branch-renames)

## Outcome

A worker can reopen after the fixture owner renamed an active branch twice
and committed before, between and after the moves. Project restore follows
the final branch and commit. Returning to the starting name and tip still
invalidates an archive preview. Repeated moves of an inactive branch leave
HEAD and its log unchanged.

## Implementation

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Changes |
| --- | --- |
| profile/history/rename.rs | Identify the original log by inode, including moves back to the same path. Keep unrelated Git metadata and linked worktrees unchanged. |
| profile/history/rename/replay.rs | Verify each intermediate name against reserved and occupied refs. Match every attached rename with two HEAD entries. Require each ordinary commit to match both logs and its actual parent. |
| profile/primary_delta.rs | Apply the existing index, commit message and loose-object checks to commit changes accompanying a rename. |
| tests/primary/commits/renames.rs | Add five tests covering recovery, inactive moves, preview invalidation and deliberate changes to logs, parent history, index bytes and unrelated refs. |

The Node reference in src/main/tauri/devShellProjectFolder.test.ts confirms
that the daily application still refuses to reopen after a rename back to
the starting name. It preserves the archived row. No daily runtime, renderer
API, native permission, managed journal or database schema changed.

## Verification

Parallel subagents handled history replay, initial regression tests, review
and verification. The team tool was unavailable. The new active, inactive
and round-trip scenarios all reproduced failures before integration. All
11 rename tests passed afterward.

| Check | Result |
| --- | --- |
| Audit4j | Git and filesystem security review passed with no blocking findings. |
| Verify4j | 54 primary and 38 workspace tests passed independently. The filters overlap. |
| Compatibility | 82 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 157 reference tests passed across nine files including 37 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed including 532 tests and the frontend build. Browser data and chunk size warnings remain. |
| Rust | 452 passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and exited with status 0. |

## Limits and rollback

Between observations, one previously verified branch may move repeatedly.
It must remain attached throughout to accept commits. A switch during the
sequence, moves of multiple branches, overwrites, protected names and
case-only moves remain unsupported. The daily shell still uses Node.
Phase 4 remains open. The historical gate script and private walkthroughs
are unavailable. A fresh-copy full rerun and human security approval remain
outstanding before activation.

To roll back, restore the Phase 4i rename and primary delta validators and
remove the replay module, new tests and related documentation. No migration
is needed.
