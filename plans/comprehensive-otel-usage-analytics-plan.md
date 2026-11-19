# Plan: Comprehensive local OTEL usage analytics

## Ticket / Feature

Complete Harness's local observability coverage and add decision-focused visualizations for every
honest, actionable AI-usage metric the app can measure, while labeling estimates, associations, and
provider-native gaps so users can make mindful choices without false precision.

This plan treats the current workspace metrics implementation as the baseline: global/project Usage
remains available, the workspace-header Metrics action remains a fixed workspace scope, and the
existing observability summary/trace channels stay backward compatible.

The supplied Artisyn Log Hub reference is an input, not a collection target. Harness should borrow
its useful lifecycle categories and coverage discipline, but must not copy its raw OTLP receiver,
Claude-only assumptions, account/session identifiers, command/path/tool payload collection, or
collect-everything posture.

### Scope definition for “all metrics”

“All” means all measures in the catalog below, including a visible reason when a measure is partial
or unavailable:

1. **Measured facts:** authoritative Harness rows or completed sanitized spans.
2. **Derived estimates:** versioned list-price cost and explicitly counterfactual token avoidance.
3. **Associations:** cohort comparisons with sample sizes and “correlation, not causation” language.
4. **Unavailable/provider-native:** values Harness cannot measure honestly across providers.

Harness currently uses the OTEL trace signal, not an OTEL MeterProvider. Local analytics should
continue to derive durable measures from authoritative tables plus sanitized spans rather than
introducing a second local source of truth. The metric catalog must map applicable measures to the
current OpenTelemetry GenAI conventions, but this phase does not add a network exporter or pretend
that a turn-level observation is a provider API metric. A future enterprise exporter can emit
standard metrics only after authentication, tenant routing, consent, and a second policy pass exist.

### Bounded metric catalog

- **Spend and capacity:** input/output/cache-read/cache-write tokens; estimated cost; priced and
  usage-reporting coverage; tokens and estimated cost per completed turn; trends and
  provider/model/mode/origin comparisons.
- **Responsiveness and reliability:** completed/error/interrupted/watchdog outcomes; closed error
  categories; turn duration; first visible output; post-turn phase latency; sample coverage.
- **Interaction friction:** exact bounded tool-category and permission-category mixes; file-edit
  operation mix; questions, permissions, todos, and compactions per observed turn; compaction
  duration and token reduction.
- **Context and knowledge:** reported context snapshots without a fabricated capacity percentage;
  knowledge provider/search/read/results/truncation/context tokens; extraction outcomes and proposal
  counts.
- **Delegation:** bounded worker operation/provider/model/outcome/bytes/token/latency/fallback
  measures, with actual usage separate from estimated coordinator-token avoidance.
- **Automation and agents:** manual/scheduled/meta origin; scheduled done/missed/error/queue-delay and
  limit-resume evidence; meta-run/dispatch outcome, duration, purpose, fan-out, depth, and skill
  evidence.
- **Skills:** distinguish skills made available, deterministically accessed/injected, and
  agent-reported as consulted. Do not claim verified cognition.
- **Post-turn pipeline:** checkpoint, diff reconciliation, checks refresh, and knowledge
  reconciliation duration/outcome.
- **Data trust:** coverage for span/model/usage/price/first-output/knowledge/worker/post-turn fields;
  exporter failure/drop/truncation/prune/retention health using closed categories only.
- **Explicitly unavailable:** model API-call count/latency/true TTFT/retries/refusals; tool success,
  runtime, decision, or permission-wait time; ordinary skill activation; provider-hidden subagent
  costs; active-user time; exact billed subscription cost; AI-authored/accepted lines; task quality,
  correctness, productivity, or human time saved.

## Affected Files

### Read before implementing

- .claude/rules/security.md:8-41, .claude/rules/architecture.md:5-33, and
  .claude/rules/conventions.md:5-25 — DB/IPC heightened scrutiny, renderer isolation, append-only
  contracts, and validation gates.
- src/main/observability/AGENTS.md:1-14 — positive allowlist, fail-open, local-only, bounded-retention,
  exact-workspace, and future-export invariants.
