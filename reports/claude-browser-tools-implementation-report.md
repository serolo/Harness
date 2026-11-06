# Implementation Report: Claude Browser Tools

## Plan
`plans/claude-browser-tools-plan.md`

## Orchestration
**Mechanism:** parallel subagents (agent-teams flag was enabled, but no TeamCreate capability was available)

| Agent / role | Task(s) | Outcome |
|---|---|---|
| coder | Production settings, preparation, argv, MCP editor, documentation | DONE |
| test-author | Independent settings, adapter, preparation, and renderer regressions | DONE |
| code-review | Heightened-scrutiny process/settings review | PASS after three secret-state findings were fixed |
| verifier | Acceptance criteria and completion evidence | PASS after final green gate |

## Tasks Completed
| # | Task | Status | Notes |
|---|---|---|---|
| 1 | Add secure browser settings and prepared-turn contract | DONE | Default-off global user setting; project/raw escalation is overwritten |
| 2 | Thread Chrome to Claude native argv | DONE | One discrete `--chrome` argument on manual Claude turns only |
| 3 | Complete MCP settings editor for Playwright | DONE | Structured args/env controls and official Playwright preset |
| 4 | Document and cross-check the security boundary | DONE | Rule added to nearest harness `AGENTS.md`; independent review passed |

## Files Changed
- **Created:** `plans/claude-browser-tools-plan.md`
- **Created:** `reports/claude-browser-tools-implementation-report.md`
- **Modified:** `src/shared/settings.ts`
- **Modified:** `src/shared/harness.ts`
- **Modified:** `src/main/settings/schema.ts`
- **Modified:** `src/main/index.ts`
- **Modified:** `src/main/harness/turnPreparation.ts`
- **Modified:** `src/main/harness/claude-code.ts`
- **Modified:** `src/main/harness/AGENTS.md`
- **Modified:** `src/renderer/features/settings/fields.ts`
- **Modified:** `src/renderer/features/settings/RunScriptEditor.tsx`
- **Modified:** `src/main/settings/index.test.ts`
- **Modified:** `src/main/harness/turnPreparation.test.ts`
- **Modified:** `src/main/harness/claude-code.test.ts`
- **Modified:** `src/main/workspace/index.test.ts`
- **Modified:** `src/renderer/features/settings/SettingsPanel.test.tsx`

## Validation Gate Results
| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| focused behavior tests | PASS — 5 files / 165 tests before the final disclosure regression; renderer final 43/43 |
| full tests | PASS — 172 files / 1,706 tests |
| production build | PASS |
| dispatch isolation | PASS |
| dependency verification | PASS; existing audit findings remain advisory |

The full parallel suite exposed an existing timing flake in `src/main/diff/index.test.ts` during earlier attempts. Its isolated reruns passed 22/22, and the final unchanged full gate passed completely.

## Acceptance Criteria
- [x] Claude-in-Chrome defaults off and can only be enabled from Harness user settings.
- [x] Only manual Claude Code turns receive `--chrome`; scheduled, meta, Codex, and Cursor turns do not.
- [x] MCP arguments and environment values are edited structurally, never as shell text.
- [x] The Playwright preset stores `npx` with discrete `-y` and `@playwright/mcp@latest` arguments.
- [x] MCP environment values are password-masked, explicitly revealed, and remasked across structural changes.
- [x] Duplicate MCP environment keys are rejected without a lossy write.
- [x] Focused tests and the full blocking gate pass.

## Issues / Deviations
- Live authenticated browser smoke was not run because it depends on a signed-in Chrome extension and an application backend with usable seeded authentication. Deterministic adapter, policy, and UI behavior is covered by tests.
- Review found plaintext secret presentation, duplicate-key loss, and reveal-state index transfer during implementation. All three were fixed and received regression coverage before approval.

## Heightened-scrutiny paths touched
- **Process execution:** Claude native argv construction; `--chrome` remains one discrete argument under `shell:false`.
- **Settings/secrets:** browser authority is global-user-only; MCP env values are masked and never copied into labels/logs. Existing settings transport still carries configured MCP env values to the renderer, so the long-term architecture should migrate secrets to main-process references.
- Named review: `browser_tools_review` — final verdict PASS with no actionable findings.

## Ready for Review
All planned tasks are done and all blocking gates are green.
