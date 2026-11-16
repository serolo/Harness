# Implementation Report: GitHub Pull Request Workspace Tab

## Plan

`plans/github-pr-workspace-tab-plan.md`

## Orchestration

**Mechanism:** parallel subagents. The experimental agent-team flag was enabled, but the team-creation capability was unavailable, so execution used the plan's parallel-subagent fallback followed by independent code review and verification.

| Agent / role | Task(s) | Outcome |
|---|---|---|
| coder (contracts) | Task 1 | DONE — appended the shared DTO and command contracts |
| coder (backend) | Tasks 2–4, 8 | DONE — implemented the GitHub client, workflow, IPC handlers, and backend invariants |
| frontend-designer (renderer) | Tasks 5–8 | DONE — implemented the controller, responsive PR workflow, and conditional tab |
| test-author | Tasks 2–7, 9 | DONE — added focused backend, IPC, hook, panel, and tab coverage; the agent hit its usage limit after writing the tests, so the main session completed validation |
| code-review | Heightened-scrutiny review | PASS after three repair rounds; no blocking findings remain |
| verifier | Acceptance verification | Initial review found race, reviewer, queue, and coverage gaps that were repaired. The final verifier turn hit its usage limit; the main session reran the focused and full gates on the final tree |

## Tasks Completed

| # | Task | Status | Notes |
|---|---|---|---|
| 1 | Append PR-workspace contracts | DONE | Added immutable PR workspace, activity, thread, reviewer, checks, capability, warning, pagination, and mutation DTOs plus 12 typed commands; existing shared declarations were not modified |
| 2 | Extend the fixed-route GitHub client | DONE | Added bounded GraphQL/REST reads and mutations, cursor paging, partial-data warnings, sanitized errors, latest-review mapping, conservative merge-queue state, and no retry for non-idempotent mutations |
| 3 | Add workspace-authoritative orchestration | DONE | Every operation resolves repository, PR, viewer, authorization, mutation, and refresh in main; mutations use one immutable PR context and bounded inputs |
| 4 | Register and harden typed IPC | DONE | Registered all 12 commands through the existing typed error boundary with closed enums and input validators; preload remained unchanged |
| 5 | Build the renderer data controller | DONE | Added workspace/PR-keyed querying, bounded cursor pagination, deduplication, cache invalidation, last-good snapshot retention, and generation guards for late reads/mutations/searches |
| 6 | Build the responsive PR tab | DONE | Added PR header, timeline, filters, Markdown Write/Preview, comments/reviews, threads, checks, reviewers/teams, state/merge/queue controls, permission states, safe external links, and avatar fallbacks |
| 7 | Mount the conditional right-panel tab | DONE | Added `Pull Request` next to Jira only for an open PR and fallback to the kept-alive Terminal tab when the PR closes, merges, or disappears |
| 8 | Document invariants | DONE | Added nested backend and renderer `AGENTS.md` files covering security, identity, paging, mutation refresh, and the no-upload constraint |
| 9 | Integration and regression validation | DONE (automated) | Focused suite, fast gates, full gate, production build, and independent code review passed; live destructive GitHub mutations were intentionally not run without a disposable PR |

## Files Changed

### Created

- `plans/github-pr-workspace-tab-plan.md`
- `src/main/integrations/github/AGENTS.md`
- `src/main/ipc/register.githubPr.test.ts`
- `src/renderer/features/github/AGENTS.md`
- `src/renderer/features/github/PrActivityTimeline.tsx`
- `src/renderer/features/github/PrCommentComposer.tsx`
- `src/renderer/features/github/PrReviewSidebar.tsx`
- `src/renderer/features/github/PrWorkspaceViews.tsx`
- `src/renderer/features/github/PullRequestPanel.tsx`
- `src/renderer/features/github/PullRequestPanel.test.tsx`
- `src/renderer/features/github/usePullRequestWorkspace.ts`
- `src/renderer/features/github/usePullRequestWorkspace.test.tsx`
- `reports/github-pr-workspace-tab-implementation-report.md`

### Modified

- `src/shared/github.ts` — 239 append-only lines for PR workspace contracts
- `src/shared/ipc.ts` — 79 append-only lines for typed commands
- `src/main/integrations/github/client.ts` and `client.test.ts` — fixed-route API implementation and mapping/security coverage
- `src/main/integrations/github/pr.ts` and `pr.test.ts` — workspace-authoritative workflow, same-identity mutations, and gate/history coverage
- `src/main/ipc/register.ts` — bounded handlers inside the existing error boundary
- `src/renderer/app/AppLayout.tsx` and `AppLayout.nav.test.tsx` — route the selected PR into workspace tools and prove the integration
- `src/renderer/features/tasks/TasksPanel.tsx` and `TasksPanel.test.tsx` — conditional tab lifecycle and Terminal fallback

No preload, renderer IPC bridge, dependency, database, or migration files changed.

## Validation Gate Results

