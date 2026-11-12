# Implementation Report: Chat Turn Footer Actions

## Plan

`plans/chat-turn-footer-actions-plan.md`

## Orchestration

**Mechanism:** sequential subagents. The plan required prompt-chaining plus evaluator/optimizer review. The experimental team flag was available, but no `TeamCreate` capability was exposed, so the implementation used the plan's sequential agent handoffs.

| Agent / role | Task(s) | Outcome |
|---|---|---|
| test-author | Acceptance and regression coverage before production changes | DONE |
| coder | Footer, native speech IPC, durable fork context, provider fork lifecycle, docs | DONE |
| frontend-designer | Accessibility and interaction review | DONE; findings fixed and rechecked |
| code-review | Named IPC, DB, provider-process, and session-isolation review | PASS after lifecycle hardening |
| verifier | Independent acceptance-criteria and completion verification | COMPLETE WITH NON-BLOCKING CONCERNS |

## Tasks Completed

| # | Task | Status | Notes |
|---|---|---|---|
| 1 | Add failing UI coverage for footer visibility and payloads | DONE | Added focused footer and chat-panel regressions. |
| 2 | Build the accessible footer and external-reader handoff | DONE | Copy, latest-only fork, direct macOS Play/Stop, scoped response selection, pending protection, and live announcements implemented. |
| 3 | Add native speech through typed IPC | DONE | Added closed `start`/`stop` command; main maps it to fixed AppKit first-responder selectors and rejects non-macOS calls. Response content never crosses IPC. |
| 4 | Persist and create provider-native fork seeds | DONE | Migration 0022 adds an inert, durable seed; authoritative source metadata is resolved in main and claimed atomically once. |
| 5 | Execute the fork once with the original provider/model | DONE | Claude uses `--resume ... --fork-session`; Codex uses `exec fork`; the source session is never persisted or emitted as the child session. |
| 6 | Document, review, and validate behavior | DONE | Subsystem guidance updated, named security review passed, full gate and independent verification passed. |

## Files Changed

### Created

- `src/renderer/features/chat/TurnActions.tsx`
- `src/renderer/features/chat/TurnActions.test.tsx`
- `src/main/ipc/register.speech.test.ts`
- `src/main/db/migrations/0022_chat_context_fork.ts`
- `src/main/db/migrations/0022_chat_context_fork.test.ts`
- `reports/chat-turn-footer-actions-implementation-report.md`

### Modified

- Renderer: `src/renderer/features/chat/{Transcript,ChatPanel,Composer,useChat}.tsx`, `ChatPanel.test.tsx`, and `AGENTS.md`
- IPC: `src/main/ipc/register.ts`, `register.tasks.test.ts`, and `CLAUDE.md`
- Database: `src/main/db/migrations/index.ts`, migration-version expectations in existing migration tests, `src/main/db/repos/chatContexts.ts`, `chatContexts.test.ts`, and `src/main/db/schema.ts`
- Provider lifecycle: `src/main/harness/{claude-code,codex,supervisor}.ts`, their tests, and `src/main/harness/AGENTS.md`
- Append-only contracts: `src/shared/{harness,ipc,models}.ts`

The renderer files already contained unrelated working-tree edits. Those edits were preserved; the feature was integrated without resetting or overwriting them.

## Validation Gate Results

| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| tests | PASS — 175 files, 1,751 tests after the direct Play/Stop refinement |
| production build | PASS |
| dependency verification | PASS |
| `git diff --check` | PASS |
| focused verification | PASS — 9 files, 258 tests |
| named security re-review | PASS |

`npm audit` reported 42 existing advisory findings (21 moderate, 16 high, 5 critical). The gate treats these as non-blocking, and this feature introduced no dependency or lockfile change.

## Acceptance Criteria

- [x] Every non-streaming terminal turn with visible final assistant text shows Copy and Read Aloud; turns without assistant text do not.
- [x] Only the latest successfully completed resumable Claude/Codex turn shows Fork from Here.
- [x] Copy writes only the final visible assistant Markdown and announces success accessibly.
- [x] Native macOS speech operates on the selected rendered response, provides Stop, and sends no response text over IPC or network.
- [x] A dedicated action selects only the response for external readers such as Speechify, without deep links, synthetic keypresses, clipboard overwrite, API keys, or uploads.
- [x] Plan Ready retains its existing approval/handoff behavior and gains the compact footer below it.
- [x] Fork creates and selects a durable empty tab without starting a turn and locks its inherited provider/model for the first message.
- [x] The first message uses the provider-native fork command; later messages can resume only a newly allocated child session, never the source session.
- [x] Fork metadata survives restart, is consumed atomically once, and remains backward-compatible through additive migration defaults.
- [x] Cursor/non-resumable, incomplete, missing-session, cross-workspace, repeated, and tampered fork attempts fail closed.
- [x] Icon controls are keyboard accessible, labeled, tooled, Escape/outside-click dismissible, and announce outcomes.
- [x] Focused UI, IPC, migration, repository, provider, supervisor, and renderer-lifecycle tests pass, as does the full gate.

## Issues / Deviations

- The initial implementation exposed a risk that the source provider session could be echoed as the child session after an early exit or timeout. Regression tests were added first, then the adapters, supervisor, IPC boundary, and renderer were hardened to keep the child session empty until a distinct provider-issued ID exists. The final security re-review passed.
- The original design review found menu-focus, duplicate-fork, repeated-announcement, non-macOS hint, and focus-ring gaps. Those findings were corrected. A follow-up refinement then removed the provider menu in favor of direct macOS Play/Stop and a separate scoped-selection button.
- Existing migration tests expected schema version 21. Their latest-version expectations were advanced to 22 while historical fixture versions remained unchanged.
- External-reader integration intentionally stops after selecting the response. Speechify remains user-triggered through its configured shortcut; Harness does not synthesize that shortcut or use an undocumented deep link.
- Native AppKit speech cannot be proven end-to-end in Vitest. A packaged macOS smoke test should confirm that Chromium's selected response is spoken by `startSpeaking:` and stopped by `stopSpeaking:`.
- AppKit exposes no natural-completion callback through the fixed first-responder selector. The control returns to Play after explicit Stop, when another response starts, or when the transcript leaves the view; it cannot automatically observe natural completion.
- Streaming, empty-text, and Cursor exclusion predicates are inspected in source and backed by fail-closed main-process coverage, though each does not have its own dedicated renderer assertion.

## Heightened-Scrutiny Paths Touched

- Typed renderer-to-main IPC registration and error boundary (`speech:control`, `chat:contexts:fork`, and `turn:start` preparation)
- Additive SQLite migration and atomic one-shot seed claim
- Claude/Codex process argument construction and child-session capture
- Supervisor and renderer session persistence/lifecycle
- Append-only shared contracts

Renderer hardening remains intact (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), and the preload and dependency graph were unchanged. The independent code-review agent explicitly reviewed the IPC, migration, process-argument, and source/child-session isolation paths.

## Ready for Review

All planned tasks are complete, all blocking gates are green, the named security review passed, and independent verification found no implementation blocker. Release validation should include the packaged macOS native-speech smoke test noted above.
