import type {
  LocalAnalyticsAssociation,
  LocalAnalyticsComparisonRow,
  LocalAnalyticsDashboard,
  LocalAnalyticsDashboardQuery,
  LocalAnalyticsMetricDefinition,
  LocalAnalyticsMetricId,
  LocalAnalyticsMetricValue,
  LocalAnalyticsPanelData,
  LocalAnalyticsPanelQuery,
  LocalAnalyticsScope,
  LocalAnalyticsTraceDetailV2,
  LocalAnalyticsTraceRow,
  LocalAnalyticsTrendPoint,
  ScopedAnalyticsTraceQuery,
} from '@shared/observability';
import { LOCAL_ANALYTICS_SCHEMA_VERSION } from '@shared/observability';
import type { HarnessId, ReasoningEffort, Usage } from '@shared/harness';
import type { UsageCoachListQuery } from '@shared/usageCoach';
import {
  LOCAL_ANALYTICS_METRIC_CATALOG,
  SPAN_NAMES,
} from '../../observability/catalog';
import type { AppDatabase } from '../index';
import { ObservabilityRepo } from './observability';

const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const MAX_COMPARISON_ROWS = 10;
const MAX_TRACE_ROWS = 20;
const MIN_ASSOCIATION_SAMPLE = 3;
const MAX_COACH_TURNS = 2_000;
const TOOL_CATEGORIES = [
  'read',
  'write',
  'edit',
  'search',
  'shell',
  'web',
  'mcp',
  'agent',
  'skill',
  'todo',
  'other',
] as const;

type JsonObject = Record<string, unknown>;

export interface ObservabilityAnalyticsHealthSnapshot {
  exportAttempts: number;
  exportSuccesses: number;
  exportFailures: number;
  rejectedSpans: number;
  truncatedSpans: number;
  prunedSpans: number;
  retentionPressurePercentage: number | null;
  lastSuccessfulExportAt: number | null;
  droppedSpans: number;
}

export interface ObservabilityAnalyticsRepoOptions {
  /** Process-lifetime counters are injected; this repository never reads exporter errors. */
  healthSnapshot?: () => ObservabilityAnalyticsHealthSnapshot;
}

interface TurnFact {
  turnId: string;
  turnIndex: number;
  status: 'completed' | 'error' | 'interrupted';
  mode: string | null;
  harness: string | null;
  model: string | null;
  startedAt: number;
  endedAt: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteInputTokens: number | null;
  costMicros: number | null;
  contextId: string | null;
}

interface SpanFact {
  traceId: string;
  turnId: string | null;
  startTime: number;
  durationMs: number;
  attributes: JsonObject;
  events: SafeEvent[];
  eventsValid: boolean;
}

interface SafeEvent {
  name: string;
  timeMs: number;
  attributes: JsonObject;
}

interface Snapshot {
  turns: TurnFact[];
  spans: SpanFact[];
  spanByTurn: Map<string, SpanFact>;
  scheduledTurnIds: Set<string>;
  metaTurnIds: Set<string>;
  workers: Awaited<ReturnType<ObservabilityAnalyticsRepo['loadWorkers']>>;
  tasks: Awaited<ReturnType<ObservabilityAnalyticsRepo['loadTasks']>>;
  runs: Awaited<ReturnType<ObservabilityAnalyticsRepo['loadRuns']>>;
  dispatches: Awaited<ReturnType<ObservabilityAnalyticsRepo['loadDispatches']>>;
  lifecycleEvents: Awaited<
    ReturnType<ObservabilityAnalyticsRepo['loadLifecycleEvents']>
  >;
  postTurnSpans: Awaited<
    ReturnType<ObservabilityAnalyticsRepo['loadPostTurnSpans']>
  >;
}

export interface UsageCoachTurnEvidence {
  harness: HarnessId | null;
  model: string | null;
  resolvedModel: string | null;
  mode: string | null;
  effort?: ReasoningEffort | null;
  origin: LocalAnalyticsTraceRow['origin'];
  outcome: 'completed' | 'error' | 'interrupted' | 'watchdog';
  usage: Usage | null;
  hasPersistedPrice: boolean;
  contextTokens: number | null;
  toolCounts: { read: number; search: number; edit: number } | null;
  knowledgeConfigured: boolean | null;
  knowledgeUsed: boolean | null;
  compactionCount: number | null;
  skillsAvailable: number | null;
  skillsAccessed: number | null;
}

export interface UsageCoachEvidenceProjection {
  scope: LocalAnalyticsScope;
  range: { startAt: number; endAt: number };
  turns: UsageCoachTurnEvidence[];
  totalEligibleTurns: number;
  workerCalls: number;
  capped: boolean;
}

function safeObject(json: string): JsonObject {
  try {
    const parsed: unknown = JSON.parse(json);
    return parsed !== null &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : {};
  } catch {
    return {};
  }
}

function safeEvents(json: string): { events: SafeEvent[]; valid: boolean } {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return { events: [], valid: false };
    return {
      valid: true,
      events: parsed.slice(0, 32).flatMap((entry) => {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
          return [];
        const candidate = entry as JsonObject;
        if (
          typeof candidate['name'] !== 'string' ||
          typeof candidate['timeMs'] !== 'number' ||
          !Number.isFinite(candidate['timeMs'])
        )
          return [];
        const attributes = candidate['attributes'];
        return [
          {
            name: candidate['name'],
            timeMs: candidate['timeMs'],
            attributes:
              attributes !== null &&
              typeof attributes === 'object' &&
              !Array.isArray(attributes)
                ? (attributes as JsonObject)
                : {},
          },
        ];
      }),
    };
  } catch {
    return { events: [], valid: false };
  }
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function safeString(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 128 ? value : null;
}

function countBy<T>(
  values: readonly T[],
  keyFor: (value: T) => string,
): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = keyFor(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()];
}

function percentile(
  values: readonly number[],
  quantile: number,
): number | null {
  if (values.length === 0) return null;
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.max(0, Math.ceil(ordered.length * quantile) - 1)]!;
}

function percentage(observed: number, eligible: number): number {
  return eligible === 0
    ? 0
    : Math.min(100, Math.round((observed / eligible) * 10_000) / 100);
}

function coverage(
  eligible: number,
  observed: number,
  note?: string,
): LocalAnalyticsMetricValue['coverage'] {
  const boundedObserved = Math.min(
    Math.max(0, observed),
    Math.max(0, eligible),
  );
  return {
    eligible,
    observed: boundedObserved,
    percentage: percentage(boundedObserved, eligible),
    status:
      eligible === 0
        ? 'unavailable'
        : boundedObserved >= eligible
          ? 'complete'
          : 'partial',
    ...(note === undefined ? {} : { note }),
  };
}

function unavailableCoverage(
  note?: string,
): LocalAnalyticsMetricValue['coverage'] {
  return coverage(0, 0, note);
}

function validateRange(query: LocalAnalyticsDashboardQuery): void {
  if (
    !Number.isSafeInteger(query.startAt) ||
    !Number.isSafeInteger(query.endAt) ||
    query.startAt < 0 ||
    query.startAt >= query.endAt ||
    query.endAt - query.startAt > MAX_RANGE_MS
  )
    throw new RangeError('analytics range must be between 1 ms and 366 days');
}

function metric(
  id: LocalAnalyticsMetricId,
  value: number | null,
  metricCoverage: LocalAnalyticsMetricValue['coverage'],
  evidence = LOCAL_ANALYTICS_METRIC_CATALOG[id].evidence,
): LocalAnalyticsMetricValue {
  return {
    metricId: id,
    evidence,
    value,
    unit: LOCAL_ANALYTICS_METRIC_CATALOG[id].unit,
    coverage: metricCoverage,
  };
}

function metricCatalog(): LocalAnalyticsMetricDefinition[] {
  return (
    Object.entries(LOCAL_ANALYTICS_METRIC_CATALOG) as Array<
      [
        LocalAnalyticsMetricId,
        (typeof LOCAL_ANALYTICS_METRIC_CATALOG)[LocalAnalyticsMetricId],
      ]
    >
  ).map(([id, definition]) => ({ id, ...definition }));
}

function periodComparisons(
  current: LocalAnalyticsMetricValue[],
  previous: LocalAnalyticsMetricValue[],
) {
  const previousById = new Map(
    previous.map((value) => [value.metricId, value]),
  );
  return current.map((value) => {
    const prior = previousById.get(value.metricId)?.value ?? null;
    return {
      metricId: value.metricId,
      current: value.value,
      previous: prior,
      delta:
        value.value === null || prior === null ? null : value.value - prior,
      unit: value.unit,
    };
  });
}

function panelOwnsMetric(
  panel: LocalAnalyticsPanelQuery['panel'],
  id: string,
): boolean {
  if (panel === 'cost_tokens')
    return (
      id.startsWith('tokens.') ||
      id.startsWith('cost.') ||
      id === 'coverage.priced_turns'
    );
  if (panel === 'speed_reliability')
    return (
      id.startsWith('turns.') ||
      id.startsWith('errors.') ||
      id.startsWith('latency.') ||
      id.startsWith('post_turn.')
    );
  if (panel === 'interactions_context')
    return id.startsWith('interaction.') || id.startsWith('context.');
  if (panel === 'knowledge_delegation')
    return id.startsWith('knowledge.') || id.startsWith('workers.');
  if (panel === 'automation_agents')
    return (
      id.startsWith('scheduled.') ||
      id.startsWith('agents.') ||
      id.startsWith('skills.')
    );
  if (panel === 'data_trust')
    return (
      id.startsWith('coverage.') ||
      id.startsWith('health.') ||
      id.startsWith('provider.')
    );
  return false;
}

