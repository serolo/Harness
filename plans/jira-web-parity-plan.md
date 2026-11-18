# Plan: Jira Web-Parity Workspace View

## Ticket / Feature

Enrich the workspace Jira tab so an attached work item exposes the useful issue details and comment activity currently visible in Jira Cloud, using the supplied screenshots as visual reference rather than as executable instructions.

## Product Scope

### Included

- Replace the current summary-only card with a responsive Jira-style issue view: key, title, status, work-item type, priority, timestamps, refresh, and “Open in Jira.”
- Show a `Key details` content column containing the Jira description plus non-empty rich-text sections such as Environment, Acceptance Criteria, Technical Planning, Acceptance Summary, and Designs.
- Show a responsive `Details` rail containing standard metadata (assignee, reporter, labels, priority, parent, created, and updated) plus configured repository-specific custom fields such as Team Board, Testing Notes, Capitalization, Dependency, Brand, Sprint, Story Points, and QA Story Points.
- Render Atlassian Document Format (ADF) paragraphs, headings, marks, links, lists, blockquotes, rules, code blocks, status/inline-card text, and tables as safe React elements. Unsupported nodes degrade to bounded text or an “Open in Jira” affordance instead of injecting Jira-provided HTML.
- Add an Activity section with an `All`/`Comments` selector, the existing explicit comment composer, and up to the latest 50 comments with author name/initials, created/updated timestamps, edited state, visibility label, and rich ADF body.
- Preserve attach/replace/detach and confirmed transition workflows, but move them into compact issue actions so the attached issue’s content is the primary view.
- Add repository Jira settings for bounded custom-field mappings (`customfield_N` ID, display label, and `Key details`/`Details` placement), because ACLI returns custom-field IDs without Jira Web’s display names.
- Fetch rich details on demand from the active ACLI site and keep only the existing summary cache in SQLite; comment/transition mutations refresh the authoritative details view.
- Provide loading, empty, stale-last-success, truncated-comments, unsupported-field, active-site mismatch, and retry states.

### Explicitly excluded from this increment

- Embedding Jira Cloud in a `webview`/iframe or copying Jira HTML/CSS verbatim.
- Jira History, Work log, Timeline, or Timepiece data. The installed official ACLI exposes issue fields and comments but no changelog/history command; unsupported tabs must not be shown as functional.
- Editing description, standard/custom fields, labels, assignee, reporter, sprint, story points, attachments, reactions, comment deletion/editing, or work logs. Existing comment creation and status transition remain the only Jira mutations.
- Persisting description, comments, people, custom-field values, or avatar URLs in the Harness database.
- Loading arbitrary Jira avatar/media URLs or broadening the renderer CSP. Use initials/placeholders and safe external links; remote media remains available through “Open in Jira.”
- Hard-coding WhereTo-specific `customfield_N` IDs into application defaults. Repository settings own site/project-specific mappings.

## Affected Files

### Read before implementing

