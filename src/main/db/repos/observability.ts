import { sql } from 'kysely';
import type {
  AnalyticsBreakdownRow,
  LocalAnalyticsQuery,
  LocalAnalyticsSummary,
  LocalAnalyticsTraceDetail,
  WorkspaceAnalyticsQuery,
} from '@shared/observability';
import {
  STORAGE_LIMITS,
  type ObservabilitySpanName,
} from '../../observability/catalog';
import type { AppDatabase } from '../index';
import type { ObservabilitySpansTable } from '../schema';

export interface ObservabilitySpanInsert {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: ObservabilitySpanName;
  scopeName: string;
  scopeVersion: string | null;
  startTime: number;
  endTime: number;
  durationMs: number;
  statusCode: number;
  errorType: string | null;
  attributesJson: string;
  resourceJson: string;
  eventsJson?: string;
  localEntityType: 'turn' | 'worker' | 'post_turn' | null;
  localEntityId: string | null;
  createdAt: number;
}

export interface StoredObservabilitySpan extends ObservabilitySpanInsert {
  eventsJson: string;
}

export interface ObservabilityRepoOptions {
  retentionMs?: number;
  maxRows?: number;
  now?: () => number;
  /** Out-of-band health hook; failures never affect span persistence. */
  onPrune?: (result: { expired: number; overflow: number }) => void;
}

interface AnalyticsScopeQuery {
  startAt: number;
  endAt: number;
  projectId?: string;
  workspaceId?: string;
}

function changedRows(value: bigint | number | undefined): number {
  return typeof value === 'bigint' ? Number(value) : (value ?? 0);
}

function toRow(input: ObservabilitySpanInsert): ObservabilitySpansTable {
  return {
    trace_id: input.traceId,
    span_id: input.spanId,
    parent_span_id: input.parentSpanId,
    name: input.name,
    scope_name: input.scopeName,
    scope_version: input.scopeVersion,
    start_time: input.startTime,
    end_time: input.endTime,
    duration_ms: input.durationMs,
    status_code: input.statusCode,
    error_type: input.errorType,
    attributes_json: input.attributesJson,
    resource_json: input.resourceJson,
    events_json: input.eventsJson ?? '[]',
    local_entity_type: input.localEntityType,
    local_entity_id: input.localEntityId,
    created_at: input.createdAt,
  };
}

function fromRow(row: ObservabilitySpansTable): StoredObservabilitySpan {
  return {
    traceId: row.trace_id,
    spanId: row.span_id,
    parentSpanId: row.parent_span_id,
    name: row.name,
    scopeName: row.scope_name,
    scopeVersion: row.scope_version,
    startTime: row.start_time,
    endTime: row.end_time,
    durationMs: row.duration_ms,
    statusCode: row.status_code,
    errorType: row.error_type,
    attributesJson: row.attributes_json,
    resourceJson: row.resource_json,
    eventsJson: row.events_json,
    localEntityType: row.local_entity_type,
    localEntityId: row.local_entity_id,
    createdAt: row.created_at,
  };
}

type SafeJson = Record<string, unknown>;

interface SafeStoredEvent {
  name: string;
  timeMs: number;
  attributes: SafeJson;
}

function safeObject(json: string): SafeJson {
  try {
    const value: unknown = JSON.parse(json);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as SafeJson)
      : {};
  } catch {
    return {};
  }
}

function safeEvents(json: string): SafeStoredEvent[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry) => {
      if (entry === null || typeof entry !== 'object') return [];
      const candidate = entry as SafeJson;
      if (
        typeof candidate['name'] !== 'string' ||
        typeof candidate['timeMs'] !== 'number' ||
        !Number.isFinite(candidate['timeMs'])
      ) {
        return [];
      }
      const attributes = candidate['attributes'];
      return [
        {
          name: candidate['name'],
          timeMs: candidate['timeMs'],
          attributes:
            attributes !== null &&
            typeof attributes === 'object' &&
            !Array.isArray(attributes)
              ? (attributes as SafeJson)
              : {},
        },
      ];
    });
  } catch {
    return [];
  }
}

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

function safeString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Nearest-rank percentile: null for 0 samples and the sole value for 1 sample. */
function percentile(
  values: readonly number[],
  quantile: number,
): number | null {
  if (values.length === 0) return null;
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.max(0, Math.ceil(ordered.length * quantile) - 1)]!;
}

