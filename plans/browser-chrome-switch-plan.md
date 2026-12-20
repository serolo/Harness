# Plan: Switch from the built-in browser to Claude in Chrome

## Ticket / Feature
Give users one reversible Settings switch to disable Browser across Harness and route manual Claude Code chats to Chrome.

## Affected Files
### Read before implementing
- Root AGENTS.md and .claude/rules/{security,architecture,conventions}.md (the rules location in this checkout). Read the nearest AGENTS.md for Browser, Harness and the renderer shell.
- src/main/ipc/register.ts L1732–1839 and L4665–4706 capture the send snapshot and persist user settings. src/main/harness/claude-code.ts L859 already supports --chrome.
- src/main/settings/schema.ts L170 defaults the user opt-in off. src/renderer/features/settings/SettingsPanel.tsx L581–594 renders the field list.
### Modify
- Main browser/service.ts, harness/turnPreparation.ts, index.ts and settings/index.ts as needed for startup, settings updates and revocation.
- Renderer features/settings/fields.ts, SettingRow.tsx, app/AppLayout.tsx and app/providers.tsx as needed for the accessible switch and shell.
- Adjacent tests for turn preparation, browser lifecycle, settings and shell, e2e/browser.spec.ts, README.md and nearest AGENTS.md.
### Create
- Implementation and review reports in reports/.

## Ordered Tasks
1. Reuse the existing global agent.claudeChromeEnabled boolean as the single opt-in. At send time (turnPreparation.ts L99) skip embedded grants for both providers if true. Only manual, writable, non-plan Claude Code gets Chrome. No project opt-in, fallback on failure, or changes in authority mid-turn. Validate with node scripts/vitest-electron.mjs run src/main/harness/turnPreparation.test.ts src/main/harness/claude-code.test.ts
2. Disable BrowserService on startup, writes and reload (index.ts L379, L449). Cancel pending and active access, invalidate captured launches and refuse opens until restored. Validate with node scripts/vitest-electron.mjs run src/main/browser/service.test.ts src/main/settings
3. In Settings → Agents, label the existing switch “Disable built-in browser” and explain Chrome access and Codex impact. Hide Browser, unmount its panel and ignore reveal while disabled (AppLayout.tsx L361, L679, L1049). Validate with node scripts/vitest-electron.mjs run src/renderer/app/AppLayout.nav.test.tsx src/renderer/features/settings/SettingsPanel.test.tsx
4. Document behavior. Verify switching and persistence with npx playwright test e2e/browser.spec.ts after build.

## Execution Strategy
- Task shape is a cross-cutting user setting with heightened browser authority scrutiny.
- Pattern is evaluator-optimizer using parallel subagents. Main coder owns main production, renderer coder owns renderer production and test-author owns Vitest files. Lead owns docs, Playwright and integration. Code-review and verifier independently review after implementation.
- A single existing user setting keeps writes atomic and preserves the default. No shared contract, preload or DB changes.

## Execution Bounds
30 minutes / 40 calls per skill. Stop after 10 minutes without progress or two failed attempts at a required dependency. Record concrete blockers.

## Validation Gate
- bash ci/harness-gates.sh format lint typecheck
- bash ci/harness-gates.sh

## Acceptance Criteria
- [ ] One user switch hides and closes Browser, blocks embedded controls and on-demand launches, and reverses cleanly.
- [ ] Only eligible manual Claude Code turns receive Chrome. Existing opt-ins are honored. No unrequested fallback or project authority.
- [ ] Focused tests, Playwright and blocking gates pass.