/** Evidence-aware, scope-exact projections over authoritative local facts. */
export class ObservabilityAnalyticsRepo {
  private readonly legacy: ObservabilityRepo;

  constructor(
    private readonly db: AppDatabase,
    private readonly options: ObservabilityAnalyticsRepoOptions = {},
  ) {
    this.legacy = new ObservabilityRepo(db);
  }

  /**
   * Private-main projection for deterministic coaching. It deliberately exposes
   * closed numeric facts rather than renderer dashboard rows or event content.
   */
  async usageCoachEvidence(
    query: UsageCoachListQuery,
  ): Promise<UsageCoachEvidenceProjection> {
    validateRange({ ...query, comparison: 'none' });
    const snapshot = await this.loadSnapshot(
      query.scope,
      query.startAt,
      query.endAt,
    );
    const selectedTurns = snapshot.turns.slice(-MAX_COACH_TURNS);
    return {
      scope: query.scope,
      range: { startAt: query.startAt, endAt: query.endAt },
      totalEligibleTurns: snapshot.turns.length,
      capped: snapshot.turns.length > selectedTurns.length,
      workerCalls: snapshot.workers.length,
      turns: selectedTurns.map((turn) => {
        const span = snapshot.spanByTurn.get(turn.turnId);
        const attributes = span?.attributes;
        const outcome = safeString(attributes?.['harness.turn.outcome']);
        const knowledgeStatus = span?.events
          .filter((event) => event.name === 'harness.knowledge.status')
          .at(-1)?.attributes['harness.knowledge.status'];
        const exactToolCounts = span ? this.coachToolCounts(span) : null;
        const latestInput = finiteNumber(
          attributes?.['harness.context.latest_input_tokens'],
        );
        const latestOutput = finiteNumber(
          attributes?.['harness.context.latest_output_tokens'],
        );
        const inputTokens = turn.inputTokens;
        const outputTokens = turn.outputTokens;
        const usage =
          inputTokens === null && outputTokens === null
            ? null
            : {
                ...(inputTokens === null ? {} : { inputTokens }),
                ...(outputTokens === null ? {} : { outputTokens }),
                ...(turn.cachedInputTokens === null
                  ? {}
                  : { cachedInputTokens: turn.cachedInputTokens }),
                ...(turn.cacheWriteInputTokens === null
                  ? {}
                  : { cacheWriteInputTokens: turn.cacheWriteInputTokens }),
              };
        return {
          harness: this.coachHarness(turn.harness),
          model: turn.model,
          resolvedModel:
            safeString(attributes?.['gen_ai.response.model']) ?? turn.model,
          mode: turn.mode,
          effort: this.coachEffort(
            safeString(attributes?.['harness.agent.effort']),
          ),
          origin: this.originForTurn(snapshot, turn, attributes),
          outcome:
            outcome === 'watchdog'
              ? 'watchdog'
              : turn.status === 'completed'
                ? 'completed'
                : turn.status,
          usage,
          hasPersistedPrice: turn.costMicros !== null,
          contextTokens:
            latestInput === null && latestOutput === null
              ? null
              : (latestInput ?? 0) + (latestOutput ?? 0),
          toolCounts: exactToolCounts,
          knowledgeConfigured:
            typeof knowledgeStatus !== 'string'
              ? null
              : knowledgeStatus !== 'not_configured',
          knowledgeUsed:
            typeof knowledgeStatus !== 'string'
              ? null
              : knowledgeStatus === 'searched' || knowledgeStatus === 'read',
          compactionCount: finiteNumber(
            attributes?.['harness.count.compactions'],
          ),
          skillsAvailable: finiteNumber(
            attributes?.['harness.count.skills_available'],
          ),
          skillsAccessed: finiteNumber(
            attributes?.['harness.count.skills_accessed'],
          ),
        } satisfies UsageCoachTurnEvidence;
      }),
    };
  }

  private coachHarness(value: string | null): HarnessId | null {
    return value === 'claude_code' || value === 'codex' || value === 'cursor'
      ? value
      : null;
  }

  private coachEffort(value: string | null): ReasoningEffort | null {
    return value === 'low' ||
      value === 'medium' ||
      value === 'high' ||
      value === 'xhigh' ||
      value === 'max'
      ? value
      : null;
  }

  private coachToolCounts(
    span: SpanFact,
  ): UsageCoachTurnEvidence['toolCounts'] {
    const summary = span.events.find(
      (event) => event.name === 'harness.agent.tool_summary',
    );
    const read =
      finiteNumber(span.attributes['harness.tool.count.read']) ??
      finiteNumber(summary?.attributes['harness.tool.count.read']);
    const search =
      finiteNumber(span.attributes['harness.tool.count.search']) ??
      finiteNumber(summary?.attributes['harness.tool.count.search']);
    const edit =
      finiteNumber(span.attributes['harness.tool.count.edit']) ??
      finiteNumber(summary?.attributes['harness.tool.count.edit']);
    return read === null && search === null && edit === null
      ? null
      : { read: read ?? 0, search: search ?? 0, edit: edit ?? 0 };
  }

  async dashboard(
    query: LocalAnalyticsDashboardQuery,
  ): Promise<LocalAnalyticsDashboard> {
    validateRange(query);
    const snapshot = await this.loadSnapshot(
      query.scope,
      query.startAt,
      query.endAt,
    );
    const previousRange =
      query.comparison === 'previous_period'
        ? {
            startAt: Math.max(0, query.startAt - (query.endAt - query.startAt)),
            endAt: query.startAt,
          }
        : null;
    const metrics = this.projectMetrics(snapshot);
    const previousMetrics =
      previousRange === null
        ? null
        : this.projectMetrics(
            await this.loadSnapshot(
              query.scope,
              previousRange.startAt,
              previousRange.endAt,
            ),
          );
    return {
      schemaVersion: LOCAL_ANALYTICS_SCHEMA_VERSION,
      scope: query.scope,
      range: { startAt: query.startAt, endAt: query.endAt },
      previousRange,
      metrics,
      catalog: metricCatalog(),
      ...(previousMetrics === null
        ? {}
        : { periodComparisons: periodComparisons(metrics, previousMetrics) }),
    };
  }

  async panel(
    query: LocalAnalyticsPanelQuery,
  ): Promise<LocalAnalyticsPanelData> {
    validateRange(query);
    const snapshot = await this.loadSnapshot(
      query.scope,
      query.startAt,
      query.endAt,
    );
    const allMetrics = this.projectMetrics(snapshot);
    const comparisons =
      query.dimension === undefined
        ? this.familyComparisons(snapshot, query.panel, query.limit)
        : this.dimensionComparisons(snapshot, query.dimension, query.limit);
    const previousRange =
      query.comparison === 'previous_period'
        ? {
            startAt: Math.max(0, query.startAt - (query.endAt - query.startAt)),
            endAt: query.startAt,
          }
        : null;
    const previousMetrics =
      previousRange === null
        ? null
        : this.projectMetrics(
            await this.loadSnapshot(
              query.scope,
              previousRange.startAt,
              previousRange.endAt,
            ),
          );
    return {
      schemaVersion: LOCAL_ANALYTICS_SCHEMA_VERSION,
      scope: query.scope,
      range: { startAt: query.startAt, endAt: query.endAt },
      panel: query.panel,
      metrics:
        query.panel === 'traces'
          ? []
          : allMetrics.filter((value) =>
              panelOwnsMetric(query.panel, value.metricId),
            ),
      trends: this.trends(snapshot, query.startAt, query.endAt),
      comparisons,
      associations: this.associations(snapshot),
      traces: this.traceRows(snapshot),
      ...(previousMetrics === null
        ? {}
        : {
            periodComparisons: periodComparisons(
              allMetrics.filter((value) =>
                panelOwnsMetric(query.panel, value.metricId),
              ),
              previousMetrics,
            ),
          }),
    };
  }

  async traceDetail(
    query: ScopedAnalyticsTraceQuery,
  ): Promise<LocalAnalyticsTraceDetailV2 | null> {
    if (!/^[0-9a-f]{32}$/i.test(query.traceId)) return null;
    let owned = this.db
      .selectFrom('observability_spans')
      .innerJoin('turns', 'turns.id', 'observability_spans.local_entity_id')
      .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
      .select([
        'observability_spans.attributes_json as attributesJson',
        'turns.id as turnId',
        'turns.context_id as contextId',
      ])
      .where('observability_spans.trace_id', '=', query.traceId)
      .where('observability_spans.name', '=', SPAN_NAMES.turn)
      .where('observability_spans.local_entity_type', '=', 'turn');
    if (query.scope.kind === 'project')
      owned = owned.where('workspaces.project_id', '=', query.scope.projectId);
    if (query.scope.kind === 'workspace')
      owned = owned.where('turns.workspace_id', '=', query.scope.workspaceId);
    const owner = await owned.executeTakeFirst();
    if (owner === undefined) return null;
    const detail = await this.legacy.traceDetail(query.traceId);
    if (detail === null) return null;
    const attributes = safeObject(owner.attributesJson);
    const origin = await this.resolveOrigin(
      owner.turnId,
      owner.contextId,
      attributes,
    );
    return {
      ...detail,
      scope: query.scope,
      requestedModel: safeString(attributes['gen_ai.request.model']),
      resolvedModel: safeString(attributes['gen_ai.response.model']),
      origin,
      firstVisibleOutputMs: finiteNumber(
        attributes['harness.time_to_first_output_ms'],
      ),
    };
  }