- src/renderer/app/AGENTS.md:1-16 — the workspace Metrics action and fixed captured scope are existing
  shell contracts.
- plans/local-first-otel-observability-plan.md:9-19 and :229-302 plus
  reports/local-first-otel-observability-implementation-report.md:23-35 and :91-110 — original
  traces-first decisions, completed work, and the deliberate post-turn deferral this plan now closes.
- src/main/observability/catalog.ts:3-168 — current semantic-convention pins, six span names, typed
  attributes/events, and storage limits. Only turn and worker names currently have producers.
- src/main/observability/policy.ts:39-181 and :268-326 — per-span/event positive allowlists,
  low-cardinality enums, identifier normalization, event filtering, and tool-category normalization.
- src/main/observability/turnInstrumentation.ts:21-115, :117-251, :264-370, and :374-434 — active turn
  and worker lifecycle, currently captured facts, first-visible-output semantics, requested/resolved
  model conflation, and missing event cases.
- src/main/observability/index.ts:20-103 and
  src/main/observability/sqliteSpanExporter.ts:1-end — trace-only provider, batch limits, sanitized
  sink, and fail-open export lifecycle. Health reporting must not recurse through the failing path.
- src/main/harness/supervisor.ts:289-419 and :840-913 — durable turn start, origin selection,
  terminal/watchdog classification, and detached post-turn hook.
- src/shared/harness.ts:40-82, :91-189, and :288-305 — effort/resume/fork inputs, normalized events,
  context snapshots, meta-skill access, compaction, delegation, and knowledge extraction.
- src/main/index.ts:498-590 and :590-691 — actual checkpoint, diff, checks, and knowledge post-turn
  boundaries that must emit the four catalogued spans without changing best-effort behavior.
- src/main/db/schema.ts:91-124, :188-267, :290-337 — authoritative turns/events, scheduled tasks,
  meta runs/dispatches/skill evidence, worker evidence, and sanitized span schema.
- src/main/db/repos/observability.ts:46-198, :263-392, :394-668, and :670-778 — current bounded
  aggregation, in-memory JSON parsing/percentiles, scope filtering, trace detail, and clear behavior.
- src/main/db/repos/observability.test.ts:140-407 and :409-end — aggregate formulas, malformed/empty
  behavior, trace projection, and sibling-workspace isolation patterns.
- src/main/db/repos/tasks.ts:1-end, src/main/db/repos/agentRuns.ts:28-62 and :78-204,
  src/main/db/repos/agentDispatches.ts:17-52 and :55-243, and
  src/main/db/repos/workerInvocations.ts:1-end — authoritative automation, orchestration, reported-skill,
  and bounded-worker facts.
- src/main/db/migrations/0023_observability_spans.ts:1-65,
  src/main/db/migrations/0025_workspace_worker_metrics.ts:1-34, and
  src/main/db/migrations/index.ts:40-125 — additive migration, index-only rollback, and schema-probe
  patterns.
- src/shared/observability.ts:1-144 — fixed current analytics DTO. Append a versioned contract; never
  rewrite or reorder existing interfaces.
- src/shared/ipc.ts:991-1024 and src/main/ipc/register.ts:2585-2657 — existing summary/trace/clear and
  exact-workspace channels. New filters remain closed and bounded.
- src/renderer/features/usage/UsagePanel.tsx:59-176, :293-442, :511-712, :714-866, and :938-997 —
  existing entry points, async race protection, cards/charts, and waterfall.
- src/renderer/features/usage/UsagePanel.test.tsx:251-690 — populated, empty, error, clear, workspace
  scope, and stale-response test patterns.
- src/renderer/app/AppLayout.tsx:650-702 and :884-908 plus its tests — retain the direct workspace
  Metrics button, captured target, and wide dialog.
- docs/privacy.md:1-end — local/remote boundary, exclusions, retention, and enterprise-export policy.
- Current official OpenTelemetry sources:
  https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-metrics.md
  and
  https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-token-metrics.md
  — GenAI metric names are development-status and have moved out of the main semantic-conventions
  repository. Pin the audited version/date and keep Harness-owned concepts under harness.*.

