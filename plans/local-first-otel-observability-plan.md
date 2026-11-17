# Plan: Local-first OpenTelemetry observability

## Ticket / Feature

Add privacy-bounded OpenTelemetry instrumentation to Harness, persist it locally for useful
cross-provider analytics now, and preserve a clean standard-OTLP export seam for a future
enterprise portal without adding any network exporter in this release.

The supplied Artisyn Log Hub reference was used as a design input. Adopt its useful ideas—durable
local collection, trace correlation, coverage health, bounded attributes, and standard resource
metadata—but do not copy its Claude-only loopback receiver, raw OTLP chunk archive, realtime
forwarder, or collect-everything posture. Harness owns the lifecycle for Claude Code, Codex,
Cursor, scheduled tasks, meta-agents, and delegated workers, so its canonical instrumentation must
be provider-neutral. Claude-native OTEL ingestion can later enrich API-call/TTFT/permission-wait
detail, but must never become the source of truth for local KPIs.

The first release is **traces-first**. Completed spans plus Harness's authoritative turn and worker
tables can answer the immediate questions; `electron-log` remains the diagnostic log system and a
metrics SDK/exporter is deferred until a concrete chart cannot be produced from those facts.

## Affected Files

### Read before implementing

- `.claude/rules/security.md:8-41`, `.claude/rules/architecture.md:5-33`, and
  `.claude/rules/conventions.md:5-25` — heightened-scrutiny DB/IPC rules, process boundaries, and
  validation gates.
- `src/main/telemetry/AGENTS.md:1-15` — existing remote analytics/crash privacy contract. Local
  observability is a separate subsystem and must not reuse PostHog identity, consent, or transport.
- `src/main/telemetry/index.ts:71-183` and `src/main/telemetry/policy.ts:5-65` — lifecycle and closed
  allowlist analogues; preserve the distinction between local instrumentation and remote telemetry.
- `src/main/harness/AGENTS.md:11-32`, `src/main/harness/supervisor.ts:93-166`,
  `src/main/harness/supervisor.ts:286-392`, `src/main/harness/supervisor.ts:419-507`, and
  `src/main/harness/supervisor.ts:803-860` — the provider-neutral turn start/event/terminal seams
  and every cleanup path a long-lived turn span must follow.
- `src/shared/harness.ts:91-172` — normalized event vocabulary. Record only closed counts/categories;
  never copy an `AgentEvent`, tool input/result, prompt, path, query, or raw error into a span.
- `src/main/delegation/broker.ts:166-178`, `src/main/delegation/broker.ts:483-594`, and
  `src/main/db/repos/workerInvocations.ts:21-132` — worker invocation lifecycle and the existing
  content-free evidence model to mirror for linked worker spans.
- `src/main/db/index.ts:24-52`, `src/main/db/schema.ts:84-123`,
  `src/main/db/schema.ts:289-333`, `src/main/db/migrations/index.ts:37-121`, and
  `src/main/db/migrations/0021_worker_delegation.ts:1-52` — DB entry point, append-only schema,
  migration registration, indexes, and rollback-note pattern.
- `src/main/db/repos/usage.ts:11-84`, `src/shared/billing.ts:15-34`, and
  `src/main/db/repos/usage.test.ts:43-114` — authoritative local usage aggregation and DTO/test
  patterns; do not duplicate billing truth into OTEL.
- `src/main/index.ts:290-387`, `src/main/index.ts:542-685`, `src/main/index.ts:1085-1119`, and
  `src/main/index.ts:1145-1227` — service assembly, post-turn work, startup, and the required
  flush-before-database-close shutdown ordering.
- `src/main/context.ts:54-110` — additive service wiring through `AppContext`.
- `src/main/ipc/CLAUDE.md:1-29`, `src/shared/ipc.ts:170-182`,
  `src/shared/ipc.ts:278-282`, `src/main/ipc/register.ts:2439-2455`,
  `src/preload/index.ts:1-67`, and `src/renderer/ipc/index.ts:45-58` — typed, validated read-only
  IPC analogue. The renderer must not choose span names, attributes, SQL, or arbitrary filters.
