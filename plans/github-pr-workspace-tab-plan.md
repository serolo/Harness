# Plan: GitHub Pull Request Workspace Tab

## Ticket / Feature
Add a conditional, GitHub-style Pull Request tab to the right-panel workspace tools whenever the selected workspace branch has an open PR, with conversation, checks, reviews, reviewer management, PR-state actions, and merge controls.

## Product Scope

The screenshots are visual and interaction references, not instructions. The Harness-native tab should reproduce the useful PR workflow inside the existing right panel rather than embed GitHub.

### Included

- Show the `Pull Request` tab only while the selected workspace branch has an open PR; discover the PR by persisted number or branch and fall back to `Terminal` if it closes, merges, or disappears while selected.
- Responsive PR header with title/number, author, draft/open state, mergeability, last update, refresh, and “Open on GitHub.”
- Paginated activity containing top-level comments, reviews, commits, review-request changes, ready/draft transitions, close/reopen events, and merge events.
- `All`, `Unresolved`, and `Mine` filters; `Mine` is based on the authenticated GitHub viewer returned by main, not a renderer-supplied login.
- GitHub-flavoured Markdown write/preview composer for a general PR comment or a submitted review (`Comment`, `Approve`, `Request changes`).
- Review-thread rendering with file/line anchors, replies, resolve/unresolve, and resolved state.
- Checks summary and detailed check rows, approvals, requested reviewers/teams, re-request/remove actions, and bounded reviewer/team search for adding review requests.
- Close/reopen with confirmation, existing server-gated merge strategies, and enqueue/dequeue controls when GitHub reports merge-queue support/eligibility.
- Loading, empty, partial-permission, rate-limit, stale-data, and retry states without discarding the last successful snapshot.

### Explicitly excluded from this increment

- Embedding GitHub in a `webview`/iframe or exposing browser/session credentials to the renderer.
- GitHub web’s paste/drop file uploader: the public issue-comment/review APIs accept Markdown text but do not expose the web uploader. The composer may accept already-hosted Markdown image links, but it must not upload files into the repository or invent an attachment host.
- Creating new line-level review threads from the PR tab, full changed-files browsing, reactions, labels, assignees, milestones, branch-protection administration, or editing the PR title/body. Existing Diff/Git workbench remains the code-diff surface.

## Affected Files

### Read before implementing

