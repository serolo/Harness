# Plan: Skills Chat Discovery and Usage Hints

## Ticket / Feature

Remove duplicate native skills from chat autocomplete, expose full skill details on hover/focus, and show each selected skill's argument usage as muted composer hint text.

## Affected Files

### Read before implementing

- `src/main/slash/AGENTS.md` (lines 1–9) — preserve same-name entries across different sources/scopes while keeping provider-native invocation behavior.
- `src/main/slash/native.ts` (lines 27–51, 54–124, 234–292) — native catalogue discovery, ordering, and YAML frontmatter parsing.
- `src/main/slash/native.test.ts` (lines 27–195) — discovery fixtures and provider/scope collision expectations.
- `src/shared/slash.ts` (lines 9–25) — frozen append-only `SlashCommand` contract.
- `src/renderer/features/chat/Composer.tsx` (lines 169–214, 663–739, 1059–1067, 1196–1255, 1526–1568, 1591–1621) — catalogue rendering, selection identity, send expansion, and textarea UI.
- `src/renderer/features/chat/ChatPanel.test.tsx` (lines 4128–4139, 4779–4954) — chat slash-menu and provider-skill behavior tests.
- `src/renderer/components/ui/Tooltip.tsx` (lines 4–33) — reusable Radix hover/focus tooltip and trigger sizing.

### Modify

- `src/shared/slash.ts` — append optional sanitized argument-hint metadata to `SlashCommand`.
- `src/main/slash/native.ts` — read `argument-hint` frontmatter and coalesce exact provider/source/scope/name duplicates while preserving real collisions.
- `src/main/slash/native.test.ts` — cover argument-hint parsing and duplicate coalescing across cached/marketplace copies.
- `src/renderer/components/ui/Tooltip.tsx` — allow a tooltip trigger to occupy the full autocomplete row without changing existing call sites.
- `src/renderer/features/chat/Composer.tsx` — render a full-details hover/focus tooltip and a muted, non-submitted argument hint after skill selection.
- `src/renderer/features/chat/ChatPanel.test.tsx` — cover deduplicated rendering, accessible full details, and selected-skill argument hints.
- `src/main/slash/AGENTS.md` — document exact-duplicate coalescing and argument-hint presentation invariants.

## Ordered Tasks

### Task 1 — Extend native skill metadata and remove exact duplicates

- What: Append `argumentHint?: string` to the shared contract, parse `argument-hint` from YAML, and keep only the first entry for an exact `(name, source, provider, provenance)` identity while preserving entries that differ by source or scope.
- Pattern: `src/main/slash/native.ts:234` — mirror the existing bounded `description`/`name` frontmatter extraction and sanitized renderer payload.
- Gotcha: `src/shared/**` is append-only; do not reorder or rewrite existing fields. Never expose native filesystem paths. Same-name workspace/user or configured/native collisions must remain visible.
- Validate: `node scripts/vitest-electron.mjs run src/main/slash/native.test.ts src/shared/slash.test.ts`

### Task 2 — Add skill details and argument usage to the chat composer

- What: Wrap autocomplete rows in a full-width hover/focus tooltip containing the complete skill description and provenance, and render `argumentHint` as a pointer-free muted ghost suffix only while the selected skill invocation has no user arguments.
- Pattern: `src/renderer/features/chat/Composer.tsx:1540` — preserve the current selected-entry ref and Radix-backed UI primitives.
- Gotcha: The usage hint must not be inserted into textarea state, copied as user input, displayed after the user starts typing arguments, or sent to the provider. Keyboard navigation and focus details must keep working.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/chat/ChatPanel.test.tsx`

### Task 3 — Document and run the feature gate

- What: Record the duplicate identity and usage-hint rules in the native slash catalogue agreement, then run formatting, lint, typecheck, focused tests, and the full repository gate.
- Pattern: `src/main/slash/AGENTS.md:1` — add concise durable subsystem behavior.
- Gotcha: This touches the shared IPC payload shape but adds no new channel or privileged capability; renderer hardening must remain unchanged.
- Validate: `bash ci/harness-gates.sh format lint typecheck && bash ci/harness-gates.sh`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Standard bounded feature across native catalogue metadata and one renderer composer UI; moderate regression risk, no new IPC capability.
- **Pattern:** prompt-chaining + evaluator-optimizer
- **Agents:** coder (catalogue + composer) · test-author (regression coverage) · frontend-designer (tooltip and ghost-hint review) · code-review · verifier
- **Orchestration:** sequential; files overlap heavily and the repository agreement requires independent validation/review after implementation.
- **Parallel decomposition + file-ownership:** No production-code parallelism. The coder owns `src/shared/slash.ts`, `src/main/slash/native.ts`, `src/renderer/components/ui/Tooltip.tsx`, `src/renderer/features/chat/Composer.tsx`, and `src/main/slash/AGENTS.md`; the test-author independently owns the two named test files after production behavior is in place.
- **Rationale:** Catalogue identity, selection state, and ghost rendering form one dependent flow; sequential ownership avoids conflicting edits while separate test/review agents challenge correctness.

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

- [ ] Exact duplicate native skills with the same name, source, provider, and scope appear once in chat autocomplete.
- [ ] Same-name skills from different sources or scopes remain individually selectable with provenance visible.
- [ ] Hovering or keyboard-focusing a skill row reveals its full, untruncated description and origin details.
- [ ] Selecting a skill with `argument-hint` shows the usage suffix in muted text without adding it to actual composer input.
- [ ] The muted usage hint disappears when the user starts entering arguments and is never submitted to the provider.
- [ ] A `*.test.ts(x)` exercises duplicate removal, details, and argument-hint behavior.
- [ ] `src/shared/**` changes are append-only and renderer hardening remains intact.
- [ ] All Validation Gate blocking gates pass (run `/verify`).