### Modify

- package.json and package-lock.json — update semantic-convention packages only if the Task 1 audit
  proves a compatible pinned upgrade is required; do not add auto-instrumentation, a network
  exporter, or a metrics SDK merely to feed the local UI.
- src/main/observability/AGENTS.md — document evidence classes, coverage semantics, exact category
  rollups, self-health, and provider-enrichment limits.
- src/main/observability/catalog.ts — add the versioned metric/coverage catalog, corrected
  requested/resolved model fields, bounded rollup attributes/events, and post-turn operation
  contracts.
- src/main/observability/policy.ts and src/main/observability/policy.test.ts — extend positive
  allowlists and adversarial tests for only the new closed, content-free fields.
- src/main/observability/turnInstrumentation.ts and
  src/main/observability/turnInstrumentation.test.ts — capture exact rollups, context/knowledge/skill
  counts, requested versus resolved model, and operation correlation without changing provider work.
- src/main/observability/index.ts, src/main/observability/index.test.ts,
  src/main/observability/sqliteSpanExporter.ts, and its tests — wire bounded health accounting that
  remains observable when export itself fails.
- src/main/harness/supervisor.ts and src/main/harness/supervisor.test.ts — pass precise phase/origin
  metadata and preserve correlation needed by detached operations; keep every terminal path exact-once.
- src/main/index.ts — emit the already-declared post-turn spans around checkpoint, diff, checks, and
  knowledge reconciliation without moving work back onto turn finalization.
- src/main/db/schema.ts, src/main/db/migrations/index.ts, migration tests, and src/main/db/index.test.ts
  — append analytics access-path indexes through migration 0026.
- src/main/db/repos/observability.ts — retain storage/retention/legacy summary behavior and delegate or
  share safe parsing helpers with the new V2 analytics repository.
- src/shared/observability.ts — append versioned scope, query, evidence, coverage, overview, panel,
  comparison, trend, and scoped-trace DTOs.
- src/shared/ipc.ts — append fixed dashboard, panel, and scope-bound trace commands.
- src/main/ipc/register.ts and src/main/ipc/register.observability.test.ts — validate scope/date/panel/
  dimension inputs, enforce project/workspace trace ownership, and preserve the encoded error boundary.
- src/renderer/features/usage/UsagePanel.tsx and its tests — preserve monthly Usage and entry points,
  move analytics rendering into bounded subcomponents, and make global clear semantics explicit.
- src/renderer/app/AppLayout.tsx, src/renderer/app/AppLayout.test.tsx, and
  src/renderer/app/AppLayout.nav.test.tsx — preserve the fixed workspace Metrics action while adapting
  the dialog to the new dashboard.
- docs/privacy.md — document new facts, estimates, associations, unavailable signals, health data, and
  unchanged future portal boundary.

### Create

- src/main/observability/operationInstrumentation.ts and
  src/main/observability/operationInstrumentation.test.ts — generic exact-once, fail-open post-turn
  operation span handles tied to a completed turn trace.
- src/main/observability/health.ts and src/main/observability/health.test.ts — bounded in-memory/local
  exporter health counters with closed failure categories and no raw errors.
- src/main/db/repos/observabilityAnalytics.ts and
  src/main/db/repos/observabilityAnalytics.test.ts — V2 scope-aware, panel-aware aggregations and
  comparison/coverage calculations without changing legacy channels.
- src/main/db/migrations/0026_observability_analytics_indexes.ts and its test — additive indexes for
  bounded workspace/range joins; rollback drops only these indexes.
- src/renderer/features/usage/analytics/AnalyticsDashboard.tsx and its test — scope/range navigation,
  lazy panel loading, retry, stale-response protection, and evidence/coverage language.
- src/renderer/features/usage/analytics/AnalyticsPanels.tsx and its test — decision-grouped overview,
  spend, reliability, interactions, knowledge/delegation, automation/agents, data-trust, and traces.
- src/renderer/features/usage/analytics/AnalyticsCharts.tsx and its test — accessible trend,
  comparison, funnel, and waterfall primitives with textual/table equivalents and no color-only state.

