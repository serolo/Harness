# Plan: Approving a Plan Exits Plan Mode

## Ticket / Feature

Fix “Approve plan & start” so approval resets the active chat context's composer from plan mode to default mode.

## Affected Files

### Read before implementing

- `src/renderer/features/chat/AGENTS.md` (lines 1–26) — chat continuity and plan-handoff rules.
- `src/renderer/features/chat/ChatPanel.tsx` (lines 381–454, 1240–1318) — parent state and the existing plan-approval/default-turn callback.
- `src/renderer/features/chat/Composer.tsx` (lines 67–85, 775–853, 1288–1296) — composer props plus the context-local visible and cached mode state.
- `src/renderer/features/chat/ChatPanel.test.tsx` (lines 1516–1582, 3094–3248) — nearest approval and mode-isolation regression coverage.

### Modify

- `src/renderer/features/chat/ChatPanel.test.tsx` — reproduce approval from an explicitly enabled plan-mode composer and assert the UI, follow-up send, and context cache remain in default mode.
- `src/renderer/features/chat/ChatPanel.tsx` — issue an active-context default-mode reset as part of approval without changing the approval prompt/session behavior.
- `src/renderer/features/chat/Composer.tsx` — consume the reset request by updating both visible mode state and the active context's cached mode.

### Create

- `reports/approve-plan-exits-plan-mode-implementation-report.md` — implementation and validation evidence.

## Ordered Tasks

### Task 1 — Add the failing renderer regression

- What: Extend the existing completed-plan approval test to explicitly enable Plan mode before approval, assert it becomes unpressed immediately, then verify a later ordinary composer send uses `default`; cover a context switch if needed to prove the cache is cleared.
- Pattern: `src/renderer/features/chat/ChatPanel.test.tsx:L3094` — existing context-local plan-mode tests and `aria-pressed` assertions.
- Gotcha: This file contains unrelated uncommitted slash-skill tests; preserve them and patch only the plan-approval scenario.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx -t "restores a completed plan"`

### Task 2 — Reset the active composer's visible and cached mode on approval

- What: Add the smallest parent-to-composer reset signal, trigger it on approval before starting the default implementation turn, and have Composer set both `mode` and `modesByContextRef` for only the active workspace/context to `default`.
- Pattern: `src/renderer/features/chat/Composer.tsx:L833` — mirror the existing context-local mode cache discipline; `src/renderer/features/chat/ChatPanel.tsx:L1266` — preserve the existing default-mode approval turn.
- Gotcha: Do not remount Composer, clear drafts/attachments, affect another context, alter plan handoff, or cross the Electron boundary. `Composer.tsx` has unrelated uncommitted slash-skill work that must remain intact.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx -t "restores a completed plan"`

### Task 3 — Confirm context isolation and renderer integration

- What: Run the full ChatPanel test file and fast repository gates; document exact evidence.
- Pattern: `src/renderer/features/chat/ChatPanel.test.tsx:L3140` — existing workspace/context isolation cases must remain green.
- Gotcha: Approval is an explicit transition, so a stream-start failure must not silently restore plan mode.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Small renderer bug fix spanning one parent/child state boundary, with unrelated dirty edits in two affected files.
- **Pattern:** prompt-chaining
- **Agents:** test-author (failing regression) · coder (minimal state fix) · verifier
- **Orchestration:** sequential
- **Parallel decomposition + file-ownership:** No parallel editing. The regression and implementation overlap `ChatPanel.test.tsx`, `ChatPanel.tsx`, and `Composer.tsx`; hand off sequentially and preserve existing dirty changes.
- **Rationale:** The behavior is bounded, but independent test authorship and verification protect the context-cache edge case without introducing merge conflicts.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls
- **Progress watchdog:** stop after 10 minutes without a verified finding
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and record the blocker instead of waiting indefinitely

## Validation Gate

Run after all tasks (from repo root):

```bash
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

## Acceptance Criteria

- [ ] Approving while the active context's Plan control is pressed immediately changes `aria-pressed` to `false`.
- [ ] The approval turn keeps the existing prompt, plan session ID, and `mode: 'default'`.
- [ ] The next ordinary send in that context uses default mode unless Plan mode is explicitly re-enabled.
- [ ] Switching away and back does not restore stale plan mode, while other contexts retain their independent mode choices.
- [ ] No IPC, preload, shared-contract, migration, plan-handoff, or renderer-hardening behavior changes.
- [ ] The targeted renderer regression and all Validation Gate blocking gates pass (run `/verify`).