- `AGENTS.md` (lines 1–49) — renderer hardening, append-only shared contracts, typed IPC requirements, and Definition of Done.
- `.claude/rules/security.md` (lines 8–41) — Jira integration, settings, IPC, and preload are heightened-scrutiny paths.
- `.claude/rules/architecture.md` (lines 5–32) — main/preload/renderer trust zones and typed capability chain.
- `.claude/rules/conventions.md` (lines 5–25) — Vitest-under-Electron commands and new-behaviour coverage requirements. The root agreement currently references `.Codex/rules/*`, but this checkout stores the committed rules under `.claude/rules/*`.
- `src/main/integrations/AGENTS.md` (lines 1–15) — ACLI-only authentication, fixed argv, active-site ownership, and content-free error/log rules.
- `src/main/workspace/AGENTS.md` (lines 9–15) — summary-cache persistence and immutable Jira creation provenance.
- `src/shared/jira.ts` (lines 1–27) — existing token-free summary and persisted association contracts to preserve and append after.
- `src/shared/settings.ts` (lines 122–158) — current repository Jira settings and append-only status presentation types.
- `src/shared/ipc.ts` (lines 493–528) — existing Jira command family; append the new details read without rewriting prior entries.
- `src/main/integrations/jira/cli.ts` (lines 1–16, 120–165, 168–212, 272–349) — fixed ACLI reads/writes, output/time bounds, safe error boundary, and current summary parser.
- `src/main/integrations/jira/index.ts` (lines 19–105, 108–136) — workspace-authoritative issue association, active-site check, summary refresh, comments, and transitions.
- `src/main/ipc/register.ts` (lines 3699–3828) — Jira IPC input narrowing, project-settings resolution, telemetry, and external-open validation.
- `src/preload/index.ts` (lines 74–87, 210–213) and `src/renderer/ipc/index.ts` (lines 45–58) — generic typed bridge; an appended command-map entry should need no new raw bridge method.
- `src/renderer/features/jira/JiraPanel.tsx` (lines 11–74, 76–302) — current data lifecycle, summary/actions, comment composer, transition confirmation, attach picker, and errors.
- `src/renderer/features/jira/JiraPanel.test.tsx` (lines 7–188) — current issue fixture, IPC stub, status presentation, mutation, and attach coverage.
- `src/renderer/features/jira/useProjectJiraSettings.ts` (lines 9–60) — Jira settings cache/default/clone path that must preserve custom-field mappings.
- `src/renderer/features/settings/SettingsPanel.tsx` (lines 1017–1059, 2758–2985) — repository Jira tab, project-key/status editors, and atomic `settings:setProject` pattern.
- `src/renderer/features/settings/SettingsPanel.test.tsx` (lines 815–897) — Jira auth and repository setting save/validation tests.
- `src/main/settings/schema.ts` (lines 233–283, 320–343) and `src/main/settings/index.test.ts` (lines 84–205) — bounded Jira settings schemas, defaults, and invalid-layer reporting.
- `src/renderer/features/chat/markdown.tsx` (lines 1–15, 167–219, 262–312) — nearest safe React-element rich-content renderer and validated external-link pattern; do not reuse its Markdown parser for ADF.
- `src/main/index.ts` (lines 189–237) and `src/renderer/index.html` (lines 11–15) — renderer CSP that deliberately does not allow Atlassian avatar/media hosts.

### Modify

- `src/shared/jira.ts` — append normalized rich-text, person, field-value, comment-page, and on-demand `JiraIssueDetails` DTOs.
- `src/shared/settings.ts` — append the bounded custom-field mapping contract to `JiraSettings` without changing existing properties.
- `src/shared/ipc.ts` — append `jira:getDetails` with `{ workspaceId }` request and `JiraIssueDetails` response.
- `src/main/settings/schema.ts` — validate/default up to 40 unique custom-field mappings with safe IDs, labels, and closed section placement.
- `src/main/settings/index.test.ts` — cover defaults, accepted mappings, duplicate IDs/labels, unsafe IDs, control characters, bounds, and malformed settings fallback.
- `src/main/integrations/jira/cli.ts` — add bounded rich issue/comment reads and normalization while preserving fixed executable/argv and sanitized failures.
- `src/main/integrations/jira/cli.test.ts` — cover fixed field allowlists, configured custom IDs, ADF/value normalization, comments metadata/truncation, output bounds, malformed remote data, and content-free errors.
- `src/main/integrations/jira/index.ts` — add workspace-authoritative on-demand details loading with active-site enforcement and repository-provided field mappings.
- `src/main/integrations/jira/index.test.ts` — prove attached key/site ownership, custom mapping forwarding, active-site mismatch rejection, no persistence of rich content, and refresh-after-mutation behaviour.
- `src/main/ipc/register.ts` — resolve workspace/project/effective Jira settings in main and register the validated `jira:getDetails` handler inside the existing error boundary.
- `src/main/ipc/register.jira.test.ts` — include the appended command and test workspace ID validation, main-resolved mappings, active-site errors, and unchanged write targeting.
- `src/renderer/features/jira/JiraPanel.tsx` — reorganize the attached view around rich details/activity while preserving compact attach/detach/comment/transition actions and last-success state.
- `src/renderer/features/jira/JiraPanel.test.tsx` — exercise the rich layout, standard/custom details, ADF content, activity/comment refresh, truncation, error/retry, responsive semantics, and existing mutations.
- `src/renderer/features/jira/useProjectJiraSettings.ts` — default/clone/publish the new custom-field mappings without stale cache aliasing.
- `src/renderer/features/settings/SettingsPanel.tsx` — add the custom-field mapping editor to repository Jira settings.
- `src/renderer/features/settings/SettingsPanel.test.tsx` — test mapping add/edit/remove, section placement, validation, save payload, and settings refresh propagation.
- `src/main/integrations/AGENTS.md` — document the details-read allowlist, custom mapping bounds, non-persistence, ADF normalization, comment cap, and content-safe failure rules.

