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
