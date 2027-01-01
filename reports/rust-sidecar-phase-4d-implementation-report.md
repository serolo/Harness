# Phase 4d implementation report

[Task 4](../plans/rust-sidecar-removal-plan.md) · [Managed recovery](rust-sidecar-phase-4c-implementation-report.md) · [Reproduction commands](../scripts/runtime-parity/README.md#project-folder-registration-and-recovery)

## Outcome

The private Rust session registers its primary repository as a project workspace.
Create, archive and restore modify SQLite metadata only. The primary checkout
never enters the managed registry or gains a terminal grant. A delivered archive
preview binds the workspace row, document, settings revision and expiry. Archive
always retains the primary repository, including with Delete enabled. Multiple
archived rows can share that repository. Only one can be active.

## Implementation

Paths in the table are relative to spikes/tauri-dev-shell/src-tauri/src.

| Files | Change |
| --- | --- |
| runtime/workspace.rs, runtime/workspace/folder.rs | Route by validated location. Enforce the project request shape, name rules, harness settings and live claims. Publish projected replies and events only after commit and a matching reread. |
| runtime/storage/folders.rs, runtime/storage.rs, runtime/storage/profile.rs | Check primary ownership against the pinned repository and the session's committed and proposed registrations. Verify the closed database before managed and branch recovery. |
| runtime/workspace/lifecycle.rs, runtime/storage/profile/managed.rs | Check ownership inside seed edits, rename and interrupted managed archive repair before commit. |
| runtime/workspace/managed.rs | Reassign a linked workspace's advisory port on restore if a live primary workspace claimed it during archive. |
| runtime/reads.rs, runtime/reads/models.rs, runtime/reads/settings.rs and settings/schema.rs | Reuse the format-control check and validate project get and list results with the existing native validator. |
| supervisor.rs, project_folder.rs | Make the existing validator available to the test-only runtime. Daily routing and response policy stay unchanged. |
| runtime/workspace/tests/folder.rs, runtime/storage/tests/folder.rs and their test parents | Cover session behavior, registration integrity, interruption and recovery order. |

The Node reference in src/main/tauri/devShellProjectFolder.test.ts now also
recovers two archived rows, checks for event replay and verifies that a second
owner cannot restore while the first is active.

## Recovery

The profile retains registration metadata across worker replacement. Before
commit, the only permitted change is one validated registration. SQLite determines
whether the old or proposed state survived. Recovery accepts the matching state
without replaying SQL, Git or events. A substituted HEAD, changed path, unexpected
row or conflicting claim prevents admission. A forged archived project path also
blocks pending managed cleanup before Git can remove a provisional checkout.

## Review and verification

Parallel subagents handled the metadata commands, independent storage and session
tests, security review and verification. The team tool was unavailable. The
integration owner handled registration tracking, recovery, routing, compatibility
checks and regression fixes.

Audit4d found that an SQL trigger could redirect a project during a seed edit or
managed archive repair. The seed edit regression failed before the fix. Both paths
now validate the registration before commit, and failed repair preserves its
intent. A second failing test reproduced an advisory port collision after restore.
Both regressions passed after correction. Audit4d passed the revised transaction
checks. Verify4d independently ran the workspace and folder filters.

| Check | Evidence |
| --- | --- |
| Rust focused | 35 workspace tests and 20 folder tests passed. These filters overlap. |
| Compatibility | 41 storage and 15 reads tests passed including the two Node comparisons. The runtime route inventory and offline chat baseline matched. |
| TypeScript | 151 tests passed in nine reference files. The final project-folder rerun passed 31 tests. Runtime and Combined transport passed 203 tests. |
| Daily build | Staging, typechecking, 532 tests and frontend build passed. Existing browser-data and large-chunk warnings remain. |
| Rust full | 408 passed. The four default skips are two isolation entry points and two separately run Node comparisons. |
| Tooling | Locked Cargo check, rustfmt, Clippy, targeted ESLint, Prettier and git diff --check passed. |
| Launch | npm run dev and npm run tauri:dev reached renderer bootstrap sequentially and exited with status 0. |

## Boundaries and rollback

This prototype handles only the original clean, sealed main checkout. Unexpected
branch or content changes still deny admission. The Node reference also supports
dirty previews and switching attached branches. Those cases, external folder
selection, stream delivery, terminal integration and the wider workbench remain
outside this increment. The registry admits up to 4,096 project rows and lives
only as long as its owning session. A new app launch starts a fresh disposable
profile. The daily app still uses Node.

The historical ci/harness-gates.sh and private walkthrough tools are unavailable
in this derivative. Human security approval is still outstanding before activation.

To roll back, restore the Phase 4c registration, workspace, read and supervisor
checks and remove the project-folder modules, tests and associated documentation
edits. No schema, dependency or user data conversion is required.