## Ordered Tasks

### Task 1 — Freeze a versioned metric, evidence, and coverage contract

- **What:** Audit the pinned OTEL packages against the current GenAI repository and define one closed
  catalog entry per supported or explicitly unavailable metric. Each entry records stable ID, label,
  unit, evidence class, authoritative source, numerator/denominator, required coverage fields,
  supported scopes, exportability, and applicable OTEL name. Correct the current model semantics so a
  requested model is not overwritten by a resolved model. Define “first visible output” precisely and
  never call it TTFT. Decide and document that local charts remain facts/spans projections, not a
  duplicate MeterProvider store.
- **Pattern:** Extend the centralized low-cardinality contract in
  src/main/observability/catalog.ts:3-168 and the append-only DTO style in
  src/shared/observability.ts:1-144. Use official gen_ai.invoke_agent.duration only for the bounded
  in-process agent operation; do not use gen_ai.client inference metrics for CLI/provider internals
  Harness cannot observe.
- **Gotcha:** GenAI conventions are development-status and have moved repositories. Pin the exact
  audited source/version/date. Do not silently rename existing stored fields or spans. Arbitrary skill,
  agent, MCP, repository, and workspace names are not portable metric dimensions.
- **Validate:** node scripts/vitest-electron.mjs run src/main/observability/policy.test.ts
  src/main/observability/turnInstrumentation.test.ts

### Task 2 — Write independent projection and instrumentation tests first

- **What:** Add failing tests that define every formula, evidence label, denominator, unavailable
  state, and scope rule before production changes. Cover zero/singleton/partial samples, malformed
  stored JSON, capped events, unknown model/price/usage, UTC bucket boundaries, previous-period
  comparisons, top-N plus Other, and minimum-sample association suppression.
- **Pattern:** Extend src/main/db/repos/observability.test.ts:140-407 and create the V2 suite beside
  the new repository. Reuse real temp databases and authoritative repo writes rather than mocking SQL.
- **Gotcha:** Tests must prove that missing values render as unavailable/not reported, never zero.
  “Completed” is a process outcome, not task correctness. Estimated cost and coordinator-token
  avoidance must remain visibly estimated. Associations must never become recommendations.
- **Validate:** Run the new focused repository and renderer tests and confirm they fail for the
  intended missing behavior before Task 3.

### Task 3 — Expose every already-recorded fact through bounded V2 analytics

- **What:** Build V2 queries for cache-write tokens, price/usage/model/first-output coverage, safe
  error/watchdog categories, daily cost/token/cache/outcome/latency trends, rich
  provider/model/mode/origin comparison rows, tool and permission categories, compaction duration and
  reduction, knowledge provider/results/truncation/reasons, worker operation/provider/model/bytes/token
  splits/fallback categories, and richer trace fields. Keep current summary/trace methods unchanged.
- **Pattern:** Preserve turns as status/billing truth and worker_invocations as bounded-worker truth,
  as in src/main/db/repos/observability.ts:286-392. Parse sanitized span events through the existing
  defensive helpers at :101-171, but return only fixed DTOs.
- **Gotcha:** Event arrays are capped at 32 and cannot be the source of exact high-volume category
  totals. Until Task 4 adds bounded rollups, mark category coverage partial and show observed samples.
  Do not scan raw content-bearing event payloads into renderer DTOs or return attributes_json.
- **Validate:** node scripts/vitest-electron.mjs run
  src/main/db/repos/observabilityAnalytics.test.ts src/main/db/repos/observability.test.ts

### Task 4 — Complete Harness-owned turn and post-turn instrumentation

- **What:** Add exact closed per-category rollups for tool and permission activity; file-edit operation
  counts; todo count; compaction trigger/duration/reduction; reported context snapshots; knowledge
  extraction; skill availability/access counts; effort; fresh/resume/fork; and requested versus
  resolved model. Emit checkpoint, diff reconciliation, checks refresh, and knowledge reconciliation
  spans around the existing detached operations. Preserve explicit parent trace context by durable
  turn ID and classify each operation completed/error/cancelled with closed error types.
