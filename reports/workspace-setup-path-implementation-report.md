# Workspace setup PATH on macOS

Implemented [the setup PATH plan](../plans/workspace-setup-path-plan.md) sequentially.

## Changes and acceptance

- Reproduced the missing Node runtime probe and Yarn command in a real WorkspaceManager creation test with a minimal PATH.
- Added `src/main/workspace/setupEnv.ts` and used it in `index.ts` and `setupSteps.ts` for workspace creation, dependency reuse, recreated restores and startup sequences. Documented the rule in the workspace AGENTS.md.
- Added `setupEnv.test.ts` and expanded `index.test.ts` to cover login and interactive initialization, explicit overrides, missing shells, non-macOS inheritance and isolation from profile output and variables.

## Validation

All blocking gates passed with Git 2.50.1. The focused suite passed 69 tests. The full run passed 2,283 tests with 3 skipped. The advisory npm audit listed 51 findings.

A disposable Electron profile with the system-only PATH created two worktrees in a temporary Yarn monorepo. Only the test zsh profile exposed Node 25.9.0 and Yarn 4.9.2. Both ran yarn workspaces focus --all offline via a nested shell script and ended idle. The first saved the dependency snapshot and the second reused it. The original project was not available for testing.

## Process and workspace security review

The probe runs a fixed argument array in the home directory before project variables are applied. It bounds runtime and output, discards startup chatter and accepts only absolute PATH entries. No process-wide mutation, new IPC, database changes or filesystem deletion paths. Existing non-interactive script execution and project PATH overrides remain intact. A broken or slow shell profile falls back to the inherited PATH. Human review remains pending.
