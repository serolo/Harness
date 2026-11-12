# Plan: Chat Turn Footer Actions

## Ticket / Feature

Add compact actions beneath terminal chat turns: Copy and Read Aloud for every terminal turn with a visible assistant response, plus Fork from Here only for the latest successfully completed resumable turn; retain the existing Plan Ready approval/handoff card.

## Affected Files

### Read before implementing

- `src/renderer/features/chat/Transcript.tsx` (lines 393–489, 921–1038, 1113–1267, 1356–1406) — final-response extraction, plan-ready presentation, terminal-turn rendering, and the exact footer insertion point.
- `src/renderer/features/chat/ChatPanel.tsx` (lines 778–821, 913–968, 1242–1315) — persisted context creation, initial session seeding, plan handoff, and composer/turn wiring.
- `src/main/ipc/register.ts` (lines 21–34, 1299–1495, 2271–2304) — typed error boundary, turn preparation, context validation, and chat-context creation patterns.
- `src/main/harness/{claude-code,codex}.ts` (`buildArgs`) — provider-native resume argument construction; Claude supports `--resume … --fork-session`, Codex supports `exec fork … <session>`.
- `src/main/db/repos/chatContexts.ts` and migration `0016_chat_contexts.ts` — durable tab seed semantics and migration/rollback conventions.
- `.claude/rules/security.md` and `src/main/ipc/CLAUDE.md` — heightened-scrutiny IPC/preload rules and append-only typed channel requirements.

### Modify

- Chat transcript/panel/composer files — render the footer, scope action payloads, create/select forked tabs, and seed the forked tab's provider/model.
- Shared IPC/harness/model contracts, preload bridge path, and main IPC registration — append the fork and native-speech capabilities without exposing Electron or raw IPC.
- Chat-context repository/schema and provider adapters — persist one-shot fork metadata and invoke provider-native fork arguments on the first turn only.
- Existing renderer, IPC, provider-adapter, repository, and migration tests — add focused regression coverage.
- `src/renderer/features/chat/AGENTS.md` and `src/main/ipc/CLAUDE.md` — document footer payload boundaries, fork eligibility, and native speech constraints.

### Create

- `src/renderer/features/chat/TurnActions.tsx` — accessible compact footer with copy, latest-turn fork, and read-aloud provider menu.
- `src/main/db/migrations/0022_chat_context_fork.ts` plus its `*.test.ts` — additive durable fork seed columns and upgrade coverage.
- `reports/chat-turn-footer-actions-implementation-report.md` — implementation and validation evidence.

## Ordered Tasks

### Task 1 — Add failing UI coverage for footer visibility and payloads

- What: Cover Copy and Read Aloud on every non-streaming turn that has a final visible assistant response; assert Fork from Here appears only on the latest `completed` turn with a non-empty session and a fork-capable provider. Verify plan-ready turns keep `PlanApproval` and render the compact footer below it.
- Pattern: `src/renderer/features/chat/ChatPanel.test.tsx:L2441` — reuse reconstructed plan/turn fixtures and the existing `installApi` IPC stub.
- Gotcha: `ChatPanel.tsx`, `Transcript.tsx`, `Composer.tsx`, and their test already contain unrelated working-tree edits. Preserve them and add isolated cases. Copy uses the final visible assistant Markdown only; speech selection uses its rendered text only, excluding user text, tool payloads/results, hidden knowledge markup, attachments, activity cards, and plan controls.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx -t "turn footer actions"`

### Task 2 — Build the accessible turn footer and Speechify handoff

- What: Add `TurnActions` using the shared Tooltip/popover primitives and lucide icons. Copy writes the scoped Markdown and temporarily announces `Copied`. Read Aloud opens a keyboard-accessible menu with `Read with macOS`, `Stop macOS speech`, and `Select for Speechify`; the Speechify action DOM-selects only the final response and announces `Selected — press your Speechify shortcut (default ⌥A)` in a polite live region.
- Pattern: `src/renderer/components/ui/Tooltip.tsx:L12` and `Composer.tsx` model/action menus — reuse focus, Escape, outside-click, and portal behavior rather than adding a dependency.
- Gotcha: Do not call Speechify's undocumented `speechify://` schemes, synthesize global keystrokes, use AppleScript/Accessibility permissions, overwrite the clipboard for speech, or send response text over IPC. Speechify's supported Mac flow is selected text plus its configurable shortcut. On non-macOS builds, omit the macOS voice commands but retain Copy and the Speechify selection action.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/TurnActions.test.tsx src/renderer/features/chat/ChatPanel.test.tsx -t "turn footer actions"`

### Task 3 — Add a narrow native speech command through the IPC boundary

- What: Append a command such as `speech:control` with enum input `{ action: 'start' | 'stop' }`; wire it through the existing generic preload/renderer invoke path. Main rejects unsupported platforms, enum-validates the action, and calls Electron `Menu.sendActionToFirstResponder('startSpeaking:' | 'stopSpeaking:')` without accepting text or executable input.
- Pattern: `src/shared/ipc.ts` command map + `src/main/ipc/register.ts` wrapped `handle(...)` calls; no custom preload method is needed because `Api.invoke` is already typed generically.
- Gotcha: This is heightened-scrutiny IPC work. Keep renderer hardening intact, keep preload runtime imports unchanged, and ensure the response remains selected/focused until `startSpeaking:` is dispatched. Native speech is local macOS behavior, not a Speechify API integration.
- Validate: `node scripts/vitest-electron.mjs run src/main/ipc/register.speech.test.ts src/preload/index.test.ts src/renderer/ipc/index.test.ts`

### Task 4 — Persist and create a provider-native fork seed