- **Pattern:** Mirror TurnInstrumentation's exact-once, fail-open handles at
  src/main/observability/turnInstrumentation.ts:65-115 and :202-251. Instrument the real boundaries at
  src/main/index.ts:554-691; do not create placeholder spans elsewhere.
- **Gotcha:** Do not delay or fail the underlying turn/post-turn work. Never attach SHA, diff content,
  path, command, raw check/error text, prompt/response, skill slug, MCP name, or provider session ID.
  Context utilization percentage remains unavailable without a trustworthy model-capacity catalog.
  Ordinary skill activation and tool success/duration remain provider-native gaps.
- **Validate:** node scripts/vitest-electron.mjs run
  src/main/observability/operationInstrumentation.test.ts
  src/main/observability/turnInstrumentation.test.ts
  src/main/harness/supervisor.test.ts src/main/observability/integration.test.ts

### Task 5 — Add automation, agent, skill, knowledge-loop, and data-trust analytics

- **What:** Aggregate scheduled task outcomes/queue delay/limit-resume evidence; meta-run and dispatch
  outcomes/durations/purpose/fan-out/depth; deterministic skill access separately from agent-reported
  consultation; knowledge extraction/proposal/rejection outcomes; post-turn phase duration/outcome;
  and exporter/data coverage health. Add correlation-only cohorts for knowledge used/not used,
  compacted/not compacted, delegated/not delegated, and skill-reported/not reported, with a visible
  sample threshold and no causal wording.
- **Pattern:** Read authoritative lifecycle fields from src/main/db/schema.ts:188-267 and preserve the
  skill-evidence distinction documented in src/main/meta-harness/AGENTS.md:26-30. Join by project,
  exact workspace, turn, and time without falling back from workspace to project.
- **Gotcha:** Coordinator meta turns currently fall through to unknown because origin inference only
  joins dispatches; fix origin from the turn span/meta-run relationships without rewriting history.
  Keep bounded workers and meta-agent dispatches as separate families. Never parse stored goals,
  summaries, errors, skill names, branches, changed file names, or diff text into analytics.
- **Validate:** node scripts/vitest-electron.mjs run
  src/main/db/repos/observabilityAnalytics.test.ts
  src/main/db/repos/agentRuns.test.ts src/main/db/repos/agentDispatches.test.ts
  src/main/db/repos/tasks.test.ts

### Task 6 — Add only the indexes proven necessary for bounded analytics

- **What:** Use EXPLAIN QUERY PLAN on all/project/workspace monthly and 366-day worst-case V2 queries.
  Add migration 0026 indexes for workspace/time joins that otherwise scan turns, scheduled tasks,
  agent runs/dispatches, or worker evidence. Keep every query capped: top-N dimensions plus Other,
  bounded daily buckets, bounded trace lists, and a 200-span/event trace detail.
- **Pattern:** Mirror the schema-probed index-only migration and rollback note in
  src/main/db/migrations/0025_workspace_worker_metrics.ts:1-34 and registration in
  src/main/db/migrations/index.ts:40-125.
- **Gotcha:** SQLite is on the user's disk. Migration 0026 is additive and idempotent. Rollback drops
  only the new indexes; data and query correctness remain, with slower access paths. Do not add a
  duplicate analytics fact table unless measured plans prove indexed source queries cannot meet the
  bound.
- **Validate:** node scripts/vitest-electron.mjs run
  src/main/db/migrations/0026_observability_analytics_indexes.test.ts
  src/main/db/index.test.ts src/main/db/repos/observabilityAnalytics.test.ts

### Task 7 — Add non-recursive observability health accounting

- **What:** Track sanitized export attempts/success/failure, rejected/truncated spans/events, last
  successful flush, prune counts, and retention-cap pressure with closed categories. Expose a snapshot
  through the V2 data-trust panel. Health accounting must remain useful when SQLite/export fails and
  reset safely on app restart.
- **Pattern:** Attach counters around the existing fail-open seams in
  src/main/observability/index.ts:46-103 and SqliteSpanExporter, but inject a narrow health recorder
  rather than logging raw exceptions.