| Gate | Result |
|---|---|
| focused PR workspace suite | PASS — 8 files, 146 tests |
| format | PASS |
| lint | PASS |
| typecheck | PASS |
| full tests | PASS — 178 files, 1,791 tests |
| production build | PASS — main, preload, and renderer |
| dispatch isolation | PASS |
| dependency verification | PASS |
| dependency audit | ADVISORY — 42 existing findings (21 moderate, 16 high, 5 critical); no dependencies added |
| heightened-scrutiny code review | PASS — token confinement/errors, identity, IPC bounds, mutation retry behavior, merge gates, renderer sandboxing, and shared append-only changes inspected |

The focused tests exercise client mapping and partial responses, token-safe failures, workflow identity and queue gates, IPC validation, stale pagination/mutation races, reviewer user/team flows, permission states, safe external navigation, panel interactions, conditional tab lifecycle, and AppLayout routing.

### GitHub new-UI follow-up

- Added GitHub-style `Overview`, `Commits`, `Checks`, and `Files changed` navigation.
- Added the prominent readiness summary, check/comment/approval progress, safe Markdown PR summary, date-grouped commit cards, and status-grouped check rows.
- Kept the conversation and reviewer/merge controls on Overview; activity comments remain newest-first.
- `Files changed` uses the narrowly validated canonical PR `/files` browser handoff because patch data is intentionally outside the PR workspace snapshot contract.
- Added renderer navigation coverage plus an IPC boundary test that permits `/files` while rejecting nested or non-PR paths.

## Acceptance Criteria

- [x] Open PRs add a `Pull Request` tab; closed, merged, missing, and no-PR workspaces do not.
- [x] Losing the active PR returns to Terminal without unmounting the kept-alive terminal.
- [x] The responsive tab renders the header, checks, approvals, reviewers, threads, and paginated activity without embedding GitHub.
- [x] `All`, `Unresolved`, and `Mine` use deterministic typed activity and main-resolved viewer identity.
- [x] Comments, reviews, thread replies, and resolve/unresolve mutations show busy/error state and refresh authoritative data.
- [x] Authorized users can search, request, remove, and re-request user/team reviewers; restricted users receive explicit read-only states.
- [x] Close/reopen, direct merge through the existing fresh checks gate, and conservative merge-queue enqueue/dequeue controls are implemented.
- [x] The composer supports safe Markdown Write/Preview and does not advertise unsupported file uploads.
- [x] Activity and reviewer pagination are bounded, cursor-based, deduplicated, and protected from stale workspace completions.
- [x] Main owns workspace/project/repository/PR/viewer identity for every operation; renderer requests carry no tokens, routes, repository coordinates, or authoritative PR numbers.
- [x] Tokens remain encrypted/main-only; API and IPC errors exclude raw third-party messages, headers, request bodies, and credentials.
- [x] Shared contract changes are append-only.
- [x] Focused tests cover the new client, workflow, IPC, hook, panel, tab, and AppLayout behavior.
- [x] No database migration was introduced.
- [x] All automated validation gates pass.
- [ ] A live disposable-PR mutation demonstration remains to be run in `/verify` when a disposable branch/repository is supplied.

## Issues / Deviations

- The worktree is detached (`HEAD (no branch)`), so `gh pr view` cannot identify a PR for a safe live demonstration. No comments, reviews, reviewer notifications, state changes, or merge-queue mutations were sent to an unknown real repository.
- GitHub's public comment/review APIs do not provide the web uploader used in the reference screenshot. File paste/drop upload is intentionally excluded; already-hosted Markdown links work.
- Required-check membership is not exposed by the status-rollup query without additional branch-protection permissions, so check rows conservatively report status while GitHub and the existing fresh `ChecksService` remain authoritative for merge gating.
- Existing React `act(...)` warnings remain visible in unrelated test paths but do not fail the suite.
- The final verifier agent exhausted its usage allowance after earlier findings were repaired. Independent code review passed the final tree, and the main session reran all focused and repository gates.

## Heightened-Scrutiny Paths Touched

- **GitHub secrets/API:** encrypted tokens remain confined to main; fixed routes/static GraphQL only; external failures are normalized and redacted.
- **IPC boundary:** 12 new typed commands use bounded validators, closed enums, and the existing AppError encoding boundary.
- **PR state and merge actions:** main resolves one immutable PR context per action; direct merge retains fresh checks gating; queue controls reject draft/non-ready snapshots and rely on GitHub mutation authority.
- **Renderer trust boundary:** no raw Electron, Node, `ipcRenderer`, unsafe HTML, iframe, or webview access was added; external links use validated IPC.
- **Shared contracts:** additions only; no existing declarations were reordered or rewritten.

## Ready for Review

Implementation is code-review ready: all planned code tasks are complete, the independent heightened-scrutiny review passed, and every blocking automated gate is green. Run `/verify` with a disposable GitHub PR to capture the remaining live interaction evidence, then `/harness-review` for the PIV review handoff.