  private async loadSnapshot(
    scope: LocalAnalyticsScope,
    startAt: number,
    endAt: number,
  ): Promise<Snapshot> {
    let turnQuery = this.db
      .selectFrom('turns')
      .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
      .select([
        'turns.id as turnId',
        'turns.idx as turnIndex',
        'turns.status',
        'turns.mode',
        'turns.harness',
        'turns.model',
        'turns.started_at as startedAt',
        'turns.ended_at as endedAt',
        'turns.input_tokens as inputTokens',
        'turns.output_tokens as outputTokens',
        'turns.cached_input_tokens as cachedInputTokens',
        'turns.cache_write_input_tokens as cacheWriteInputTokens',
        'turns.cost_micros as costMicros',
        'turns.context_id as contextId',
      ])
      .where('turns.started_at', '>=', startAt)
      .where('turns.started_at', '<', endAt)
      .where('turns.reverted_at', 'is', null)
      .where('turns.status', '!=', 'streaming');
    if (scope.kind === 'project')
      turnQuery = turnQuery.where(
        'workspaces.project_id',
        '=',
        scope.projectId,
      );
    if (scope.kind === 'workspace')
      turnQuery = turnQuery.where('turns.workspace_id', '=', scope.workspaceId);
    const turns = (await turnQuery
      .orderBy('turns.started_at', 'asc')
      .execute()) as TurnFact[];

    let spanQuery = this.db
      .selectFrom('observability_spans')
      .innerJoin('turns', 'turns.id', 'observability_spans.local_entity_id')
      .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
      .select([
        'observability_spans.trace_id as traceId',
        'observability_spans.local_entity_id as turnId',
        'observability_spans.start_time as startTime',
        'observability_spans.duration_ms as durationMs',
        'observability_spans.attributes_json as attributesJson',
        'observability_spans.events_json as eventsJson',
      ])
      .where('observability_spans.local_entity_type', '=', 'turn')
      .where('observability_spans.name', '=', SPAN_NAMES.turn)
      .where('turns.started_at', '>=', startAt)
      .where('turns.started_at', '<', endAt)
      .where('turns.reverted_at', 'is', null)
      .where('turns.status', '!=', 'streaming');
    if (scope.kind === 'project')
      spanQuery = spanQuery.where(
        'workspaces.project_id',
        '=',
        scope.projectId,
      );
    if (scope.kind === 'workspace')
      spanQuery = spanQuery.where('turns.workspace_id', '=', scope.workspaceId);
    const spanRows = await spanQuery
      .orderBy('observability_spans.start_time', 'desc')
      .execute();
    const spans = spanRows.map((row): SpanFact => {
      const parsed = safeEvents(row.eventsJson);
      return {
        traceId: row.traceId,
        turnId: row.turnId,
        startTime: row.startTime,
        durationMs: row.durationMs,
        attributes: safeObject(row.attributesJson),
        events: parsed.events,
        eventsValid: parsed.valid,
      };
    });
    const spanByTurn = new Map<string, SpanFact>();
    for (const span of spans)
      if (span.turnId !== null && !spanByTurn.has(span.turnId))
        spanByTurn.set(span.turnId, span);

    const [workers, tasks, runs, dispatches, lifecycleEvents, postTurnSpans] =
      await Promise.all([
        this.loadWorkers(scope, startAt, endAt),
        this.loadTasks(scope, startAt, endAt),
        this.loadRuns(scope, startAt, endAt),
        this.loadDispatches(scope, startAt, endAt),
        this.loadLifecycleEvents(scope, startAt, endAt),
        this.loadPostTurnSpans(scope, startAt, endAt),
      ]);
    const scheduledTurnIds = new Set(
      tasks.flatMap((row) => (row.turnId === null ? [] : [row.turnId])),
    );
    const metaTurnIds = new Set([
      ...dispatches.flatMap((row) => (row.turnId === null ? [] : [row.turnId])),
      ...tasks.flatMap((row) =>
        row.turnId === null || row.metaRunId === null ? [] : [row.turnId],
      ),
    ]);
    return {
      turns,
      spans,
      spanByTurn,
      scheduledTurnIds,
      metaTurnIds,
      workers,
      tasks,
      runs,
      dispatches,
      lifecycleEvents,
      postTurnSpans,
    };
  }

  private async loadWorkers(
    scope: LocalAnalyticsScope,
    startAt: number,
    endAt: number,
  ) {
    let query = this.db
      .selectFrom('worker_invocations')
      .select([
        'status',
        'operation',
        'provider',
        'model',
        'input_bytes as inputBytes',
        'output_bytes as outputBytes',
        'worker_total_tokens as workerTotalTokens',
        'worker_usage_reported as usageReported',
        'estimated_avoided_tokens as estimatedAvoidedTokens',
        'latency_ms as latencyMs',
        'fallback_reason as fallbackReason',
      ])
      .where('created_at', '>=', startAt)
      .where('created_at', '<', endAt);
    if (scope.kind === 'project')
      query = query.where('project_id', '=', scope.projectId);
    if (scope.kind === 'workspace')
      query = query.where('workspace_id', '=', scope.workspaceId);
    return query.execute();
  }

  private async loadTasks(
    scope: LocalAnalyticsScope,
    startAt: number,
    endAt: number,
  ) {
    let query = this.db
      .selectFrom('scheduled_tasks')
      .innerJoin('workspaces', 'workspaces.id', 'scheduled_tasks.workspace_id')
      .leftJoin('turns', 'turns.id', 'scheduled_tasks.turn_id')
      .select([
        'scheduled_tasks.state',
        'scheduled_tasks.origin',
        'scheduled_tasks.turn_id as turnId',
        'scheduled_tasks.meta_run_id as metaRunId',
        'scheduled_tasks.scheduled_at as scheduledAt',
        'scheduled_tasks.updated_at as updatedAt',
        'turns.started_at as turnStartedAt',
      ])
      .where('scheduled_tasks.updated_at', '>=', startAt)
      .where('scheduled_tasks.updated_at', '<', endAt);
    if (scope.kind === 'project')
      query = query.where('workspaces.project_id', '=', scope.projectId);
    if (scope.kind === 'workspace')
      query = query.where(
        'scheduled_tasks.workspace_id',
        '=',
        scope.workspaceId,
      );
    return query.execute();
  }

  private async loadRuns(
    scope: LocalAnalyticsScope,
    startAt: number,
    endAt: number,
  ) {
    let query = this.db
      .selectFrom('agent_runs')
      .select([
        'id',
        'status',
        'source_workspace_id as workspaceId',
        'created_at as createdAt',
        'started_at as startedAt',
        'ended_at as endedAt',
        'coordinator_skill_usage_json as skillUsageJson',
      ])
      .where('created_at', '>=', startAt)
      .where('created_at', '<', endAt);
    if (scope.kind === 'project')
      query = query.where('project_id', '=', scope.projectId);
    if (scope.kind === 'workspace')
      query = query.where('source_workspace_id', '=', scope.workspaceId);
    return query.execute();
  }

  private async loadDispatches(
    scope: LocalAnalyticsScope,
    startAt: number,
    endAt: number,
  ) {
    let query = this.db
      .selectFrom('agent_dispatches')
      .innerJoin('agent_runs', 'agent_runs.id', 'agent_dispatches.run_id')
      .select([
        'agent_dispatches.id',
        'agent_dispatches.run_id as runId',
        'agent_dispatches.turn_id as turnId',
        'agent_dispatches.status',
        'agent_dispatches.purpose',
        'agent_dispatches.parent_dispatch_id as parentDispatchId',
        'agent_dispatches.started_at as startedAt',
        'agent_dispatches.ended_at as endedAt',
        'agent_dispatches.skill_usage_json as skillUsageJson',
      ])
      .where('agent_dispatches.created_at', '>=', startAt)
      .where('agent_dispatches.created_at', '<', endAt);
    if (scope.kind === 'project')
      query = query.where('agent_runs.project_id', '=', scope.projectId);
    if (scope.kind === 'workspace')
      query = query.where(
        'agent_runs.source_workspace_id',
        '=',
        scope.workspaceId,
      );
    return query.execute();
  }

  private async loadLifecycleEvents(
    scope: LocalAnalyticsScope,
    startAt: number,
    endAt: number,
  ) {
    let query = this.db
      .selectFrom('events')
      .innerJoin('turns', 'turns.id', 'events.turn_id')
      .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
      .select(['events.kind', 'events.payload_json as payloadJson'])
      .where('events.ts', '>=', startAt)
      .where('events.ts', '<', endAt)
      .where('turns.reverted_at', 'is', null)
      .where('turns.status', '!=', 'streaming')
      .where('events.kind', 'in', [
        'knowledge_extraction',
        'meta_skill_access',
      ]);
    if (scope.kind === 'project')
      query = query.where('workspaces.project_id', '=', scope.projectId);
    if (scope.kind === 'workspace')
      query = query.where('turns.workspace_id', '=', scope.workspaceId);
    return query.execute();
  }

