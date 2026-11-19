# Plan: Local AI Usage Coach

## Ticket / Feature

Turn Harness's local OTEL usage analytics into conservative, evidence-backed coaching that helps a
user try a less expensive compatible model or discover an applicable Harness feature. Recommendation
eligibility stays deterministic and local; any model-written explanation is explicit, sanitized, and
non-recursive.

This plan builds on `plans/comprehensive-otel-usage-analytics-plan.md` and its current implementation.
That work must be committed as the baseline, or implemented in the same branch first, because the
coach consumes its V2 exact-scope projections, coverage semantics, pricing facts, and UI. Existing
dirty files belong to that baseline and must not be reverted.

### Product and safety boundary

- Candidate detection, confidence, evidence, suppression, ranking, and estimated impact are pure,
  versioned rules over allowlisted aggregates. Loading recommendations never calls a model or network.
- `Explain` is user-initiated. It may only rewrite one already-qualified recommendation's bounded
  evidence in plain language; it cannot add, remove, rank, retarget, or change a recommendation.
- Nothing acts automatically. `Try once` only preselects a compatible model for the next unsent turn
  in the captured workspace/context. Feature actions navigate only. Defaults, settings, tasks, skills,
  agents, knowledge pages, and workspace files are not mutated.
- The coach never reads or sends prompts, responses, tool payloads, commands, paths, URLs, branches,
  identities, provider request/session IDs, or raw errors. Missing/unpriced evidence is unavailable,
  never zero.
- Recommendations describe process evidence, not correctness, quality, productivity, cognition, or
  causal improvement. Savings are list-price counterfactual estimates, not invoices or realized cost.
- Personalized phase-one rules are: lower-cost same-provider experiment, Project Knowledge discovery,
  bounded delegation discovery, context reset/compaction, skill discovery, and Data Trust remediation.
  Scheduling and custom-agent education may appear in a generic discovery area, but not as personalized
  advice until a future content-free signal can establish recurring suitable work.
- Everything remains local. A future portal may receive only a separately consented/authenticated
  aggregate rule/category/confidence/coverage contract after a second sanitizer. This phase adds no
  portal, tenant, account, exporter, or cross-user benchmark.

### Initial rule defaults

1. `model.lower_cost_experiment.v1`: at least 10 comparable manual turns for the current model, at
   least 80% usage and price coverage, no elevated error/interruption/watchdog evidence, same runnable
   harness/provider, and target context capacity above the observed percentile plus safety headroom.
   Replay each eligible turn's token mix through canonical pricing. With no target cohort, label it a
   low-confidence experiment; never imply quality equivalence.
2. `feature.project_knowledge.v1`: at least 8 instrumented project/workspace turns, materially high
   closed search/read activity, and low or absent measured knowledge use. Say “Explore Project
   Knowledge,” not that the same information was repeatedly requested.
3. `feature.worker_delegation.v1`: at least 8 eligible manual Claude/Codex turns, high closed read/
   search/edit activity, and low worker usage. Say “Review delegation,” not that it will save time.
4. `feature.context_reset.v1`: at least 5 turns with context reporting plus a high context-to-known-
   capacity percentile or repeated measured compaction evidence.
5. `feature.skills.v1`: only when a measured available-versus-accessed skill gap and minimum sample
   exist. Use low-confidence “Browse Skills” language; access does not prove use or cognition.
6. `data_trust.coverage.v1`: when a useful rule is blocked by instrumentation, show the unmet sample/
   coverage requirement instead of prescriptive advice.

All thresholds live in one closed, tested catalog. Return at most five cards, deduplicate by action
target, and retain the strongest evidence while listing supporting rule IDs.

## Affected Files

### Read before implementing

- `.claude/rules/security.md:8-41`, `.claude/rules/architecture.md:5-33`, and
  `.claude/rules/conventions.md:5-25` — actual rules for DB/IPC/process scrutiny, sandboxing,
  append-only contracts, and validation. The root agreement's `.Codex/rules/*` paths are stale here.
- `AGENTS.md:1-end`, `src/main/observability/AGENTS.md:1-end`,
  `src/main/harness/AGENTS.md:1-67`, `src/main/billing/AGENTS.md:1-end`, and
  `src/renderer/app/AGENTS.md:1-end` — root and subsystem invariants.
- `plans/comprehensive-otel-usage-analytics-plan.md:1-end` and
  `reports/comprehensive-otel-usage-analytics-implementation-report.md:1-end` — required baseline.
