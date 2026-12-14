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
- For the Run a PR locally preset, checkout completes before the project's lifecycle setup
  starts. The lifecycle command has its own run tab, followed by the selected scripts.