  private async loadPostTurnSpans(
    scope: LocalAnalyticsScope,
    startAt: number,
    endAt: number,
  ) {
    let query = this.db
      .selectFrom('observability_spans')
      .innerJoin('turns', 'turns.id', 'observability_spans.local_entity_id')
      .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
      .select([
        'observability_spans.name',
        'observability_spans.duration_ms as durationMs',
        'observability_spans.attributes_json as attributesJson',
      ])
      // Operation spans use the owning turn as their local correlation entity.
      .where('observability_spans.local_entity_type', '=', 'turn')
      .where('observability_spans.name', 'in', [
        SPAN_NAMES.checkpoint,
        SPAN_NAMES.diff,
        SPAN_NAMES.checks,
        SPAN_NAMES.knowledge,
      ])
      .where('turns.started_at', '>=', startAt)
      .where('turns.started_at', '<', endAt)
      .where('turns.reverted_at', 'is', null)
      .where('turns.status', '!=', 'streaming');
    if (scope.kind === 'project')
      query = query.where('workspaces.project_id', '=', scope.projectId);
    if (scope.kind === 'workspace')
      query = query.where('turns.workspace_id', '=', scope.workspaceId);
    return query.execute();
  }

  private projectMetrics(snapshot: Snapshot): LocalAnalyticsMetricValue[] {
    const turns = snapshot.turns;
    const turnCoverage = coverage(turns.length, turns.length);
    const completed = turns.filter((turn) => turn.status === 'completed');
    const usageObserved = turns.filter(
      (turn) => turn.inputTokens !== null || turn.outputTokens !== null,
    );
    const inputObserved = turns.filter((turn) => turn.inputTokens !== null);
    const outputObserved = turns.filter((turn) => turn.outputTokens !== null);
    const cacheReadObserved = turns.filter(
      (turn) => turn.cachedInputTokens !== null,
    );
    const cacheWriteObserved = turns.filter(
      (turn) => turn.cacheWriteInputTokens !== null,
    );
    const priced = usageObserved.filter((turn) => turn.costMicros !== null);
    const durations = turns.flatMap((turn) =>
      turn.endedAt === null ? [] : [Math.max(0, turn.endedAt - turn.startedAt)],
    );
    const firstOutput = snapshot.spans.flatMap((span) => {
      const value = finiteNumber(
        span.attributes['harness.time_to_first_output_ms'],
      );
      return value === null ? [] : [value];
    });
    const sum = (selector: (turn: TurnFact) => number | null) =>
      turns.reduce((total, turn) => total + (selector(turn) ?? 0), 0);
    const interactionKeys: Array<[LocalAnalyticsMetricId, string]> = [
      ['interaction.tool_uses', 'harness.count.tool_uses'],
      ['interaction.file_edits', 'harness.count.file_edits'],
      ['interaction.questions', 'harness.count.questions'],
      ['interaction.permission_requests', 'harness.count.permission_requests'],
      ['interaction.todo_updates', 'harness.count.todo_updates'],
    ];
    const metrics = new Map<
      LocalAnalyticsMetricId,
      LocalAnalyticsMetricValue
    >();
    const set = (value: LocalAnalyticsMetricValue) =>
      metrics.set(value.metricId, value);
    set(metric('turns.total', turns.length, turnCoverage));
    set(metric('turns.completed', completed.length, turnCoverage));
    set(
      metric(
        'turns.error',
        turns.filter((turn) => turn.status === 'error').length,
        turnCoverage,
      ),
    );
    set(
      metric(
        'turns.interrupted',
        turns.filter((turn) => turn.status === 'interrupted').length,
        turnCoverage,
      ),
    );
    const watchdog = snapshot.spans.filter(
      (span) => span.attributes['harness.turn.outcome'] === 'watchdog',
    ).length;
    set(
      metric(
        'turns.watchdog',
        watchdog,
        coverage(turns.length, snapshot.spans.length),
      ),
    );
    set(
      metric(
        'tokens.input',
        inputObserved.length === 0 ? null : sum((turn) => turn.inputTokens),
        coverage(turns.length, inputObserved.length),
      ),
    );
    set(
      metric(
        'tokens.output',
        outputObserved.length === 0 ? null : sum((turn) => turn.outputTokens),
        coverage(turns.length, outputObserved.length),
      ),
    );
    set(
      metric(
        'tokens.cache_read',
        cacheReadObserved.length === 0
          ? null
          : sum((turn) => turn.cachedInputTokens),
        coverage(turns.length, cacheReadObserved.length),
      ),
    );
    set(
      metric(
        'tokens.cache_write',
        cacheWriteObserved.length === 0
          ? null
          : sum((turn) => turn.cacheWriteInputTokens),
        coverage(turns.length, cacheWriteObserved.length),
      ),
    );
    const completedWithUsage = completed.filter(
      (turn) => turn.inputTokens !== null || turn.outputTokens !== null,
    );
    const completedTokens = completedWithUsage.reduce(
      (total, turn) =>
        total + (turn.inputTokens ?? 0) + (turn.outputTokens ?? 0),
      0,
    );
    set(
      metric(
        'tokens.per_completed_turn',
        completedWithUsage.length === 0
          ? null
          : Math.round(completedTokens / completedWithUsage.length),
        coverage(completed.length, completedWithUsage.length),
      ),
    );
    const cost =
      priced.length === 0
        ? null
        : priced.reduce((total, turn) => total + (turn.costMicros ?? 0), 0);
    set(
      metric(
        'cost.estimated',
        cost,
        coverage(usageObserved.length, priced.length),
      ),
    );
    const pricedCompleted = completed.filter(
      (turn) => turn.costMicros !== null,
    );
    set(
      metric(
        'cost.per_completed_turn',
        pricedCompleted.length === 0
          ? null
          : Math.round(
              pricedCompleted.reduce((n, t) => n + (t.costMicros ?? 0), 0) /
                pricedCompleted.length,
            ),
        coverage(completed.length, pricedCompleted.length),
      ),
    );
    set(
      metric(
        'coverage.priced_turns',
        usageObserved.length === 0
          ? null
          : percentage(priced.length, usageObserved.length),
        coverage(usageObserved.length, priced.length),
      ),
    );
    set(
      metric(
        'coverage.usage_reported',
        turns.length === 0
          ? null
          : percentage(usageObserved.length, turns.length),
        coverage(turns.length, usageObserved.length),
      ),
    );
    set(
      metric(
        'latency.turn_p50',
        percentile(durations, 0.5),
        coverage(turns.length, durations.length),
      ),
    );
    set(
      metric(
        'latency.turn_p95',
        percentile(durations, 0.95),
        coverage(turns.length, durations.length),
      ),
    );
    set(
      metric(
        'latency.first_visible_output_p50',
        percentile(firstOutput, 0.5),
        coverage(snapshot.spans.length, firstOutput.length),
      ),
    );
    set(
      metric(
        'latency.first_visible_output_p95',
        percentile(firstOutput, 0.95),
        coverage(snapshot.spans.length, firstOutput.length),
      ),
    );
    for (const [id, key] of interactionKeys) {
      const observed = snapshot.spans.filter(
        (span) => finiteNumber(span.attributes[key]) !== null,
      );
      set(
        metric(
          id,
          observed.length === 0
            ? null
            : observed.reduce(
                (n, span) => n + (finiteNumber(span.attributes[key]) ?? 0),
                0,
              ),
          coverage(snapshot.spans.length, observed.length),
        ),
      );
    }
    for (const [id, key] of [
      ['interaction.file_edits_create', 'harness.file_edit.count.create'],
      ['interaction.file_edits_modify', 'harness.file_edit.count.modify'],
      ['interaction.file_edits_delete', 'harness.file_edit.count.delete'],
    ] as const) {
      const observed = snapshot.spans.filter(
        (span) => finiteNumber(span.attributes[key]) !== null,
      );
      set(
        metric(
          id,
          observed.length === 0
            ? null
            : observed.reduce(
                (total, span) =>
                  total + (finiteNumber(span.attributes[key]) ?? 0),
                0,
              ),
          coverage(snapshot.spans.length, observed.length),
        ),
      );
    }
    for (const [id, errorType] of [
      ['errors.provider', 'provider'],
      ['errors.application', 'application'],
    ] as const) {
      set(
        metric(
          id,
          snapshot.spans.length === 0
            ? null
            : snapshot.spans.filter(
                (span) => span.attributes['error.type'] === errorType,
              ).length,
          coverage(turns.length, snapshot.spans.length),
        ),
      );
    }
    set(
      metric(
        'errors.watchdog',
        snapshot.spans.length === 0
          ? null
          : snapshot.spans.filter(
              (span) => span.attributes['harness.turn.outcome'] === 'watchdog',
            ).length,
        coverage(turns.length, snapshot.spans.length),
      ),
    );
    const contextObserved = snapshot.spans.filter(
      (span) =>
        finiteNumber(span.attributes['harness.context.latest_input_tokens']) !==
          null ||
        finiteNumber(
          span.attributes['harness.context.latest_output_tokens'],
        ) !== null,
    );
    set(
      metric(
        'context.reported_tokens',
        contextObserved.length === 0
          ? null
          : contextObserved.reduce(
              (n, s) =>
                n +
                (finiteNumber(
                  s.attributes['harness.context.latest_input_tokens'],
                ) ?? 0) +
                (finiteNumber(
                  s.attributes['harness.context.latest_output_tokens'],
                ) ?? 0),
              0,
            ),
        coverage(snapshot.spans.length, contextObserved.length),
      ),
    );
    const triggerKeys = [
      'harness.compaction.count.auto',
      'harness.compaction.count.manual',
      'harness.compaction.count.unknown',
    ] as const;
    const compactionCounts: number[] = [];
    const compactionDurations: number[] = [];
    const compactionReductions: number[] = [];
    let countUsesEventFallback = false;
    let durationUsesEventFallback = false;
    let reductionUsesEventFallback = false;
    for (const span of snapshot.spans) {
      const compactionEvents = span.events.filter(
        (event) => event.name === 'harness.agent.context_compacted',
      );
      const exactTriggers = triggerKeys.map((key) =>
        finiteNumber(span.attributes[key]),
      );
      if (exactTriggers.some((value) => value !== null)) {
        compactionCounts.push(
          exactTriggers.reduce<number>(
            (total, value) => total + (value ?? 0),
            0,
          ),
        );
      } else {
        const exactTotal = finiteNumber(
          span.attributes['harness.count.compactions'],
        );
        if (exactTotal !== null) compactionCounts.push(exactTotal);
        else if (compactionEvents.length > 0) {
          compactionCounts.push(compactionEvents.length);
          countUsesEventFallback = true;
        }
      }

      const exactDuration = finiteNumber(
        span.attributes['harness.compaction.total_duration_ms'],
      );
      if (exactDuration !== null) compactionDurations.push(exactDuration);
      else {
        const historical = compactionEvents.flatMap((event) => {
          const value = finiteNumber(
            event.attributes['harness.compaction.duration_ms'],
          );
          return value === null ? [] : [value];
        });
        if (historical.length > 0) {
          compactionDurations.push(
            historical.reduce((total, value) => total + value, 0),
          );
          durationUsesEventFallback = true;
        }
      }

      const exactReduction = finiteNumber(
        span.attributes['harness.compaction.total_reduction_tokens'],
      );
      if (exactReduction !== null) compactionReductions.push(exactReduction);
      else {
        const historical = compactionEvents.flatMap((event) => {
          const before = finiteNumber(
            event.attributes['harness.compaction.pre_tokens'],
          );
          const after = finiteNumber(
            event.attributes['harness.compaction.post_tokens'],
          );
          return before === null || after === null
            ? []
            : [Math.max(0, before - after)];
        });
        if (historical.length > 0) {
          compactionReductions.push(
            historical.reduce((total, value) => total + value, 0),
          );
          reductionUsesEventFallback = true;
        }
      }
    }
    const compactionValue = (values: number[]) =>
      values.length === 0
        ? null
        : values.reduce((total, value) => total + value, 0);
    const compactionCoverage = (observed: number, usesFallback: boolean) => {
      const result = coverage(
        snapshot.spans.length,
        observed,
        usesFallback
          ? 'Historical bounded event fallback is partial because retained events may be capped.'
          : undefined,
      );
      return usesFallback && result.status === 'complete'
        ? { ...result, status: 'partial' as const }
        : result;
    };
    set(
      metric(
        'context.compactions',
        compactionValue(compactionCounts),
        compactionCoverage(compactionCounts.length, countUsesEventFallback),
        countUsesEventFallback ? 'partial' : 'measured',
      ),
    );
    set(
      metric(
        'context.compaction_duration',
        compactionValue(compactionDurations),
        compactionCoverage(
          compactionDurations.length,
          durationUsesEventFallback,
        ),
        durationUsesEventFallback ? 'partial' : 'measured',
      ),
    );
    set(
      metric(
        'context.compaction_reduction',
        compactionValue(compactionReductions),
        compactionCoverage(
          compactionReductions.length,
          reductionUsesEventFallback,
        ),
        reductionUsesEventFallback ? 'partial' : 'measured',
      ),
    );

    this.addKnowledgeMetrics(snapshot, set);
    this.addWorkerMetrics(snapshot, set);
    this.addAutomationMetrics(snapshot, set);
    this.addPostTurnMetrics(snapshot, set);
    set(
      metric(
        'coverage.turn_spans',
        turns.length === 0
          ? null
          : percentage(snapshot.spanByTurn.size, turns.length),
        coverage(turns.length, snapshot.spanByTurn.size),
      ),
    );
    const models = turns.filter((turn) => turn.model !== null).length;
    set(
      metric(
        'coverage.models',
        turns.length === 0 ? null : percentage(models, turns.length),
        coverage(turns.length, models),
      ),
    );
    set(
      metric(
        'coverage.first_visible_output',
        snapshot.spans.length === 0
          ? null
          : percentage(firstOutput.length, snapshot.spans.length),
        coverage(snapshot.spans.length, firstOutput.length),
      ),
    );
    const workerUsage = snapshot.workers.filter(
      (row) => row.usageReported === 1,
    ).length;
    set(
      metric(
        'coverage.worker_usage',
        snapshot.workers.length === 0
          ? null
          : percentage(workerUsage, snapshot.workers.length),
        coverage(snapshot.workers.length, workerUsage),
      ),
    );
    const expectedPostTurn = turns.length * 4;
    set(
      metric(
        'coverage.post_turn',
        expectedPostTurn === 0
          ? null
          : percentage(snapshot.postTurnSpans.length, expectedPostTurn),
        coverage(expectedPostTurn, snapshot.postTurnSpans.length),
      ),
    );
    const health = this.options.healthSnapshot?.();
    for (const [id, value] of [
      ['health.export_attempts', health?.exportAttempts],
      ['health.export_successes', health?.exportSuccesses],
      ['health.export_failures', health?.exportFailures],
      ['health.rejected_spans', health?.rejectedSpans],
      ['health.truncated_spans', health?.truncatedSpans],
      ['health.pruned_spans', health?.prunedSpans],
      ['health.retention_pressure', health?.retentionPressurePercentage],
      ['health.last_successful_export_at', health?.lastSuccessfulExportAt],
      ['health.dropped_spans', health?.droppedSpans],
    ] as const)
      set(
        metric(
          id,
          value ?? null,
          health === undefined
            ? unavailableCoverage(
                'Process-lifetime health snapshot is not connected.',
              )
            : coverage(1, value === null ? 0 : 1),
        ),
      );
    for (const definition of metricCatalog()) {
      if (metrics.has(definition.id)) continue;
      set(
        metric(
          definition.id,
          null,
          unavailableCoverage(
            definition.unavailableReason ?? 'No retained sample is available.',
          ),
        ),
      );
    }
    return metricCatalog().map((definition) => metrics.get(definition.id)!);
  }