- `src/shared/observability.ts:146-437` — V2 evidence, scopes, metrics, dashboards, comparisons, and
  traces to reuse without rewriting.
- `src/shared/ipc.ts:997-1045` — append-only observability command seam.
- `src/shared/billing.ts:36-69`, `:71-329` and `src/main/billing/pricing.ts:14-114`, `:127-227` —
  canonical versioned pricing and runtime validation.
- `src/shared/harness.ts:19-81`, `:91-189` and `src/shared/models.ts:117-140` — adapter/events and
  authoritative turn usage/cost/context facts.
- `src/renderer/features/chat/modelCatalog.ts:1-179` — curated model IDs and capacities currently
  trapped in renderer code.
- `src/main/db/repos/observabilityAnalytics.ts:25-112`, `:474-766`, `:768-1262`, `:1264-1834`, and
  `:1835-2179` — bounded snapshot, exact joins, projections, comparisons, and trends. Existing
  comparison rows lack the reliability/coverage fields safe model coaching needs.
- `src/main/observability/catalog.ts:283-325`, `:328-787`, `:788-964` — metric helpers, coverage,
  error categories, unavailable-provider truth, and renderer-safe definitions.
- `src/main/db/schema.ts:313-361`, `src/main/db/migrations/0026_observability_analytics_indexes.ts:1-80`,
  and `src/main/db/migrations/index.ts:13-86` — schema/migration/probe patterns.
- `src/main/context.ts:55-113` and `src/main/index.ts:295-325`, `:396-437`, `:517-816`, `:899-935` —
  service assembly, adapters, supervisor, and context.
- `src/main/harness/supervisor.ts:171-226`, `:230-620` — ordinary persisted turn path that Explain
  must not call.
- `src/main/knowledge/curator.ts:36-104` — explicit autonomous-call deferral and bounded parsing pattern.
- `src/main/ipc/register.ts:343-458`, `:840-842`, `:2780-2860` — scope/range/model validation,
  analytics handlers, and clear boundary.
- `src/preload/index.ts:79-end` and `src/renderer/ipc/index.ts:49-end` — generic typed bridge/client.
- `src/renderer/features/usage/UsagePanel.tsx:10-23`, `:49-166`, `:168-277` and
  `src/renderer/features/usage/analytics/AnalyticsDashboard.tsx:15-65`, `:67-224`, `:226-340` — current
  exact-scope wrapper, view registry, generation guards, and accessible tabs.
- `src/renderer/features/usage/analytics/AnalyticsPanels.tsx:1-278` — evidence and non-causal language.
- `src/renderer/stores/composer.ts:1-73`, `src/renderer/features/chat/Composer.tsx:650-727`, `:740-958`,
  `:1001-1071`, `:1217-1257`, `:1874-1983` — exact-once handoff and model selection/send seams.
- `src/renderer/features/settings/modelPreferences.ts:1-60` and
  `src/renderer/features/settings/SettingsPanel.tsx:77-87`, `:1677-1723` — saved defaults that a trial
  must not change.
- `src/renderer/app/AppLayout.tsx:255-323`, `:523-559`, `:838-907` and
  `src/renderer/app/AppLayout.nav.test.tsx:174-238` — right tools and captured workspace test pattern.
- `docs/privacy.md:1-end` — local/remote and clear boundary.

### Modify

- `src/shared/ipc.ts`, `src/shared/billing.ts`, and
  `src/renderer/features/chat/modelCatalog.ts` — typed commands, canonical counterfactual helper, and
  consumption of a pure shared model catalog.
- `src/main/db/schema.ts`, `src/main/db/migrations/index.ts`, `src/main/db/index.test.ts`, and migration
  fixtures — coach state/cache tables and version 0027.
- `src/main/db/repos/observabilityAnalytics.ts` — bounded internal coaching evidence projection.
- `src/main/context.ts`, `src/main/index.ts`, `src/main/ipc/register.ts`, and
  `src/main/ipc/register.observability.test.ts` — assembly, shutdown, narrowed handlers, and clear.
- `src/main/observability/AGENTS.md` and `src/main/harness/AGENTS.md` — evidence, recursion, and ephemeral
  provider boundaries.
- `src/renderer/features/usage/analytics/AnalyticsDashboard.tsx`,
  `src/renderer/features/usage/UsagePanel.tsx`, `src/renderer/stores/composer.ts`,
  `src/renderer/features/chat/Composer.tsx`, and `src/renderer/app/AppLayout.tsx` plus focused tests —
  recommendations UI, captured actions, and one-turn trials.