### Create

- `src/renderer/features/jira/JiraRichText.tsx` — safe, exhaustive renderer for the normalized Jira rich-text DTO; never uses `dangerouslySetInnerHTML`.
- `src/renderer/features/jira/JiraRichText.test.tsx` — cover headings/marks/links/lists/tables/code, unknown-node fallback, unsafe URLs, and large/deep-document bounds.
- `src/renderer/features/jira/JiraDetailsView.tsx` — responsive key-details/details layout and generic typed custom-field presentation.
- `src/renderer/features/jira/JiraActivity.tsx` — `All`/`Comments` activity selector, comment composer/feed, author initials, edited/visibility state, and truncation notice.
- `src/renderer/features/jira/AGENTS.md` — document on-demand state, responsive layout, safe ADF/link rendering, initials-only identity, activity scope, and mutation-refresh rules.

## Ordered Tasks

### Task 1 — Append rich Jira and repository-setting contracts

- What: Append closed, serializable DTOs for normalized ADF nodes/marks, safe external links, people without email/account IDs/avatar URLs, typed standard/custom field values, comment metadata/page state, and `JiraIssueDetails`. Add `JiraCustomFieldRule { fieldId, label, section }` and `JiraSettings.customFields`, then append `jira:getDetails` to `Commands`.
- Pattern: `src/shared/jira.ts:L14` for token-free DTOs, `src/shared/settings.ts:L122` for repository Jira configuration, and `src/shared/ipc.ts:L493` for the append-only Jira command family.
- Gotcha: `src/shared/**` is frozen and append-only. Do not replace `JiraIssueSummary`/`WorkspaceJiraIssue` or make rich content part of `Workspace`; the details response is ephemeral. Keep the rich-text model closed and JSON-only, with no React/DOM/Node types.
- Validate: `bash ci/harness-gates.sh format lint typecheck`

### Task 2 — Add bounded custom-field configuration

- What: Extend the settings schema/defaults with at most 40 mappings. Accept only `customfield_[1-9][0-9]{0,9}`, normalized visible labels up to 80 characters, unique IDs and case-insensitive labels, and `key-details | details` placement. Extend the repository Jira settings editor with add/remove rows, ID/label inputs, section selection, validation, save, and the same project-shared/project-local write behaviour as existing Jira settings.
- Pattern: `src/main/settings/schema.ts:L240` for bounded Jira sub-schemas and `src/renderer/features/settings/SettingsPanel.tsx:L2806` for local draft validation plus atomic save.
- Gotcha: Field IDs are data selectors only, never command/option names. Reject leading-dash/control-character values and duplicates before they reach ACLI. Existing settings layers that omit `customFields` must load with `[]`; this is a settings-shape addition, not a SQLite schema migration.
- Validate: `node scripts/vitest-electron.mjs run src/main/settings/index.test.ts src/renderer/features/settings/SettingsPanel.test.tsx`

### Task 3 — Normalize rich issue details at the ACLI boundary

