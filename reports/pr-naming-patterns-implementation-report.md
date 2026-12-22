# PR naming patterns

Implemented [the plan](../plans/pr-naming-patterns-plan.md) sequentially with the pending workspace improvements.

- Extracted the existing Jira pattern learner into `workspaceNamePattern.ts`. Added `prWorkspacePreferences.ts` and integrated it with NewWorkspaceDialog. Store per-project PR templates locally when the workspace row is created. Apply them on PR selection and keep fields editable.
- Added dialog coverage for successive PRs, a different project, invalid branch expansion, failed creation and returning to Manual. Updated the sidebar and workspace rules.
- During Electron verification the second PR initially failed because the first workspace had a custom name but retained its suggested directory. Added a failing database-backed IPC regression test and updated `workspace:suggestNames` to account for retained folder names and active branch names.

## IPC and workspace security review

The existing project-scoped query still validates the project ID and returns only suggested names. No filesystem operations or extra IPC capabilities were added. The renderer treats saved patterns as data and checks the resulting names. Main-process validation and checkout ownership checks remain in place. Human review remains pending.

## Validation

All blocking gates passed using Git 2.50.1. The suite passed 2,287 tests with 3 skipped. The advisory npm audit reported 51 findings. The built Electron app created PR 27, reloaded, applied the stored pattern to PR 42 and successfully created the second worktree and both review branches. The test used local Git refs and simulated GitHub account and PR list responses.
