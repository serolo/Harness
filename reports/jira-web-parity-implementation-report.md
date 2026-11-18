# Implementation Report: Jira Web-Parity Workspace View

## Plan

`plans/jira-web-parity-plan.md`

## Orchestration

**Mechanism:** parallel subagents. The experimental team flag was enabled, but the required team-creation capability was unavailable, so implementation used the plan's fallback.

| Agent / role | Task(s) | Outcome |
|---|---|---|
| coder (shared contracts) | Task 1 | DONE — appended rich Jira/settings/IPC contracts |
| coder (backend) | Tasks 2–4, backend Task 8 | DONE — schema, ACLI normalization, service, IPC, documentation, tests |
| frontend-designer/coder | frontend Task 2, Tasks 5–8 | DONE — safe ADF renderer, details/activity UI, settings editor, panel lifecycle, documentation |
| test-author | Tasks 3–7 coverage | DONE — added adversarial PII/ADF and stale-response regression coverage; found a real workspace race |
| code-review | heightened-scrutiny review | PASS after fixes — 0 remaining findings |
| verifier | completion verification | PASS after remediation — no feature-scoped blockers |

## Tasks Completed

| # | Task | Status | Notes |
|---|---|---|---|
| 1 | Append rich Jira and repository-setting contracts | DONE | New declarations and `jira:getDetails` were appended without replacing existing DTOs/channels. |
| 2 | Add bounded custom-field configuration | DONE | Up to 40 unique `customfield_N` mappings with label and section validation plus repository settings UI. |
| 3 | Normalize rich issue details at the ACLI boundary | DONE | Fixed field allowlist, latest-50 comments, bounded ADF, typed field values, PII stripping, expected-site check. |
| 4 | Add workspace-authoritative details orchestration and IPC | DONE | Main resolves workspace/project/settings/key/site; renderer supplies only `workspaceId`. |
| 5 | Build the safe Jira rich-text renderer | DONE | React-only ADF subset, safe external links, no HTML injection/media/CSP expansion. |
| 6 | Compose responsive details and activity views | DONE | Key details, responsive details rail, configured fields, comments, truncation fallback, initials. |
| 7 | Rework `JiraPanel` around authoritative details | DONE | Last-success/retry, mutation refresh, association cleanup, generation-scoped workspace/project/mutation reads. |
| 8 | Document Jira detail-view invariants | DONE | Main and renderer Jira subsystem rules record bounds, exclusions, and non-persistence. |
| 9 | Run focused, gate, and behavioural validation | DONE | 143 focused tests; full gate completed with 1,829 passing tests and successful Electron/Vite builds; browser proof captured at wide and narrow sizes. |

## Files Changed

- **Created:** `src/renderer/features/jira/JiraRichText.tsx`
- **Created:** `src/renderer/features/jira/JiraRichText.test.tsx`
- **Created:** `src/renderer/features/jira/JiraActivity.test.tsx`
- **Created:** `src/renderer/features/jira/JiraDetailsView.tsx`
- **Created:** `src/renderer/features/jira/JiraActivity.tsx`
- **Created:** `src/renderer/features/jira/AGENTS.md`
- **Created:** `e2e/jira-details-visual.spec.ts`
- **Created:** `e2e/fixtures/jira-verification.html`
- **Created:** `e2e/fixtures/jira-verification.tsx`
- **Created:** `reports/verification/jira-details-wide.png`
- **Created:** `reports/verification/jira-details-narrow.png`
- **Created:** `plans/jira-web-parity-plan.md`
- **Created:** `reports/jira-web-parity-implementation-report.md`
- **Modified:** `src/shared/jira.ts` (rich Jira DTOs)
- **Modified:** `src/shared/settings.ts` (custom-field settings contract)
- **Modified:** `src/shared/ipc.ts` (`jira:getDetails` command)
- **Modified:** `src/main/settings/schema.ts`, `src/main/settings/index.test.ts` (bounded configuration)
- **Modified:** `src/main/integrations/jira/cli.ts`, `cli.test.ts` (fixed ACLI reads and normalization)
- **Modified:** `src/main/integrations/jira/index.ts`, `index.test.ts` (workspace/site-authoritative details)
- **Modified:** `src/main/ipc/register.ts`, `register.jira.test.ts` (typed details handler)
- **Modified:** `src/main/integrations/AGENTS.md` (security/data invariants)
- **Modified:** `src/main/workspace/index.test.ts` (new settings default fixture)
- **Modified:** `src/renderer/features/jira/JiraPanel.tsx`, `JiraPanel.test.tsx` (rich view and race-safe lifecycle)
- **Modified:** `src/renderer/features/jira/useProjectJiraSettings.ts` (custom-field defaults/cloning)
- **Modified:** `src/renderer/features/settings/SettingsPanel.tsx`, `SettingsPanel.test.tsx` (custom-field editor)