  private addKnowledgeMetrics(
    snapshot: Snapshot,
    set: (value: LocalAnalyticsMetricValue) => void,
  ): void {
    const statuses = snapshot.spans.flatMap((span) =>
      span.events
        .filter((event) => event.name === 'harness.knowledge.status')
        .slice(-1),
    );
    const configured = statuses.filter(
      (e) => e.attributes['harness.knowledge.status'] !== 'not_configured',
    );
    const used = statuses.filter((e) =>
      ['searched', 'read'].includes(
        String(e.attributes['harness.knowledge.status']),
      ),
    );
    const noResults = statuses.filter(
      (e) => e.attributes['harness.knowledge.status'] === 'no_results',
    );
    const fallback = statuses.filter(
      (e) => e.attributes['harness.knowledge.status'] === 'fallback',
    );
    const retrieved = snapshot.spans.flatMap((span) =>
      span.events.filter(
        (event) => event.name === 'harness.knowledge.retrieved',
      ),
    );
    const operations = retrieved.filter((event) =>
      ['search', 'read'].includes(
        String(event.attributes['harness.knowledge.operation']),
      ),
    );
    const searches = operations.filter(
      (event) => event.attributes['harness.knowledge.operation'] === 'search',
    );
    const reads = operations.filter(
      (event) => event.attributes['harness.knowledge.operation'] === 'read',
    );
    const results = retrieved.filter(
      (event) =>
        finiteNumber(event.attributes['harness.knowledge.result_count']) !==
        null,
    );
    const truncationObserved = retrieved.filter(
      (event) =>
        typeof event.attributes['harness.knowledge.truncated'] === 'boolean',
    );
    const truncated = truncationObserved.filter(
      (event) => event.attributes['harness.knowledge.truncated'] === true,
    );
    const contextTokensObserved = retrieved.filter(
      (event) =>
        finiteNumber(event.attributes['harness.knowledge.context_tokens']) !==
        null,
    );
    set(
      metric(
        'knowledge.configured',
        statuses.length === 0
          ? null
          : percentage(configured.length, statuses.length),
        coverage(snapshot.spans.length, statuses.length),
      ),
    );
    set(
      metric(
        'knowledge.used',
        configured.length === 0
          ? null
          : percentage(used.length, configured.length),
        coverage(configured.length, used.length),
      ),
    );
    set(
      metric(
        'knowledge.no_results',
        configured.length === 0
          ? null
          : percentage(noResults.length, configured.length),
        coverage(configured.length, noResults.length),
      ),
    );
    set(
      metric(
        'knowledge.fallback',
        configured.length === 0
          ? null
          : percentage(fallback.length, configured.length),
        coverage(configured.length, fallback.length),
      ),
    );
    set(
      metric(
        'knowledge.context_tokens',
        contextTokensObserved.length === 0
          ? null
          : contextTokensObserved.reduce(
              (n, e) =>
                n +
                (finiteNumber(
                  e.attributes['harness.knowledge.context_tokens'],
                ) ?? 0),
              0,
            ),
        coverage(snapshot.spans.length, contextTokensObserved.length),
      ),
    );
    set(
      metric(
        'knowledge.searches',
        operations.length === 0 ? null : searches.length,
        coverage(
          snapshot.spans.length,
          snapshot.spans.filter((span) =>
            span.events.some(
              (event) =>
                event.name === 'harness.knowledge.retrieved' &&
                ['search', 'read'].includes(
                  String(event.attributes['harness.knowledge.operation']),
                ),
            ),
          ).length,
        ),
      ),
    );
    set(
      metric(
        'knowledge.reads',
        operations.length === 0 ? null : reads.length,
        coverage(
          snapshot.spans.length,
          snapshot.spans.filter((span) =>
            span.events.some(
              (event) =>
                event.name === 'harness.knowledge.retrieved' &&
                ['search', 'read'].includes(
                  String(event.attributes['harness.knowledge.operation']),
                ),
            ),
          ).length,
        ),
      ),
    );
    set(
      metric(
        'knowledge.results',
        results.length === 0
          ? null
          : results.reduce(
              (total, event) =>
                total +
                (finiteNumber(
                  event.attributes['harness.knowledge.result_count'],
                ) ?? 0),
              0,
            ),
        coverage(retrieved.length, results.length),
      ),
    );
    set(
      metric(
        'knowledge.truncated',
        truncationObserved.length === 0 ? null : truncated.length,
        coverage(retrieved.length, truncationObserved.length),
      ),
    );
    const extraction = snapshot.lifecycleEvents
      .filter((row) => row.kind === 'knowledge_extraction')
      .map((row) => safeObject(row.payloadJson));
    const proposalsObserved = extraction.filter(
      (event) => finiteNumber(event['proposalCount']) !== null,
    );
    const rejectionsObserved = extraction.filter(
      (event) => finiteNumber(event['rejectedCount']) !== null,
    );
    set(
      metric(
        'knowledge.extractions',
        extraction.length,
        coverage(snapshot.turns.length, extraction.length),
      ),
    );
    set(
      metric(
        'knowledge.proposals',
        proposalsObserved.length === 0
          ? null
          : proposalsObserved.reduce(
              (n, e) => n + (finiteNumber(e['proposalCount']) ?? 0),
              0,
            ),
        coverage(extraction.length, proposalsObserved.length),
      ),
    );
    set(
      metric(
        'knowledge.rejections',
        rejectionsObserved.length === 0
          ? null
          : rejectionsObserved.reduce(
              (n, e) => n + (finiteNumber(e['rejectedCount']) ?? 0),
              0,
            ),
        coverage(extraction.length, rejectionsObserved.length),
      ),
    );
    set(
      metric(
        'coverage.knowledge',
        snapshot.spans.length === 0
          ? null
          : percentage(statuses.length, snapshot.spans.length),
        coverage(snapshot.spans.length, statuses.length),
      ),
    );
  }

