# Plan: Claude Browser Tools

## Ticket / Feature
Enable opt-in Claude-in-Chrome for manual Claude Code turns and make Playwright MCP configurable from Harness settings without shell-string workarounds.

## Affected Files
### Read before implementing
- `.claude/rules/security.md` — process execution and settings are heightened-scrutiny paths.
- `.claude/rules/architecture.md` — preserve the typed settings boundary and renderer sandbox.
- `.claude/rules/conventions.md` — tests and validation commands.
- `src/main/harness/AGENTS.md` — provider argv contracts and turn-preparation invariants.
- `src/main/harness/claude-code.ts` (lines 705–807) — native Claude argument construction.
- `src/main/harness/turnPreparation.ts` (lines 29–205) — single project-backed turn enrichment path.
- `src/renderer/features/settings/RunScriptEditor.tsx` (lines 334–413) — atomic MCP array editor.
- `src/renderer/features/settings/fields.ts` (lines 67–108) — scalar agent settings catalogue.

### Modify
- `src/shared/settings.ts` — append the user-owned Claude-in-Chrome setting.
- `src/shared/harness.ts` — append the private prepared-turn Chrome launch flag.
- `src/main/settings/schema.ts` — validate/default the new setting to off.
- `src/main/index.ts` — give turn preparation a read-only global-user settings accessor.
- `src/main/harness/turnPreparation.ts` — enable Chrome only for manual Claude turns when the user setting is on.
- `src/main/harness/claude-code.ts` — append the discrete `--chrome` argv flag.
- `src/renderer/features/settings/fields.ts` — expose the opt-in switch with risk-aware copy.
- `src/renderer/features/settings/RunScriptEditor.tsx` — edit MCP args/env structurally and provide a Playwright preset.
- `src/main/settings/index.test.ts` — cover the secure default.
- `src/main/harness/turnPreparation.test.ts` — cover manual/user-only Chrome gating.
- `src/main/harness/claude-code.test.ts` — cover exact argv behavior.
- `src/renderer/features/settings/SettingsPanel.test.tsx` — cover the switch and Playwright MCP whole-array writes.
- `src/main/harness/AGENTS.md` — document the user-only/manual-only browser authority rule.

### Create
- `reports/claude-browser-tools-implementation-report.md` — durable PIV implementation evidence.

## Ordered Tasks
### Task 1 — Add secure browser settings and prepared-turn contract
- What: append a default-off user setting and a private optional turn flag; derive it only from the global user snapshot for manual Claude turns.
- Pattern: `src/main/harness/turnPreparation.ts:L80` — snapshot settings during preparation and keep provider-specific policy centralized.
- Gotcha: a repository/project layer must never be able to connect Claude to the user's browser; scheduled/meta/Codex turns must remain unchanged.
- Validate: `node scripts/vitest-electron.mjs run src/main/settings/index.test.ts src/main/harness/turnPreparation.test.ts`

### Task 2 — Thread Chrome to Claude's native argv
- What: add `--chrome` as a discrete array argument only when the prepared flag is true.
- Pattern: `src/main/harness/claude-code.ts:L782` — native model/effort flags are discrete argv elements under `shell:false`.
- Gotcha: preserve strict meta-coordinator isolation and both child-process/raw-PTY launch paths through the shared `buildArgs` function.
- Validate: `node scripts/vitest-electron.mjs run src/main/harness/claude-code.test.ts`

### Task 3 — Complete the MCP settings editor for Playwright
- What: add structured argument and environment-variable controls plus a one-click official Playwright MCP preset (`npx`, `-y`, `@playwright/mcp@latest`).
- Pattern: `src/renderer/features/settings/RunScriptEditor.tsx:L147` and `L267` — local drafts with whole-array commits on add/remove/blur.
- Gotcha: never parse or construct a shell command string; preserve each argument as a separate string and the entire MCP array as the atomic settings leaf.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/settings/SettingsPanel.test.tsx`

### Task 4 — Document and cross-check the security boundary
- What: document browser authority in the nearest harness agreement and confirm project settings cannot activate it.
- Pattern: `src/main/harness/AGENTS.md` — earned provider-adapter rules.
- Gotcha: Chrome access is user-controlled, default-off, and manual-turn-only; Playwright MCP remains explicit user configuration.
- Validate: `bash ci/harness-gates.sh format lint typecheck`

## Execution Strategy
- **Task shape:** cross-cutting settings/UI plus heightened-scrutiny process execution.
- **Pattern:** evaluator-optimizer.
- **Agents:** coder (production files) · test-author (test files) · code-review · verifier.
- **Orchestration:** parallel subagents for production and independent tests, followed by sequential review and verification.
- **Parallel decomposition + file-ownership:** coder owns non-test files and documentation; test-author owns the four named `*.test.ts(x)` files. Review and verifier are read-only unless a follow-up fix is explicitly assigned.
- **Rationale:** production and test ownership can be separated cleanly, while process/settings changes require independent security and completion checks.

## Execution Bounds
- **Work budget:** 30 minutes / 40 tool calls
- **Progress watchdog:** stop after 10 minutes without a verified finding
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and record the blocker instead of waiting indefinitely

## Validation Gate
Run after all tasks (from repo root):
```
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

## Acceptance Criteria
- [ ] Claude-in-Chrome defaults off and can only be enabled from Harness's user settings.
- [ ] Only manual Claude Code turns receive `--chrome`; scheduled, meta, and non-Claude turns do not.
- [ ] MCP server arguments and environment variables are edited as structured values, never shell text.
- [ ] A Playwright preset saves `npx -y @playwright/mcp@latest` as discrete command/arguments.
- [ ] Focused settings, preparation, adapter, and renderer tests exercise the new behavior.
- [ ] All Validation Gate blocking gates pass and heightened-scrutiny review is named.