## Validation Gate Results

| Gate | Result |
|---|---|
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| focused tests | PASS — 143/143 across Jira, settings, IPC, workspace-tool integration, and activity metadata |
| browser verification | PASS — real Jira components at 1440×1000 and 390×844 with deterministic mocked IPC; 1/1 Playwright test |
| full tests | PASS — 180 files, 1,829 passed |
| build | PASS — main, preload, and renderer Electron/Vite builds |
| npm audit | ADVISORY — 54 existing findings; non-blocking by repository gate policy |

The first two full-suite attempts each exposed a different pre-existing timing-sensitive test (`DiffService.watch` and `WorkerDelegationBroker`). Both passed immediately in isolation. A subsequent captured gate passed, but its shell wrapper used zsh's read-only `status` variable after the gate completed. The final clean run used a safe wrapper variable and passed every test and build.

## Acceptance Criteria

- [x] Attached Jira workspaces show a responsive Harness-native header, status, metadata, refresh, and Open in Jira actions.
- [x] Description, Environment, configured rich sections, formatting, lists, links, code, and scrollable tables render through safe React elements.
- [x] Standard metadata and ordered configured custom fields render in the responsive Details rail.
- [x] Repository settings validate and persist up to 40 unique custom-field mappings.
- [x] Activity shows the latest bounded timestamped comments and directs users to Jira when comments are truncated or lack authoritative metadata.
- [x] Comment and transition mutations refresh authoritative data; stale completions cannot cross workspace selection.
- [x] Attach, replace, detach, recent selection, status colors, and Open in Jira remain supported; workspace/project races are generation-scoped.
- [x] History, Work log, Timeline, Timepiece, remote Jira media, and unsupported mutations are not presented as available.
- [x] Main derives project/settings/site/key authority; rich details remain ephemeral and are never persisted.
- [x] ADF, URLs, custom fields, output size, depth, node count, text, and comments fail closed or degrade safely.
- [x] No database migration, preload expansion, CSP expansion, unsafe HTML, or renderer Node access was introduced.
- [x] Focused tests, full gate, independent tests, and the named heightened-scrutiny review pass.

## Issues / Deviations

- Jira History, Work log, Timeline, Timepiece, attachments/media, and field editing remain intentionally excluded because official ACLI does not provide a safe supported read/write surface for them.
- Jira custom-field IDs require repository configuration because ACLI returns IDs without Jira Web display names.
- Comments lacking authoritative creation timestamps are withheld and mark the page truncated instead of rendering misleading blank dates.
- No live Jira mutation was performed. All automated Jira calls are mocked; live reads were used only during planning. Manual mutation verification requires an explicitly disposable Jira issue. Responsive browser verification uses the real production Jira components with deterministic mocked IPC, with evidence in `reports/verification/`.
- The root `AGENTS.md` references `.Codex/rules/*`, while this checkout stores the committed rule files under `.claude/rules/*`; implementation followed those committed equivalents.

## Heightened-Scrutiny Paths Touched

- **IPC boundary:** appended typed `jira:getDetails`; handler validates `workspaceId`, resolves all authority in main, and remains behind the encoded AppError boundary.
- **Secrets/integrations/process execution:** ACLI remains credential-owning; fixed argv with `shell: false`, bounded runtime/output, expected-site validation, and content-free errors/logs.
- **Untrusted renderer content:** normalized ADF only, React escaping, safe external-link IPC, no `dangerouslySetInnerHTML`, remote media, or CSP expansion.
- **Shared contracts:** append-only review passed.
- **Database/migrations:** no schema or persistence change.

## Ready for Review

All implementation tasks are done, focused/browser/full blocking gates are green, the named heightened-scrutiny code review passes, and the independent verifier reports COMPLETE with no feature-scoped blockers. The normal human security review is still required before merge. Next: `/harness-review`.
