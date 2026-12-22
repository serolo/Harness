# Remember PR workspace names

## Execution Strategy

Sequential. Reuse the Jira pattern learner. Save workspace and branch templates on persisted PR creation, scoped to the project. Substitute PR number, title and normalized title on selection. Keep names editable and preserve generated fallbacks, manual entry, worktree naming and Jira preferences.

## Validation Gate

Exercise successive PRs, failure, project isolation and safe fallback in tests. Run bash ci/harness-gates.sh and verify in Electron.