- **Gotcha:** Never emit health through the same exporter it describes, never persist exception text,
  and never turn a telemetry failure into an app failure. Clearly label process-lifetime health versus
  retained-history coverage.
- **Validate:** node scripts/vitest-electron.mjs run src/main/observability/health.test.ts
  src/main/observability/index.test.ts src/main/observability/sqliteSpanExporter.test.ts

### Task 8 — Expose fixed, scope-bound V2 IPC capabilities

- **What:** Append dashboard overview, lazy panel, and scoped trace commands. Use a discriminated
  all/project/workspace scope; validate IDs, ordered dates, 366-day cap, closed panel/dimension enums,
  bounded top-N, and trace IDs. Enforce project and workspace ownership for trace detail. Keep legacy
  channels working. Restrict clear-local-data to an explicitly global action or make the confirmation
  unambiguously global.
- **Pattern:** Mirror exact workspace validation at src/main/ipc/register.ts:2627-2650 and append-only
  commands at src/shared/ipc.ts:991-1024. Reuse the typed invoke bridge; do not expose a raw receiver,
  SQL, JSON attributes, grouping expressions, metric names, exporter configuration, or retention
  controls.
- **Gotcha:** The current project-scoped summary can open an unscoped trace, and its Clear action
  deletes spans globally. Close both boundary ambiguities. Preserve the normalized AppError wrapper and
  sandboxed renderer.
- **Validate:** node scripts/vitest-electron.mjs run
  src/main/ipc/register.observability.test.ts src/preload/index.test.ts
  src/renderer/ipc/index.test.ts

### Task 9 — Build a progressive, decision-focused analytics UI

- **What:** Keep the existing global/project Usage entry and workspace-header Metrics button. Replace
  the analytics wall with a persistent scope/date header and these views: Overview; Cost & Tokens;
  Speed & Reliability; Interactions & Context; Knowledge & Delegation; Automation & Agents; Data
  Trust; Traces. Lazy-load view data, add retry and stale-response protection, show denominators and
  coverage beside every rate, badge fact/estimate/association/unavailable evidence, and present
  deterministic observations only.
- **Pattern:** Preserve WorkspaceMetricsPanel's captured scope at
  src/renderer/features/usage/UsagePanel.tsx:293-355 and the generation-counter protection at
  :378-442. Reuse design tokens and semantic HTML; no charting dependency.
- **Gotcha:** Do not imply that completion means correctness, edits mean productivity, changes are
  AI-authored, knowledge/skills caused an outcome, or estimated cost is an invoice. A missing provider
  signal says Not reported/Unavailable, not 0. Keep global/project/workspace scope visibly named and
  never silently switch when app selection changes.
- **Validate:** node scripts/vitest-electron.mjs run
  src/renderer/features/usage/analytics/AnalyticsDashboard.test.tsx
  src/renderer/features/usage/analytics/AnalyticsPanels.test.tsx
  src/renderer/features/usage/UsagePanel.test.tsx src/renderer/app/AppLayout.test.tsx

### Task 10 — Make charts, comparisons, and traces accessible and bounded

- **What:** Add textual/table equivalents for trends and comparisons, legends and status text that do
  not rely on color, keyboard-selectable trace rows with aria-expanded/selected state, focus transfer
  to trace detail, a semantic span tree beside the waterfall, and live regions for load/error/retry/
  clear states. Show empty-per-metric separately from empty-range. Cap dimensions to top N plus Other.
- **Pattern:** Improve the existing visible-count breakdown at
  src/renderer/features/usage/UsagePanel.tsx:908-935 and waterfall at :938-997. Preserve the existing
  20-trace and 200-detail bounds unless a lower tested bound is chosen.
- **Gotcha:** Mouse title attributes are not an accessible data table. The current daily chart's
  outcome detail is mouse-only, and the waterfall ignores safe operation/error fields; both must have
  equivalent readable text. A null scoped trace needs an explicit unavailable state.
