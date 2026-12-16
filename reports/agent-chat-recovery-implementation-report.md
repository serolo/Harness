# Agent chat recovery

## Goal and scope

Followed `plans/agent-chat-recovery-plan.md`. A forced exit used to leave a saved manual chat permanently busy. On launch, interrupted chats should be usable, show where work stopped and wait for the user to choose Resume. Scheduled tasks and terminal jobs keep their existing behavior.

## Implementation

Parallel agents worked in separate files. An independent test author reproduced both the missing startup cleanup and missing button before the main and renderer changes. The lead integrated the work and reproduced the failure with a real forced exit of a disposable Electron app. Code review and completion verification were independent.

| Area | Change |
| --- | --- |
| `src/main/db/repos/turns.ts` lines 80–102 | A single atomic update closes non-reverted manual streams and returns distinct workspace IDs. The last event time, bounded by the turn start and launch time, avoids counting app downtime as elapsed work. No events or session details are deleted. |
| `src/main/index.ts` lines 403–424 | Reconcile before IPC and scheduling. Set affected working workspaces to needs_attention through the existing workspace manager. Keep archived and other statuses intact. Isolate status failures per workspace. |
| `src/renderer/features/chat/ChatPanel.tsx` lines 553–575, 1167–1182, 1317–1369 and 1525–1555 | An amber tab marker and Resume appear for the latest interrupted manual request with saved user text. An explicit click uses the normal follow-up path with the previous mode, harness, model and session. The draft stays in the composer. |
| `src/renderer/features/chat/sessionRecovery.ts` | If there is no provider session, pass an explicit null session and include bounded text from this chat. Reserve room for the user's request before fitting the most recent assistant output. |
| `AGENTS.md` and `src/renderer/features/chat/AGENTS.md` | Record startup ordering, tab ownership and continuation rules. |
| Tests | Added `src/main/db/repos/interruptedChats.test.ts` and `e2e/agent-chat-recovery.spec.ts`. Extended `ChatPanel.test.tsx` and `sessionRecovery.test.ts` in the chat feature. |

## Evidence

The original build reopened with Stop and a working sidebar status. The Playwright test failed to find Resume. The updated test waits for the E2E adapter's first task update, kills only its own Electron main process and reopens the same temporary profile. History shows one interrupted turn. Viewing the workspace clears its attention status. Clicking Resume produces exactly one completed follow-up in the same tab with the same provider session ID.

The repository test “ends a stale stream at its last saved event and keeps the session intact across launches” initially failed because reconciliation was missing. “waits for Resume and continues in the original chat without clearing the draft” initially failed because the button was missing. The oversized assistant-output regression initially retained only the assistant response. All three now pass.

## Scope and limits

The database already supports interrupted turns. No migration, bridge, shared type or dependency change is required. The boot update is atomic across turns. Workspace attention is written separately through the sole status writer, so a second crash in that interval could leave a stale sidebar indicator. The chat itself remains recoverable.

An intentional Stop can also persist as interrupted. Resume starts a follow-up, so it cannot restore a dead process or output that never reached storage. The text-only fallback omits attachments and tool calls and caps serialized history at 24,000 characters. A request larger than that cap is itself truncated. The isolated test uses the E2E adapter and does not exercise live vendor services.

## Validation

| Check | Result |
| --- | --- |
| `bash ci/harness-gates.sh` | All blocking checks passed, including formatting, lint, types, tests, build, dispatch isolation and dependency verification. |
| Full Vitest run | 2,270 passed, three skipped. |
| Focused recovery, chat and database files | 147 passed, including the long-output regression. |
| Electron Playwright | Forced termination and restart passed on the final build. A separate temporary test using a normal quit during work also passed. |
| Dependency audit | Advisory only. The existing dependency tree reports 53 findings, including 16 high and seven critical. No dependency files changed. |

Verified for local use. The named review and human-review scope are in `reports/agent-chat-recovery-review.md`.

The additional script-group check timed out once while the Run control was hidden. The same test passed three consecutive isolated runs and the combined recovery and script-group rerun passed both tests on the final build. The cause of the single visibility timeout was not reproduced.
