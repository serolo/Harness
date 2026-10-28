# Workspace lifecycle notes

- Before archive preview or removal, distinguish a registered Git worktree from an
  unregistered leftover directory. A registered worktree with a missing `.git` pointer may be
  repaired with `git worktree repair` before status/removal.
- Treat files in an unregistered app-managed worktree directory as changes in the archive
  preview. Archive may recursively remove that orphan only when its parent is exactly the
  current or legacy app-managed worktree root.
- Never fall back to filesystem deletion for an arbitrary persisted path. Paths outside those
  managed roots must fail closed with a typed error.