- `docs/privacy.md` — deterministic/optional analysis, persistence, exclusions, and future export.

### Create

- `src/shared/usageCoach.ts` — pure versioned coach DTO and portable aggregate contract.
- `src/shared/modelCatalog.ts` — process-neutral curated model compatibility metadata.
- `src/main/db/migrations/0027_usage_coach.ts` and `.test.ts` — additive preference/cache schema.
- `src/main/db/repos/usageCoach.ts` and `.test.ts` — disposition, cache, accounting, and pruning.
- `src/main/usage-coach/evidence.ts`, `rules.ts`, `service.ts` and focused tests — allowlisted evidence,
  pure decisions, orchestration, sanitization, and invalidation.
- `src/main/harness/ephemeralAnalysis.ts` and `.test.ts` plus provider argv contract tests — fail-closed
  explicit analysis without normal turn lifecycle.
- `src/renderer/features/usage/analytics/UsageCoachPanel.tsx` and `.test.tsx` — accessible cards/states.
- `src/renderer/features/usage/coach/useUsageCoach.ts` and `.test.tsx` — shared exact-scope query and
  mutation state.

## Ordered Tasks

### Task 1 — Freeze the closed coach contract and rule matrix

- **What:** Add the shared DTO with schema/rule versions, exact scope/range, stable fingerprint,
  confidence, samples, coverage, evidence class/unit, nullable impact, limitations, supporting rule
  IDs, and closed actions. Add a future portable DTO that excludes scope IDs, model explanation text,
  model IDs, and local targets. Append typed IPC commands; renderer requests contain only scope/range/
  fingerprint/disposition, never evidence or an arbitrary prompt.
- **Pattern:** `src/shared/observability.ts:146-437` and `src/shared/ipc.ts:997-1045`.
- **Gotcha:** Shared contracts are append-only and process-neutral. Use structured plain text, not HTML
  or arbitrary Markdown. Do not widen analytics DTOs to fit private coach internals.
- **Validate:** `npm run typecheck`

### Task 2 — Centralize compatible models and counterfactual pricing

- **What:** Move process-neutral curated model metadata into `src/shared/modelCatalog.ts`, retaining
  renderer-only runtime/OpenCode filtering in the existing file. Add a pure helper that replays an
  authoritative usage record through the installed rate catalog for a target. Test unknown/unpriced
  models, long-context tiers, cache tokens, pricing versions, same-harness filtering, retired models,
  and context headroom.
- **Pattern:** `src/renderer/features/chat/modelCatalog.ts:21-179` and
  `src/shared/billing.ts:283-329`.
- **Gotcha:** Never trust a model from IPC or duplicate rates. Recheck runtime availability in main at
  list and action time. Use only “estimated list-price savings.”
- **Validate:** `node scripts/vitest-electron.mjs run src/shared/billing.test.ts src/renderer/features/chat/modelCatalog.test.ts`

### Task 3 — Add migration 0027 and bounded local coach state

- **What:** Add `usage_coach_preferences` for exact-fingerprint dismiss/snooze and
  `usage_coach_explanations` for bounded sanitized cache/accounting. Store closed scope kind/local ID,
  rule/version, target key, evidence digest, disposition/expiry, public generated copy, analysis
  provider/model, pricing version, status, token/cost accounting, and timestamps only. Implement 30-day
  snooze, latest-write behavior, TTL/caps, and pruning. Never store prompts, raw evidence blobs,
  provider sessions, raw errors, or workspace content.
- **Pattern:** `src/main/db/migrations/0026_observability_analytics_indexes.ts:1-80` and
  `src/main/db/migrations/index.ts:13-86`.
- **Gotcha:** DB/migration is heightened scrutiny. Repair partial schema and remain idempotent.
  Rollback drops only coach tables. Analytics clear removes explanation cache but preserves dismiss/
  snooze preferences.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/db/migrations/0027_usage_coach.test.ts src/main/db/repos/usageCoach.test.ts src/main/db/index.test.ts`

### Task 4 — Build one bounded, exact-scope evidence projection

- **What:** Extend the analytics repository with an internal projection for a 1–366 day range. Reuse
  one snapshot and exact joins; expose only capped numeric/closed facts: per-turn usage/pricing for
  replay, model/harness/mode/origin/effort, terminal outcomes, context coverage/percentiles, and closed
  search/read/edit, knowledge, worker, skill, and compaction counts. Return partial coverage when a cap
  is hit.
- **Pattern:** `src/main/db/repos/observabilityAnalytics.ts:474-766` and `:1835-2179`.
- **Gotcha:** Do not scrape renderer DTOs or raw event content. Exclude reverted and coach-origin work
  by construction. Preserve missing as null and never compare unlike cohorts.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/db/repos/observabilityAnalytics.test.ts src/main/usage-coach/evidence.test.ts`

