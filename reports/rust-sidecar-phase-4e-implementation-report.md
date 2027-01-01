# Phase 4e implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Project registration](rust-sidecar-phase-4d-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#dirty-primary-checkouts-and-branch-changes)

## Outcome

The private Rust session can preview a dirty primary checkout, archive the
project without touching its files, and restore on the branch Git currently
has checked out. The existing current-branch and branch-list queries reflect
verified changes. The default and base branch remain main. A branch switch
is observed between requests. The app never issues a checkout to satisfy a
workspace request. No renderer API, native permission or database schema changed.

## Implementation

Paths below are relative to spikes/tauri-dev-shell/src-tauri/src/runtime.

| Area | Change |
| --- | --- |
| storage/profile.rs, storage/profile/primary.rs | Enumerate through held directories. Hash bounded file content, verify ownership and reject links. Admit primary changes only between operations without pending intents. Retire original Combined evidence and keep changed profiles out of automatic cleanup. |
| storage/profile/primary_delta.rs | Check index structure, blob contents, continuous checkout reflogs, new branch logs, loose refs and the original commit. Require unchanged configuration and linked checkout metadata. |
| storage/profile/managed.rs, rename.rs, transition.rs and worktree_delta.rs | Reserve headroom before Git. Keep the verified primary HEAD unchanged during linked mutations. Verify new linked indexes against the original clean index. |
| storage.rs, storage/folders.rs, workspace.rs and workspace/folder.rs | Bind stored registrations to the actual branch on create or restore. Preserve archive metadata. Recheck primary ownership during worker replacement and before publication. |
| workspace/primary.rs and workspace/process.rs | Use bounded porcelain v1 status with optional locks disabled. Count a staged and unstaged edit to one path once. Consume the second field of a rename or copy. Allow switch only in the private Git helper for fixtures. |
| session.rs and session/service.rs | Reject buffered workspace replies when a later request has admitted a different checkout revision. |
| workspace/managed.rs | Count only linked workspaces toward the managed capacity. |
| Cargo.toml and Cargo.lock | Use the already locked flate2 1.1.11 as a development dependency for bounded loose-object checks. |

## Review and verification

Parallel subagents handled Git metadata checks, status parsing, independent
storage tests, security review and verification. The team tool was unavailable.
The integration owner handled snapshots, registration, dispatch, linked
worktree compatibility, delivery checks and additional regression tests.

Review4e found two problems. A nearly full repository could leave a partial
managed create after Git increased metadata size. A later observation could
also make a stale buffered preview appear valid. Tests in storage/tests/primary.rs
reproduced both failures before the fixes. Git writes now reserve 64 KiB and
32 entries before writing intent. Replies recheck their observed revision
before delivery. Review4e passed both changes. Verify4e independently ran
the workspace and primary filters.

The Rust and Node cases in storage/tests/primary.rs and
src/main/tauri/devShellProjectFolder.test.ts exercise a switch to topic/other
with distinct staged and unstaged README contents. They verify rejection of the
old preview, retention of both versions and restore after worker replacement.
The Rust case also creates a sibling worktree based on the new branch.

| Check | Evidence |
| --- | --- |
| Focused Rust | 38 workspace tests and 25 primary tests passed. These filters overlap. |
| Compatibility | 51 storage and 15 reads tests passed including Node comparisons. Route inventory and offline chat capture matched. |
| TypeScript | 152 tests passed across nine reference files, including 32 project-folder tests. Combined and runtime transport passed 203 tests. |
| Daily build | Staging and npm run check passed with typechecking, 532 tests and frontend build. Existing browser-data and chunk-size warnings remain. |
| Full Rust | 421 passed. The four default skips are two isolation subprocess entry points and two Node comparisons run separately. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Launch | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and exited with status 0. |

## Boundaries and rollback

Only the disposable primary accepts ordinary edits. Linked checkout changes
still fail closed. The prototype follows attached branches at the launch
commit with verified Git checkout evidence. Detached HEAD, arbitrary new
commits, unexplained ref replacements, unsupported indexes and links are
rejected. The index reader supports regular files in Git v2 indexes with
an optional TREE extension. The repository snapshot and decoded blob checks
each have a 2 MiB budget. Status output is limited to 64 KiB. Primary edits
during an unresolved Git journal still require the exact recovery checks.
Externally changed disposable profiles are retained on shutdown. The tests
explicitly clean up their own synthetic roots.

The daily application still uses Node. Files, wider Git workbench operations,
stream integration and terminal parity remain open. The historical
ci/harness-gates.sh and private walkthrough tools are absent. Human security
approval remains outstanding before activation.

To roll back, restore the Phase 4d profile, workspace and session logic, remove
the primary validation and test modules, and revert the development dependency,
reference test and documentation edits. No schema migration is needed.
