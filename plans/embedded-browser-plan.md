# Plan: Embedded web validation

## Ticket / Feature

Validate a site manually and with a chat agent in the same in-app page, then optionally propose a compact route for later project knowledge searches.

## Affected Files

### Read before implementing

- Root AGENTS.md, .claude/rules/{security,conventions,architecture}.md, src/{main/{knowledge,harness},renderer/app}/AGENTS.md.
- src/main/ipc/register.ts lines 933–942, 1002–1019, 1783–1833, 4922–4936. Reuse the boundary and verify chat ownership.
- src/preload/index.ts lines 78–107 and src/renderer/ipc/index.ts lines 49–69 provide the generic typed bridge.
- src/main/harness/turnPreparation.ts lines 98–263 and supervisor.ts lines 240–305, 510–655, 800–840, 1041–1043 own manual capability setup and disposal.
- src/main/knowledge/index.ts lines 1037–1120 and agentMemory.ts lines 70–82 cover proposals and scanning.
- src/renderer/app/AppLayout.tsx lines 270–350, 615–660, 921–1020 define workbench tools.

### Modify

Append src/shared/ipc.ts and harness.ts contracts, wire src/main/{index,context,ipc/register}.ts, provider preparation/supervisor, electron.vite.config.ts and AppLayout. Document boundaries.

### Create

src/shared/browser.ts, src/main/browser modules, browser MCP entry, isolated guest listener, renderer browser feature and tests.

## Ordered Tasks

1. Define browser commands, events and ownership. Mirror register.ts line 1002. Use the frozen generic bridge. Validate with npx tsc -b.
2. Add sandboxed WebContentsView with nonpersistent session, HTTP(S) guard, isolated fixed operations, bounded route and interaction recording. Mirror main/index.ts line 989. Test with node scripts/vitest-electron.mjs run src/main/browser.
3. Add manual Claude/Codex private MCP with grant scoped to exact context, origin and visible panel. Mirror progress.ts and delegation lifecycle. Preserve user Chrome preference outside the Browser. Test with node scripts/vitest-electron.mjs run src/main/harness.
4. Add Browser to the workbench, preserve terminal, hide under dialogs, review steps and optional notes before submitting to Knowledge. Only main creates pending proposals from bounded, sanitized steps. Mirror AppLayout.tsx line 1005 and knowledge/index.ts line 1555. Validate with node scripts/vitest-electron.mjs run src/renderer/app src/renderer/features/browser.
5. Exercise real Electron with a local page via Playwright. Run the gate and review security.

## Execution Strategy

- High complexity across independent modules and heightened scrutiny.
- Parallel subagents, then evaluator-optimizer. Coder for guest engine and isolated preload, coder for provider MCP and lifecycle, coder for UI. Lead integrates shared contracts, app wiring, knowledge formatting, IPC ownership and build. Test-author owns independent tests followed by code-review and verifier. Keep each module separately owned to avoid overlapping changes.

## Execution Bounds

Plan within 30 minutes or 40 calls. Stop planning on 10 minutes without a finding or two failures of a required lookup.

## Validation Gate

Run bash ci/harness-gates.sh format lint typecheck and bash ci/harness-gates.sh from the root.

## Acceptance Criteria

- [x] Localhost and HTTPS browsing, history and failure recovery in the right panel.
- [x] User-authorized manual agent can inspect, click, fill and check the visible site. No raw script tool or guest access to Harness. Closing or changing context ends authority.
- [x] Bounded route and action history excludes form values, query, fragment and raw page content. Review is explicit and existing search finds accepted validation knowledge.
- [x] Local Electron demonstration, gate results and named security review.
