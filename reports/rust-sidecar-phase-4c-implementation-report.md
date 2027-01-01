# Phase 4c implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Previous increment](rust-sidecar-phase-4b-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#managed-worktree-recovery)

The private Rust session now creates clean linked worktrees, archives with Keep
or Delete, and restores the original checkout from its retained branch. Delete
requires a delivered single-use preview bound to the workspace, the current
settings revision and a 30-second expiry. The primary checkout stays on main.
No renderer channel, dependency, database migration or daily backend changed.

## Implementation

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime.

| Area | Implementation |
| --- | --- |
| workspace.rs, workspace/managed.rs and workspace/lifecycle.rs | Validate branch, base, slug and occupancy. Use immediate transactions, check raw path and owner claims after SQL triggers, and return projected events after successful settlement. |
| reads.rs and reads/settings.rs | Resolve a workspace by ID and obtain the default harness. |
| session/grants.rs | Invalidate pending previews and Combined selections on mutation admission. Deny archive without a collected preview. |
| storage.rs and storage/profile.rs | Gate deletion on owner authorization. Check the session registry against SQLite at startup, before commit and on ping. Preserve the original seed evidence separately from the current checkout. |
| storage/profile/managed.rs and storage/profile/rename.rs | Sync a pinned intent before Git and compare it to the session plan. Verify restored identities before later branch operations. |
| storage/profile/worktree_delta.rs and storage/profile/transition.rs | Check reciprocal pointers, HEAD, loose refs, index, README, reflogs and permitted metadata transitions against the sealed disposable repository. Reject unrelated changes. |
| workspace/tests, storage/tests and their parent modules | Exercise lifecycle behavior through the private session and inject errors and interruptions at the Git and SQLite boundary. |
| src/main/tauri/devShellWorkspace.test.ts at the repository root | Extend the Node cancellation reference to a nested branch, also exercised in Rust. |

## Recovery decisions

| Verified state | Action |
| --- | --- |
| Create without a committed row | Remove the provisional checkout and only the branch created for this operation. |
| Restore with the row still archived | Remove the provisional checkout and preserve the existing ref. |
| Remove completed but SQLite failed during live dispatch | Recreate the original clean checkout before admitting another request. |
| Worker replaced after removal but before SQL commit | Complete the archive and clear the checkout path. |
| Matching committed state | Adopt it without replaying writes or events. |
| Altered intent, redirected path, unexpected Git files or conflicting claims | Refuse the transition and retain uncertain evidence. |

The worker must still belong to the session holding the original descriptors,
snapshot and plan. Journal bytes never supply a checkout path or Git argument.
A new app launch starts another disposable profile.

## Review and evidence

Parallel subagents handled SQL and projections, Git transition checks, independent
tests, security review and verification. The team tool was unavailable. The
integration owner handled dispatch, grants, journal settlement, additional
regression tests and the combined checks.

Audit4c reviewed Git execution, filesystem ownership, SQLite recovery and grants.
The first implementation allowed a differently cased ref namespace and a trigger
to redirect a native path hidden by projection. Both regressions failed before
the fixes and passed afterwards. A further test reproduced a changed registration
surviving restart. The session now verifies those registrations and reserves
archived branches even when their checkout paths are null. Audit4c passed the
revised checks. Verify4c independently reran all 28 workspace and two worktree
transition tests.

| Check | Evidence |
| --- | --- |
| Focused managed tests | 14 passed on disposable repositories using Apple Git 2.39.5. |
| Cross-runtime checks | 32 storage and 15 reads tests passed including the two Node comparisons. Route inventory, baseline chat capture and 22 Combined transport tests passed. |
| Full suites | 392 Rust tests passed. The four default skips are two isolation subprocess entry points and the two separately run comparisons. The Node reference suite passed 150 tests in nine files. |
| Daily build | Staging and npm run check passed, including 532 tests, typechecking and frontend build. Existing browser data and chunk size warnings remain. |
| Daily launch | npm run dev and npm run tauri:dev reached renderer bootstrap in sequence with Node and both exited with status 0. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |

## Scope and rollback

This test-only increment supports new local branches from registered bases.
It reserves deleted checkout slugs, branches and advisory ports for restore.
The prototype limits additional workspaces to 16 and new branch depth to six
components. It does not probe host sockets. Git transition checks require the
expected Apple Git layout and macOS index verification. Unknown layouts fail
closed. The daily application still runs the Node sidecar.

Existing-branch attachment as a separate new workspace, streams and PTY drain,
project-folder recovery, Files, area Git, staging and broader workbench parity
remain open. The historical ci/harness-gates.sh and private walkthrough tools
are absent. Human security approval is outstanding before activation.

To roll back this increment, restore the Phase 4b session, profile, read and
workspace modules, remove the managed modules and tests, and revert the
associated Node reference and documentation edits. No migration or user data
conversion is needed.
