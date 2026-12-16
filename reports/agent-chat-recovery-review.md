# Review of agent chat recovery

## Verdict

PASS for local implementation. Independent code review found no critical or high severity issues. The verifier reproduced a missing-session problem, then confirmed its resolution with 147 passing focused tests. This report covers the recovery changes in the working tree. The unrelated settings, scripts and provider work already present was excluded from the review.

## Findings

| Priority | Location | Resolution |
| --- | --- | --- |
| Blocking | `sessionRecovery.ts` in boundedTranscript | A long assistant reply could remove the user's entire request from the fallback prompt. The new limit calculation reserves space for the user request. The verifier retested replies of 24,001 and 100,000 characters and confirmed the instruction to avoid edits survived both. |
| Medium | `src/main/index.ts` near line 403 | An error updating one workspace could skip all remaining status updates. Each workspace now handles its own failure. |
| Low | `e2e/agent-chat-recovery.spec.ts` | The original kill raced a brief mock response. The test now uses the existing delayed activity scenario and waits for an actual task update before killing the child. |

## Acceptance checks

- The forced-quit test reproduces an actual exit without normal shutdown. On reopen the tab can accept input and nothing runs by itself.
- The renderer tests cover explicit continuation in the original context, draft preservation, no session, other tabs, empty messages, newer turns and scheduled tasks.
- Database tests cover idempotence, saved timestamps, parallel contexts, retained events, reverted turns and scheduled streams.
- Release of interrupted tabs precedes loading a window or starting the task scheduler. The startup write leaves user messages, session IDs and history in place.

## Security review

**Database and migrations.** The named review covered `TurnsRepo.reconcileInterruptedChats` and startup in `createAppContext`. The bound update selects streaming turns with a chat context and no revert timestamp. It writes only status and end time. Workspace status changes use the existing manager, skip archived rows and require the previous working status. No schema change. Human review of this write path remains a merge-time check.

**Agent execution and session isolation.** Startup launches no agent. Only a user click invokes the existing send path. Missing session IDs are explicitly null to prevent workspace-wide session fallback. Recovery includes only user and assistant text from the current tab. A visible mode reminder warns when auto-accept applies. The test process termination targets the isolated Electron instance only.

**Renderer boundary.** No preload, IPC contract, sandbox or shared-type changes in this feature. No new command construction, credentials, packaging or dependency changes.
