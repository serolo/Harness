# Phase 4b implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [First workspace slice](rust-sidecar-phase-4-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#linked-branch-rename)

## Outcome

The test-only Rust Development session supports `workspace:update` with
`renameBranch: true` on its active linked worktree. A rename preserves the
feature namespace, original source reference, checkout path and primary branch.
The display label can change without a Git operation when it produces the same
slug. The branch and workspace metadata commit together in SQLite. The owner
receives the status change, if any, followed by the updated workspace.

## Implementation

Native paths are relative to spikes/tauri-dev-shell/src-tauri/src/runtime.

| Area | Change |
| --- | --- |
| workspace.rs and workspace/lifecycle.rs | Match the Node naming rules with Unicode NFKD, ASCII slug generation and the 63-character limit. Use the verified current branch in lists, retained archive and restore. |
| storage.rs and storage/profile.rs | Bind the original commit and directory identities. Check the exact workspace registration and case-insensitive protected branch and path claims inside an immediate transaction. Use a separate pinned intent file in the disposable services directory. |
| storage/profile/rename.rs | Sync the intent before invoking Git. Compare it to the live session's record at each transition. Verify the result before SQL commit. Reconcile against the committed row before clearing the intent or admitting a replacement worker. |
| storage/profile/transition.rs | Validate the permitted file changes, including loose refs, linked HEAD, reciprocal pointers, unchanged configuration bytes and exact reflog additions. Reject unrelated changes. |
| session/grants.rs | Retire outstanding archive previews and Combined replies on rename admission. Actual Git moves permanently invalidate the original Combined evidence for this session, including moves that are reversed. |
| Cargo.toml and Cargo.lock | Pin unicode-normalization 0.1.26 as a development dependency. No application dependency, schema, bridge or permission change. |

## Recovery rules

| Observed state | Action |
| --- | --- |
| Original branch in Git and SQLite | Verify both and clear the pending intent. |
| New Git branch with original SQLite row | Verify the exact move, reverse it and verify the reversal. |
| New branch in both stores | Keep the committed result and clear the intent without repeating the operation or publishing events. |
| New SQLite branch with original Git ref, conflicting retained checkout, changed intent or unexpected files | Refuse recovery and retain the uncertain profile for diagnosis. |

The recovery boundary is a worker restart while the session still owns the
original descriptors. A fresh app launch creates a new disposable session.
The transition check was exercised with Apple Git 2.39.5. Unexpected Git
layouts or reflog formats fail closed.

## Review and verification

Parallel subagents handled the Git transition validator, independent session
tests, security review and verification. The team tool was unavailable. The
integration owner implemented the intent, transaction, recovery, grant changes
and additional failure tests.

Review4b identified a registration race and a missing retained-branch collision
check. Both regression tests failed on the initial implementation. They passed
after registration checks were added before the edit, before Git, before SQL
commit and during recovery. Review4b passed the corrected slice. Verify4b
independently reproduced the focused Rust tests and the shared Node fixture.

| Check | Evidence |
| --- | --- |
| Rust workspace | 22 passed, including lost replies, retained restore, stale previews, slug handling and revoked Combined authority after renaming back. |
| Storage and Git | 22 storage tests passed with the Node cross-open comparison. These include five rename recovery tests and a separate Git transition test. Real Git checks covered both checkout statuses and primary branch ownership. |
| Shared fixture | src/main/tauri/devShellWorkspace.test.ts and runtime/workspace/tests.rs exercised all five cases in scripts/runtime-parity/rename.json. |
| Additional compatibility | 15 Rust reads tests including the Node comparison, 22 Combined transport tests, route inventory and baseline chat capture passed. |
| Full suites | 376 Rust tests passed. Four entries are skipped by default and covered by the isolation harness and focused comparisons. The nine-file Node reference suite passed 149 tests. |
| Daily checks | npm run check passed typechecking, 532 tests and frontend build. Existing browser-data and chunk warnings remain. Both development commands reached renderer bootstrap in sequence and exited with status 0 using Node. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier, staging and git diff --check passed. |

## Limits and rollback

This is one Phase 4 increment. The daily app still uses Node. Managed creation,
destructive archive and recreation, project-folder registration recovery, streams,
Files, area Git, staging and workbench parity remain open. The historical
ci/harness-gates.sh and private walkthrough tools are absent. Named human security
approval is still required before activation.

To back out this increment, restore the preceding workspace and profile checks,
remove the rename journal and transition modules, and revert the development
dependency, lockfile, test and documentation changes for this slice. No schema
migration or user data conversion is required.