- `src/renderer/features/usage/UsagePanel.tsx:38-238` and
  `src/renderer/features/usage/UsagePanel.test.tsx:10-168` — the immediate local display surface and
  its loading/error/aggregate test pattern.
- `docs/privacy.md:1-end` — document the local/remote boundary, retention, clearing behavior, and
  future export constraint.
- Official OpenTelemetry resource and GenAI semantic conventions at implementation time. Pin the
  chosen versions: GenAI conventions are still evolving, `service.name`/`service.version` and
  `deployment.environment.name` are stable, and content attributes are sensitive opt-ins that this
  feature must not enable.

### Modify

- `package.json` and `package-lock.json` — add only the manual OTEL API/trace SDK, resource, and
  semantic-convention packages; do not add auto-instrumentation or an OTLP network exporter.
- `src/main/db/schema.ts` — append the normalized local span table type.
- `src/main/db/migrations/index.ts` — append migration 0023.
- `src/main/db/index.test.ts` — assert the new schema version/table/indexes and idempotence.
- `src/main/context.ts` — append the local observability service.
- `src/main/index.ts` — construct the service after DB open, attach turn/post-turn hooks, start an
  app-session span if retained by the catalog, and flush/shut down before `db.destroy()`.
- `src/main/harness/supervisor.ts` and `src/main/harness/supervisor.test.ts` — open/update/end one
  turn span across all providers and terminal/start-failure paths without affecting turn behavior.
- `src/main/delegation/broker.ts` and `src/main/delegation/broker.test.ts` — create linked worker
  spans from existing content-free evidence.
- `src/shared/ipc.ts` — append typed, read-only local-observability query/clear commands.
- `src/main/ipc/register.ts` — validate bounded date/project/trace inputs and return aggregate/detail
  DTOs only.
- `src/preload/index.ts` and `src/renderer/ipc/index.ts` — use the existing generic typed bridge;
  update only if type exhaustiveness/tests require an additive registration change.
- `src/renderer/features/usage/UsagePanel.tsx` and
  `src/renderer/features/usage/UsagePanel.test.tsx` — add local reliability/performance/efficiency
  views and a bounded content-free trace detail.
- `src/main/telemetry/AGENTS.md` — clarify that the existing contract governs networked product
  analytics/crash reporting and cross-reference the stricter local observability contract.
- `src/main/harness/AGENTS.md` and `src/main/delegation/AGENTS.md` — document fail-open span lifecycle
  and content-free worker correlation invariants.
- `docs/privacy.md` — document on-device collection, retention/deletion, excluded content, and that
  future enterprise export requires a separate policy/consent gate.

### Create

- `src/main/observability/AGENTS.md` — local-only, fail-open, content-free, bounded-retention contract.
- `src/main/observability/catalog.ts` — centralized span names, resource keys, safe attributes,
  enum normalization, limits, and semantic-convention version notes.
- `src/main/observability/policy.ts` — positive per-span/per-event allowlists and adversarial
  sanitization; no free-form attribute bag reaches storage.
- `src/main/observability/sqliteSpanExporter.ts` — batched custom `SpanExporter` that projects
  completed `ReadableSpan`s through the DB repository.
- `src/main/observability/index.ts` — `TracerProvider`, resource, processor, tracer, flush, shutdown,
  retention sweep, and future composite-exporter seam.
- `src/main/observability/turnInstrumentation.ts` — active turn trace registry and explicit
  cross-async correlation by turn ID.
- `src/main/observability/*.test.ts` — policy, exporter, lifecycle, failure-isolation, and shutdown
  tests.
- `src/main/db/migrations/0023_observability_spans.ts` and
  `src/main/db/migrations/0023_observability_spans.test.ts` — additive local span storage with
  rollback/back-compat coverage.
- `src/main/db/repos/observability.ts` and `src/main/db/repos/observability.test.ts` — bounded batch
  writes, retention/clear operations, aggregate queries, percentiles, time buckets, and trace detail.