function breakdown(values: readonly string[]): AnalyticsBreakdownRow[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .map(([label, turns]) => ({ label, turns }))
    .sort(
      (left, right) =>
        right.turns - left.turns || left.label.localeCompare(right.label),
    );
}

function percentage(value: number, total: number): number {
  return total === 0 ? 0 : Math.round((value / total) * 100);
}

function perTurn(value: number, turns: number): number {
  return turns === 0 ? 0 : Math.round((value / turns) * 100) / 100;
}

function statusLabel(code: number): 'unset' | 'ok' | 'error' {
  if (code === 2) return 'error';
  if (code === 1) return 'ok';
  return 'unset';
}

const MAX_ANALYTICS_RANGE_MS = 366 * 24 * 60 * 60 * 1_000;

/** Durable access for sanitized span projections. Raw SDK spans never reach this layer. */
export class ObservabilityRepo {
  private readonly retentionMs: number;
  private readonly maxRows: number;
  private readonly now: () => number;
  private readonly onPrune: ObservabilityRepoOptions['onPrune'];

  constructor(
    private readonly db: AppDatabase,
    options: ObservabilityRepoOptions = {},
  ) {
    this.retentionMs = options.retentionMs ?? STORAGE_LIMITS.retentionMs;
    this.maxRows = options.maxRows ?? STORAGE_LIMITS.maxRows;
    this.now = options.now ?? Date.now;
    this.onPrune = options.onPrune;
  }

  async insertBatch(rows: readonly ObservabilitySpanInsert[]): Promise<number> {
    if (rows.length === 0) return 0;
    const batch = rows.slice(0, STORAGE_LIMITS.maxBatchSize).map(toRow);
    const committed = await this.db
      .transaction()
      .execute(async (transaction) => {
        const result = await transaction
          .insertInto('observability_spans')
          .values(batch)
          .onConflict((conflict) =>
            conflict.columns(['trace_id', 'span_id']).doNothing(),
          )
          .executeTakeFirst();
        const expiredResult = await transaction
          .deleteFrom('observability_spans')
          .where('created_at', '<', this.now() - this.retentionMs)
          .executeTakeFirst();
        const overflowResult = await sql`
        DELETE FROM observability_spans
        WHERE rowid IN (
          SELECT rowid FROM observability_spans
          ORDER BY created_at DESC, trace_id DESC, span_id DESC
          LIMIT -1 OFFSET ${this.maxRows}
        )
      `.execute(transaction);
        return {
          inserted: changedRows(result.numInsertedOrUpdatedRows),
          prune: {
            expired: changedRows(expiredResult.numDeletedRows),
            overflow: changedRows(overflowResult.numAffectedRows),
          },
        };
      });
    try {
      this.onPrune?.(committed.prune);
    } catch {
      // Health accounting is deliberately outside the write transaction.
    }
    return committed.inserted;
  }

  /** Count retained sanitized spans for the out-of-band process health projection. */
  async retainedRowCount(): Promise<number> {
    const row = await this.db
      .selectFrom('observability_spans')
      .select((expression) =>
        expression.fn.countAll<number>().as('retainedRows'),
      )
      .executeTakeFirst();
    return row?.retainedRows ?? 0;
  }

  async listByTrace(
    traceId: string,
    limit: number,
  ): Promise<StoredObservabilitySpan[]> {
    if (!/^[0-9a-f]{32}$/i.test(traceId)) return [];
    const boundedLimit = Math.max(1, Math.min(Math.floor(limit), 200));
    const rows = await this.db
      .selectFrom('observability_spans')
      .selectAll()
      .where('trace_id', '=', traceId)
      .orderBy('start_time', 'asc')
      .orderBy('span_id', 'asc')
      .limit(boundedLimit)
      .execute();
    return rows.map(fromRow);
  }

  /**
   * Projects authoritative turn/worker facts with sanitized span-derived timing.
   * The IPC boundary caps the range; the repository repeats no content-bearing reads.
   */
  async summary(query: LocalAnalyticsQuery): Promise<LocalAnalyticsSummary> {
    return this.summaryForScope(query);
  }

  /** Workspace scope never falls back to its project or includes unowned worker evidence. */
  async summaryForWorkspace(
    query: WorkspaceAnalyticsQuery,
  ): Promise<LocalAnalyticsSummary> {
    return this.summaryForScope(query);
  }