- What: Add a fixed `acli jira workitem view <key> --fields <fixed-standard-fields + validated custom IDs> --json` read and a fixed `acli jira workitem comment list --key <key> --limit 50 --order=-created --json` read. Parse standard metadata, configured custom values, ADF documents, and comment page metadata into the new DTOs. Apply explicit maximum depth/node/text/array limits and return a truncation marker when `total > comments.length`.
- Pattern: `src/main/integrations/jira/cli.ts:L148` for authenticated fixed-argv issue reads, `src/main/integrations/jira/cli.ts:L272` for bounded JSON execution, and `src/main/integrations/jira/cli.ts:L313` for strict remote-shape parsing.
- Gotcha: This is a heightened-scrutiny process/integration boundary. Keep `shell: false`, fixed subcommands/flags, bounded timeout/output, and sanitized errors. Never use `*all`/`*navigable`; request only the fixed standard allowlist plus schema-validated custom IDs. Strip email, account IDs, self URLs, avatar URLs, and unexpected remote object properties. Do not log raw Jira output or content.
- Validate: `node scripts/vitest-electron.mjs run src/main/integrations/jira/cli.test.ts`

### Task 4 — Add workspace-authoritative details orchestration and IPC

- What: Implement `JiraCliService.details(workspaceId, customFields)`: load the workspace, resolve the persisted association, require the active ACLI site to match, and fetch details for only that persisted key. Register `jira:getDetails`; resolve the workspace’s project and effective repository settings in main, validate the workspace ID, pass only validated mappings to the service, and return the normalized DTO.
- Pattern: `src/main/integrations/jira/index.ts:L52` for active-site summary refresh and `src/main/ipc/register.ts:L3707` for main-owned project settings resolution.
- Gotcha: The renderer supplies only `workspaceId`; it must not choose an issue key, site, field IDs, JQL, executable, or comment page command. Keep the handler inside `handle(...)` so the typed AppError boundary remains intact. Do not persist the result or change the current Jira migration/columns. The generic preload/renderer bridge should compile unchanged after the command-map append.
- Validate: `node scripts/vitest-electron.mjs run src/main/integrations/jira/index.test.ts src/main/ipc/register.jira.test.ts src/preload/index.test.ts src/renderer/ipc/index.test.ts`

### Task 5 — Build the safe Jira rich-text renderer

- What: Render the normalized DTO into React elements for paragraphs, six heading levels, bold/emphasis/strike/underline/code marks, validated HTTP(S) links, bullet/ordered lists, list items, blockquotes, horizontal rules, code blocks, hard breaks, inline status/card text, and horizontally scrollable tables. Route external links through the existing validated `external:openUrl` IPC path. Show bounded plain-text fallback for unknown/unsupported content.
- Pattern: `src/renderer/features/chat/markdown.tsx:L167` for safe table elements and `src/renderer/features/chat/markdown.tsx:L262` for React-escaped text plus main-owned external navigation.
- Gotcha: Jira content is untrusted. Never use `dangerouslySetInnerHTML`, never execute/render embedded HTML, and never navigate directly from the renderer. Keep nesting/node-count limits enforced in main and defensively tolerate missing children in the renderer. Do not broaden CSP for Jira media.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/jira/JiraRichText.test.tsx`

### Task 6 — Compose the responsive details and activity views

- What: Build `JiraDetailsView` with a main content column and details rail at wide widths, stacking the rail below key details at narrow widths. Display only non-empty fields in configured order, with typed presentations for person, option, tags, number, date/time, URL, rich text, and bounded fallback text. Build `JiraActivity` with accessible `All`/`Comments` tabs (both contain comments in this scope), comment composer, newest-first feed, initials, timestamps/edited state, optional visibility, and a “Open in Jira to see earlier comments” notice when truncated.
- Pattern: the supplied Jira screenshots for hierarchy and interaction intent, `src/renderer/features/jira/JiraPanel.tsx:L207` for explicit comment submission, and existing design tokens/components for Harness-native styling.
- Gotcha: Do not render empty Jira web fields or pretend unsupported history/work-log tabs are available. Person DTOs expose display names only; generate initials locally. Custom values that cannot be safely normalized show an unavailable marker rather than raw JSON.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/jira/JiraPanel.test.tsx src/renderer/features/jira/JiraRichText.test.tsx`

### Task 7 — Rework `JiraPanel` around on-demand authoritative details