- `src/shared/observability.ts` — append-only, pure DTOs for summary, breakdowns, health, and bounded
  trace detail.
- `src/main/ipc/register.observability.test.ts` — trust-boundary validation and response-shape tests.

## Ordered Tasks

### Task 1 — Freeze the signal catalog and install the minimal manual trace SDK

- **What:** Add the four manual OTEL packages (`@opentelemetry/api`,
  `@opentelemetry/sdk-trace-base`, `@opentelemetry/resources`, and
  `@opentelemetry/semantic-conventions`) with compatible pinned lockfile versions. Define a catalog
  before adding instrumentation. Resource attributes are limited to `service.name=harness`,
  `service.version`, `os.type`, `host.arch`, and `deployment.environment.name`; do not add host name,
  account, repository, workspace, branch, remote, or stable installation identity. Start with:
  `harness.agent.turn`, `harness.worker.invoke`, and named post-turn spans only when the operation is
  actually shown locally. Reuse applicable `gen_ai.*` attributes for provider/model/token usage and
  use `harness.*` for Harness-specific mode, origin, outcome, counts, and estimates.
- **Pattern:** Mirror the closed union/map in `src/main/telemetry/policy.ts:5-65`, but type each span
  separately so unsupported keys do not compile. Follow OTEL guidance that span names and start-time
  dimensions remain low-cardinality; never put an ID or model-generated value in a span name.
- **Gotcha:** Do not install `@opentelemetry/sdk-node`, auto-instrumentations, log SDKs, metrics SDKs,
  or OTLP exporters in this release. Centralize every convention key because GenAI conventions are
  not yet all stable. Explicitly exclude `gen_ai.input.messages`, `gen_ai.output.messages`, prompt,
  response, tool arguments/results, commands, environment values, paths, URLs, session/request IDs,
  raw errors/stacks, and account data.
- **Validate:** Run `bash ci/harness-gates.sh deps_verify` after the lockfile update, then
  `node scripts/vitest-electron.mjs run src/main/observability/policy.test.ts`.

### Task 2 — Add normalized, bounded span storage and retention

- **What:** Add migration 0023 and a repository for completed spans. Store `trace_id`, `span_id`,
  nullable `parent_span_id`, name, instrumentation scope name/version, start/end/duration,
  status code, closed `error_type`, bounded `attributes_json`, safe resource JSON, and `created_at`.
  Add nullable `local_entity_type`/`local_entity_id` columns for on-device joins; mark them
  non-exportable in policy. Index time, trace, and local entity/time. Batch inserts in one small
  transaction, enforce attribute/row limits, retain 90 days with a 50,000-row cap, and expose a
  user-triggered clear operation. A retention/export failure logs a bounded diagnostic and never
  changes the underlying app operation.
- **Pattern:** Mirror the additive metrics-table shape and rollback note in
  `src/main/db/migrations/0021_worker_delegation.ts:1-52`, the registration pattern in
  `src/main/db/migrations/index.ts:50-78`, and temp-file DB tests in `src/main/db/index.test.ts:81-171`.
- **Gotcha:** SQLite lives on the user's disk. Back-compat: older binaries ignore the new table.
  Rollback may drop only `observability_spans`, losing derived local history but no turns, billing,
  transcripts, or workspace state. Do not store a raw OTLP request/chunk or a serialized
  `AgentEvent`; truncate/reject oversize attributes before persistence. Keep writes off streamed
  text/event frequency—one completed span per meaningful operation, exported in batches.
- **Validate:**
  `node scripts/vitest-electron.mjs run src/main/db/migrations/0023_observability_spans.test.ts src/main/db/repos/observability.test.ts src/main/db/index.test.ts`.

### Task 3 — Build the local provider/exporter lifecycle with future fan-out seam