- `AGENTS.md` (lines 1–49) — renderer hardening, append-only shared contracts, IPC error boundary, typed capability chain, and Definition of Done.
- `.claude/rules/security.md` (lines 8–41) — GitHub credentials, integrations, IPC, and merge actions are heightened-scrutiny paths.
- `.claude/rules/architecture.md` (lines 5–32) — main/preload/renderer trust zones and typed IPC rules.
- `.claude/rules/conventions.md` (lines 5–25) — Vitest-under-Electron commands and new-behaviour test requirement.
- `src/renderer/features/tasks/TasksPanel.tsx` (lines 44–81, 168–269) — current right-panel tab state, tab bar, Terminal lifetime handling, and Jira analogue.
- `src/renderer/app/AppLayout.tsx` (lines 311–326, 637–713) — existing selected-workspace PR query and the `TasksPanel` mount in the right pane.
- `src/renderer/features/github/useWorkspacePr.ts` (lines 20–42) — canonical branch-to-open-PR discovery and polling semantics.
- `src/renderer/features/checks/ChecksPanel.tsx` (lines 22–151, 185–219) — existing checks, review-thread resolution, and merge UI to reuse rather than duplicate.
- `src/renderer/features/checks/useChecks.ts` (lines 69–188) — checks refresh/event flow, agent-assisted fix actions, merge, and thread-resolution mutations.
- `src/renderer/features/jira/JiraPanel.tsx` (lines 11–62, 76–302) — nearest interactive third-party tab pattern, including mutation state and errors.
- `src/shared/github.ts` (lines 1–107) — frozen, append-only GitHub DTO contract; existing `PrSummary` and `ReviewThread` must not be rewritten.
- `src/shared/ipc.ts` (lines 368–411, 643–647, 745–746) — existing GitHub/checks/PR commands and append-only command map.
- `src/main/integrations/github/client.ts` (lines 212–374, 394–491, 605–733) — authenticated per-repository client, rate-limit handling, ETag reads, GraphQL helper, and thread mutation patterns.
- `src/main/integrations/github/pr.ts` (lines 129–210, 242–304, 384–455, 481–509) — workspace-authoritative PR resolution and server-side merge gate.
- `src/main/checks/index.ts` (lines 95–197, 287–449) — authoritative CI/deployment/review aggregation used by the existing checks view.
- `src/main/ipc/register.ts` (lines 3756–3871, 4258–4287) — input validation and handler patterns for existing PR capabilities.
- `src/main/integrations/github/auth.ts` (lines 43–51, 88–132) and `src/main/integrations/index.ts` (lines 97–157, 199–221) — `repo` OAuth scope, encrypted-token ownership, and token confinement.
- `src/preload/index.ts` (lines 79–87, 210–213) and `src/renderer/ipc/index.ts` (lines 45–57) — generic typed invoke bridge; adding command-map entries should not add a raw/per-channel bridge surface.
- `src/renderer/features/tasks/TasksPanel.test.tsx` (lines 1–303), `src/renderer/app/AppLayout.nav.test.tsx` (lines 278–303), and `src/renderer/features/checks/ChecksPanel.test.tsx` (lines 1–320) — tab order, right-panel hosting, and checks interaction coverage to preserve.
- `src/main/integrations/github/client.test.ts` (lines 296–421, 546–622), `src/main/integrations/github/pr.test.ts` (lines 532–644, 797–815), and the GitHub sections of `src/main/ipc/register.diff.test.ts` — API mapping, merge gating, thread mutation, and narrow IPC test patterns.

### Modify

- `src/shared/github.ts` — append immutable PR-workspace snapshot, actor, activity-item, review, reviewer/team, check, thread-comment, pagination, capability, and mutation-result DTOs; keep all existing declarations byte-for-byte intact.
- `src/shared/ipc.ts` — append typed commands for PR snapshot/activity paging, comments, reviews, thread replies/resolution, reviewer search/request/removal/re-request, close/reopen, and merge-queue actions.
- `src/main/integrations/github/client.ts` — implement bounded GraphQL/REST reads and mutations using fixed routes/documents, pagination cursors, normalized DTO mapping, ETag/rate-limit behaviour, and token-safe errors.
- `src/main/integrations/github/client.test.ts` — cover every new mapper/mutation, cursor handling, partial/absent GraphQL nodes, capability/permission errors, and rate-limit behaviour.
- `src/main/integrations/github/pr.ts` — add workspace-authoritative orchestration for snapshot reads and mutations; reuse `resolve`, `clientFor`, and existing server-gated merge logic.
- `src/main/integrations/github/pr.test.ts` — prove repository/PR identity comes from the workspace, text and opaque IDs are bounded, mutations target the resolved PR, refresh results are returned, and merge/queue/close state gates cannot be bypassed.
- `src/main/ipc/register.ts` — register the new handlers behind the existing typed error boundary and narrow all untrusted inputs before calling `PrWorkflow`.
- `src/renderer/app/AppLayout.tsx` — pass the already-fetched selected workspace PR into `TasksPanel` so tab visibility has one source of truth.
- `src/renderer/features/tasks/TasksPanel.tsx` — add the conditional `Pull Request` tab, open-state check, and active-tab fallback when the PR is no longer open.
- `src/renderer/features/tasks/TasksPanel.test.tsx` — cover conditional visibility, exact tab placement, open/closed/merged transitions, selection fallback, and panel mount.
- `src/renderer/app/AppLayout.nav.test.tsx` — update the right-panel integration fixture and prove the selected PR is routed to workspace tools without duplicating queries.
- `src/renderer/features/checks/ChecksPanel.tsx` and `src/renderer/features/checks/useChecks.ts` — extract/reuse checks and merge primitives where needed so the PR tab does not fork merge-readiness logic.
- `src/renderer/features/checks/ChecksPanel.test.tsx` — preserve standalone checks behaviour after extraction and add any shared-component regression cases.