- What: Add migration 0022 with additive `chat_contexts` fields for a one-shot fork seed (`fork_session`, `initial_harness`, and `initial_model`, while reusing `initial_session_id`). Append matching fields to the DB schema, `ChatContextRecord`, and repository mapping. Add a dedicated `chat:contexts:fork { workspaceId, turnId }` command that resolves the source turn in main, requires `completed`, a non-empty session, and `claude_code` or `codex`, then creates/returns a new `Forked chat` context seeded from authoritative persisted turn data.
- Pattern: `ChatContextsRepo.create` and `chat:contexts:create` at `register.ts:L2283`; use `TurnsRepo` rather than trusting renderer-supplied session/provider/model values.
- Gotcha: The migration is append-only and idempotent through the ordered migration runner. Backward compatibility: existing rows receive `fork_session = 0` and null initial provider/model. Rollback note: the additive columns may be left in place on downgrade because old code ignores them; a physical rollback requires the standard SQLite table-copy procedure and must preserve every existing context row.
- Validate: `node scripts/vitest-electron.mjs run src/main/db/migrations/0022_chat_context_fork.test.ts src/main/db/repos/chatContexts.test.ts src/main/ipc/register.tasks.test.ts`

### Task 5 — Execute the fork once with the original provider/model

- What: When the footer forks, create and select the durable context without starting a model turn. Seed the empty context's composer with the original harness/model and show that selection. On its first send, carry an appended `forkSession` flag alongside the stored initial session; main validates the request against the context seed, then passes it as append-only `StartTurnOpts.forkSession`. Claude adds `--fork-session` beside `--resume`; Codex switches from `exec resume` to `exec fork`. Once any turn exists in the new context, normal latest-session resume behavior takes over and the one-shot fork flag is no longer sent.
- Pattern: `ChatPanel.tsx:L925` initial-session logic, `Composer.tsx:L907` model initialization, `claude-code.ts:L725`, and `codex.ts:L904`.
- Gotcha: Do not resume the same provider session in two tabs; that would cross-contaminate branches. Do not allow a different provider/model to be selected for the first forked turn. Cursor/raw-terminal turns have no native resumable fork and never show the action. Starting a forked context remains user-driven: creating/selecting it must not start a turn.
- Validate: `node scripts/vitest-electron.mjs run src/main/harness/claude-code.test.ts src/main/harness/codex.test.ts src/renderer/features/chat/ChatPanel.test.tsx -t "fork from here"`

### Task 6 — Document, review, and validate the complete behavior

- What: Record the response-content boundary, latest-only fork rule, one-shot provider fork invariant, Speechify shortcut workflow, and macOS-only native speech path. Run the focused suites, fast gates, then the full gate and `/verify` behavior demonstration.
- Pattern: `src/renderer/features/chat/AGENTS.md:L1` and `src/main/ipc/CLAUDE.md` subsystem notes.
- Gotcha: Name the IPC/preload, DB migration, and provider-process argument paths in security review. Confirm shared changes are appended only and no new npm/native dependency is introduced.
- Validate: `bash ci/harness-gates.sh format lint typecheck && bash ci/harness-gates.sh`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting renderer + IPC + database + provider-adapter feature with heightened-scrutiny trust-boundary and process-argument changes.
- **Pattern:** prompt-chaining + evaluator-optimizer
- **Agents:** test-author (regressions first) · coder (production/migration) · frontend-designer (footer/menu accessibility) · code-review (named IPC/process/DB security review) · verifier
- **Orchestration:** sequential
- **Parallel decomposition + file-ownership:** No parallel editing: renderer and fork wiring converge in `ChatPanel`, `Transcript`, shared contracts, and tests, and those renderer files are already dirty. Test-author owns tests first; coder owns production/docs; frontend-designer reviews and may hand findings back; code-review/verifier remain independent.
- **Rationale:** The visible footer is simple, but safe branching requires one authoritative chain from persisted source turn through IPC, context seed, and provider-native arguments; sequential ownership avoids contract drift and working-tree conflicts.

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

- [ ] Every terminal turn with a visible final assistant response shows Copy and Read Aloud; streaming turns and turns without assistant text do not.
- [ ] Only the latest successfully completed resumable Claude/Codex turn shows Fork from Here; older turns retain Copy/Read Aloud but never Fork.
- [ ] Copy writes only the final visible assistant Markdown and reports success accessibly.
- [ ] Native macOS speech reads only the rendered final response, supports an explicit Stop action, and sends no response text over IPC or network.
- [ ] Speechify selects only that response and gives a keyboard/screen-reader-accessible shortcut hint; no undocumented deep link, synthetic global keypress, clipboard overwrite, API key, or content upload is introduced.
- [ ] Plan-ready turns keep the existing approve and copy-to-new-session behavior and add the compact footer beneath the plan interaction.
- [ ] Fork creates/selects a durable new tab without starting a model turn and preserves the original provider/model for its first message.
- [ ] The first message uses Claude `--fork-session` or Codex `exec fork`; later messages resume the newly allocated session normally, never the source session.
- [ ] Fork metadata survives restart; existing context rows remain compatible through migration defaults, with rollback/back-compat documented.
- [ ] Cursor/non-resumable turns, missing sessions, non-completed turns, and mismatched/tampered fork seeds fail closed without exposing a misleading action.
- [ ] Icon controls are keyboard accessible, have descriptive tooltips/ARIA labels, support Escape/outside-click dismissal, and announce copy/selection outcomes.
- [ ] Focused `*.test.ts(x)` suites exercise UI, IPC validation, migration, and both provider argument shapes; all Validation Gate blocking gates pass and `/verify` shows the behavior.