- **What:** Construct a `BasicTracerProvider`/equivalent supported by the pinned SDK, a
  `BatchSpanProcessor`, and the SQLite exporter after `openDb()`. Expose narrow typed helpers rather
  than the raw tracer. Set the resource attributes from Task 1, run the retention sweep at startup,
  and implement `forceFlush`/`shutdown`. Design the exporter composition point so a future
  `SanitizingOtlpSpanExporter` can fan out the same approved span projection after enterprise
  authentication and consent, but do not add endpoint settings, account/tenant fields, queues, or
  network calls now.
- **Pattern:** Use `TelemetryService.create()`/`shutdown()` at
  `src/main/telemetry/index.ts:71-183` only as a lifecycle analogue. Wire the new service separately
  through `src/main/context.ts:54-110` and `src/main/index.ts:290-387`.
- **Gotcha:** Local instrumentation must operate when PostHog usage consent is false and must not
  initialize PostHog/Sentry or copy `posthogDistinctId`. Shutdown order is load-bearing: end active
  spans best-effort and flush the processor before `ctx.db.destroy()` at
  `src/main/index.ts:1216-1227`. A SQLite/exporter error must not reject a turn or crash shutdown.
- **Validate:**
  `node scripts/vitest-electron.mjs run src/main/observability/index.test.ts src/main/observability/sqliteSpanExporter.test.ts src/main/telemetry/index.test.ts`.

### Task 4 — Instrument the provider-neutral turn lifecycle exactly once

- **What:** Start `harness.agent.turn` only after `TurnRecorder.beginTurn` has produced the durable
  turn ID. Record provider, mode, model when known, safe origin (`manual`, `scheduled`, `meta`, or
  `unknown`), time to first non-metadata output, and counters for tool uses, file edits, questions,
  permission requests, compactions, knowledge searches/reads, and delegated workers. Add only safe
  span events: first output; normalized tool name; question count; permission tool category;
  compaction token counts/duration; knowledge operation/provider/result count/context-token count;
  and closed knowledge status/reason. End once with completed/error/interrupted/watchdog outcome,
  final usage, and integer cost micros from authoritative persistence when available. Store turn ID
  only in the local join column, never in exportable attributes.
- **Pattern:** Integrate at `src/main/harness/supervisor.ts:336-392`, event observation at
  `src/main/harness/supervisor.ts:419-507`, and the final outcome at
  `src/main/harness/supervisor.ts:803-860`. Use `model_info` and `turn_end.usage` without emitting
  their content-bearing siblings. Derive exact origin in local queries by joining the turn to
  `scheduled_tasks` and `agent_dispatches`; keep an unknown start-time value rather than guessing.
- **Gotcha:** Cover normal completion, error, interrupt, watchdog replacement, adapter stream error,
  provider start failure after the row exists, status-write failure, and app quit. Do not start at
  the current PostHog calls in `src/main/ipc/register.ts`: those cover manual IPC only and miss
  scheduler/meta producers. Never record `tool_use.input`, `tool_result.output`, `user_message`,
  attachments, file paths, knowledge query/path, session IDs, or raw error text. Observation is
  synchronous/lightweight; DB export is batched and fail-open.
- **Validate:**
  `node scripts/vitest-electron.mjs run src/main/observability/turnInstrumentation.test.ts src/main/harness/supervisor.test.ts`.

### Task 5 — Link delegated workers and selected post-turn work

- **What:** Add a linked/child `harness.worker.invoke` span around the existing broker invocation,
  using safe provider/model, `bulk_read|code_write`, completed/failed/fallback/cancelled outcome,
  latency, byte counts, reported token totals, and explicitly named estimated avoided tokens.
  Normalize free-form fallback reasons to a closed category. Preserve trace context explicitly by
  turn ID across socket callbacks. Instrument post-turn checkpoint/diff/check/knowledge operations
  only where a bounded duration/outcome is locally displayed; attach by explicit parent/link context
  because the work at `src/main/index.ts:542-685` is fire-and-forget.
- **Pattern:** Mirror the already content-free persistence in
  `src/main/db/repos/workerInvocations.ts:21-132` and lifecycle boundaries in
  `src/main/delegation/broker.ts:483-594`. Use the turn registry, not ambient async context, for work
  that may outlive the provider response.