### Create

- `src/renderer/features/github/PullRequestPanel.tsx` — responsive tab shell composing header, status summary, activity, filters, composer, checks, reviews, reviewers, and destructive-action confirmations.
- `src/renderer/features/github/usePullRequestWorkspace.ts` — query/pagination/mutation controller that keeps the last snapshot during refresh, invalidates `workspace-pr` and checks caches, and prevents stale workspace responses from winning.
- `src/renderer/features/github/PrActivityTimeline.tsx` — typed timeline/thread rendering and `All`/`Unresolved`/`Mine` filtering.
- `src/renderer/features/github/PrCommentComposer.tsx` — bounded Markdown Write/Preview composer and comment/review submission modes; no local file upload.
- `src/renderer/features/github/PrReviewSidebar.tsx` — responsive checks/approval/reviewer summary and reviewer-management controls that collapse below the timeline at narrow widths.
- `src/renderer/features/github/PullRequestPanel.test.tsx` — end-to-end jsdom coverage through the real renderer IPC funnel for reads, filters, pagination, mutations, confirmations, refresh, and permission/error states.
- `src/renderer/features/github/usePullRequestWorkspace.test.tsx` — stale-response, workspace-switch, pagination-deduplication, optimistic/busy-state, and cache-invalidation coverage.
- `src/main/ipc/register.githubPr.test.ts` — focused IPC-boundary tests for all new PR commands, invalid input rejection, and AppError encoding.
- `src/main/integrations/github/AGENTS.md` — document fixed-route API ownership, token confinement, pagination bounds, workspace-authoritative identity, mutation validation, and secondary-rate-limit expectations.
- `src/renderer/features/github/AGENTS.md` — document tab visibility, single-query ownership, filter semantics, responsive layout, mutation refresh rules, and the no-upload constraint.

## Ordered Tasks

### Task 1 — Append the PR-workspace contracts

- What: Define a self-contained `PullRequestWorkspaceSnapshot` with viewer identity, PR header/capabilities, paginated activity, review threads with stable comment IDs/timestamps/avatars/viewer ownership, approval/review-request state, reviewer candidates, check summary, and merge-queue eligibility. Add closed unions for activity kinds and review actions. Append commands such as `github:getPrWorkspace`, `github:getPrActivityPage`, `github:addPrComment`, `github:replyPrThread`, `github:setPrThreadResolved`, `github:submitPrReview`, `github:searchPrReviewers`, `github:requestPrReviewers`, `github:removePrReviewer`, `github:rerequestPrReview`, `github:setPrState`, and `github:setPrMergeQueue`.
- Pattern: `src/shared/github.ts:L39` and `src/shared/ipc.ts:L368` — append new shapes/channels without changing existing `PrSummary`, `ReviewThread`, or Phase-5 commands.
- Gotcha: `src/shared/**` is frozen and append-only. Requests carry `workspaceId`, bounded text, cursors, action enums, logins/team slugs, and opaque IDs only; never owner/repo, token, arbitrary routes, or renderer-selected PR numbers.
- Validate: `bash ci/harness-gates.sh format lint typecheck`

### Task 2 — Extend the fixed-route GitHub client

- What: Add a bounded PR workspace GraphQL query (viewer, PR header/capabilities, reviews, requested reviewers/teams, review threads, and a first activity page), cursor-based activity paging, check/reviewer candidate reads, and explicit REST/GraphQL mutations for comments, thread replies, resolve/unresolve, submitted reviews, reviewer request/remove/re-request, close/reopen, and enqueue/dequeue. Normalize all remote shapes into the new shared DTOs and preserve ETag/primary/secondary-rate-limit handling.
- Pattern: `src/main/integrations/github/client.ts:L253` for fixed REST reads, `src/main/integrations/github/client.ts:L467` for GraphQL thread mapping/mutation, and `src/main/integrations/github/client.ts:L540` for normalized token-safe failures.
- Gotcha: Use fixed route strings and static GraphQL documents only. Cap page size and returned collections, treat nullable/deleted actors safely, deduplicate timeline nodes by stable ID, and never include response headers/request bodies/tokens in logs or errors. Content-creating endpoints can trigger secondary limiting and notifications; do not auto-retry non-idempotent mutations.
- Validate: `node scripts/vitest-electron.mjs run src/main/integrations/github/client.test.ts`