  private async summaryForScope(
    query: AnalyticsScopeQuery,
  ): Promise<LocalAnalyticsSummary> {
    if (
      !Number.isSafeInteger(query.startAt) ||
      !Number.isSafeInteger(query.endAt) ||
      query.startAt < 0 ||
      query.startAt >= query.endAt ||
      query.endAt - query.startAt > MAX_ANALYTICS_RANGE_MS
    ) {
      throw new RangeError('analytics range must be between 1 ms and 366 days');
    }
    const turns = await this.db
      .selectFrom('turns')
      .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
      .select([
        'turns.id as turnId',
        'turns.idx as turnIndex',
        'turns.status as status',
        'turns.mode as mode',
        'turns.harness as harness',
        'turns.model as model',
        'turns.started_at as startedAt',
        'turns.ended_at as endedAt',
        'turns.input_tokens as inputTokens',
        'turns.output_tokens as outputTokens',
        'turns.cached_input_tokens as cachedInputTokens',
        'turns.cost_micros as costMicros',
        'turns.context_id as contextId',
      ])
      .where('turns.started_at', '>=', query.startAt)
      .where('turns.started_at', '<', query.endAt)
      .where('turns.reverted_at', 'is', null)
      .where('turns.status', '!=', 'streaming')
      .$if(query.projectId !== undefined, (builder) =>
        builder.where('workspaces.project_id', '=', query.projectId!),
      )
      .$if(query.workspaceId !== undefined, (builder) =>
        builder.where('turns.workspace_id', '=', query.workspaceId!),
      )
      .orderBy('turns.started_at', 'asc')
      .execute();

    const turnSpans = await this.db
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
      .where('observability_spans.name', '=', 'harness.agent.turn')
      .where('turns.started_at', '>=', query.startAt)
      .where('turns.started_at', '<', query.endAt)
      .where('turns.reverted_at', 'is', null)
      .where('turns.status', '!=', 'streaming')
      .$if(query.projectId !== undefined, (builder) =>
        builder.where('workspaces.project_id', '=', query.projectId!),
      )
      .$if(query.workspaceId !== undefined, (builder) =>
        builder.where('turns.workspace_id', '=', query.workspaceId!),
      )
      .orderBy('observability_spans.start_time', 'desc')
      .execute();

    const scheduledRows = await this.db
      .selectFrom('scheduled_tasks')
      .innerJoin('turns', 'turns.id', 'scheduled_tasks.turn_id')
      .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
      .select('turns.id as turnId')
      .where('turns.started_at', '>=', query.startAt)
      .where('turns.started_at', '<', query.endAt)
      .$if(query.projectId !== undefined, (builder) =>
        builder.where('workspaces.project_id', '=', query.projectId!),
      )
      .$if(query.workspaceId !== undefined, (builder) =>
        builder.where('turns.workspace_id', '=', query.workspaceId!),
      )
      .execute();
    const metaRows = await this.db
      .selectFrom('agent_dispatches')
      .innerJoin('turns', 'turns.id', 'agent_dispatches.turn_id')
      .innerJoin('workspaces', 'workspaces.id', 'turns.workspace_id')
      .select('turns.id as turnId')
      .where('turns.started_at', '>=', query.startAt)
      .where('turns.started_at', '<', query.endAt)
      .$if(query.projectId !== undefined, (builder) =>
        builder.where('workspaces.project_id', '=', query.projectId!),
      )
      .$if(query.workspaceId !== undefined, (builder) =>
        builder.where('turns.workspace_id', '=', query.workspaceId!),
      )
      .execute();
    const scheduledTurnIds = new Set(scheduledRows.map((row) => row.turnId));
    const metaTurnIds = new Set(metaRows.map((row) => row.turnId));

    const workers = await this.db
      .selectFrom('worker_invocations')
      .select([
        'status',
        'worker_total_tokens as workerTotalTokens',
        'worker_usage_reported as workerUsageReported',
        'estimated_avoided_tokens as estimatedAvoidedTokens',
        'latency_ms as latencyMs',
      ])
      .where('created_at', '>=', query.startAt)
      .where('created_at', '<', query.endAt)
      .$if(query.projectId !== undefined, (builder) =>
        builder.where('project_id', '=', query.projectId!),
      )
      .$if(query.workspaceId !== undefined, (builder) =>
        builder.where('workspace_id', '=', query.workspaceId!),
      )
      .execute();

    const spanByTurn = new Map<string, (typeof turnSpans)[number]>();
    for (const span of turnSpans) {
      if (span.turnId !== null && !spanByTurn.has(span.turnId)) {
        spanByTurn.set(span.turnId, span);
      }
    }

    const interaction = {
      toolUses: 0,
      fileEdits: 0,
      questions: 0,
      permissionRequests: 0,
      compactions: 0,
    };
    const knowledge = {
      statusReported: 0,
      notConfigured: 0,
      prepared: 0,
      searched: 0,
      read: 0,
      noResults: 0,
      unused: 0,
      fallback: 0,
      failed: 0,
      contextTokens: 0,
    };
    let compactionPreTokens = 0;
    let compactionPostTokens = 0;
    const firstOutputDurations: number[] = [];
    for (const span of spanByTurn.values()) {
      let finalKnowledgeStatus: string | null = null;
      const attributes = safeObject(span.attributesJson);
      interaction.toolUses += safeNumber(attributes['harness.count.tool_uses']);
      interaction.fileEdits += safeNumber(
        attributes['harness.count.file_edits'],
      );
      interaction.questions += safeNumber(
        attributes['harness.count.questions'],
      );
      interaction.permissionRequests += safeNumber(
        attributes['harness.count.permission_requests'],
      );
      interaction.compactions += safeNumber(
        attributes['harness.count.compactions'],
      );
      const firstOutput = attributes['harness.time_to_first_output_ms'];
      if (
        typeof firstOutput === 'number' &&
        Number.isFinite(firstOutput) &&
        firstOutput >= 0
      ) {
        firstOutputDurations.push(firstOutput);
      }
      for (const event of safeEvents(span.eventsJson)) {
        if (event.name === 'harness.agent.context_compacted') {
          compactionPreTokens += safeNumber(
            event.attributes['harness.compaction.pre_tokens'],
          );
          compactionPostTokens += safeNumber(
            event.attributes['harness.compaction.post_tokens'],
          );
        } else if (event.name === 'harness.knowledge.retrieved') {
          knowledge.contextTokens += safeNumber(
            event.attributes['harness.knowledge.context_tokens'],
          );
        } else if (event.name === 'harness.knowledge.status') {
          finalKnowledgeStatus = safeString(
            event.attributes['harness.knowledge.status'],
          );
        }
      }
      if (finalKnowledgeStatus !== null) {
        knowledge.statusReported += 1;
        if (finalKnowledgeStatus === 'not_configured') {
          knowledge.notConfigured += 1;
        } else if (
          finalKnowledgeStatus in knowledge &&
          finalKnowledgeStatus !== 'contextTokens' &&
          finalKnowledgeStatus !== 'statusReported'
        ) {
          knowledge[
            finalKnowledgeStatus as keyof Omit<
              typeof knowledge,
              'contextTokens' | 'statusReported'
            >
          ] += 1;
        }
      }
    }

    const daily = new Map<string, LocalAnalyticsSummary['daily'][number]>();
    const dayMs = 24 * 60 * 60 * 1_000;
    for (
      let cursor = Math.floor(query.startAt / dayMs) * dayMs;
      cursor < query.endAt;
      cursor += dayMs
    ) {
      const day = new Date(cursor).toISOString().slice(0, 10);
      daily.set(day, { day, turns: 0, completed: 0, error: 0, interrupted: 0 });
    }
    for (const turn of turns) {
      const day = new Date(turn.startedAt).toISOString().slice(0, 10);
      const point = daily.get(day);
      if (!point || turn.status === 'streaming') continue;
      point.turns += 1;
      point[turn.status] += 1;
    }

    const completed = turns.filter(
      (turn) => turn.status === 'completed',
    ).length;
    const inputTokens = turns.reduce(
      (sum, turn) => sum + (turn.inputTokens ?? 0),
      0,
    );
    const outputTokens = turns.reduce(
      (sum, turn) => sum + (turn.outputTokens ?? 0),
      0,
    );
    const cachedInputTokens = turns.reduce(
      (sum, turn) => sum + (turn.cachedInputTokens ?? 0),
      0,
    );
    const origins = turns.map((turn) =>
      metaTurnIds.has(turn.turnId)
        ? 'meta'
        : scheduledTurnIds.has(turn.turnId)
          ? 'scheduled'
          : turn.contextId !== null
            ? 'manual'
            : 'unknown',
    );
    const turnDurations = turns.flatMap((turn) =>
      turn.endedAt === null ? [] : [Math.max(0, turn.endedAt - turn.startedAt)],
    );
    const workerLatencies = workers.map((worker) => worker.latencyMs);

    return {
      range: {
        startAt: query.startAt,
        endAt: query.endAt,
        projectId: query.projectId ?? null,
      },
      coverage: {
        eligibleTurns: turns.length,
        instrumentedTurns: spanByTurn.size,
        percentage:
          turns.length === 0
            ? 0
            : Math.round((spanByTurn.size / turns.length) * 100),
      },
      overview: {
        turns: turns.length,
        completed,
        error: turns.filter((turn) => turn.status === 'error').length,
        interrupted: turns.filter((turn) => turn.status === 'interrupted')
          .length,
        estimatedCostMicros: turns.reduce(
          (sum, turn) => sum + (turn.costMicros ?? 0),
          0,
        ),
        inputTokens,
        outputTokens,
        cachedInputTokens,
        completedRate: percentage(completed, turns.length),
        errorRate: percentage(
          turns.filter((turn) => turn.status === 'error').length,
          turns.length,
        ),
        interruptedRate: percentage(
          turns.filter((turn) => turn.status === 'interrupted').length,
          turns.length,
        ),
      },
      performance: {
        turnDurationP50Ms: percentile(turnDurations, 0.5),
        turnDurationP95Ms: percentile(turnDurations, 0.95),
        firstOutputP50Ms: percentile(firstOutputDurations, 0.5),
        firstOutputP95Ms: percentile(firstOutputDurations, 0.95),
      },
      efficiency: {
        cacheReadPercentage:
          inputTokens === 0
            ? 0
            : Math.round((cachedInputTokens / inputTokens) * 100),
        tokensPerCompletedTurn:
          completed === 0
            ? null
            : Math.round((inputTokens + outputTokens) / completed),
        compactions: interaction.compactions,
        compactionPreTokens,
        compactionPostTokens,
      },
      interaction: {
        ...interaction,
        observedTurns: spanByTurn.size,
        toolUsesPerTurn: perTurn(interaction.toolUses, spanByTurn.size),
        fileEditsPerTurn: perTurn(interaction.fileEdits, spanByTurn.size),
        questionsPerTurn: perTurn(interaction.questions, spanByTurn.size),
        permissionRequestsPerTurn: perTurn(
          interaction.permissionRequests,
          spanByTurn.size,
        ),
      },
      knowledge: {
        ...knowledge,
        configuredRate: percentage(
          knowledge.statusReported - knowledge.notConfigured,
          knowledge.statusReported,
        ),
        usedRate: percentage(
          knowledge.searched + knowledge.read,
          Math.max(0, knowledge.statusReported - knowledge.notConfigured),
        ),
        noResultRate: percentage(
          knowledge.noResults,
          Math.max(0, knowledge.statusReported - knowledge.notConfigured),
        ),
        fallbackRate: percentage(
          knowledge.fallback,
          Math.max(0, knowledge.statusReported - knowledge.notConfigured),
        ),
      },
      delegation: {
        calls: workers.length,
        completedCalls: workers.filter((row) => row.status === 'completed')
          .length,
        fallbackCalls: workers.filter((row) => row.status === 'fallback')
          .length,
        failedCalls: workers.filter((row) => row.status === 'failed').length,
        cancelledCalls: workers.filter((row) => row.status === 'cancelled')
          .length,
        workerTokens: workers.reduce(
          (sum, row) => sum + (row.workerTotalTokens ?? 0),
          0,
        ),
        workerUsageReportedCalls: workers.reduce(
          (sum, row) => sum + row.workerUsageReported,
          0,
        ),
        latencyP50Ms: percentile(workerLatencies, 0.5),
        latencyP95Ms: percentile(workerLatencies, 0.95),
        estimatedCoordinatorTokensAvoided: workers.reduce(
          (sum, row) => sum + row.estimatedAvoidedTokens,
          0,
        ),
      },
      daily: [...daily.values()],
      breakdowns: {
        provider: breakdown(turns.map((turn) => turn.harness ?? 'unknown')),
        model: breakdown(turns.map((turn) => turn.model ?? 'unknown')),
        mode: breakdown(turns.map((turn) => turn.mode ?? 'unknown')),
        origin: breakdown(origins),
      },
      recentTraces: turns
        .flatMap((turn) => {
          const span = spanByTurn.get(turn.turnId);
          if (!span || turn.status === 'streaming') return [];
          return [
            {
              traceId: span.traceId,
              displayLabel: `Turn ${turn.turnIndex + 1}`,
              startedAt: turn.startedAt,
              durationMs:
                turn.endedAt === null
                  ? span.durationMs
                  : Math.max(0, turn.endedAt - turn.startedAt),
              outcome: turn.status,
            },
          ];
        })
        .sort((left, right) => right.startedAt - left.startedAt)
        .slice(0, 20),
    };
  }