- **Gotcha:** Worker input/source/output, stderr, paths, generated code, prompt, and raw
  `fallbackReason` never enter a span. Do not duplicate worker rows as a second billing truth; spans
  add correlation/timing, while `worker_invocations` remains authoritative for current delegation
  metrics. If post-turn instrumentation would require invasive changes before its UI exists, defer
  that named span rather than collecting unused data.
- **Validate:**
  `node scripts/vitest-electron.mjs run src/main/delegation/broker.test.ts src/main/observability/turnInstrumentation.test.ts`.

### Task 6 — Project spans and existing facts into useful local analytics

- **What:** Add pure shared DTOs and repository queries for a bounded date range (maximum 366 days)
  and optional project scope. Return: coverage/health; total turns and completed/error/interrupted
  rates; input/output/cache tokens and estimated spend from authoritative turns; p50/p95 turn
  duration and time to first output; daily trend; provider/model/mode/origin breakdowns; cache share;
  tokens per completed turn; compaction count and pre/post-token reduction; tool/question/permission
  rates; knowledge configured/used/no-result/fallback rates and context tokens; and the existing
  worker success/fallback/token/latency/estimated-avoidance measures. Add a bounded trace detail for
  one local turn containing only named operations, relative timing, status, and safe attributes.
- **Pattern:** Extend the query style in `src/main/db/repos/usage.ts:11-84`, preserving `turns` as
  billing/status truth and `worker_invocations` as worker truth. Treat OTEL spans as derived
  observability: coverage must reveal missing/incomplete spans rather than silently dropping turns.
- **Gotcha:** Define percentile behavior for 0/1/N samples and deterministic bucket boundaries in
  tests. Avoid SQLite JSON scans on an unbounded table: project frequently filtered dimensions into
  columns or bound the date/index path. Do not claim model-call latency, TTFT, permission-wait time,
  hidden/subagent cost, or tool success/duration—the current provider-neutral app events cannot
  measure those honestly. Those belong to optional provider-native enrichment later.
- **Validate:**
  `node scripts/vitest-electron.mjs run src/main/db/repos/observability.test.ts src/main/db/repos/usage.test.ts`.

### Task 7 — Expose a narrow read/clear IPC surface

- **What:** Append `observability:summary`, `observability:trace`, and
  `observability:clearLocalData` commands with DTOs from Task 6. Validate finite ordered dates,
  maximum range, optional project ID length/existence, and a bounded local trace/turn ID. The clear
  command deletes only derived observability rows and returns the deleted count; it never deletes
  turns, events, billing, worker evidence, or remote telemetry consent.
- **Pattern:** Mirror `usage:monthly` at `src/shared/ipc.ts:278-282` and
  `src/main/ipc/register.ts:2439-2455`; the generic preload/renderer funnels already carry appended
  commands. Test encoded typed errors like `src/main/ipc/register.telemetry.test.ts:47-84`.
- **Gotcha:** This touches the heightened-scrutiny IPC/DB boundary. The renderer cannot supply SQL,
  span/event names, attribute keys, grouping fields, exporter endpoints, retention limits, or raw
  filters. Trace detail must be reconstructed from allowlisted stored fields and returned as a typed
  DTO, never raw `attributes_json`.
- **Validate:**
  `node scripts/vitest-electron.mjs run src/main/ipc/register.observability.test.ts src/preload/index.test.ts src/renderer/ipc/index.test.ts`.

### Task 8 — Turn the existing Usage panel into a local Analytics experience

- **What:** Keep the existing month navigation and billing/delegation sections, then add a local
  Analytics tab/section with overview cards, reliability and latency distributions, a daily trend,
  provider/model/mode/origin breakdowns, efficiency/compaction, interaction, knowledge, delegation,
  instrumentation coverage, and a content-free per-turn waterfall. Make labels distinguish facts
  from estimates. Add a clear-local-analytics action with explicit confirmation and immediate empty
  state. Cover loading, partial coverage, no data, error, populated, and cleared states.
