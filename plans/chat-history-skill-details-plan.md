# Plan: Explore Invoked Skills from Chat History

## Ticket / Feature

Make a leading native-skill invocation in user chat history hoverable and keyboard-focusable so the user can inspect the same full details shown by composer autocomplete.

## Affected Files

### Read before implementing

- `src/renderer/features/chat/AGENTS.md` (lines 1–26) — transcript continuity, accessibility, and presentation invariants.
- `src/renderer/features/chat/UserMessage.tsx` (lines 1–13) — current safe Markdown-only user-message rendering.
- `src/renderer/features/chat/Transcript.tsx` (lines 1–51, 123–136, 387–403, 1093–1242, 1244–1350) — user-event routing and workspace-scoped transcript lifecycle.
- `src/renderer/features/chat/Composer.tsx` (lines 170–254, 1003–1034, 1600–1695) — existing skill identity, catalog lookup, and full-details tooltip to reuse.
- `src/renderer/components/ui/Tooltip.tsx` (lines 1–42) — Radix hover/focus trigger, portal, viewport positioning, and Escape behavior.
- `src/renderer/features/chat/ChatPanel.test.tsx` (lines 68–250, 4199–4310, 5060–5197) — slash-catalog stub, tooltip interaction, and persisted display-prompt coverage.

### Modify

- `src/renderer/features/chat/Composer.tsx` — consume a shared skill-details presentation instead of keeping a private duplicate.
- `src/renderer/features/chat/UserMessage.tsx` — recognize and render one exact leading native-skill invocation as an accessible tooltip trigger while preserving trailing Markdown.
- `src/renderer/features/chat/Transcript.tsx` — load one workspace-scoped current slash catalog and thread the appropriate turn harness/catalog into historical and live user messages.
- `src/renderer/features/chat/ChatPanel.test.tsx` — cover reconstructed history hover/focus, long details, qualified names, trailing Markdown, Codex prefixes, and safe fallback.
- `src/renderer/features/chat/AGENTS.md` — document current-catalog enrichment and ambiguity fallback.

### Create

- `src/renderer/features/chat/SlashCommandDetails.tsx` — reusable escaped details card and command identity helpers shared by Composer and history.
- `reports/chat-history-skill-details-implementation-report.md` — implementation and validation evidence.

## Ordered Tasks

### Task 1 — Add failing renderer coverage for history skill exploration

- What: Add integrated tests with reconstructed `user_message` events that assert an exact `/qa:ticket-verification` token opens full details by hover/focus, retains its trailing Markdown link/text, supports `$skill`, and leaves unknown/ambiguous/non-skill invocations plain.
- Pattern: `src/renderer/features/chat/ChatPanel.test.tsx:L4199` — mirror the existing autocomplete details assertions and `installApi` slash-catalog fixture.
- Gotcha: The file contains unrelated uncommitted skill-discovery and plan-approval coverage; patch only the new history scenarios and preserve all existing edits.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx -t "skill details from chat history"`

### Task 2 — Reuse skill details and enrich exact history invocations

- What: Extract the composer details card/identity helpers, load the bounded current catalog once per transcript workspace lifecycle, and render only an exact leading invocation as a button-backed tooltip when the catalog resolves to one unambiguous native skill compatible with the turn provider.
- Pattern: `src/renderer/features/chat/Composer.tsx:L228` — reuse the current escaped, bounded, scrollable details card; `src/renderer/features/chat/Transcript.tsx:L401` — thread catalog/provider data into `UserMessage`.
- Gotcha: Do not issue IPC per hover; do not persist or expose filesystem paths; do not enrich configured prompts, commands, assistant prose, code, non-leading text, missing skills, or ambiguous collisions. Preserve all trailing Markdown and links, and keep tooltip content viewport-bounded and pointer-scrollable.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx -t "skill details from chat history"`

### Task 3 — Document and validate the renderer behavior

- What: Record the current-catalog/unambiguous-fallback invariant, run the full ChatPanel suite, fast gates, and full repository gate.
- Pattern: `src/renderer/features/chat/AGENTS.md:L1` — add one concise subsystem rule.
- Gotcha: This is renderer-local reuse of the existing typed `slash:list` channel; no shared, preload, IPC-handler, migration, or renderer-hardening changes are required.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Bounded renderer feature across transcript data flow and a reusable tooltip component; moderate accessibility and ambiguity risk, no trust-boundary change.
- **Pattern:** prompt-chaining + evaluator-optimizer
- **Agents:** test-author (history regressions) · coder (shared details + transcript integration) · frontend-designer (visual/accessibility review) · code-review · verifier
- **Orchestration:** sequential
- **Parallel decomposition + file-ownership:** No parallel editing. Test and production work overlap `ChatPanel.test.tsx` and the existing dirty skill-discovery files; hand off sequentially. Test-author owns only tests, coder owns production/docs, later agents are read-only unless a finding is explicitly handed back.
- **Rationale:** Matching, rendering, and catalog lifecycle form one dependent flow; sequential independent roles avoid conflicts while challenging accessibility and misleading-history risks.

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

- [ ] Hovering a unique leading `/qa:ticket-verification` native-skill token in chat history opens its complete current-catalog description, origin, and optional usage hint.
- [ ] The token is keyboard-focusable, focus opens the details, Escape dismisses it, and trigger/content are associated accessibly.
- [ ] Long details stay viewport-bounded and scrollable without closing while explored with the pointer.
- [ ] Only the invocation token becomes interactive; trailing arguments, line breaks, and safe Markdown links retain their existing rendering and behavior.
- [ ] Claude `/` and Codex `$` native skills, including qualified `:` names, resolve exactly.
- [ ] Configured prompts, native commands, assistant/code/non-leading text, missing catalog entries, lookup failures, and ambiguous collisions remain ordinary readable text.
- [ ] The catalog is loaded once per workspace transcript lifecycle, never once per message or hover, and workspace changes cannot reuse stale metadata.
- [ ] Live and reconstructed user messages share the same rendering path without starting a turn or mutating composer state.
- [ ] A `*.test.tsx` exercises the new behavior and all Validation Gate blocking gates pass (run `/verify`).
