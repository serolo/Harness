# Plan for saved script groups

## Goal and acceptance criteria
- Hide starting and running scripts from Terminal → Run per workspace, including startup scripts. Restore them on completion, failure, stop or close.
- Let the user save named selections in project Scripts and launch the available members together, each in its own tab. Exclude setup/archive from groups. Preserve individual actions and Configure.
- Keep interactive input, stop, rerun, clear and tab close. Avoid duplicate launches from overlapping groups and stale tabs.

## Affected files and ordered tasks
1. Exercise the current menu first in src/renderer/features/terminal/TerminalPanel.test.tsx (existing single launch around 220–268). Add settings editor and lifecycle coverage. Validate with node scripts/vitest-electron.mjs run src/renderer/features/terminal src/renderer/features/settings/RepoScriptsEditor.test.tsx.
2. Extend NamedScript (src/shared/settings.ts 23–32) and namedScriptSchema (src/main/settings/schema.ts 72–82) with optional groups on each row. Preserve atomic scripts.run writes and the unrelated current edits. Add group editing to RepoScriptsEditor.tsx (80–end). Validate with the settings tests.
3. Append optional scriptName and groups to TerminalActionInfo and actionId to PtyOpenArg (src/shared/ipc.ts 1484 and 1351). Use src/main/ipc/terminalActions.ts and register.ts (1977–2041) to resolve only configured actions in main. Use the existing typed pty:open stream for one action lifetime, with shell arguments passed separately. Preserve plain local shells and the error boundary. Test with node scripts/vitest-electron.mjs run src/main/ipc/terminalActions.test.ts src/main/pty.
4. Wire workspace-scoped state and group launches through TerminalPanel.tsx (47–261, 522–600), terminalStore.ts (20–48,82–134), startWorkspaceScripts.ts (27–46), TerminalTab.tsx and useTerminal.ts (174–246). Guard reruns and restore availability on stream settlement. Validate with terminal tests and Playwright in a disposable project.
5. Document behavior in terminal/AGENTS.md and record evidence and named security review in reports. No DB schema change.

## Execution strategy
Medium complexity, evaluator-optimizer. Parallel subagents because TeamCreate is unavailable. Test author owns renderer unit tests, coder owns terminal renderer implementation and another coder owns settings UI. Lead integrates main and shared changes, plays through the UI and runs gates. Independent code review and verifier cover execution, settings and typed IPC. Key risks include stale group membership, duplicate launches, process cleanup and preserving unrelated local edits. Confidence 8/10.

## Execution bounds
30 minutes or 40 planning calls. Stop for 10 minutes without findings or two failures of the same planning dependency.

## Validation gate
Run bash ci/harness-gates.sh format lint typecheck and bash ci/harness-gates.sh. Check append-only contracts, renderer isolation and no command construction from group names.

## Follow-up on Run menu visibility

The development main process predates group support. The stored project has a seven-member group among nine valid scripts. Verify its shape against current code without running user commands. Use a sequential renderer change in TerminalPanel.tsx lines 265–329. Add a failing test for a group first after settings refresh with a horizontal separator before lifecycle actions. Extend e2e/script-groups.spec.ts to save a group in the presence of Setup and check ordering, separator and launch. Verify with focused tests, full gates, and Playwright. Restart the user's running development app only with permission, because that closes open terminal sessions.
