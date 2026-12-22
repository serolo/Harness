# macOS agent session PATH

Implemented [the plan](../plans/agent-session-path-plan.md) sequentially in one session.

## Tasks completed and files changed

1. Added a regression in `src/main/harness/claude-code.test.ts`. Before the fix the PTY launch selected a fallback Claude installation and missed the login-only CLI.
2. Moved workspace setupEnv and its tests to `src/main/process/withLoginPath.ts` and its test file. Updated workspace index, setupSteps and AGENTS.md. Main registration shares a PATH probe between Claude and Codex. The executable helper and both adapters use that PATH for lookup and launch.
3. Documented the behavior in the harness AGENTS.md and verified the built launcher.

## Validation and acceptance

- Format, lint, typecheck, tests, build, dispatch isolation and dependency verification passed with Git 2.50.1. 2,288 tests passed and three skipped. Apple Git 2.39.5 failed two unrelated workspace recovery tests in the focused run. The advisory audit reported 51 findings.
- An isolated zsh profile supplied a temporary nvm bin directory. Both provider fixtures launched a bare wizard mcp command through the built PTY launcher using real Node v25.9.0. The installed Wizard service on the affected machine remains unverified.

## Process execution and MCP security review

The bounded shell probe runs a constant command from home. Only absolute PATH entries cross the boundary. Each launch refreshes the sanitized child environment. No global PATH mutation, new shell interpolation, credential logging, MCP registration edits or IPC changes. Restart Harness to refresh the snapshot.

Ready for review. No plan deviations.
