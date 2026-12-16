# Saved script groups implementation report

## Plan and delivery

The work follows [the saved script groups plan](../plans/script-groups-plan.md). The user chose saved selections. Two coding agents handled the terminal and project settings UI in parallel. A test author wrote the renderer regression tests. The lead integrated the shared types, main process changes, native tests and Playwright coverage. Separate code-review and verifier agents checked the result.

## Changes

| Task | Outcome |
| --- | --- |
| Save named selections | Added ScriptGroupsEditor.tsx and wired it to RepoScriptsEditor.tsx at lines 302–308. The existing project setting stores memberships with each script and supports overlapping groups. |
| Keep actions available only while idle | TerminalPanel.tsx lines 54–95 and 185–320 filter the menu and render groups. terminalStore.ts lines 72–91 and 113–185 reserve actions per workspace. startWorkspaceScripts.ts links startup output with the corresponding scripts. |
| Track real action lifetime | TerminalTab.tsx and useTerminal.ts lines 142–254 bind one stream to each action run. An exited action keeps its output for inspection and rerun. Open a local tab for a persistent shell. |
| Resolve saved programs in main | src/main/ipc/terminalActions.ts builds the menu and validates IDs. register.ts lines 1980–2054 wires resolution and cancellation. src/main/pty/index.ts lines 116–161 and 256–258 handle action arguments, exit and close confirmation. |
| Keep contracts compatible | Optional fields appended to src/shared/settings.ts and src/shared/ipc.ts, plus validation in src/main/settings/schema.ts line 81. No new channel, renderer privileges, dependencies, or database schema change. |
| Document the behavior | Added src/renderer/features/terminal/AGENTS.md and [the local review](script-groups-review.md). |

## Verification

The original regression test in TerminalPanel.test.tsx failed because the launched API script remained in the menu. Four additional tests caught reorder, automatic lifecycle and duplicate-name issues during review. They now pass. Other focused coverage includes RepoScriptsEditor.test.tsx, useTerminal.test.ts, src/main/ipc/terminalActions.test.ts and src/main/pty/index.test.ts.

- [x] Project Actions saves and edits groups of at least two distinct custom scripts. Setup and Archive remain individual actions.
- [x] Launching a group opens separate terminals concurrently, skips active scripts, and hides fully busy groups. The managed runner's run mode is unchanged.
- [x] Finished, failed or stopped actions return to the menu. Existing output remains available. Rerun waits for the earlier process to exit.
- [x] The real Electron workflow in e2e/script-groups.spec.ts creates a disposable repository, saves a selection through the UI and checks actual output files. Two launches produced one server start and two builds. Stopping the server restored the menu entry.

## Review scope and limits

IPC, terminal execution and settings received a named security pass. The renderer remains sandboxed. Script tracking applies to configured actions launched through Harness. Commands typed in an unrelated local shell are not attributed to scripts. Windows-specific quoting has a native regression test that requires a Windows runner. The pre-existing Claude context changes remain separate in the working tree.

## Final validation results

| Check | Result |
| --- | --- |
| Format, lint and typecheck | PASS |
| Vitest under Electron | PASS, 2,259 passed and 3 skipped |
| Production build, dispatch isolation and dependency verification | PASS |
| npm audit | Advisory, 53 findings in the existing dependency tree, including 17 high and 6 critical. No dependency edits. |
| Playwright on the final build | PASS, all 3 tests in e2e/script-groups.spec.ts and e2e/boot.spec.ts, including the renderer isolation check |

VERIFIED on macOS. All blocking checks in `bash ci/harness-gates.sh` passed.

## Run menu follow-up

The open dev app had loaded an earlier main process. The persisted group remained intact, and a fresh process loaded its seven members. TerminalPanel now renders groups before lifecycle and custom actions using a common horizontal divider. The new settings-refresh test failed on the original order and passed after the fix. All 15 TerminalPanel tests passed, and the full gate passed with 2,260 tests passing and 3 skipped. Playwright verified the first menu item, the 1px divider and Setup in second position, then exercised the group launch. A second disposable project with nine custom scripts, seven group members and placeholder commands showed the expected 7/7 entry.
