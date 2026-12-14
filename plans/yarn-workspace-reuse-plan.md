# Yarn workspace dependency reuse

Extend the existing opt-in dependency snapshots to Yarn 2–4 with the node-modules
linker, including w2-platform. Keep npm behavior and frozen/shared signatures intact.

Sequential tasks in this session:
1. Extract dependency profiling with actionable, sanitized fallback reasons. Hash Yarn's
   lockfile, all discovered workspace manifests, config, patches/plugins and runtime.
2. Clone root and workspace-local dependency directories together. Rebase only links to
   declared workspace directories/bin targets; keep arbitrary escaping links forbidden.
3. Retain Yarn's relative node_modules state; let normal Yarn setup regenerate its transient
   install state. Preserve all existing target folders and roll back partial restoration.
4. Add regression tests for distinct source/target worktrees, nested dependencies, workspace
   bins, stale inputs and malicious paths; exercise real Yarn in an isolated fixture.
5. Update UI/docs, run focused and full gates, and record filesystem security review.

Acceptance: a compatible Yarn monorepo creates a snapshot after successful setup, then
restores all dependency roots into a different checkout with links resolving to that checkout.
Unsupported layouts and missing runtime tools explain why reuse was skipped. No existing
w2-platform dependencies, source files, setup scripts or settings are modified during testing.
