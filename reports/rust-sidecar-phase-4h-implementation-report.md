# Phase 4h implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4g](rust-sidecar-phase-4g-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#merged-local-branch-deletion)

## Outcome

The isolated Rust prototype now recognizes a previously observed local branch
that the fixture owner deleted after switching away. The deleted tip must
remain reachable from the final checked-out commit. Branch listing reflects
the change, earlier archive previews expire and an archived project folder
can reopen on the surviving branch. An archived worktree can lose its old
base but must retain its own branch. No workspace request deletes a branch
on the user's behalf.

## Implementation

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Changes |
| --- | --- |
| profile/history.rs | Check missing branch tips against verified HEAD ancestry and require paired reflog removal. Check intermediate switches against the previous snapshot. Reject new commits on a disappeared branch because its log is unavailable. Preserve surviving directory identities. |
| profile/primary_delta.rs and profile/worktree_delta.rs | Limit removals to approved paths under local refs and their logs. Check Apple Git's replacement config against the old bytes and mode. Share the exact empty packed-refs header with managed recovery. |
| tests/primary/commits.rs | Six disposable repository tests cover switch and deletion, nested ancestors, stale previews, project and worktree restore, lost protected branches, incomplete removal and altered Git metadata. |

The Node reference test in src/main/tauri/devShellProjectFolder.test.ts
records an intentional difference. Reopening the daily session after branch
deletion returns a conflict and leaves the project archived. The daily
sidecar, renderer, native permissions and database schema are unchanged.

## Verification

Parallel subagents handled history replay, initial regression tests, review
and verification. The team tool was unavailable. Branch listing and preview
renewal both reproduced conflicts before integration. All six cases passed
afterward.

| Check | Result |
| --- | --- |
| Audit4h | Git and filesystem review passed with no blocking findings. |
| Verify4h | Independent runs passed 43 primary and 38 workspace tests. The filters overlap. |
| Compatibility | 71 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 155 reference tests passed across nine files. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed including 532 tests and the frontend build. Browser data and chunk size warnings remain. |
| Rust | 441 passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev both reached renderer bootstrap and exited with status 0. |

## Limits and rollback

The prototype checks observable state and cannot distinguish Git commands
that leave the same evidence. It rejects missing unmerged tips, loss of main
or registered worktree branches and unsupported packed refs. Phase 4 remains
open. The historical gate script and private walkthroughs are unavailable.
A fresh-copy full verification and human approval remain outstanding before
activation.

To roll back, restore Phase 4g history and primary validation, return the
packed-refs constant to private visibility and remove the new tests and
documentation. No schema or journal migration is needed.