### Task 3 — Add workspace-authoritative PR orchestration

- What: Add `PrWorkflow` methods that resolve workspace → project → repository → current open PR in main for every read/mutation, apply body/login/slug/cursor/ID bounds, enforce author/collaborator/GitHub capability rules, reuse the existing fresh checks gate for direct merge, and return refreshed snapshots or mutation results. Close, reopen, enqueue, and dequeue must verify current PR state immediately before mutation.
- Pattern: `src/main/integrations/github/pr.ts:L129` for injected orchestration, `src/main/integrations/github/pr.ts:L481` for authoritative PR resolution, and `src/main/integrations/github/pr.ts:L384` for server-side action gates.
- Gotcha: Never trust a renderer-supplied PR/repository identity or viewer login. Reject comments/review bodies over the chosen limit (65,536 chars maximum, with non-empty requirements where GitHub requires them), reject malformed opaque IDs/cursors and oversized reviewer lists, and do not optimistically claim a state change GitHub rejected.
- Validate: `node scripts/vitest-electron.mjs run src/main/integrations/github/pr.test.ts`

### Task 4 — Register and harden the typed IPC surface

- What: Add one handler per appended command, using closed enums and reusable validators for workspace IDs, bounded text, cursors, thread/reviewer identifiers, reviewer arrays, PR state, review event, and merge-queue action. Keep every throw inside `handle(...)` so Electron rejection messages continue through the typed AppError boundary.
- Pattern: `src/main/ipc/register.ts:L3756` for GitHub/checks/PR handlers and `src/main/ipc/CLAUDE.md:L16` for error-boundary requirements.
- Gotcha: This is a heightened-scrutiny boundary. Do not add a raw preload method or pass generic GitHub operation names. The existing generic typed preload/renderer bridge should compile from the appended command map unchanged.
- Validate: `node scripts/vitest-electron.mjs run src/main/ipc/register.githubPr.test.ts src/preload/index.test.ts src/renderer/ipc/index.test.ts`

### Task 5 — Build the renderer PR data controller

- What: Implement `usePullRequestWorkspace` with a workspace-keyed initial snapshot, cursor pagination, stable item deduplication, refresh-on-focus/manual refresh, `checks:updated` integration, mutation-specific busy/error state, and post-mutation refresh/invalidation of `['workspace-pr', workspaceId, ...]` plus checks state. Preserve the last good snapshot through transient failures and ignore late results from a previous workspace.
- Pattern: `src/renderer/features/github/useWorkspacePr.ts:L20` for query identity/polling and `src/renderer/features/checks/useChecks.ts:L83` for event-driven refresh and cache invalidation.
- Gotcha: Do not create a second branch-to-PR discovery source. The hook loads details only after `TasksPanel` receives an open `PrSummary`; query keys must include workspace and PR number so a branch switching PRs cannot reuse stale activity.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/github/usePullRequestWorkspace.test.tsx`

### Task 6 — Build the GitHub-style responsive PR tab

- What: Implement the panel shell and subcomponents. At wide right-pane widths use a timeline plus summary sidebar; at narrow widths stack the summary above/below the activity. Render typed activity, collapsible checks, approval/reviewer status, thread anchors/replies/resolve state, `All`/`Unresolved`/`Mine`, pagination, Markdown Write/Preview, comment/review modes, explicit confirmations for close and merge, and disabled/busy states for every mutation.
- Pattern: `src/renderer/features/jira/JiraPanel.tsx:L76` for an interactive integration panel, `src/renderer/features/checks/ChecksPanel.tsx:L79` for checks/merge wiring, and the supplied screenshots for information hierarchy and interaction intent.
- Gotcha: Render Markdown through the existing safe Markdown component; never inject GitHub-provided HTML with `dangerouslySetInnerHTML`. Avatars/links must use validated HTTPS GitHub URLs or safe fallbacks. Keep controls keyboard-accessible and do not imply unsupported file upload.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/github/PullRequestPanel.test.tsx src/renderer/features/checks/ChecksPanel.test.tsx`