- **Validate:** node scripts/vitest-electron.mjs run
  src/renderer/features/usage/analytics/AnalyticsCharts.test.tsx
  src/renderer/features/usage/analytics/AnalyticsDashboard.test.tsx

### Task 11 — Document and demonstrate the decision boundary

- **What:** Update observability agreements and privacy documentation with the final catalog,
  collection/coverage limits, evidence classes, exact included/excluded fields, post-turn/health
  behavior, migration rollback, and provider-native enrichment rules. Document that future enterprise
  OTLP metrics/traces need separate auth, tenant routing, consent, queue/delivery health, and a second
  sanitizer. Add a focused E2E/demo path for workspace analytics.
- **Pattern:** Extend the explicit local/remote separation already in
  src/main/observability/AGENTS.md and docs/privacy.md; record non-obvious invariants in the nearest
  AGENTS.md files.
- **Gotcha:** Do not add a portal URL, tenant/account fields, Claude settings mutation, local OTLP
  receiver, raw provider export, or provider-native capability disguised as cross-provider truth.
- **Validate:** bash ci/harness-gates.sh format lint typecheck

## Execution Strategy

*How /harness-implement should build this. /harness-implement reads this verbatim.*

- **Task shape:** High-complexity, cross-cutting, heightened-scrutiny enhancement spanning provider
  lifecycle, privacy policy, DB queries/indexes, typed IPC, and a substantial renderer analytics
  refactor.
- **Pattern:** prompt-chaining plus bounded parallelization and evaluator-optimizer review.
- **Agents:** coder (Tasks 1, 3, 5-6: analytics contracts/query/indexes) · coder (Tasks 4 and 7:
  lifecycle/post-turn/health instrumentation) · frontend-designer or coder (Tasks 9-10: analytics UI)
  · test-author (Task 2 first, then independent regression/E2E coverage) · code-review (named privacy,
  lifecycle, DB, IPC, and accessibility review) · verifier.
- **Orchestration:** Prefer a team if the runtime team capability is enabled; otherwise use sequential
  contract freezing followed by parallel subagents, then a single integration owner.
