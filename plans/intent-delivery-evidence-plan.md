# Plan: Intent-to-Delivery Evidence v1

## Ticket / Feature

Add the first provider-neutral evidence bridge from linked work intent, through agent execution, to the immediate post-turn delivery-readiness observation, without claiming task quality or final business outcome.

This is the next bounded step toward an agentic-development intelligence platform. It intentionally reuses the existing `workspace -> turn -> OTEL span` identity chain and existing analytics IPC instead of introducing a team portal, permanent audit ledger, or generic event store.

### Scope

- Capture one closed, content-free intent source when each turn starts: `none`, `branch`, `pr`, `github_issue`, `linear_issue`, or `jira_issue`.
- Capture one bounded delivery-readiness summary on the existing post-turn checks span: overall `green|pending|blocked`, PR presence, CI totals/failures/pending, unresolved reviews, and deployment totals/failures.
- Add an `Intent & Delivery` analytics view at all/project/workspace scopes with explicit evidence coverage.
- Label results as post-turn observations. Green means merge-ready at that observation, not correct, valuable, deployed, or permanently successful.

### Explicitly out of scope

- Persisting raw Jira keys/titles, PR URLs/numbers, branches, check names, review content, prompts, code, paths, or credentials in observability.
- An authoritative GitHub lifecycle ledger for later merge/deployment events.
- Cycle-time, productivity, task-quality, accepted-outcome, or ROI claims.
- Team tenancy, cloud synchronization, SSO/RBAC, an OTLP network exporter, or a new analytics IPC channel.
- A database migration: the existing sanitized `attributes_json` projection and checks span name are sufficient; older rows become partial coverage.

## Affected Files

### Read before implementing

- `.claude/rules/security.md` (lines 8-41), `.claude/rules/architecture.md` (lines 5-33), and `.claude/rules/conventions.md` (lines 5-25) — DB/IPC scrutiny, process isolation, append-only shared contracts, and test/gate requirements.
- `src/main/observability/AGENTS.md` (lines 1-48) — local-only, content-free, positive-allowlist, evidence-class, coverage, and non-causal analytics rules.
- `src/main/db/schema.ts` (lines 59-109, 313-394) — current workspace/turn ownership and extensible sanitized span storage.
- `src/main/db/migrations/0003_turns_events.ts` (lines 23-51), `0007_workspace_pr.ts` (lines 18-34), `0020_workspace_jira.ts` (lines 11-47), and `0023_observability_spans.ts` (lines 17-66) — existing intent/execution identifiers and rollback constraints.
- `src/main/observability/catalog.ts` (lines 3-168, 325-959) — closed span attributes and analytics catalog to extend.
- `src/main/observability/policy.ts` — the positive allowlists and closed-value normalization that must reject identifiers/free text.
- `src/main/observability/turnInstrumentation.ts` — turn start attributes and local turn correlation.
- `src/main/observability/operationInstrumentation.ts` (lines 10-82) — fail-open child-operation spans tied to a completed turn.
- `src/main/harness/supervisor.ts` — resolved workspace and turn instrumentation start path; capture intent at turn start, not from mutable workspace state during analytics reads.
- `src/main/index.ts` (lines 484-505 and the post-turn checks hook) — checks construction and the existing checks child-span boundary.
- `src/shared/checks.ts` (lines 13-105) and `src/main/checks/index.ts` (lines 94-196, 494-535) — bounded `ChecksResult` source for the delivery projection.
- `src/main/db/repos/observabilityAnalytics.ts` (lines 494-632, 635-735 and the post-turn projection methods) — exact-scope span/turn/workspace joins and current post-turn duration/error-only analytics.
- `src/shared/observability.ts` (lines 146-330) — append-only V2 panel, metric, evidence, coverage, and scope DTOs.
- `src/shared/ipc.ts` (lines 1029-1053) and `src/main/ipc/register.ts` (lines 2844-2883) — existing generic panel query and validation; no new channel is needed.
- `src/renderer/features/usage/analytics/AnalyticsDashboard.tsx` (lines 22-48) and `AnalyticsPanels.tsx` — view registration and evidence/coverage presentation.
- `plans/comprehensive-otel-usage-analytics-plan.md` — the implemented evidence semantics and explicit task-quality/provider-native gaps this feature must preserve.