### Task 7 — Mount the conditional tab in the right panel

- What: Pass `selectedWorkspacePr.data` from `AppLayout` to `TasksPanel`; extend the tab union; insert `Pull Request` next to `Jira`; show it only when `state` is open (including draft), and return to `Terminal` if it becomes closed/merged/null while active. Mount `PullRequestPanel` with the selected workspace ID and PR summary.
- Pattern: `src/renderer/app/AppLayout.tsx:L322` for the existing PR query, `src/renderer/features/tasks/TasksPanel.tsx:L58` for tab state, and `src/renderer/features/tasks/TasksPanel.tsx:L218` for the Jira tab/conditional content pattern.
- Gotcha: `prNumber !== null` and non-null query data are insufficient because `github:getWorkspacePr` can return the latest closed/merged PR. Use an explicit case-insensitive open-state predicate. Preserve the terminal keep-alive behaviour at `TasksPanel.tsx:L76–81`.
- Validate: `node scripts/vitest-electron.mjs run src/renderer/features/tasks/TasksPanel.test.tsx src/renderer/app/AppLayout.nav.test.tsx`

### Task 8 — Document the new GitHub integration invariants

- What: Add focused nested `AGENTS.md` files describing backend ownership/security and renderer query/filter/action semantics, including the absence of GitHub web attachment uploads and the rule that all mutations refresh authoritative server state.
- Pattern: `src/main/ipc/CLAUDE.md:L1` — subsystem-local notes should preserve the invariants future phases can otherwise accidentally bypass.
- Gotcha: Document current behaviour only; do not rewrite the root frozen contracts or claim permissions/capabilities that are repository-dependent.
- Validate: `npx prettier --check src/main/integrations/github/AGENTS.md src/renderer/features/github/AGENTS.md plans/github-pr-workspace-tab-plan.md`

### Task 9 — Run focused integration and regression validation

