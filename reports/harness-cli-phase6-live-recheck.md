# Phase 6 CLI and MCP live recheck

**FAIL for end-to-end readiness.** This supersedes the earlier focused pass for live acceptance.

## Findings

| Severity | Location | Evidence | Recommendation |
| --- | --- | --- | --- |
| High | src/main/harness/codex.ts:508 and src/main/pty-command-launcher.ts:63 | Five approved answers ended in startup errors. Captured negotiation reached thread/resume, then timed out waiting for turn/start. A 1,324-byte JSON frame succeeded after enabling raw stdin in the disposable launcher. A separate Electron node-pty probe delivered no complete line in canonical mode and all 1,325 bytes including newline in raw mode. | Use a pipe or configure raw input before sending Codex protocol frames. Test long and multibyte messages through a real PTY. Avoid automatic replay after a timeout. |
| Medium | src/main/control/batchCheckout.ts:29–41 | A tracked .codex symlink passed planning and created a workspace before the runtime guard refused it. No agent started. | Inspect the pinned .codex entry for Git mode 120000 during planning and checkout. Assert zero workspaces. |

## Acceptance evidence

- **Recovery passed.** CLI resume surfaced answer_failed. Retry reused the workspace and chat with a new attempt and question. Codex also used MCP resume_run, retry_run and get_run. A separate forced interruption was not tested.
- **Permission handoff passed with automated responses.** Default and cancel were both 0. Denial left zero answer claims and only the two initial turns. Approval reached manual Codex startup. The prompt disclosed project permissions, isolation, budgets and cancellation.
- **Independent resume passed only with a temporary transport workaround.** In run `375fc7aa-8f4a-4b8f-bf71-e5afc01ea19f`, the CLI answered the first question. The dependent task finished while the second remained open. Codex used MCP answer_question, wait_for_turn, resume_run and get_run for the second. CLI confirmed all three completed.
- **Checkout partial.** Run `8662d313-a28e-4383-839d-70fd2c6cc30c` warned about the regular Harness configuration during planning and returned codex_project_config with remediation before creating a workspace. The symlink case retained workspace `01a2c57d-a12c-72e9-8601-5f05bb1e11d1` with zero turns.

## Scope and security review

Ran the working Electron build, Rust debug CLI and MCP stdio server with Codex 0.180.0-alpha.5.1 on macOS. Used disposable Git clones of demo and Harness. Confirmed W2BT-26921, W2BT-26918 and W2BT-25756 associations in SQLite. Prompts exercised orchestration only. No ticket work or Jira edits. Ten completed turns and five errors. All four worktrees were clean before cleanup.

The temporary Electron copy enabled a private test endpoint, supplied a scoped grant and automated dialog responses. Jira metadata came from the live Atlassian connector because acli was absent. The final successful path used a temporary raw-mode launcher. Signed pairing, native approvals, native Jira lookup and Tauri remain unverified. The instance and disposable data were removed.

Independent code review covered grants, manual handoff, answer recovery and Git preflight. Lint and typecheck passed. Human review of PTY transport and checkout safeguards remains outstanding.
