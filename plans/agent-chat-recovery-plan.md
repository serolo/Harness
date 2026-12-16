# Agent chat recovery

When Harness exits during a manual agent turn, the next launch must release that tab and make the interruption visible. Only an explicit Resume starts work. It creates a follow-up turn in the same chat asking the agent to check progress and avoid repeating completed actions. No command replay, terminal restart, scheduled task changes, schema or IPC additions.

## Execution Strategy

Parallel subagents, with independent regression tests before fixes. Preserve existing edits.

1. Test-author owns new repository regression tests under src/main/db/repos and additions to src/renderer/features/chat/ChatPanel.test.tsx. Exercise orphaned manual streams, idempotence, scope, no automatic send, continuation with and without session, tab isolation, and newer turns. Demonstrate red.
2. Main coder owns src/main/db/repos/turns.ts and src/main/index.ts around line 402. In a startup-only transaction reconcileInterruptedChats() converts unreverted manual streams to interrupted before history is served, keeping recorded context and avoiding counting downtime. Move affected working workspaces to needs_attention without reviving archived ones. Leave task and meta recovery alone.
3. UI coder owns src/renderer/features/chat/ChatPanel.tsx around lines 530, 1100 and 1460 and local chat guidance. Mark interrupted manual tabs, offer Resume for the latest interrupted request with saved user text only while idle, respect provider, model, mode, context and session, use bounded existing text recovery when needed. Keep drafts intact. Use neutral language as an intentional stop may also persist as interrupted.
4. Lead owns end-to-end verification, integration, documentation outside chat, gates and reports. Launch a disposable Electron workspace, terminate mid-turn, reopen, verify no replay, then click Resume and verify follow-up.
5. Code-review and verifier independently assess the change after implementation, especially DB writes on boot, cross-chat leaks and unrequested agent execution.

## Acceptance and validation

A stale busy tab becomes usable on launch and stays interrupted until continued. A newer turn takes precedence. Parallel tabs remain independent. Empty, cleared, reverted and scheduler turns never prompt an unsafe retry. Preserve frozen contracts and renderer isolation. Run node scripts/vitest-electron.mjs run on targeted tests, bash ci/harness-gates.sh, and npm run test:e2e -- e2e/agent-chat-recovery.spec.ts. A killed process cannot be reattached and unflushed output may be lost. Review the named startup and send paths.
