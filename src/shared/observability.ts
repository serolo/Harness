// Pure, fixed-shape DTOs for bounded on-device analytics. Stored OTEL JSON is
// intentionally not part of this renderer-facing contract.

export interface LocalAnalyticsQuery {
  startAt: number;
  endAt: number;
  projectId?: string;
}

export interface AnalyticsBreakdownRow {
  label: string;
  turns: number;
}

export interface AnalyticsDailyPoint {
  day: string;
  turns: number;
  completed: number;
  error: number;
  interrupted: number;
}

export interface LocalAnalyticsSummary {
  range: { startAt: number; endAt: number; projectId: string | null };
  coverage: {
    eligibleTurns: number;
    instrumentedTurns: number;
    percentage: number;
  };
  overview: {
    turns: number;
    completed: number;
    error: number;
    interrupted: number;
    estimatedCostMicros: number;
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
    completedRate: number;
    errorRate: number;
    interruptedRate: number;
  };
  performance: {
    turnDurationP50Ms: number | null;
    turnDurationP95Ms: number | null;
    firstOutputP50Ms: number | null;
    firstOutputP95Ms: number | null;
  };
  efficiency: {
    cacheReadPercentage: number;
    tokensPerCompletedTurn: number | null;
    compactions: number;
    compactionPreTokens: number;
    compactionPostTokens: number;
  };
  interaction: {
    observedTurns: number;
    toolUses: number;
    fileEdits: number;
    questions: number;
    permissionRequests: number;
    compactions: number;
    toolUsesPerTurn: number;
    fileEditsPerTurn: number;
    questionsPerTurn: number;
    permissionRequestsPerTurn: number;
  };
  knowledge: {
    statusReported: number;
    notConfigured: number;
    prepared: number;
    searched: number;
    read: number;
    noResults: number;
    unused: number;
    fallback: number;
    failed: number;
    contextTokens: number;
    configuredRate: number;
    usedRate: number;
    noResultRate: number;
    fallbackRate: number;
  };
  delegation: {
    calls: number;
    completedCalls: number;
    fallbackCalls: number;
    failedCalls: number;
    cancelledCalls: number;
    workerTokens: number;
    workerUsageReportedCalls: number;
    latencyP50Ms: number | null;
    latencyP95Ms: number | null;
    estimatedCoordinatorTokensAvoided: number;
  };
  daily: AnalyticsDailyPoint[];
  breakdowns: {
    provider: AnalyticsBreakdownRow[];
    model: AnalyticsBreakdownRow[];
    mode: AnalyticsBreakdownRow[];
    origin: AnalyticsBreakdownRow[];
  };
  recentTraces: Array<{
    traceId: string;
    displayLabel: string;
    startedAt: number;
    durationMs: number;
    outcome: 'completed' | 'error' | 'interrupted';
  }>;
}

export interface LocalAnalyticsTraceDetail {
  traceId: string;
  displayLabel: string;
  startedAt: number;
  durationMs: number;
  spans: Array<{
    spanId: string;
    parentSpanId: string | null;
    name: string;
    startOffsetMs: number;
    durationMs: number;
    status: 'unset' | 'ok' | 'error';
    operation: string | null;
    outcome: string | null;
    provider: string | null;
    model: string | null;
    errorType: string | null;
  }>;
  events: Array<{
    name: string;
    offsetMs: number;
    category: string | null;
    count: number | null;
    status: string | null;
  }>;
}

/** Fixed workspace scope for bounded on-device analytics. APPEND-ONLY. */
export interface WorkspaceAnalyticsQuery {
  workspaceId: string;
  startAt: number;
  endAt: number;
}

// --- Decision-focused local analytics v2 (APPEND-ONLY) ---------------------

/** Schema version for the evidence-aware analytics contract. APPEND-ONLY. */
export const LOCAL_ANALYTICS_SCHEMA_VERSION = 2 as const;

export type LocalAnalyticsEvidence =
  'measured' | 'estimated' | 'association' | 'partial' | 'unavailable';

export type LocalAnalyticsMetricSource =
  | 'turns'
  | 'sanitized_spans'
  | 'turn_events'
  | 'worker_invocations'
  | 'scheduled_tasks'
  | 'meta_runs'
  | 'meta_dispatches'
  | 'process_health'
  | 'provider_native';

export type LocalAnalyticsMetricUnit =
  | 'count'
  | 'percent'
  | 'milliseconds'
  | 'timestamp_ms'
  | 'tokens'
  | 'bytes'
  | 'usd_micros';