- What: Run the new client/workflow/IPC/hook/panel/tab tests together, then the fast gates, then the full gate. Manually demonstrate an open-PR workspace (tab visible and interactive), a no-PR workspace (tab absent), a PR that closes while selected (fallback), a permission-limited account, a paginated activity feed, a comment/review, a thread reply/resolve, reviewer mutation, close/reopen, and merge/queue behaviour.
- Pattern: `docs/ai_harness/DEVELOPER_WORKFLOW.md` §5 — validation must show the behaviour, not just report green tests.
- Gotcha: Live GitHub mutation checks must use a disposable test PR/repository; automated tests stay fully mocked and must never call GitHub or send notifications.
- Validate: `node scripts/vitest-electron.mjs run src/main/integrations/github/client.test.ts src/main/integrations/github/pr.test.ts src/main/ipc/register.githubPr.test.ts src/renderer/features/github/usePullRequestWorkspace.test.tsx src/renderer/features/github/PullRequestPanel.test.tsx src/renderer/features/tasks/TasksPanel.test.tsx src/renderer/app/AppLayout.nav.test.tsx src/renderer/features/checks/ChecksPanel.test.tsx && bash ci/harness-gates.sh format lint typecheck`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting, high-complexity feature spanning a secrets-backed external API, heightened-scrutiny IPC/main mutations, and a substantial responsive renderer workflow.
- **Pattern:** parallelization followed by evaluator-optimizer.
- **Agents:** coder (shared contracts + GitHub client/workflow/IPC) · frontend-designer/coder (renderer hook + PR tab UI) · test-author (independent boundary and UI coverage) · code-review (named GitHub-token/IPC/mutation review) · verifier.
- **Orchestration:** prefer team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` is enabled, else parallel subagents; finish with sequential code-review and verifier.
- **Parallel decomposition + file-ownership:** The contract owner completes Task 1 first. Then backend owns `src/main/integrations/github/**`, `src/main/ipc/register.ts`, `src/main/ipc/register.githubPr.test.ts`, and backend `AGENTS.md`; frontend owns `src/renderer/features/github/**`, `TasksPanel*`, `AppLayout*`, shared checks UI extraction, and renderer `AGENTS.md`; test-author owns independent new/expanded tests after each surface stabilizes and must coordinate before touching production-owned files. No two agents edit `src/shared/**`, `register.ts`, `TasksPanel.tsx`, or `PullRequestPanel.tsx` concurrently.
- **Rationale:** Backend API/IPC and responsive UI are independently substantial after the shared contract lands, but the secrets/IPC/mutation surface requires independent security review and completion verification before acceptance.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation run; split the plan into contract/backend and renderer slices if the full run cannot remain inside the bound.
- **Progress watchdog:** stop after 10 minutes without a verified finding or validated task result.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and record the blocker instead of waiting indefinitely.

## Validation Gate

Run after all tasks (from repo root):

```bash
bash ci/harness-gates.sh format lint typecheck   # fast inner loop
bash ci/harness-gates.sh                          # full gate before PR (npm run check: +vitest +build)
```

Heightened-scrutiny review must explicitly name and inspect:

- Token confinement and token-safe GitHub/API errors.
- Workspace-authoritative repository/PR identity for every mutation.
- IPC input bounds and closed enums/IDs/cursors.
- No automatic retry of non-idempotent comment/review/reviewer/state mutations.
- Fresh server-side gating for merge and merge-queue actions.
- Renderer sandboxing and the absence of raw `ipcRenderer`, Electron, Node, or unsafe HTML.
- Append-only `src/shared/**` changes.

## Acceptance Criteria

- [ ] An open PR discovered from the selected workspace branch adds a `Pull Request` tab to the right-panel workspace tools; workspaces without an open PR do not show it.
- [ ] Closing, merging, or losing the active PR hides the tab and safely selects `Terminal` without disturbing the kept-alive terminal session.
- [ ] The tab shows responsive PR header/state, checks, approvals, requested reviewers/teams, review threads, and paginated activity without embedding GitHub.
- [ ] `All`, `Unresolved`, and `Mine` filters produce deterministic results; `Mine` uses main-resolved authenticated-viewer identity.
- [ ] Users can post a Markdown PR comment, submit Comment/Approve/Request-changes reviews, reply to review threads, and resolve/unresolve threads; every mutation surfaces busy/error state and refreshes authoritative data.
- [ ] Users with permission can search/request/remove/re-request user and team reviewers; permission-limited accounts receive a clear non-destructive state.
- [ ] Users can close/reopen the PR with confirmation, merge only through the existing fresh server-side checks gate, and enqueue/dequeue only when GitHub reports the action supported and eligible.
- [ ] The composer supports Write/Preview and clearly does not advertise paste/drop upload; already-hosted Markdown links remain usable.
- [ ] Activity pagination is bounded, cursor-based, deduplicated, and safe across refreshes/workspace switches; transient errors retain the last successful snapshot.
- [ ] Main resolves workspace, project, repository, PR, and viewer identity for every operation; no renderer payload contains a token, repository coordinates, arbitrary route, or authoritative PR number.
- [ ] GitHub tokens stay encrypted/main-only and API/log/error handling does not expose secrets or raw headers/request bodies.
- [ ] New shared declarations and command entries are appended without modifying/reordering existing `src/shared/**` contracts.
- [ ] Focused Vitest coverage exercises client mappings/mutations, workflow gates, IPC validation/error encoding, hook races/pagination, panel interactions, and conditional tab lifecycle.
- [ ] No database migration is introduced; all PR workspace data remains live GitHub state and the existing nullable `workspaces.pr_number` cache remains sufficient.
- [ ] All Validation Gate blocking gates pass and `/verify` demonstrates the behaviour against a disposable PR.