### Modify

- `src/shared/observability.ts` — append the `intent_delivery` panel and stable intent/delivery/coverage metric IDs.
- `src/main/observability/catalog.ts` — add the closed intent source, delivery-readiness attributes, and metric definitions.
- `src/main/observability/policy.ts` and `policy.test.ts` — allow only the new closed/count fields and prove that identifiers and arbitrary strings are dropped.
- `src/main/observability/turnInstrumentation.ts` and its test — record intent source on the authoritative turn span.
- `src/main/harness/supervisor.ts` and its test — derive Jira-first intent from the resolved workspace at turn start.
- `src/main/observability/operationInstrumentation.ts` and its test — type and emit checks-specific delivery attributes without allowing them on unrelated post-turn spans.
- `src/main/index.ts` and observability integration tests — retain the returned `ChecksResult`, summarize it, and end the checks span with bounded delivery evidence.
- `src/main/db/repos/observabilityAnalytics.ts` and its test — join intent and checks evidence by turn, calculate bounded metrics/coverage, and keep historical rows partial/unavailable rather than zero.
- `src/renderer/features/usage/analytics/AnalyticsDashboard.tsx` and its test — register and load the new view.
- `src/main/observability/AGENTS.md` and `docs/privacy.md` — document temporal, privacy, and semantic limits.

### Create

- `src/main/observability/deliveryEvidence.ts` — pure projection from `ChecksResult` to the fixed checks-span attribute shape.
- `src/main/observability/deliveryEvidence.test.ts` — green/pending/blocked, missing-detail, and bounded-count coverage.

## Ordered Tasks

### Task 1 — Freeze the intent and delivery evidence contract

- **What:** Append `intent_delivery` to `LocalAnalyticsPanel`; append metrics for linked-intent turns, delivery-observed turns, green/pending/blocked observations, CI failures, unresolved reviews, failed deployments, intent coverage, and delivery coverage. Define `IntentSource` and checks-specific attribute types in the centralized catalog. Use `delivery.*` naming rather than `task_success` or `quality`.
- **Pattern:** `src/shared/observability.ts:146-330` for versioned append-only analytics DTOs and `src/main/observability/catalog.ts:325-959` for stable metric definitions with evidence/source/coverage metadata.
- **Gotcha:** `src/shared/**` is frozen and append-only. Do not reorder or rewrite existing unions/interfaces. A delivery observation is tied to one completed turn and is not a unique Jira issue, PR, or final outcome.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/observability/policy.test.ts src/main/db/repos/observabilityAnalytics.test.ts`

### Task 2 — Write the privacy and projection tests first

- **What:** Add failing tests for intent precedence, safe delivery summarization, exact-scope analytics, legacy-span coverage, and UI wording before production changes. Prove that Jira keys/titles/sites, GitHub URLs/numbers, branch names, check names, review bodies, and unknown attribute values cannot survive policy projection.
- **Pattern:** Existing adversarial allowlist tests in `src/main/observability/policy.test.ts`, real temp-DB analytics fixtures in `src/main/db/repos/observabilityAnalytics.test.ts`, and stale/error panel tests in `AnalyticsDashboard.test.tsx`.
- **Gotcha:** Missing historical evidence must remain `partial` or `unavailable`; it must never be converted to zero. Tests should count checks observations, not claim unique work items or PRs.
- **Validate:** Run the focused files named in Tasks 3-6 and confirm each new assertion fails for the intended missing behavior before implementation.

### Task 3 — Capture immutable intent classification at turn start

- **What:** Derive one closed intent source from the resolved workspace when a turn begins: attached Jira takes precedence as `jira_issue`; otherwise use the closed `workspace.sourceKind`, falling back to `none`. Pass it into turn instrumentation and persist only `harness.intent.source` on the sanitized turn span. Derive “linked” analytically from source != `none` rather than storing a redundant identifier or boolean.
- **Pattern:** The supervisor already resolves the workspace before starting turn instrumentation; follow the existing provider/mode/origin attribute path in `turnInstrumentation.ts`.
- **Gotcha:** Do not read the current workspace association later during analytics projection because Jira can be attached, replaced, or detached after a historical turn. Never persist the issue key, title, site, URL, branch, or `sourceRef` in the span.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/observability/turnInstrumentation.test.ts src/main/harness/supervisor.test.ts src/main/observability/policy.test.ts`