export type LocalAnalyticsScope =
  | { kind: 'all' }
  | { kind: 'project'; projectId: string }
  | { kind: 'workspace'; workspaceId: string };

export type LocalAnalyticsPanel =
  | 'cost_tokens'
  | 'speed_reliability'
  | 'interactions_context'
  | 'knowledge_delegation'
  | 'automation_agents'
  | 'data_trust'
  | 'traces';

export type LocalAnalyticsDimension =
  'provider' | 'model' | 'mode' | 'origin' | 'effort';

/**
 * Stable IDs are deliberately provider-neutral. Unsupported values stay in the
 * catalog so the UI can explain why they are unavailable instead of showing 0.
 */
export type LocalAnalyticsMetricId =
  | 'turns.total'
  | 'turns.completed'
  | 'turns.error'
  | 'turns.interrupted'
  | 'turns.watchdog'
  | 'tokens.input'
  | 'tokens.output'
  | 'tokens.cache_read'
  | 'tokens.cache_write'
  | 'tokens.per_completed_turn'
  | 'cost.estimated'
  | 'cost.per_completed_turn'
  | 'coverage.priced_turns'
  | 'coverage.usage_reported'
  | 'latency.turn_p50'
  | 'latency.turn_p95'
  | 'latency.first_visible_output_p50'
  | 'latency.first_visible_output_p95'
  | 'interaction.tool_uses'
  | 'interaction.file_edits'
  | 'interaction.questions'
  | 'interaction.permission_requests'
  | 'interaction.todo_updates'
  | 'context.reported_tokens'
  | 'context.compactions'
  | 'context.compaction_duration'
  | 'context.compaction_reduction'
  | 'knowledge.configured'
  | 'knowledge.used'
  | 'knowledge.no_results'
  | 'knowledge.fallback'
  | 'knowledge.context_tokens'
  | 'knowledge.extractions'
  | 'knowledge.proposals'
  | 'knowledge.rejections'
  | 'workers.calls'
  | 'workers.completed'
  | 'workers.fallback'
  | 'workers.tokens'
  | 'workers.latency_p50'
  | 'workers.estimated_coordinator_tokens_avoided'
  | 'scheduled.done'
  | 'scheduled.missed'
  | 'scheduled.error'
  | 'scheduled.queue_delay'
  | 'scheduled.limit_resume'
  | 'agents.runs'
  | 'agents.completed'
  | 'agents.dispatches'
  | 'agents.dispatch_duration'
  | 'agents.fan_out'
  | 'skills.available'
  | 'skills.accessed'
  | 'skills.reported'
  | 'post_turn.checkpoint_duration'
  | 'post_turn.diff_duration'
  | 'post_turn.checks_duration'
  | 'post_turn.knowledge_duration'
  | 'coverage.turn_spans'
  | 'coverage.models'
  | 'coverage.first_visible_output'
  | 'coverage.knowledge'
  | 'coverage.worker_usage'
  | 'coverage.post_turn'
  | 'health.export_failures'
  | 'health.truncated_spans'
  | 'health.pruned_spans'
  | 'health.retention_pressure'
  | 'provider.api_calls'
  | 'provider.api_latency'
  | 'provider.true_ttft'
  | 'provider.retries'
  | 'provider.refusals'
  | 'provider.tool_success'
  | 'provider.tool_duration'
  | 'provider.permission_wait'
  | 'provider.active_user_time'
  | 'provider.exact_billed_cost'
  | 'provider.ai_authored_lines'
  | 'provider.task_quality'
  | 'errors.provider'
  | 'errors.application'
  | 'errors.watchdog'
  | 'interaction.file_edits_create'
  | 'interaction.file_edits_modify'
  | 'interaction.file_edits_delete'
  | 'knowledge.searches'
  | 'knowledge.reads'
  | 'knowledge.results'
  | 'knowledge.truncated'
  | 'workers.failed'
  | 'workers.cancelled'
  | 'workers.input_bytes'
  | 'workers.output_bytes'
  | 'agents.failed'
  | 'agents.cancelled'
  | 'agents.dispatch_failed'
  | 'agents.max_depth'
  | 'post_turn.checkpoint_errors'
  | 'post_turn.diff_errors'
  | 'post_turn.checks_errors'
  | 'post_turn.knowledge_errors'
  | 'health.export_attempts'
  | 'health.export_successes'
  | 'health.rejected_spans'
  | 'health.last_successful_export_at'
  | 'health.dropped_spans';