  async traceDetail(
    traceId: string,
  ): Promise<LocalAnalyticsTraceDetail | null> {
    const spans = await this.listByTrace(traceId, 200);
    if (spans.length === 0) return null;
    const traceStart = Math.min(...spans.map((span) => span.startTime));
    const traceEnd = Math.max(...spans.map((span) => span.endTime));
    const turnSpan = spans.find((span) => span.localEntityType === 'turn');
    const turn = turnSpan?.localEntityId
      ? await this.db
          .selectFrom('turns')
          .select(['idx', 'started_at as startedAt'])
          .where('id', '=', turnSpan.localEntityId)
          .executeTakeFirst()
      : undefined;
    return {
      traceId,
      displayLabel: turn ? `Turn ${turn.idx + 1}` : 'Local trace',
      startedAt: turn?.startedAt ?? traceStart,
      durationMs: Math.max(0, traceEnd - traceStart),
      spans: spans.map((span) => {
        const attributes = safeObject(span.attributesJson);
        return {
          spanId: span.spanId,
          parentSpanId: span.parentSpanId,
          name: span.name,
          startOffsetMs: Math.max(0, span.startTime - traceStart),
          durationMs: span.durationMs,
          status: statusLabel(span.statusCode),
          operation:
            safeString(attributes['harness.worker.operation']) ??
            safeString(attributes['gen_ai.operation.name']),
          outcome:
            safeString(attributes['harness.turn.outcome']) ??
            safeString(attributes['harness.worker.outcome']) ??
            safeString(attributes['harness.operation.outcome']),
          provider:
            safeString(attributes['harness.agent.provider']) ??
            safeString(attributes['gen_ai.provider.name']),
          model: safeString(attributes['gen_ai.request.model']),
          errorType: span.errorType,
        };
      }),
      events: spans
        .flatMap((span) =>
          safeEvents(span.eventsJson).map((event) => ({
            name: event.name,
            offsetMs: Math.max(0, event.timeMs - traceStart),
            category:
              safeString(event.attributes['harness.tool.category']) ??
              safeString(event.attributes['harness.knowledge.operation']),
            count: (() => {
              const count = event.attributes['harness.question.count'];
              return typeof count === 'number' && Number.isFinite(count)
                ? count
                : null;
            })(),
            status: safeString(event.attributes['harness.knowledge.status']),
          })),
        )
        .sort((left, right) => left.offsetMs - right.offsetMs)
        .slice(0, 200),
    };
  }