### Task 4 — Capture immediate post-turn delivery readiness

- **What:** Implement a pure `deliveryEvidence(ChecksResult)` projection with fixed fields for readiness state, PR presence, CI total/failing/pending, unresolved reviews, deployment total/failed, and evidence presence. In the post-turn checks hook, retain the returned result and end `harness.checks.refresh` with those attributes. Keep instrumentation exact-once and fail-open.
- **Pattern:** Extract only discriminated, already-bounded `CheckItem.details` from `src/shared/checks.ts`; mirror the operation outcome/error handling in `src/main/observability/operationInstrumentation.ts:40-82` and the checks result construction in `src/main/checks/index.ts:494-525`.
- **Gotcha:** A checks operation can complete while CI is still pending; preserve `pending` as a first-class observation. Do not attach check names, URLs, environment names, PR numbers, head SHAs, review content, or raw errors. A persistence/export failure must not fail checks or turn completion.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/observability/deliveryEvidence.test.ts src/main/observability/operationInstrumentation.test.ts src/main/observability/integration.test.ts src/main/checks/index.test.ts`

### Task 5 — Project correlated intent and delivery analytics

- **What:** Extend the analytics snapshot so checks post-turn spans retain their owning `turnId`. Join each checks observation to the same turn's intent span and project the new metrics at exact all/project/workspace scopes. Calculate intent coverage over eligible terminal turns and delivery coverage over eligible completed turns. Exclude streaming and reverted turns exactly as current analytics does.
- **Pattern:** Reuse `loadSnapshot` and `loadPostTurnSpans` in `src/main/db/repos/observabilityAnalytics.ts`; keep turns authoritative and sanitized spans as evidence. Extend `panelOwnsMetric` and family comparisons without exposing raw attribute JSON.
- **Gotcha:** Multiple refreshes outside the immediate post-turn hook must not be attributed to a turn. Count one checks child span per owning turn. Legacy turns without intent/check attributes are valid partial history. Do not infer correctness, causality, developer productivity, or final deployment from readiness.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/db/repos/observabilityAnalytics.test.ts src/main/db/repos/observability.test.ts`

### Task 6 — Add the Intent & Delivery analytics view

- **What:** Register `Intent & Delivery` in the existing analytics view list and render the normal metric, trend, comparison, evidence, denominator, and coverage components. Add explanatory copy: intent was captured when the turn began; delivery is the immediate post-turn checks observation; green is not proof of correctness or later merge/deployment.
- **Pattern:** `src/renderer/features/usage/analytics/AnalyticsDashboard.tsx:22-48` for view registration and `AnalyticsPanels.tsx` for accessible evidence/coverage rendering.
- **Gotcha:** Do not add a bespoke client query or new IPC channel. Preserve stale-response protection, exact captured scope, keyboard navigation, and non-color-only status. Never label the view “Task Success,” “Quality,” or “ROI.”
- **Validate:** `node scripts/vitest-electron.mjs run src/renderer/features/usage/analytics/AnalyticsDashboard.test.tsx src/renderer/features/usage/analytics/AnalyticsPanels.test.tsx src/renderer/features/usage/UsagePanel.test.tsx`

### Task 7 — Document and demonstrate the evidence boundary