### Task 5 — Implement and test deterministic recommendations

- **What:** Implement the six rules as pure functions. Apply sample/coverage gates first, compute
  confidence conservatively, suppress unsafe model targets, calculate impact by per-turn pricing
  replay, fingerprint quantized material evidence plus rule/pricing versions, deduplicate by action,
  and cap at five. Return unmet requirements/Data Trust state when nothing qualifies. Add a forbidden-
  language test for causal/quality/productivity claims.
- **Pattern:** `src/main/observability/catalog.ts:328-964`.
- **Gotcha:** Lower price is not equal quality. No target cohort permits only a low-confidence
  experiment. Search/read counts do not prove repeated content; skill access does not prove cognition.
  Do not personalize scheduling or custom-agent advice from volume/timing alone.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/usage-coach/rules.test.ts src/main/usage-coach/evidence.test.ts`

### Task 6 — Add a non-recursive ephemeral analysis capability

- **What:** Create a runner separate from `HarnessSupervisor`. First prove provider argv/config
  isolation against the current binary contract. Enable only providers with a proven no-tools,
  non-resuming, non-MCP invocation. Use a new mode-0700 empty temp directory and a fixed main-generated
  JSON request containing only the sanitized envelope/public labels. Enforce timeout, output cap,
  cancellation, tree shutdown, cleanup, and strict bounded `summary`/`caveat` response. Kill/reject on
  tool/file/question/permission events. Unsupported providers return `explanation_unavailable` while
  deterministic coaching remains complete.
- **Pattern:** `src/shared/harness.ts:19-81` and bounded parsing in
  `src/main/knowledge/curator.ts:43-104`; never call `src/main/harness/supervisor.ts:230-620`.
- **Gotcha:** Process execution is heightened scrutiny. Use argv arrays and `shell: false`; do not
  invent CLI flags. Claude allow/disallow flags and plan mode, and Codex read-only mode, are not by
  themselves proof of no tools or no reads. The runner has no recorder, OTEL, billing row, knowledge,
  delegation, scheduler, meta-agent, Chrome, post-turn, session, attachment, or workspace reference.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/harness/ephemeralAnalysis.test.ts src/main/harness/claude-code.test.ts src/main/harness/codex.test.ts src/main/harness/cursor.test.ts`

### Task 7 — Orchestrate rules, dispositions, explanations, and invalidation

- **What:** Build `UsageCoachService` to load/sanitize evidence, evaluate rules, merge dispositions,
  revalidate fingerprints and runnable targets on mutations/actions, and serve cached explanation.
  Explicit Explain runs the sanitized envelope, validates/sanitizes output, stores bounded cache/
  accounting, and falls back on unavailable, invalid, timed-out, cancelled, or unsafe output. Record
  content-free counters for evaluated, emitted, explain states, dismissed, snoozed, tried, and feature-
  opened outside user-turn analytics. Invalidate late analysis after clear.
- **Pattern:** Compose after observability/pricing at `src/main/index.ts:295-325`; append to
  `src/main/context.ts:55-113`.