- **Parallel decomposition + file-ownership:** Task 1 is sequential and freezes DTO/catalog semantics.
  After Task 2, the instrumentation owner exclusively owns src/main/observability runtime files,
  src/main/harness/supervisor*, and src/main/index.ts; the analytics owner exclusively owns
  src/main/db/repos/observabilityAnalytics*, migration 0026, and shared observability DTOs; the UI owner
  exclusively owns src/renderer/features/usage/analytics/* and coordinates before changing
  UsagePanel*. src/shared/ipc.ts, src/main/ipc/register*, package files, schema/migration registration,
  AppLayout*, docs, and AGENTS.md files are single-owner integration files and must not be edited in
  parallel. The test-author writes failing tests first or uses separate new test files and coordinates
  before modifying an owned existing test.
- **Rationale:** The evidence/privacy contract must be stable before independent lifecycle, query, and
  UI modules can proceed; independent review and verification are mandatory because DB, IPC/preload,
  and provider lifecycle boundaries are involved.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation session. This plan is intentionally
  phaseable: stop cleanly after Tasks 1-3, 4-7, or 8-11 and continue with the same plan/report.
- **Progress watchdog:** stop after 10 minutes without a verified finding or passing focused test.
- **Blocked-stop condition:** stop after two failed attempts at the same dependency and record the
  exact blocker rather than waiting indefinitely.

## Validation Gate

Run focused commands after each task, then from the repository root:

    bash ci/harness-gates.sh format lint typecheck
    bash ci/harness-gates.sh

Run /verify with this behavior demonstration:

1. Create successful, provider-error, interrupted, and watchdog mock turns with priced/unpriced and
   reported/unreported usage.
2. Include knowledge retrieval/extraction, compaction, skill evidence, bounded worker delegation,
   scheduled/meta turns, and all four post-turn operations.
3. Open global/project and workspace Metrics, switch periods/views/dimensions, inspect the coverage
   and unavailable-signal explanations, and open a scoped trace.
4. Show that each fact, estimate, and association is labeled correctly; missing data is not zero;
   sibling workspace/project facts never appear.
5. Trigger an exporter failure and show underlying turns complete while Data Trust reports a closed
   failure category.
6. Clear derived analytics from the explicitly global control and show that turns, chat, billing,
   worker, scheduled-task, and meta-agent evidence remain intact.

Heightened-scrutiny review must explicitly name:

- **Telemetry privacy:** every new portable field is positively allowlisted; no content, command,
  path, URL, raw error, identity, stable local ID, skill/agent name, or provider session/request ID
  escapes.
- **Process lifecycle:** turn, worker, and post-turn spans end exactly once; health/export failure
  never delays or changes app behavior.
- **Database/migration:** exact scope joins, bounded queries, additive index-only migration,
  deterministic formulas, and rollback behavior.
- **IPC/preload:** fixed scoped capabilities, bounded enums/ranges, trace ownership, typed errors, and
  unchanged renderer hardening.
- **Analytics honesty/accessibility:** facts/estimates/associations/unavailable states, denominators,
  non-causal language, keyboard/text equivalents, and no color-only information.

## Acceptance Criteria

- [ ] A versioned catalog accounts for every metric family above as measured, estimated,
      association-only, partial, or unavailable, with unit, source, denominator, scope, coverage, and
      export policy.
- [ ] Requested and resolved model are distinct; meta coordinator turns are not misclassified as
      unknown; watchdog timeouts are visible separately from generic provider errors.
- [ ] Existing stored facts that were previously hidden—cache writes, price/usage coverage, tool and
      permission categories, compaction details, knowledge details, worker dimensions, safe errors,
      and richer trace fields—are visible with honest sample coverage.
- [ ] Exact high-volume category totals use bounded rollups rather than capped event arrays; capped
      historical data is labeled partial.
- [ ] Checkpoint, diff, checks, and knowledge post-turn spans are emitted at their real boundaries,
      parent-correlated, content-free, fail-open, and displayed with duration/outcome.
- [ ] Scheduled-task, meta-run, dispatch, bounded-worker, and skill-evidence analytics are all
      available, while their distinct semantics remain separate.
- [ ] Skill availability/access and agent-reported consultation are never presented as proof a skill
      was followed or caused an outcome.
- [ ] Knowledge, skill, delegation, compaction, provider/model, and mode cohorts show sample sizes,
      use a minimum threshold, and are labeled correlation rather than impact/recommendation.
- [ ] Data Trust shows span/model/usage/price/first-output/knowledge/worker/post-turn coverage and
      non-recursive exporter/truncation/prune/retention health using closed categories only.
- [ ] The dashboard provides Overview, Cost & Tokens, Speed & Reliability, Interactions & Context,
      Knowledge & Delegation, Automation & Agents, Data Trust, and Traces with lazy bounded loading,
      per-view retry, complete empty/error/partial states, and stale-response protection.
- [ ] Every chart has a textual/table equivalent, meaningful sample denominators, keyboard-operable
      trace detail, non-color status text, and live loading/error updates.
- [ ] All/project/workspace scopes are explicit and stable; every aggregate and trace is ownership
      checked; no project or workspace fallback leaks sibling facts.
- [ ] Clear-local-data is explicitly global, flush-safe, and removes only derived observability data.
- [ ] True API TTFT/latency/retries, tool execution/decision/wait metrics, active-time split, ordinary
      skill activation, hidden subagent usage, exact billing, AI-authored lines, productivity, and
      quality remain visibly unavailable unless a future capability-gated provider adapter reports
      them.
- [ ] No MeterProvider, OTLP endpoint, network exporter, raw receiver, enterprise tenant/account
      model, or provider settings mutation is added solely for this local phase; future portal export
      remains a separately authenticated and consented sanitized seam.
- [ ] Migration 0026 is additive/idempotent and index-only, with a documented rollback; legacy
      observability channels and the current workspace Metrics entry point remain compatible.
- [ ] Focused privacy, lifecycle, repository, migration, IPC, renderer, accessibility, and integration
      tests pass, and all Validation Gate blocking gates pass (run /verify).