- **What:** Update the observability agreement and privacy notes with the new closed fields, 90-day/capped derived-history behavior, Jira-at-turn-start semantics, immediate-checks temporal skew, and excluded identifiers/content. Demonstrate one Jira-linked turn with blocked checks and a later turn with green checks; show that analytics correlates both without exposing work-item or PR content.
- **Pattern:** Preserve the measured/estimated/association/unavailable language in `src/main/observability/AGENTS.md:20-42` and the existing local-versus-remote boundary in `docs/privacy.md`.
- **Gotcha:** This v1 is not a permanent audit ledger. The follow-on feature is an authoritative, content-free GitHub lifecycle observation store for merged/closed/deployed events and stable work-item linkage history; that later feature requires a migration and separate plan.
- **Validate:** `bash ci/harness-gates.sh format lint typecheck && bash ci/harness-gates.sh`

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting, privacy-sensitive analytics enhancement spanning turn lifecycle, checks instrumentation, bounded DB projection, shared contracts, and renderer presentation; no new process boundary or schema migration.
- **Pattern:** prompt-chaining with evaluator-optimizer review.
- **Agents:** test-author (Task 2 contract/regression tests) · coder (Tasks 1 and 3-7 implementation/integration) · code-review (named observability privacy, evidence semantics, DB scope, and renderer-language review) · verifier.
- **Orchestration:** sequential; the contract and failing tests must land before instrumentation/query/UI work, and the touched lifecycle/catalog/query files are too coupled for safe parallel ownership.
- **Parallel decomposition + file-ownership:** none during implementation. The test-author owns new tests first and coordinates before modifying existing suites; the coder then owns all production files and test updates. Code-review and verifier act only after implementation claims completion.
- **Rationale:** One integration owner minimizes semantic drift between the recorded attributes, analytics formulas, coverage denominators, and user-facing claims; independent test/review/verification provide the required challenge function.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation session.
- **Progress watchdog:** stop after 10 minutes without a verified finding or passing focused test.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and record the blocker instead of waiting indefinitely.

## Validation Gate

Run after all tasks from the repository root:

```sh
node scripts/vitest-electron.mjs run src/main/observability/policy.test.ts src/main/observability/turnInstrumentation.test.ts src/main/observability/deliveryEvidence.test.ts src/main/observability/operationInstrumentation.test.ts src/main/observability/integration.test.ts src/main/harness/supervisor.test.ts src/main/db/repos/observabilityAnalytics.test.ts src/renderer/features/usage/analytics/AnalyticsDashboard.test.tsx src/renderer/features/usage/analytics/AnalyticsPanels.test.tsx
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

Run `/verify` with this behavior demonstration:

1. Start a Jira-linked mock turn and prove the turn span contains only `jira_issue`, not the Jira key/title/site.
2. Complete it with a blocked checks result and show the bounded CI/review/deployment observation.
3. Complete a later turn with green checks and show both observations in `Intent & Delivery` for the exact workspace.
4. Switch to project/global scope and prove aggregation without exposing repository/work-item labels.
5. Load legacy fixtures without the new attributes and show partial/unavailable coverage rather than zero.

## Acceptance Criteria

- [ ] Every newly recorded terminal turn has exactly one closed intent source captured from the workspace state at turn start.
- [ ] Jira intent takes precedence without persisting its key, title, site, URL, or any other identifier/content in observability.
- [ ] The post-turn checks child span records only closed readiness state and bounded numeric counts derived from `ChecksResult`.
- [ ] Analytics correlates intent, execution, and the immediate delivery observation through the authoritative turn ID at all/project/workspace scopes.
- [ ] The new view exposes linked intent, observed delivery, green/pending/blocked observations, CI failures, unresolved reviews, failed deployments, and honest coverage.
- [ ] Historical spans without the new attributes remain valid and render partial/unavailable evidence, never fabricated zeroes.
- [ ] UI and documentation consistently say “post-turn observation” and do not equate green/completed with correctness, task quality, productivity, ROI, merge, or deployment.
- [ ] No prompt, response, code, path, branch, issue/PR identifier, URL, check/environment name, review text, raw error, credential, or account identity enters the new span attributes or renderer DTOs.
- [ ] No database migration or new IPC channel is added; existing analytics and legacy channels remain backward compatible.
- [ ] The named observability/privacy and exact-scope review is completed, all Validation Gate blocking gates pass, and `/verify` demonstrates the supported behavior.
