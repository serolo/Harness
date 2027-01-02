# Workspace lifecycle notes

- Before archive preview or removal, distinguish a registered Git worktree from an
  unregistered leftover directory. A registered worktree with a missing `.git` pointer may be
  repaired with `git worktree repair` before status/removal.
- Treat files in an unregistered app-managed worktree directory as changes in the archive
  preview. Archive may recursively remove that orphan only when its parent is exactly the
  current or legacy app-managed worktree root.
- Never fall back to filesystem deletion for an arbitrary persisted path. Paths outside those
  managed roots must fail closed with a typed error.
- Create-from-Jira resolves the work item through ACLI before Git work starts and passes a
  main-only trusted snapshot into workspace persistence. The workspace row and Jira cache
  columns are inserted together; renderer-provided summaries are never persisted.
- `sourceKind/sourceRef` are immutable creation provenance for Jira-seeded workspaces.
  Detaching or replacing the active `jiraIssue` association must not rewrite that history.
- Workspace setup steps resolve saved script names against main-process project settings
  before checkout. Readiness uses a bounded TCP check on IPv4 loopback, and each script
  starts in the persisted checkout with the project environment. ProcessRegistry owns
  the startup sequence and child processes for archive and application shutdown.
- Named startup scripts use their own stream after workspace creation completes. Readiness
  completes setup while the stream continues carrying each server's output until it exits.
- Run a PR locally uses the same embedded creation stream as other workspaces.
  Run project setup once after checkout. Only explicitly selected startup scripts
  may open run tabs, and only after successful creation.
- Folder reuse is opt-in via `workspace.reuseFolders` and runs before lifecycle setup on
  creation/recreated restores. Never overwrite existing paths or reuse tracked folders.
  Generic sources live in the project checkout; dependency sources are app-owned snapshots.
- npm and Yarn `node_modules` are clone-only. Match the dependency fingerprint before reuse,
  seed only after successful setup with unchanged inputs, and serialize snapshot reads and
  replacement per project. Keep one variant, outside worktrees, so archive cannot delete it.
- macOS Node forced reflinks return ENOSYS: use native clone copying only after APFS and
  same-device checks. Other platforms require forced reflinks. Preserve only confined relative
  links when cloning; reject linked ancestors and metadata paths. Native cp may fall back on
  individual clone failures. Document any changes to these filesystem assumptions.
- Setup still runs; `HARNESS_REUSED_FOLDERS` describes reuse for managed lifecycle scripts.
  Recreated restores with reuse enabled run setup and surface failure as `needs_attention`.
  PR creation uses the same snapshot read and write rules. See
  `docs/workspace-folder-reuse.md` for configuration and supported dependency layouts.
- Yarn 2–4 with `nodeLinker: node-modules` includes every discovered workspace manifest,
  pinned runner/configuration/plugins/patches and runtime in the fingerprint. Config maps
  use Yarn's `valueDefinition` representation; unset config values may omit `effective`.
- Snapshot root and workspace-local dependency directories as one installation. Restore
  none if any target dependency folder exists; remove owned earlier clones if a later clone
  fails. Keep source files out of snapshots: only empty workspace/bin placeholders allow
  cached links to resolve. Rebase only declared workspace/bin links and links between
  dependency roots; validate targets against the freshly discovered profile on restore.
- Keep node_modules/.yarn-state.yml with its relative locations, but do not copy Yarn's
  transient .yarn/install-state.gz. Normal `yarn install --immutable` refreshes that state.
  Do not suggest skipping Yarn setup solely because root node_modules exists.
- On macOS use `withLoginPath` for lifecycle setup, dependency probes and startup
  steps. Resolve PATH once per sequence from the user's interactive login shell
  at home, before applying project variables. Respect explicit project PATH.
  Never forward startup output or import other profile variables. Keep the
  commands themselves in the existing non-interactive script runner.
- Generated city suggestions must account for retained worktree folder names
  independently of editable workspace names and branches.

## CLI workspace operations

Keep CLI mutations in the main process and route creation through the shared workspace manager. Resolve Jira before Git and pin PR checkout to the approved head. Persist the workspace ID before setup so interrupted requests can be reconciled without replaying repository code. Only explicit open requests should change selection.

Keep restricted Git execution scoped to the operation. Check effective filters in the actual checkout before archive status, including worktree-local config. Recheck the approved snapshot after the dialog and validate removal again after script execution and process shutdown. Retain managed-root and orphan checks.

For CLI and MCP creation, preview effective project Setup and named startup steps without exposing commands or environment values. Read settings without migrating legacy files. Ask before Jira lookup. Recheck project path and settings after approval, then pin the reviewed snapshot through checkout. Only an explicit empty list disables setup. PR creation also requires resolving the repository and commit before approval, rechecking the PR and verifying the fetched SHA.

For setup-capable creation, all PR creation and archive, call the control server's mutation callback only after validating the approved preview, immediately before entering the workspace manager. That callback durably reserves the request ID. Denied or stale previews can safely retry with the same ID. After mutation begins, keep the reservation even if completion is uncertain.

For Codex batches, preview available local trees without network access. Recheck
the resolved source after fetch and before adding a worktree. Use the inspected
commit for the checkout, retain the named base in workspace metadata and verify
PR heads against the approved SHA. Inspect the pinned tree entry for `.codex`
itself and reject symlink mode `120000` even when the nested configuration path
is absent. Git does not traverse symlinks during tree inspection.
The checked-out filesystem and its ancestors
must still pass the Codex policy before creating a chat or running the provider.

For existing-workspace control Setup, reserve the grant's request ID only after live approval and revalidation. Hold the main-only setup claim across lifecycle work and named steps. Only the owning sequence can start scripts during that claim. Recheck the approved settings and Git identity before each launch. Report ordered outcomes only. A loopback connection cannot establish ownership. After a restart report unfinished work as unknown and never resume automatically.

Check live checkout ownership across projects at preview and immediately before admission. Use directory identity as well as the workspace ID for lifecycle claims. Restore must check ownership even when the archived checkout was retained. Keep Setup IDs and creation request IDs unique within the granting client's operation watch namespace, including approved creations still awaiting durable admission.

A registered project may itself be a linked worktree. Compare canonical Git common directories returned by bounded local Git queries for the project and selected checkout. Keep the worktree registration, root and HEAD checks independent of that comparison.

Reserve the creation destination and check live ownership before Git populates it, including when an existing workspace directory has disappeared. Add the new directory identity to the reservation after checkout. Recheck ownership inside the persistence cleanup boundary. Signal termination has no numeric exit code and marks a newly created workspace as needing attention.