  private addWorkerMetrics(
    snapshot: Snapshot,
    set: (value: LocalAnalyticsMetricValue) => void,
  ): void {
    const workers = snapshot.workers;
    set(
      metric(
        'workers.calls',
        workers.length,
        coverage(workers.length, workers.length),
      ),
    );
    set(
      metric(
        'workers.completed',
        workers.filter((w) => w.status === 'completed').length,
        coverage(workers.length, workers.length),
      ),
    );
    set(
      metric(
        'workers.fallback',
        workers.filter((w) => w.status === 'fallback').length,
        coverage(workers.length, workers.length),
      ),
    );
    set(
      metric(
        'workers.failed',
        workers.filter((worker) => worker.status === 'failed').length,
        coverage(workers.length, workers.length),
      ),
    );
    set(
      metric(
        'workers.cancelled',
        workers.filter((worker) => worker.status === 'cancelled').length,
        coverage(workers.length, workers.length),
      ),
    );
    set(
      metric(
        'workers.input_bytes',
        workers.length === 0
          ? null
          : workers.reduce((total, worker) => total + worker.inputBytes, 0),
        coverage(workers.length, workers.length),
      ),
    );
    set(
      metric(
        'workers.output_bytes',
        workers.length === 0
          ? null
          : workers.reduce((total, worker) => total + worker.outputBytes, 0),
        coverage(workers.length, workers.length),
      ),
    );
    const usage = workers.filter((w) => w.usageReported === 1);
    set(
      metric(
        'workers.tokens',
        usage.length === 0
          ? null
          : usage.reduce((n, w) => n + (w.workerTotalTokens ?? 0), 0),
        coverage(workers.length, usage.length),
      ),
    );
    set(
      metric(
        'workers.latency_p50',
        percentile(
          workers.map((w) => w.latencyMs),
          0.5,
        ),
        coverage(workers.length, workers.length),
      ),
    );
    set(
      metric(
        'workers.estimated_coordinator_tokens_avoided',
        workers.reduce((n, w) => n + w.estimatedAvoidedTokens, 0),
        coverage(workers.length, workers.length),
      ),
    );
  }

  private addAutomationMetrics(
    snapshot: Snapshot,
    set: (value: LocalAnalyticsMetricValue) => void,
  ): void {
    const tasks = snapshot.tasks;
    set(
      metric(
        'scheduled.done',
        tasks.filter((t) => t.state === 'done').length,
        coverage(tasks.length, tasks.length),
      ),
    );
    set(
      metric(
        'scheduled.missed',
        tasks.filter((t) => t.state === 'missed').length,
        coverage(tasks.length, tasks.length),
      ),
    );
    set(
      metric(
        'scheduled.error',
        tasks.filter((t) => t.state === 'error').length,
        coverage(tasks.length, tasks.length),
      ),
    );
    const queued = tasks.flatMap((task) =>
      task.scheduledAt === null || task.turnStartedAt === null
        ? []
        : [Math.max(0, task.turnStartedAt - task.scheduledAt)],
    );
    set(
      metric(
        'scheduled.queue_delay',
        percentile(queued, 0.5),
        coverage(tasks.length, queued.length),
      ),
    );
    set(
      metric(
        'scheduled.limit_resume',
        tasks.filter((t) => t.origin === 'limit_resume').length,
        coverage(tasks.length, tasks.length),
      ),
    );
    set(
      metric(
        'agents.runs',
        snapshot.runs.length,
        coverage(snapshot.runs.length, snapshot.runs.length),
      ),
    );
    set(
      metric(
        'agents.completed',
        snapshot.runs.filter((r) => r.status === 'completed').length,
        coverage(snapshot.runs.length, snapshot.runs.length),
      ),
    );
    set(
      metric(
        'agents.failed',
        snapshot.runs.filter((run) => run.status === 'failed').length,
        coverage(snapshot.runs.length, snapshot.runs.length),
      ),
    );
    set(
      metric(
        'agents.cancelled',
        snapshot.runs.filter((run) => run.status === 'cancelled').length,
        coverage(snapshot.runs.length, snapshot.runs.length),
      ),
    );
    set(
      metric(
        'agents.dispatches',
        snapshot.dispatches.length,
        coverage(snapshot.dispatches.length, snapshot.dispatches.length),
      ),
    );
    set(
      metric(
        'agents.dispatch_failed',
        snapshot.dispatches.filter((dispatch) =>
          ['failed', 'timed_out'].includes(dispatch.status),
        ).length,
        coverage(snapshot.dispatches.length, snapshot.dispatches.length),
      ),
    );
    const dispatchById = new Map(
      snapshot.dispatches.map((dispatch) => [dispatch.id, dispatch]),
    );
    const depthOf = (
      dispatch: (typeof snapshot.dispatches)[number],
    ): number => {
      let depth = 1;
      let parentId = dispatch.parentDispatchId;
      const visited = new Set<string>();
      while (parentId !== null && !visited.has(parentId)) {
        visited.add(parentId);
        const parent = dispatchById.get(parentId);
        if (!parent) break;
        depth += 1;
        parentId = parent.parentDispatchId;
      }
      return depth;
    };
    set(
      metric(
        'agents.max_depth',
        snapshot.dispatches.length === 0
          ? null
          : Math.max(...snapshot.dispatches.map(depthOf)),
        coverage(snapshot.dispatches.length, snapshot.dispatches.length),
      ),
    );
    const dispatchDurations = snapshot.dispatches.flatMap((d) =>
      d.startedAt === null || d.endedAt === null
        ? []
        : [Math.max(0, d.endedAt - d.startedAt)],
    );
    set(
      metric(
        'agents.dispatch_duration',
        percentile(dispatchDurations, 0.5),
        coverage(snapshot.dispatches.length, dispatchDurations.length),
      ),
    );
    set(
      metric(
        'agents.fan_out',
        snapshot.runs.length === 0
          ? null
          : Math.round(
              (snapshot.dispatches.length / snapshot.runs.length) * 100,
            ) / 100,
        coverage(snapshot.runs.length, snapshot.runs.length),
      ),
    );
    const accesses = snapshot.lifecycleEvents
      .filter((row) => row.kind === 'meta_skill_access')
      .map((row) => safeObject(row.payloadJson));
    const accessedFromEvents = accesses.reduce(
      (n, event) =>
        n + (Array.isArray(event['skills']) ? event['skills'].length : 0),
      0,
    );
    const available = snapshot.spans.reduce(
      (total, span) =>
        total +
        (finiteNumber(span.attributes['harness.count.skills_available']) ?? 0),
      0,
    );
    const accessedFromSpans = snapshot.spans.reduce(
      (total, span) =>
        total +
        (finiteNumber(span.attributes['harness.count.skills_accessed']) ?? 0),
      0,
    );
    const accessedSpanCount = snapshot.spans.filter(
      (span) =>
        finiteNumber(span.attributes['harness.count.skills_accessed']) !== null,
    ).length;
    const availableSpanCount = snapshot.spans.filter(
      (span) =>
        finiteNumber(span.attributes['harness.count.skills_available']) !==
        null,
    ).length;
    set(
      metric(
        'skills.available',
        availableSpanCount === 0 ? null : available,
        coverage(snapshot.spans.length, availableSpanCount),
      ),
    );
    set(
      metric(
        'skills.accessed',
        accessedSpanCount > 0
          ? accessedFromSpans
          : accesses.length > 0
            ? accessedFromEvents
            : null,
        coverage(
          snapshot.spans.length,
          accessedSpanCount > 0
            ? accessedSpanCount
            : Math.min(snapshot.spans.length, accesses.length),
        ),
      ),
    );
    const reports = [
      ...snapshot.runs.map((r) => r.skillUsageJson),
      ...snapshot.dispatches.map((d) => d.skillUsageJson),
    ].map(safeObject);
    const reported = reports.filter((r) => r['reported'] === true);
    set(
      metric(
        'skills.reported',
        reported.length === 0
          ? null
          : reported.reduce(
              (n, r) =>
                n + (Array.isArray(r['skills']) ? r['skills'].length : 0),
              0,
            ),
        coverage(reports.length, reported.length),
      ),
    );
  }