- **Pattern:** Extend `src/renderer/features/usage/UsagePanel.tsx:38-238` and its existing `Metric` /
  delegation styles rather than adding a new navigation surface or visualization dependency. Fetch
  only through `@renderer/ipc`; use semantic HTML/SVG and the design tokens already in the panel.
- **Gotcha:** No raw trace explorer in the MVP. Never render repository/workspace names, paths,
  prompts, responses, tool arguments/results, commands, raw errors, or account identities from
  observability storage. A local trace may use an ephemeral display label such as “Turn 12” derived
  from authoritative local data, but that label is not exportable. Charts need textual summaries
  and cannot depend on color alone.
- **Validate:**
  `node scripts/vitest-electron.mjs run src/renderer/features/usage/UsagePanel.test.tsx src/renderer/app/AppLayout.test.tsx`.

### Task 9 — Document privacy, coverage, rollback, and the enterprise export boundary

- **What:** Update subsystem agreements and `docs/privacy.md` with: local observability is on-device
  and separate from PostHog/Sentry; exact included/excluded fields; retention/cap and clear control;
  instrumentation health/coverage semantics; fail-open behavior; migration rollback; and future
  portal export requirements. Record that enterprise export must add authentication/tenant routing,
  a distinct admin/user policy and consent decision, a second redaction pass, bounded durable queue,
  delivery health, and an official OTLP exporter. It must not silently turn on because local data
  exists or because current anonymous usage analytics is enabled.
- **Pattern:** Keep the explicit prohibition language in `src/main/telemetry/AGENTS.md:3-15` and
  `docs/privacy.md`; put implementation invariants in the nearest `AGENTS.md` files per the root
  working agreement.
- **Gotcha:** Make the future seam real but not speculative code: no portal URL, tenant/account
  schema, credentials, forwarder, user-scoped settings, or Claude settings mutation in this release.
  Note that provider-native Claude OTEL is a later optional enrichment with version/managed-settings
  coverage reporting and stricter filtering; Codex/Cursor local analytics must remain useful without
  it.
- **Validate:** `bash ci/harness-gates.sh format lint typecheck`.

## Execution Strategy

*How `/harness-implement` should build this. `/harness-implement` reads this verbatim.*

- **Task shape:** Cross-cutting, high-risk feature spanning new observability infrastructure, a DB
  migration, the provider/process lifecycle, IPC/preload boundary, and renderer analytics.
- **Pattern:** prompt-chaining + evaluator-optimizer, with bounded parallelization after the catalog
  and schema are frozen.
- **Agents:** coder (Tasks 1-3: catalog/storage/provider) · coder (Tasks 4-5: turn/worker lifecycle) ·
  coder or frontend-designer (Tasks 6-8: queries/IPC/UI) · test-author (independent privacy,
  lifecycle, migration, IPC, and UI tests) · code-review (named privacy + IPC/DB/process review) ·
  verifier.
- **Orchestration:** Prefer a team if `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` is enabled, else
  sequential prompt-chaining with parallel subagents only after Tasks 1-3 establish the contracts.
- **Parallel decomposition + file-ownership:** Tasks 1-3 are sequential and owned by the
  observability/storage coder. After Task 3, the lifecycle coder exclusively owns
  `src/main/harness/supervisor*`, `src/main/delegation/broker*`, and turn instrumentation; the
  analytics coder owns `src/main/db/repos/observability*`, shared DTO/IPC, and register tests; the
  frontend owner exclusively owns `src/renderer/features/usage/*`. `src/main/index.ts`,
  `src/main/context.ts`, `src/shared/ipc.ts`, `package*`, schema/migration files, and subsystem
  `AGENTS.md` are single-owner integration files and must not be edited concurrently. The test-author
  adds new focused tests after each owner lands production changes and coordinates before modifying
  an existing test file.
- **Rationale:** The signal/privacy/storage contract is foundational and must land first; turn,
  query, and UI work then has separable ownership, while mandatory independent review/verifier
  coverage is warranted for the DB, process-lifecycle, and IPC boundaries.