  async traceDetailForWorkspace(
    traceId: string,
    workspaceId: string,
  ): Promise<LocalAnalyticsTraceDetail | null> {
    const ownedTurn = await this.db
      .selectFrom('observability_spans')
      .innerJoin('turns', 'turns.id', 'observability_spans.local_entity_id')
      .select('observability_spans.span_id')
      .where('observability_spans.trace_id', '=', traceId)
      .where('observability_spans.local_entity_type', '=', 'turn')
      .where('observability_spans.name', '=', 'harness.agent.turn')
      .where('turns.workspace_id', '=', workspaceId)
      .executeTakeFirst();
    if (ownedTurn === undefined) return null;
    return this.traceDetail(traceId);
  }

  async prune(
    now = Date.now(),
  ): Promise<{ expired: number; overflow: number }> {
    const expiredResult = await this.db
      .deleteFrom('observability_spans')
      .where('created_at', '<', now - this.retentionMs)
      .executeTakeFirst();
    const overflowResult = await sql`
      DELETE FROM observability_spans
      WHERE rowid IN (
        SELECT rowid FROM observability_spans
        ORDER BY created_at DESC, trace_id DESC, span_id DESC
        LIMIT -1 OFFSET ${this.maxRows}
      )
    `.execute(this.db);
    return {
      expired: changedRows(expiredResult.numDeletedRows),
      overflow: changedRows(overflowResult.numAffectedRows),
    };
  }

  async clear(): Promise<number> {
    const result = await this.db
      .deleteFrom('observability_spans')
      .executeTakeFirst();
    return changedRows(result.numDeletedRows);
  }
}
