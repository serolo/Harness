# Workspace folder reuse — implementation and verification

This records the initial npm implementation. Yarn monorepo support and subsequent
validation are recorded in `reports/yarn-workspace-reuse-implementation-report.md`.

## Delivered

Project settings under **Projects → Actions → Workspace folder reuse** now configure
clone or shared-link folders. Settings use the existing validated project-settings IPC
and persistence. The shared contract has additive fields/types only; no database migration,
new dependencies, preload changes, or renderer privileges were required.

Creation and recreated restores attempt reuse before setup. Existing folders and preserved
checkouts are kept. Archive removes workspace copies/links without deleting persistent sources.
Root npm dependencies use a compatible, project-owned snapshot and copy-on-write only;
one snapshot is retained per project. Failed setup never publishes a snapshot.

See `plans/workspace-folder-reuse-plan.md` and `docs/workspace-folder-reuse.md`.

## Verification evidence

- Focused Electron tests: **133 passed** across filesystem/snapshot, real Git/SQLite
  lifecycle, editor and SettingsPanel IPC integration tests.
- Real filesystem tests demonstrate independent writes after APFS cloning, preserved internal
  relative symlinks, removal of failed partial copies, preservation of existing destinations,
  refusal of escaping source/ancestor links and tracked files, and reuse across different
  workspace paths. No new tests were skipped on this Mac.
- Real workspace create → setup → archive → restore proves setup sees the linked folder,
  archive retains its source, and recreated restore reinstates it before setup. A failed install
  leaves no snapshot; failed restore setup marks the workspace `needs_attention`.
- Editor tests drive path/mode controls and verify a project-scoped `settings:setProject`
  request. Main schema tests reject traversal, overlapping paths and shared dependency installs.
- Final full `bash ci/harness-gates.sh`: **PASS**, exit 0. Formatting, lint, typecheck,
  **219 test files / 2,226 tests (no skips)**, production build, dispatch isolation and
  dependency verification all passed. The advisory audit reports 51 dependency findings
  (28 moderate, 17 high, 6 critical); package manifests/lockfile were not changed.

## Named review: filesystem and settings security — Codex

- All subprocesses introduced here use argument arrays, fixed commands and bounded timeouts.
  No repository-derived shell strings are constructed. npm configuration/environment are
  hashed; cache metadata contains only a digest and fallback logs omit subprocess errors.
- Paths are portable relative folders, with traversal, metadata and dependency-subdirectory
  exclusions. Main validates settings independently of renderer validation. Existing destinations
  are never intentionally overwritten. Ancestors and cache children must be real directories.
- Cloning rejects external/absolute internal links, uses exclusive destination creation and
  removes owned partial clones on failure. Snapshot publication/read is serialized per project.
- macOS: Node forced reflinks returned ENOSYS in a real probe. Native `cp -cRpP` is used after
  APFS/same-device checks and source validation. Unlike a kernel-enforced force-clone API,
  this command can still fall back on individual clone failures; documented explicitly.
- These filesystem checks are not a sandbox against another process concurrently replacing
  directory ancestors. Shared-link mode intentionally permits writes to the persistent source.
  This is an explicit project opt-in, with that behavior explained in the UI.
- Native dependency compatibility assumes the runtime selected by PATH and reproducible setup.
  Custom scripts selecting runtimes or generating dependencies from other changing inputs
  must leave dependency reuse disabled. Monorepos/local dependencies remain unsupported.

## Rollback / operational limits

Remove configured folders to disable future reuse. Existing clones are independent; existing
shared links retain their semantics. The dependency snapshot can be deleted with Harness closed.
No schema rollback is required. The separate PR startup flow consumes snapshots but does not
seed them. Setup must avoid an unconditional install to retain reused dependencies.

Implementation and review were sequential in this session; no separate agent or human review
is claimed. No merge, deployment or user project configuration was performed.