- **Gotcha:** Generated text cannot change facts/actions. Coach counters, explanation, and analysis
  cost never feed ordinary turn cohorts or rules. Failures may not delay turns, analytics, or shutdown.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/usage-coach/service.test.ts src/main/harness/ephemeralAnalysis.test.ts`

### Task 8 — Expose narrowed, exact-scope IPC

- **What:** Add list, disposition/action-recording, and Explain handlers beside analytics. Reuse range
  parsing and scope ownership; validate closed unions, bounded fingerprints/IDs, current rule version,
  and scope existence. Main recomputes evidence. Extend global clear to flush spans, clear derived
  spans/explanation cache, increment a generation, and preserve authoritative facts/preferences.
- **Pattern:** `src/main/ipc/register.ts:343-458` and `:2813-2860`.
- **Gotcha:** IPC/preload and clear are heightened scrutiny. Reject siblings, stale fingerprints,
  deleted scopes, arbitrary prompts/evidence, unsupported models, and invalid ranges via `AppError`.
- **Validate:** `node scripts/vitest-electron.mjs run src/main/ipc/register.observability.test.ts src/main/usage-coach/service.test.ts`

### Task 9 — Add the Recommendations analytics visualization

- **What:** Add a lazy Recommendations tab and a panel with at most five accessible cards. Show
  action, why, period/sample, evidence/coverage, text confidence, nullable estimated impact,
  limitations, deterministic evidence, and separately badged optional AI explanation. Implement
  loading, empty/not-enough-data, partial, unavailable, snoozed, dismissed, analysis-running/failed,
  retry, and stale states. Actions are Try once, Open feature, Snooze 30 days, Dismiss, and Explain
  when supported.
- **Pattern:** `AnalyticsDashboard.tsx:67-224` and `AnalyticsPanels.tsx:1-278`.
- **Gotcha:** Do not block analytics on coach/analysis. Preserve text equivalents, keyboard operation,
  live status, and no color-only meaning. Late responses cannot restore old scope/fingerprint state.
- **Validate:** `node scripts/vitest-electron.mjs run src/renderer/features/usage/analytics/AnalyticsDashboard.test.tsx src/renderer/features/usage/analytics/UsageCoachPanel.test.tsx src/renderer/features/usage/coach/useUsageCoach.test.tsx`

### Task 10 — Route exact-workspace actions and one-turn trials

- **What:** Thread actions from `AppLayout` through Usage and analytics. Feature actions recheck and
  select the captured workspace, then open its Knowledge, Tasks, Skills, Agents, or workspace control;
  they never configure/create. Add a typed exact-once pending model trial keyed by workspace and active
  context. Consume only when that context is active, no turn runs, and draft is unsent/empty; revalidate
  model, preselect it, focus composer, and preserve preferences. Busy/non-empty composer leaves the
  recommendation available with a manual-action reason.
- **Pattern:** `src/renderer/stores/composer.ts:1-73`, `Composer.tsx:740-958`, and
  `AppLayout.nav.test.tsx:174-238`.
- **Gotcha:** Never retarget after selection changes, send/interrupt a turn, replace a draft, or write
  `modelPreferences`. Consume a trial once for the exact workspace/context.
- **Validate:** `node scripts/vitest-electron.mjs run src/renderer/stores/composer.test.ts src/renderer/features/chat/Composer.test.tsx src/renderer/app/AppLayout.nav.test.tsx src/renderer/features/usage/UsagePanel.test.tsx`

### Task 11 — Document privacy, lifecycle, and future portability

- **What:** Document the coach allowlist, rule boundary, explicit analysis envelope, cache/accounting
  retention, ordinary-turn exclusion, global clear, local-only scope IDs, no-auto-action behavior, and
  future portal's separate sanitizer/consent/auth requirement. Record why schedule/custom-agent
  personalization is deferred.
- **Pattern:** `docs/privacy.md:1-end` and subsystem agreements.
- **Gotcha:** Local sanitization does not make a future enterprise exporter complete or authorized.
- **Validate:** `npm run lint && npm run typecheck`

### Task 12 — Prove complete behavior and sensitive boundaries

- **What:** Add an integration fixture with sufficient priced evidence, a cheaper-model experiment and
  feature suggestion, Try once without send/default change, snooze across restart, and optional
  explanation success/failure without ordinary turn/event/span/post-turn rows. Prove sibling rejection
  and clear preservation. Add adversarial path, prompt, URL, token, session, and raw-error bait and
  prove none reaches DTO, DB cache, runner input, or portable output.
- **Pattern:** `src/main/observability/integration.test.ts:1-end` and renderer stale/scope tests.
- **Gotcha:** Assert absence, not only expected fields. Name IPC, DB/migration, process execution, and
  privacy reviews in the implementation report.
- **Validate:** Run focused suites above, then the full Validation Gate.

## Execution Strategy

- **Task shape:** High-complexity cross-cutting feature across contracts, exact-scope analytics,
  pricing, migration, process execution, IPC, analytics UI, composer, and navigation; DB/IPC/process
  paths require heightened scrutiny.
- **Pattern:** Parallelization for independent foundations, then prompt-chaining and evaluator-optimizer
  at integration.
- **Agents:** coder (shared/evidence/rules/pricing) · coder (DB/service/IPC) · coder (ephemeral analysis/
  provider contracts) · frontend-designer or coder (recommendations/composer/navigation) · independent
  test-author · code-review · verifier.
- **Orchestration:** Prefer a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` is enabled; otherwise use
  parallel subagents for disjoint foundations, then sequential integration. Review and verification
  are mandatory.