## Execution Bounds

- **Work budget:** 30 minutes / 40 tool calls per implementation session; split this plan into
  successive `/harness-implement` runs if a clean task boundary is reached before completion.
- **Progress watchdog:** stop after 10 minutes without a verified finding or passing focused test.
- **Blocked-stop condition:** stop after two failed attempts at the same required dependency and
  record the blocker instead of waiting indefinitely.

## Validation Gate

Run focused validation after every task, then from the repo root:

```sh
bash ci/harness-gates.sh format lint typecheck
bash ci/harness-gates.sh
```

Run `/verify` with an explicit demonstration: create one successful and one failed/interrupted mock
turn with PostHog consent disabled, reopen Usage → Analytics, show both in aggregates and the safe
waterfall, clear local analytics, and show that chat/billing history remains intact.

Heightened-scrutiny review must explicitly name:

- **Telemetry privacy:** positive allowlists exclude all content, commands, paths, raw errors,
  identities, and stable local IDs from exportable data.
- **Process lifecycle:** every turn/worker span ends once across success, failure, interrupt,
  watchdog, startup failure, and quit; instrumentation never changes authorization or execution.
- **Database/migration:** bounded batched writes, indexed queries, retention/cap, additive migration,
  and documented derived-data rollback.
- **IPC/preload:** fixed read/clear capabilities only, validated bounded inputs, typed outputs, no raw
  SQL/filter/attribute/exporter authority, renderer hardening unchanged.

## Acceptance Criteria

- [ ] Harness creates real OTEL spans through the official manual API/trace SDK for every provider,
      scheduled turn, and meta turn that crosses `HarnessSupervisor`; PostHog instrumentation is not
      the canonical source.
- [ ] The first-release catalog includes provider-neutral turn spans and linked worker spans, with
      only low-cardinality content-free resource/attribute/event fields.
- [ ] No prompt, response, chat, attachment, file/repository/workspace path or name, remote, branch,
      command, environment value, tool input/result, knowledge query/path, raw error/stack, token,
      credential, account identity, provider session/request ID, or stable local entity ID appears
      in exportable resource/attribute/event data.
- [ ] Local span persistence works with usage analytics and crash reporting both disabled and makes
      no network request or telemetry-client initialization.
- [ ] A turn span ends exactly once on completion, error, interrupt, watchdog, stream failure,
      post-row startup failure, and application quit; a failed span export never fails the turn.
- [ ] SQLite writes are batched and bounded; retention is 90 days and at most 50,000 rows; users can
      clear only derived observability data without losing turns, chat, billing, or worker evidence.
- [ ] Migration 0023 is additive/idempotent, schema/index behavior has a real temp-DB test, and the
      plan's back-compat/rollback note is reflected in source documentation.
- [ ] Local Analytics shows coverage, outcomes, p50/p95 turn latency and first-output time, usage and
      cache efficiency, compaction, interaction, knowledge, delegation, trends, breakdowns, and a
      bounded content-free waterfall; facts and estimates are visibly distinguished.
- [ ] Aggregates use existing `turns`/billing and `worker_invocations` as authoritative truth and
      expose missing span coverage instead of silently excluding it.
- [ ] IPC accepts only fixed bounded summary/detail/clear requests, rejects malformed/range-abusive
      inputs through the typed error boundary, and never exposes raw stored JSON.
- [ ] Resource and attribute names are centralized and pinned to documented OTEL semantic-convention
      versions; unsupported/unstable concepts use the `harness.*` namespace.
- [ ] There is no OTLP endpoint, network exporter, enterprise tenant/account model, Claude settings
      mutation, raw receiver, or automatic Node instrumentation in this release; the future composite
      exporter seam and separate enterprise policy/consent requirement are documented and tested at
      the interface boundary.
- [ ] Focused privacy, lifecycle, exporter, repository, migration, IPC, and UI tests pass, and all
      Validation Gate blocking gates pass (run `/verify`).