  private addPostTurnMetrics(
    snapshot: Snapshot,
    set: (value: LocalAnalyticsMetricValue) => void,
  ): void {
    const mappings: Array<
      [LocalAnalyticsMetricId, LocalAnalyticsMetricId, string]
    > = [
      [
        'post_turn.checkpoint_duration',
        'post_turn.checkpoint_errors',
        SPAN_NAMES.checkpoint,
      ],
      ['post_turn.diff_duration', 'post_turn.diff_errors', SPAN_NAMES.diff],
      [
        'post_turn.checks_duration',
        'post_turn.checks_errors',
        SPAN_NAMES.checks,
      ],
      [
        'post_turn.knowledge_duration',
        'post_turn.knowledge_errors',
        SPAN_NAMES.knowledge,
      ],
    ];
    for (const [id, errorId, name] of mappings) {
      const spans = snapshot.postTurnSpans.filter((s) => s.name === name);
      set(
        metric(
          id,
          spans.length === 0
            ? null
            : percentile(
                spans.map((s) => s.durationMs),
                0.5,
              ),
          coverage(snapshot.turns.length, spans.length),
        ),
      );
      set(
        metric(
          errorId,
          spans.length === 0
            ? null
            : spans.filter(
                (span) =>
                  safeObject(span.attributesJson)[
                    'harness.operation.outcome'
                  ] === 'error',
              ).length,
          coverage(snapshot.turns.length, spans.length),
        ),
      );
    }
  }

  private categoryComparisons(
    snapshot: Snapshot,
  ): LocalAnalyticsComparisonRow[] {
    const eligible = snapshot.spans.length;
    const exactTools = snapshot.spans.filter(
      (span) =>
        TOOL_CATEGORIES.some(
          (category) =>
            finiteNumber(span.attributes[`harness.tool.count.${category}`]) !==
            null,
        ) ||
        (span.eventsValid &&
          span.events.some(
            (event) => event.name === 'harness.agent.tool_summary',
          )),
    );
    const exactPermissions = snapshot.spans.filter(
      (span) =>
        TOOL_CATEGORIES.some(
          (category) =>
            finiteNumber(
              span.attributes[`harness.permission.count.${category}`],
            ) !== null,
        ) ||
        (span.eventsValid &&
          span.events.some(
            (event) => event.name === 'harness.agent.permission_summary',
          )),
    );
    const rows: LocalAnalyticsComparisonRow[] = [];
    const toolCounts = new Map<string, number>();
    for (const span of exactTools) {
      const event = span.events.find(
        (candidate) => candidate.name === 'harness.agent.tool_summary',
      );
      for (const category of TOOL_CATEGORIES) {
        const value =
          finiteNumber(span.attributes[`harness.tool.count.${category}`]) ??
          finiteNumber(event?.attributes[`harness.tool.count.${category}`]) ??
          0;
        if (value > 0)
          toolCounts.set(category, (toolCounts.get(category) ?? 0) + value);
      }
    }
    rows.push(
      ...[...toolCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([label, count]) => ({
          label,
          sampleSize: count,
          isOther: false,
          metrics: [
            metric(
              'interaction.tool_uses',
              count,
              coverage(
                eligible,
                exactTools.length,
                'Exact bounded summary events observed.',
              ),
            ),
          ],
        })),
    );
    const permissionCounts = new Map<string, number>();
    for (const span of exactPermissions) {
      const event = span.events.find(
        (candidate) => candidate.name === 'harness.agent.permission_summary',
      );
      for (const category of TOOL_CATEGORIES) {
        const value =
          finiteNumber(
            span.attributes[`harness.permission.count.${category}`],
          ) ??
          finiteNumber(
            event?.attributes[`harness.permission.count.${category}`],
          ) ??
          0;
        if (value > 0)
          permissionCounts.set(
            category,
            (permissionCounts.get(category) ?? 0) + value,
          );
      }
    }
    rows.push(
      ...[...permissionCounts.entries()].map(([category, count]) => ({
        label: `permission:${category}`,
        sampleSize: count,
        isOther: false,
        metrics: [
          metric(
            'interaction.permission_requests',
            count,
            coverage(eligible, exactPermissions.length),
          ),
        ],
      })),
    );
    return rows;
  }

  private familyComparisons(
    snapshot: Snapshot,
    panel: LocalAnalyticsPanelQuery['panel'],
    requestedLimit?: number,
  ): LocalAnalyticsComparisonRow[] {
    if (panel === 'interactions_context')
      return this.categoryComparisons(snapshot);
    const entries: Array<{
      label: string;
      count: number;
      metricId: LocalAnalyticsMetricId;
    }> = [];
    if (panel === 'speed_reliability') {
      for (const [label, count] of countBy(snapshot.spans, (span) => {
        if (span.attributes['harness.turn.outcome'] === 'watchdog')
          return 'error:watchdog';
        return `error:${safeString(span.attributes['error.type']) ?? 'none'}`;
      }))
        entries.push({ label, count, metricId: 'turns.error' });
    }
    if (panel === 'knowledge_delegation') {
      const workerDimensions = new Map<string, number>();
      for (const worker of snapshot.workers) {
        for (const label of [
          `worker operation:${worker.operation}`,
          `worker provider:${worker.provider}`,
          `worker model:${worker.model ?? 'unknown'}`,
          `worker outcome:${worker.status}`,
          `worker fallback:${worker.fallbackReason ?? 'none'}`,
        ])
          workerDimensions.set(label, (workerDimensions.get(label) ?? 0) + 1);
      }
      for (const [label, count] of workerDimensions)
        entries.push({ label, count, metricId: 'workers.calls' });
      const knowledgeEvents = snapshot.spans.flatMap((span) =>
        span.events.filter(
          (event) => event.name === 'harness.knowledge.retrieved',
        ),
      );
      for (const [label, count] of countBy(
        knowledgeEvents,
        (event) =>
          `knowledge provider:${safeString(event.attributes['harness.knowledge.provider']) ?? 'unknown'}`,
      ))
        entries.push({ label, count, metricId: 'knowledge.searches' });
    }
    if (panel === 'automation_agents') {
      for (const [label, count] of countBy(
        snapshot.dispatches,
        (dispatch) => `agent purpose:${dispatch.purpose}`,
      ))
        entries.push({ label, count, metricId: 'agents.dispatches' });
    }
    const limit = Math.max(
      1,
      Math.min(Math.floor(requestedLimit ?? 10), MAX_COMPARISON_ROWS),
    );
    const ordered = entries.sort(
      (left, right) =>
        right.count - left.count || left.label.localeCompare(right.label),
    );
    const rows = ordered.slice(0, limit).map((entry) => ({
      label: entry.label,
      sampleSize: entry.count,
      isOther: false,
      metrics: [
        metric(entry.metricId, entry.count, coverage(entry.count, entry.count)),
      ],
    }));
    const overflow = ordered.slice(limit);
    if (overflow.length > 0) {
      const count = overflow.reduce((total, entry) => total + entry.count, 0);
      rows.push({
        label: 'Other',
        sampleSize: count,
        isOther: true,
        metrics: [metric(overflow[0]!.metricId, count, coverage(count, count))],
      });
    }
    return rows;
  }