- What: When an attached issue exists, load `jira:getDetails` keyed by workspace/issue refresh state, retain the last successful payload during manual refresh, and ignore stale responses after workspace/association changes. Refresh details after successful comments/transitions; preserve the existing workspace-summary refresh/event flow. Move attach/replace/detach/transition into compact collapsible/actions UI and keep the unattached recent-issue picker intact.
- Pattern: `src/renderer/features/jira/JiraPanel.tsx:L27` for workspace loading, `L40` for lifecycle/event cleanup, and `L51` for mutation error/busy handling.
- Gotcha: Avoid one global `busy` flag blocking unrelated reads forever; distinguish initial load, refresh, and mutation state while serializing writes. A details-read failure must leave the cached summary and last successful details usable with a retry banner. Switching workspace or detaching must clear rich issue content and comment drafts so data never appears under the wrong issue.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/jira/JiraPanel.test.tsx src/renderer/features/tasks/TasksPanel.test.tsx`

### Task 8 — Document Jira detail-view invariants

- What: Update the main integrations notes and add renderer Jira notes covering fixed field allowlists, repository-owned custom mappings, data minimization, non-persistence, comment cap, safe ADF rendering, CSP/media exclusions, responsive placement, and refresh-after-mutation semantics.
- Pattern: `src/main/integrations/AGENTS.md:L1` — keep subsystem rules close to the code that must preserve them.
- Gotcha: Document only supported parity. Explicitly name History/Work log/Timeline/Timepiece and remote media as out of scope so later work does not accidentally imply incomplete data is authoritative.
- Validate: `npx prettier --check src/main/integrations/AGENTS.md src/renderer/features/jira/AGENTS.md plans/jira-web-parity-plan.md`

### Task 9 — Run focused, gate, and behavioural validation

- What: Run all changed Jira/settings/IPC/UI tests together, then fast gates and the full gate. Demonstrate against a disposable/read-safe attached Jira issue: initial details, rich description/table/list/link rendering, configured custom fields in both sections, latest comments, comment creation and refresh, transition refresh, active-site mismatch, truncation notice, detach/replace cleanup, narrow layout, and “Open in Jira.”
- Pattern: `docs/ai_harness/DEVELOPER_WORKFLOW.md` — validation must show behaviour, not merely report green tests.
- Gotcha: Automated tests must fully mock ACLI and never mutate real Jira. Manual comment/transition checks require an explicitly disposable issue and user-authorized mutation; otherwise demonstrate those flows with the test fixture and keep live verification read-only.
- Validate: `node scripts/vitest-electron.mjs run src/main/settings/index.test.ts src/main/integrations/jira/cli.test.ts src/main/integrations/jira/index.test.ts src/main/ipc/register.jira.test.ts src/renderer/features/settings/SettingsPanel.test.tsx src/renderer/features/jira/JiraRichText.test.tsx src/renderer/features/jira/JiraPanel.test.tsx && bash ci/harness-gates.sh format lint typecheck && bash ci/harness-gates.sh`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting, high-complexity enhancement spanning repository settings, a secrets-backed external CLI, heightened-scrutiny IPC/integration code, rich untrusted content rendering, and a substantial responsive UI.
- **Pattern:** prompt-chaining with evaluator-optimizer; split backend/contracts and renderer work only after the shared contract stabilizes.
- **Agents:** coder (contracts + settings + ACLI/service/IPC) · frontend-designer/coder (ADF renderer + details/activity/panel UI) · test-author (independent boundary and UI coverage) · code-review (named Jira/ACLI/IPC/untrusted-content review) · verifier.
- **Orchestration:** sequential contract task, then parallel backend/settings and renderer work where file ownership is disjoint; finish with sequential code-review and verifier. Prefer a team only if the runtime enables it; otherwise use parallel subagents.
- **Parallel decomposition + file-ownership:** Task 1 is single-owner and lands first. Backend owns `src/main/integrations/jira/**`, `src/main/ipc/register.ts`, `src/main/ipc/register.jira.test.ts`, `src/main/settings/**`, `src/shared/**`, and main integration notes. Frontend owns `src/renderer/features/jira/**`, the Jira portion of `SettingsPanel*`, and renderer Jira notes. Because `SettingsPanel*` depends on the settings contract, coordinate before frontend edits; no two agents edit `src/shared/**`, `register.ts`, `SettingsPanel.tsx`, or `JiraPanel.tsx` concurrently. Test-author adds/strengthens tests after each owned surface is stable and must not overwrite production-agent changes.
- **Rationale:** The ACLI/IPC and untrusted rich-content surfaces each require focused implementation and independent scrutiny, while a stable shared contract lets most backend and frontend work proceed without file conflicts.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation run; if the full feature exceeds the bound, stop after Tasks 1–4 with tests green and resume Tasks 5–9 in the next bounded run.
- **Progress watchdog:** stop after 10 minutes without a verified finding or validated task result.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and record the blocker instead of waiting indefinitely.

## Validation Gate

Run after all tasks from the repository root:

```bash
bash ci/harness-gates.sh format lint typecheck   # fast inner loop
bash ci/harness-gates.sh                          # full gate before PR (npm run check: +vitest +build)
```

Heightened-scrutiny review must explicitly name and inspect:

- ACLI credential confinement, fixed argv with `shell: false`, field-ID validation, output/time/node bounds, and content-free errors/logs.
- Workspace-authoritative site/key resolution; the renderer supplies no issue identity, JQL, custom-field IDs, or CLI operation.
- IPC request narrowing and preservation of the encoded typed AppError boundary.
- Data minimization: no email/account ID/self/avatar/raw JSON in DTOs, telemetry, logs, errors, fixtures derived from production, or SQLite.
- Safe ADF rendering with React-escaped text, validated external URLs, no HTML injection, no direct renderer navigation, and unchanged CSP.
- Append-only `src/shared/**` changes and unchanged renderer sandboxing/preload surface.

## Acceptance Criteria

- [ ] Opening the Jira tab for an attached workspace shows a Harness-native, responsive issue view with key, title, status, type, priority, timestamps, refresh, and Open in Jira actions.
- [ ] The view renders non-empty Key details content (including description and configured rich-text sections) with safe headings, formatting, lists, links, code, and horizontally scrollable tables matching the supplied screenshots’ information hierarchy.
- [ ] The Details rail shows standard assignee/reporter/labels/parent/date metadata and configured non-empty custom fields in repository-defined order and placement.
- [ ] Repository Jira settings can add, edit, place, save, and remove up to 40 unique `customfield_N` mappings; invalid IDs, duplicate IDs/labels, controls, and oversized input are rejected without invoking ACLI.
- [ ] Activity exposes `All` and `Comments`, shows up to the latest 50 comments with author initials/name, created/updated/edited/visibility state, rich content, and a clear Jira fallback when earlier comments are truncated.
- [ ] Users can still add an explicit comment and confirm a status transition; successful mutations reload authoritative summary/details/activity, while failures retain the previous successful view and expose retryable errors.
- [ ] Attach, replace, detach, recent-issue selection, configured status colors, and Open in Jira continue to work; detaching or switching workspaces cannot leak the previous issue’s details or draft.
- [ ] History, Work log, Timeline, Timepiece, remote Jira media, and unsupported mutations are absent or clearly identified as unavailable rather than presented with incomplete data.
- [ ] Main derives site/key/project/custom mappings from persisted workspace/project state, requests only a fixed standard field allowlist plus validated configured IDs, and never persists rich details/comments.
- [ ] Jira content is rendered without `dangerouslySetInnerHTML`; unsafe URLs, unsupported nodes, oversized/deep documents, malformed values, and raw remote errors fail closed or degrade safely.
- [ ] No database migration or preload API expansion is introduced; `src/shared/**` edits are append-only and renderer hardening/CSP remain intact.
- [ ] Focused Jira/settings/IPC/UI tests pass, the named heightened-scrutiny review is completed, all Validation Gate blocking gates pass, and `/verify` demonstrates the supported behaviour.