export interface LocalAnalyticsMetricDefinition {
  id: LocalAnalyticsMetricId;
  label: string;
  unit: LocalAnalyticsMetricUnit;
  evidence: LocalAnalyticsEvidence;
  source: LocalAnalyticsMetricSource;
  supportedScopes: readonly LocalAnalyticsScope['kind'][];
  exportable: boolean;
  /** Development-status OTEL name when Harness measures the same boundary. */
  otelName?: string;
  /** Human-readable denominator required to interpret a rate or per-unit value. */
  denominator?: string;
  unavailableReason?: string;
}

export interface LocalAnalyticsCoverage {
  eligible: number;
  observed: number;
  percentage: number;
  status: 'complete' | 'partial' | 'unavailable';
  note?: string;
}

export interface LocalAnalyticsMetricValue {
  metricId: LocalAnalyticsMetricId;
  evidence: LocalAnalyticsEvidence;
  value: number | null;
  unit: LocalAnalyticsMetricUnit;
  coverage: LocalAnalyticsCoverage;
}

export interface LocalAnalyticsDashboardQuery {
  scope: LocalAnalyticsScope;
  startAt: number;
  endAt: number;
  comparison: 'none' | 'previous_period';
}

export interface LocalAnalyticsPanelQuery extends LocalAnalyticsDashboardQuery {
  panel: LocalAnalyticsPanel;
  dimension?: LocalAnalyticsDimension;
  /** Requested row count; the main process applies its own smaller hard cap. */
  limit?: number;
}

export interface LocalAnalyticsTrendPoint {
  bucketStart: number;
  values: Array<{
    metricId: LocalAnalyticsMetricId;
    value: number | null;
    observed: number;
  }>;
}

export interface LocalAnalyticsComparisonRow {
  label: string;
  sampleSize: number;
  metrics: LocalAnalyticsMetricValue[];
  /** Rows beyond the fixed top-N limit are combined without exposing their labels. */
  isOther: boolean;
}

export interface LocalAnalyticsAssociation {
  label: string;
  sampleSize: number;
  eligible: boolean;
  explanation: string;
  metrics: LocalAnalyticsMetricValue[];
  /** Explicit matched/unmatched cohorts; absent on legacy projections. APPEND-ONLY. */
  cohorts?: Array<{
    label: string;
    sampleSize: number;
    eligible: boolean;
    metrics: LocalAnalyticsMetricValue[];
  }>;
}

/** Current versus previous-period evidence for one stable metric. APPEND-ONLY. */
export interface LocalAnalyticsPeriodComparison {
  metricId: LocalAnalyticsMetricId;
  current: number | null;
  previous: number | null;
  delta: number | null;
  unit: LocalAnalyticsMetricUnit;
}

export interface LocalAnalyticsTraceRow {
  traceId: string;
  displayLabel: string;
  startedAt: number;
  durationMs: number;
  outcome: 'completed' | 'error' | 'interrupted' | 'watchdog';
  provider: string | null;
  requestedModel: string | null;
  resolvedModel: string | null;
  origin: 'manual' | 'scheduled' | 'meta' | 'unknown';
  firstVisibleOutputMs: number | null;
}

export interface LocalAnalyticsDashboard {
  schemaVersion: typeof LOCAL_ANALYTICS_SCHEMA_VERSION;
  scope: LocalAnalyticsScope;
  range: { startAt: number; endAt: number };
  previousRange: { startAt: number; endAt: number } | null;
  metrics: LocalAnalyticsMetricValue[];
  catalog: LocalAnalyticsMetricDefinition[];
  periodComparisons?: LocalAnalyticsPeriodComparison[];
}

export interface LocalAnalyticsPanelData {
  schemaVersion: typeof LOCAL_ANALYTICS_SCHEMA_VERSION;
  scope: LocalAnalyticsScope;
  range: { startAt: number; endAt: number };
  panel: LocalAnalyticsPanel;
  metrics: LocalAnalyticsMetricValue[];
  trends: LocalAnalyticsTrendPoint[];
  comparisons: LocalAnalyticsComparisonRow[];
  associations: LocalAnalyticsAssociation[];
  traces: LocalAnalyticsTraceRow[];
  periodComparisons?: LocalAnalyticsPeriodComparison[];
}

export interface ScopedAnalyticsTraceQuery {
  scope: LocalAnalyticsScope;
  traceId: string;
}

export interface LocalAnalyticsTraceDetailV2 extends LocalAnalyticsTraceDetail {
  scope: LocalAnalyticsScope;
  requestedModel: string | null;
  resolvedModel: string | null;
  origin: 'manual' | 'scheduled' | 'meta' | 'unknown';
  firstVisibleOutputMs: number | null;
}
