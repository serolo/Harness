# Phase 4i implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Phase 4h](rust-sidecar-phase-4h-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#external-local-branch-renames)

## Outcome

The private Rust prototype now follows an external rename of a previously
observed local branch. Renaming the active branch invalidates the outstanding
archive preview. Project restore follows the new name, preserving the original
commit and dirty files. An inactive branch can move to a new name without
changing the active checkout, even when the two branches have different tips.

## Implementation

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime/storage.

| Files | Changes |
| --- | --- |
| profile/history.rs and profile/history/rename.rs | Match the moved branch log by inode. Verify its original contents, the exact appended rename and unchanged tip. Require paired HEAD records for an active rename and unchanged HEAD evidence for an inactive rename. |
| profile/primary_delta.rs | Check for a single completed move before interpreting missing refs as deletions. Require unchanged config bytes, unrelated Git metadata and checkout registrations. |
| tests/primary/commits.rs and tests/primary/commits/renames.rs | Six tests cover active and inactive renames, dirty checkout, recovery, reversal, altered evidence, overwrite attempts and protected names. |

The Node test in src/main/tauri/devShellProjectFolder.test.ts records the
daily shell's existing conflict during restart. The workspace stays archived
and Git retains the new branch name. No renderer permission, shared type,
database schema, daily runtime code or managed rename intent changed.

## Verification

Parallel subagents handled reflog checks, initial regression tests, security
review and independent verification. The team tool was unavailable. Both
valid workflows reproduced conflicts before integration. All six rename
tests passed afterward.

| Check | Result |
| --- | --- |
| Audit4i | Git and filesystem security review passed with no blocking findings. |
| Verify4i | 49 primary and 38 workspace tests passed independently. The filters overlap. |
| Compatibility | 77 storage and 15 reads tests passed including Node comparisons. Route inventory and offline capture matched. |
| TypeScript | 156 reference tests passed across nine files, including 36 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed including 532 tests and the frontend build. Browser data and chunk size warnings remain. |
| Rust | 447 passed. Four default skips cover two subprocess entry points and two Node comparisons exercised separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Desktop | npm run dev and npm run tauri:dev reached renderer bootstrap and exited with status 0. |

## Limits and rollback

The observer accepts one rename between snapshots. It rejects case-only
moves, overwrites, changes to main or registered worktree branches, and
renames accompanied by other Git metadata changes such as an intervening
commit. The owner must perform the rename in the disposable repository.
App-issued renames remain limited to the linked Development branch.

Phase 4 remains open. The historical gate script and private walkthroughs
are absent. A fresh-copy full rerun and human security approval remain
outstanding before activation.

To roll back, remove the external rename module and tests and restore
Phase 4h primary delta and history logic. No schema or journal migration
is required.