- **Parallel decomposition + file-ownership:** After Task 1, one owner takes Tasks 2/4/5
  (`src/shared/{billing,modelCatalog}.ts`, analytics repo, evidence/rules); one takes Tasks 3/7/8
  (`src/main/db/**`, service, context/bootstrap/IPC); one takes Task 6 (`ephemeralAnalysis.ts` and
  adapter tests); one takes Tasks 9/10 (renderer analytics/composer/UsagePanel/AppLayout). Merge after
  DTO freeze. Test-author owns new integration/privacy fixtures and coordinates before editing existing
  shared tests.
- **Rationale:** Foundations can proceed independently, but contract/service/IPC/renderer integration
  must be chained; independent scrutiny is necessary for recursion, privacy, scope, process, and DB.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation pass
- **Progress watchdog:** stop after 10 minutes without a verified finding
- **Blocked-stop condition:** stop after two failed attempts at the same dependency. Never weaken the
  explanation sandbox when a provider lacks a proven no-tools contract; leave Explain unavailable for
  that provider and complete deterministic coaching.

## Validation Gate

Run after all tasks from the repository root:

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

Then run `/verify` with named scrutiny for IPC/preload, migration/repository, ephemeral process
execution, scope isolation, and privacy/non-recursion.

## Acceptance Criteria

- [ ] Recommendation loading is deterministic, local, bounded, exact-scope, and performs no model or
  network call.
- [ ] Below-minimum evidence produces no prescriptive action and exposes unmet sample/coverage needs.
- [ ] Every card has category/versioned rule, scope/range, fingerprint, confidence, samples, coverage,
  evidence metrics/classes, limitations, and bounded actions.
- [ ] Missing/unpriced data never becomes zero; savings is null without sufficient denominators and is
  always labeled an estimated list-price counterfactual.
- [ ] A cheaper-model candidate is same runnable harness/provider, capacity-safe, coverage-qualified,
  and suppressed by elevated error/interruption/watchdog evidence.
- [ ] Without a comparable target cohort, cheaper-model copy is a low-confidence experiment and makes
  no quality-equivalence claim.
- [ ] Knowledge, delegation, context, skill, and Data Trust rules use only allowlisted closed aggregates
  and descriptive, non-causal wording.
- [ ] Scheduling/custom-agent education is not represented as personalized evidence; no semantic
  repetition is inferred from volume/timing alone.
- [ ] Global/project/workspace queries/actions use exact ownership; sibling evidence, state,
  explanation, and targets never leak.
- [ ] Dismiss hides only the exact fingerprint; material evidence or pricing/rule version changes may
  resurface a recommendation.
- [ ] Snooze persists for 30 days across restart and reappears only if the rule still qualifies.
- [ ] Try once requires the exact active workspace/context, runnable target, no active turn, and empty
  unsent draft; it preselects once and never saves a preference or sends a turn.
- [ ] Feature actions navigate to the captured workspace's owning UI and do not create/configure data.
- [ ] Explain is explicit and receives only the versioned sanitized envelope, deterministic outcome,
  and public labels; renderer-provided prompts/evidence are rejected.
- [ ] Explanation output is schema-validated, bounded, sanitized, visibly separated from facts, and
  unable to change eligibility, rank, confidence, impact, or actions.
- [ ] Unsupported, unsafe, invalid, timed-out, cancelled, stale, or unavailable analysis preserves the
  deterministic card with a bounded retryable/unavailable state.
- [ ] Ephemeral analysis creates no ordinary turn/chat event/billing/span/knowledge/delegation/
  scheduler/meta/post-turn record and cannot recursively generate advice.
- [ ] UI covers loading, empty, partial, unavailable, snoozed, dismissed, analysis, retry, and stale
  states with keyboard support, readable live status, and no color-only meaning.
- [ ] Global analytics clear invalidates derived advice, explanation cache, and late responses while
  preserving authoritative facts and dismiss/snooze preferences.
- [ ] State/cache/accounting is content-free, bounded, pruned, additive-migrated, and covered by an
  idempotent partial-schema test plus rollback/back-compat note.
- [ ] Future portable DTO contains only allowlisted aggregate rule/category/confidence/coverage data,
  passes a second sanitizer, and is not exported in this phase.
- [ ] Focused rule, pricing, privacy, migration, repo, IPC, process, stale-response, action,
  accessibility, failure-isolation, and end-to-end tests pass.
- [ ] `bash ci/harness-gates.sh` passes and `/verify` demonstrates the golden flow.