  private dimensionComparisons(
    snapshot: Snapshot,
    dimension: LocalAnalyticsPanelQuery['dimension'],
    requestedLimit?: number,
  ): LocalAnalyticsComparisonRow[] {
    if (dimension === undefined) return [];
    const limit = Math.max(
      1,
      Math.min(Math.floor(requestedLimit ?? 5), MAX_COMPARISON_ROWS),
    );
    const values = new Map<string, TurnFact[]>();
    for (const turn of snapshot.turns) {
      const span = snapshot.spanByTurn.get(turn.turnId);
      const label =
        dimension === 'provider'
          ? (turn.harness ?? 'unknown')
          : dimension === 'model'
            ? (safeString(span?.attributes['gen_ai.response.model']) ??
              turn.model ??
              'unknown')
            : dimension === 'mode'
              ? (turn.mode ?? 'unknown')
              : dimension === 'effort'
                ? (safeString(span?.attributes['harness.agent.effort']) ??
                  'unknown')
                : this.originForTurn(snapshot, turn, span?.attributes);
      const group = values.get(label) ?? [];
      group.push(turn);
      values.set(label, group);
    }
    const ordered = [...values.entries()].sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
    );
    const rows = ordered
      .slice(0, limit)
      .map(([label, turns]) => this.comparisonRow(label, turns, false));
    const overflow = ordered.slice(limit).flatMap(([, turns]) => turns);
    if (overflow.length > 0)
      rows.push(this.comparisonRow('Other', overflow, true));
    return rows;
  }

  private comparisonRow(
    label: string,
    turns: TurnFact[],
    isOther: boolean,
  ): LocalAnalyticsComparisonRow {
    const inputObserved = turns.filter((turn) => turn.inputTokens !== null);
    const priced = turns.filter((turn) => turn.costMicros !== null);
    return {
      label,
      sampleSize: turns.length,
      isOther,
      metrics: [
        metric(
          'turns.total',
          turns.length,
          coverage(turns.length, turns.length),
        ),
        metric(
          'tokens.input',
          inputObserved.length === 0
            ? null
            : inputObserved.reduce((n, t) => n + (t.inputTokens ?? 0), 0),
          coverage(turns.length, inputObserved.length),
        ),
        metric(
          'cost.estimated',
          priced.length === 0
            ? null
            : priced.reduce((n, t) => n + (t.costMicros ?? 0), 0),
          coverage(
            turns.length,
            turns.filter((t) => t.costMicros !== null).length,
          ),
        ),
      ],
    };
  }

  private trends(
    snapshot: Snapshot,
    startAt: number,
    endAt: number,
  ): LocalAnalyticsTrendPoint[] {
    const buckets = new Map<number, TurnFact[]>();
    for (
      let cursor = Math.floor(startAt / DAY_MS) * DAY_MS;
      cursor < endAt;
      cursor += DAY_MS
    )
      buckets.set(cursor, []);
    for (const turn of snapshot.turns) {
      const bucket = Math.floor(turn.startedAt / DAY_MS) * DAY_MS;
      buckets.get(bucket)?.push(turn);
    }
    return [...buckets.entries()].map(([bucketStart, turns]) => {
      const tokenSeries = [
        ['tokens.input', 'inputTokens'],
        ['tokens.output', 'outputTokens'],
        ['tokens.cache_read', 'cachedInputTokens'],
        ['tokens.cache_write', 'cacheWriteInputTokens'],
      ] as const;
      const durations = turns.flatMap((turn) =>
        turn.endedAt === null
          ? []
          : [Math.max(0, turn.endedAt - turn.startedAt)],
      );
      const priced = turns.filter((turn) => turn.costMicros !== null);
      return {
        bucketStart,
        values: [
          {
            metricId: 'turns.total' as const,
            value: turns.length,
            observed: turns.length,
          },
          ...(['completed', 'error', 'interrupted'] as const).map((status) => ({
            metricId: `turns.${status}` as LocalAnalyticsMetricId,
            value: turns.filter((turn) => turn.status === status).length,
            observed: turns.length,
          })),
          ...tokenSeries.map(([metricId, property]) => {
            const observed = turns.filter((turn) => turn[property] !== null);
            return {
              metricId,
              value:
                observed.length === 0
                  ? null
                  : observed.reduce(
                      (total, turn) => total + (turn[property] ?? 0),
                      0,
                    ),
              observed: observed.length,
            };
          }),
          {
            metricId: 'cost.estimated' as const,
            value:
              priced.length === 0
                ? null
                : priced.reduce(
                    (total, turn) => total + (turn.costMicros ?? 0),
                    0,
                  ),
            observed: priced.length,
          },
          {
            metricId: 'latency.turn_p50' as const,
            value: percentile(durations, 0.5),
            observed: durations.length,
          },
          {
            metricId: 'latency.turn_p95' as const,
            value: percentile(durations, 0.95),
            observed: durations.length,
          },
        ],
      };
    });
  }

  private associations(snapshot: Snapshot): LocalAnalyticsAssociation[] {
    const skillReportedTurnIds = new Set(
      snapshot.dispatches.flatMap((dispatch) =>
        dispatch.turnId !== null &&
        safeObject(dispatch.skillUsageJson)['reported'] === true
          ? [dispatch.turnId]
          : [],
      ),
    );
    const cohorts: Array<[string, (span: SpanFact) => boolean]> = [
      [
        'Knowledge used',
        (span) =>
          span.events.some((e) => e.name === 'harness.knowledge.retrieved'),
      ],
      [
        'Context compacted',
        (span) =>
          (finiteNumber(span.attributes['harness.compaction.count.auto']) ??
            0) +
            (finiteNumber(span.attributes['harness.compaction.count.manual']) ??
              0) +
            (finiteNumber(
              span.attributes['harness.compaction.count.unknown'],
            ) ?? 0) >
            0 ||
          span.events.some((e) => e.name === 'harness.agent.context_compacted'),
      ],
      [
        'Delegation observed',
        (span) =>
          (finiteNumber(span.attributes['harness.count.delegated_workers']) ??
            0) > 0,
      ],
      [
        'Skill reported',
        (span) => span.turnId !== null && skillReportedTurnIds.has(span.turnId),
      ],
    ];
    return cohorts.map(([label, predicate]) => {
      const matched = snapshot.spans.filter(predicate);
      const unmatched = snapshot.spans.filter((span) => !predicate(span));
      const matchedMetric = metric(
        'turns.completed',
        matched.filter(
          (span) => span.attributes['harness.turn.outcome'] === 'completed',
        ).length,
        coverage(
          matched.length,
          matched.length,
          'Minimum sample is 3 retained instrumented turns per cohort.',
        ),
      );
      const unmatchedMetric = metric(
        'turns.completed',
        unmatched.filter(
          (span) => span.attributes['harness.turn.outcome'] === 'completed',
        ).length,
        coverage(
          unmatched.length,
          unmatched.length,
          'Minimum sample is 3 retained instrumented turns per cohort.',
        ),
      );
      const eligible =
        matched.length >= MIN_ASSOCIATION_SAMPLE &&
        unmatched.length >= MIN_ASSOCIATION_SAMPLE;
      return {
        label,
        sampleSize: matched.length + unmatched.length,
        eligible,
        explanation:
          'Matched and unmatched observed cohorts are descriptive only; they do not establish causation or recommend an action.',
        metrics: [matchedMetric],
        cohorts: [
          {
            label,
            sampleSize: matched.length,
            eligible: eligible && matched.length >= MIN_ASSOCIATION_SAMPLE,
            metrics: [matchedMetric],
          },
          {
            label: `No ${label.toLocaleLowerCase()}`,
            sampleSize: unmatched.length,
            eligible: eligible && unmatched.length >= MIN_ASSOCIATION_SAMPLE,
            metrics: [unmatchedMetric],
          },
        ],
      };
    });
  }

  private traceRows(snapshot: Snapshot): LocalAnalyticsTraceRow[] {
    return snapshot.turns
      .flatMap((turn): LocalAnalyticsTraceRow[] => {
        const span = snapshot.spanByTurn.get(turn.turnId);
        if (!span) return [];
        const outcome: LocalAnalyticsTraceRow['outcome'] =
          span.attributes['harness.turn.outcome'] === 'watchdog'
            ? 'watchdog'
            : turn.status;
        return [
          {
            traceId: span.traceId,
            displayLabel: `Turn ${turn.turnIndex + 1}`,
            startedAt: turn.startedAt,
            durationMs:
              turn.endedAt === null
                ? span.durationMs
                : Math.max(0, turn.endedAt - turn.startedAt),
            outcome,
            provider: turn.harness,
            requestedModel:
              safeString(span.attributes['gen_ai.request.model']) ?? turn.model,
            resolvedModel: safeString(span.attributes['gen_ai.response.model']),
            origin: this.originForTurn(snapshot, turn, span.attributes),
            firstVisibleOutputMs: finiteNumber(
              span.attributes['harness.time_to_first_output_ms'],
            ),
          },
        ];
      })
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, MAX_TRACE_ROWS);
  }

  private originForTurn(
    snapshot: Snapshot,
    turn: TurnFact,
    attributes: JsonObject | undefined,
  ): LocalAnalyticsTraceRow['origin'] {
    if (snapshot.metaTurnIds.has(turn.turnId)) return 'meta';
    if (snapshot.scheduledTurnIds.has(turn.turnId)) return 'scheduled';
    const explicit = safeString(attributes?.['harness.turn.origin']);
    if (
      explicit === 'manual' ||
      explicit === 'scheduled' ||
      explicit === 'meta'
    )
      return explicit;
    return turn.contextId === null ? 'unknown' : 'manual';
  }

  private async resolveOrigin(
    turnId: string,
    contextId: string | null,
    attributes: JsonObject,
  ): Promise<LocalAnalyticsTraceRow['origin']> {
    const [dispatch, task] = await Promise.all([
      this.db
        .selectFrom('agent_dispatches')
        .select('id')
        .where('turn_id', '=', turnId)
        .executeTakeFirst(),
      this.db
        .selectFrom('scheduled_tasks')
        .select(['id', 'meta_run_id as metaRunId'])
        .where('turn_id', '=', turnId)
        .executeTakeFirst(),
    ]);
    if (dispatch) return 'meta';
    if (task?.metaRunId !== null && task?.metaRunId !== undefined)
      return 'meta';
    if (task) return 'scheduled';
    const explicit = safeString(attributes['harness.turn.origin']);
    if (
      explicit === 'manual' ||
      explicit === 'scheduled' ||
      explicit === 'meta'
    )
      return explicit;
    return contextId === null ? 'unknown' : 'manual';
  }
}
