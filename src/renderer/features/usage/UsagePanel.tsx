import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Trash2,
} from 'lucide-react';
import type { MonthlyUsage } from '@shared/billing';
import type { MonthlyWorkerDelegationUsage } from '@shared/delegation';
import type {
  AnalyticsBreakdownRow,
  LocalAnalyticsSummary,
  LocalAnalyticsTraceDetail,
} from '@shared/observability';
import { formatUsdMicros } from '@shared/billing';
import { invoke } from '@renderer/ipc';
import { IconButton } from '@renderer/components/ui';

export interface UsagePanelProps {
  onClose: () => void;
  projectId?: string | null;
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthRequest(date: Date): {
  month: string;
  startAt: number;
  endAt: number;
} {
  return {
    month: monthKey(date),
    startAt: new Date(date.getFullYear(), date.getMonth(), 1).getTime(),
    endAt: new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime(),
  };
}

function shiftMonth(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function modelColor(index: number): string {
  return ['bg-accent', 'bg-ok', 'bg-warn', 'bg-danger', 'bg-fg-3'][index % 5];
}

export function UsagePanel({
  onClose,
  projectId = null,
}: UsagePanelProps): React.JSX.Element {
  const [month, setMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const [usage, setUsage] = useState<MonthlyUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [delegation, setDelegation] =
    useState<MonthlyWorkerDelegationUsage | null>(null);
  const [delegationError, setDelegationError] = useState<string | null>(null);
  const [view, setView] = useState<'usage' | 'analytics'>('usage');
  const request = useMemo(() => monthRequest(month), [month]);

  useEffect(() => {
    let active = true;
    setUsage(null);
    setError(null);
    void invoke('usage:monthly', request)
      .then((result) => {
        if (active) setUsage(result);
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      active = false;
    };
  }, [request]);

  useEffect(() => {
    let active = true;
    setDelegation(null);
    setDelegationError(null);
    if (projectId === null) return () => undefined;
    void invoke('delegation:monthly', { projectId, ...request })
      .then((result) => {
        if (active) setDelegation(result);
      })
      .catch((reason: unknown) => {
        if (active) {
          setDelegationError(
            reason instanceof Error ? reason.message : String(reason),
          );
        }
      });
    return () => {
      active = false;
    };
  }, [projectId, request]);

  const title = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
  }).format(month);
  const currentMonth = monthKey(new Date());

  return (
    <div
      className="flex h-[720px] max-h-[86vh] flex-col"
      data-testid="usage-panel"
    >
      <header className="flex items-center gap-3 border-b border-border-1 px-5 py-4">
        <IconButton label="Close usage" size="sm" onClick={onClose}>
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </IconButton>
        <div>
          <h1 className="font-display text-lg font-semibold text-fg-1">
            Usage
          </h1>
          <p className="text-xs text-fg-3">
            Coordinator usage and project delegation evidence
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <IconButton
            label="Previous month"
            size="sm"
            onClick={() => setMonth((value) => shiftMonth(value, -1))}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </IconButton>
          <span className="min-w-36 text-center text-sm text-fg-2">
            {title}
          </span>
          <IconButton
            label="Next month"
            size="sm"
            disabled={request.month >= currentMonth}
            onClick={() => setMonth((value) => shiftMonth(value, 1))}
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </IconButton>
        </div>
      </header>

      <nav
        className="flex gap-1 border-b border-border-1 px-5 py-2"
        aria-label="Usage views"
      >
        {(['usage', 'analytics'] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize ${
              view === item
                ? 'bg-accent/15 text-accent'
                : 'text-fg-3 hover:bg-bg-3 hover:text-fg-2'
            }`}
            aria-current={view === item ? 'page' : undefined}
            onClick={() => setView(item)}
          >
            {item}
          </button>
        ))}
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {view === 'analytics' ? (
          <AnalyticsView request={request} projectId={projectId} />
        ) : (
          <>
            {error ? <p className="text-sm text-danger">{error}</p> : null}
            {!usage && !error ? (
              <p className="text-sm text-fg-3">Loading usage…</p>
            ) : null}
            {usage ? (
              <div className="space-y-6">
                <div className="grid grid-cols-3 gap-3">
                  <Metric
                    label="Estimated spend"
                    value={formatUsdMicros(usage.totalCostMicros)}
                  />
                  <Metric label="Turns" value={String(usage.turns)} />
                  <Metric
                    label="Tokens"
                    value={new Intl.NumberFormat().format(
                      usage.inputTokens + usage.outputTokens,
                    )}
                  />
                </div>

                <section className="rounded-2 border border-border-1 bg-surface-panel p-5">
                  <h2 className="mb-1 font-display text-sm font-semibold text-fg-1">
                    Spend by model
                  </h2>
                  <p className="mb-5 text-xs text-fg-3">
                    Each segment represents its share of this month’s estimate.
                  </p>
                  {usage.models.length === 0 ? (
                    <p className="py-8 text-center text-sm text-fg-3">
                      No priced usage for this month.
                    </p>
                  ) : (
                    <>
                      <div
                        className="mb-5 flex h-4 overflow-hidden rounded-full bg-bg-3"
                        role="img"
                        aria-label={`Estimated spend by model for ${title}`}
                      >
                        {usage.models.map((row, index) => (
                          <span
                            key={`${row.harness}:${row.model}`}
                            className={modelColor(index)}
                            style={{
                              width: `${(row.costMicros / usage.totalCostMicros) * 100}%`,
                            }}
                          />
                        ))}
                      </div>
                      <div className="divide-y divide-border-1">
                        {usage.models.map((row, index) => (
                          <div
                            key={`${row.harness}:${row.model}`}
                            className="flex items-center gap-3 py-3"
                          >
                            <span
                              className={`h-2.5 w-2.5 rounded-full ${modelColor(index)}`}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-fg-1">
                                {row.model}
                              </p>
                              <p className="text-xs text-fg-3">
                                {row.harness.replace('_', ' ')} · {row.turns}{' '}
                                turns ·{' '}
                                {new Intl.NumberFormat().format(
                                  row.inputTokens + row.outputTokens,
                                )}{' '}
                                tokens
                              </p>
                            </div>
                            <span className="font-mono text-sm text-fg-2">
                              {formatUsdMicros(row.costMicros)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </section>

                {usage.unpricedTurns > 0 ? (
                  <p className="rounded-2 border border-warn/30 bg-warn/10 px-4 py-3 text-xs text-warn">
                    {usage.unpricedTurns} turn
                    {usage.unpricedTurns === 1 ? '' : 's'} could not be priced
                    because the exact model or rate was unavailable.
                  </p>
                ) : null}
                <p className="text-xs leading-relaxed text-fg-3">
                  Estimates use public standard API token rates. Subscription
                  plans, regional processing, long-context tiers, tools, and
                  provider credits can make the amount differ from an invoice.
                </p>
              </div>
            ) : null}
            <DelegationUsageSection
              projectSelected={projectId !== null}
              usage={delegation}
              error={delegationError}
            />
          </>
        )}
      </div>
    </div>
  );
}

function AnalyticsView({
  request,
  projectId,
}: {
  request: ReturnType<typeof monthRequest>;
  projectId: string | null;
}): React.JSX.Element {
  const [summary, setSummary] = useState<LocalAnalyticsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trace, setTrace] = useState<LocalAnalyticsTraceDetail | null>(null);
  const [traceLoading, setTraceLoading] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [cleared, setCleared] = useState(false);

  useEffect(() => {
    let active = true;
    setSummary(null);
    setError(null);
    setTrace(null);
    setCleared(false);
    void invoke('observability:summary', {
      startAt: request.startAt,
      endAt: request.endAt,
      ...(projectId === null ? {} : { projectId }),
    })
      .then((result) => {
        if (active) setSummary(result);
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      });
    return () => {
      active = false;
    };
  }, [projectId, request]);

  async function openTrace(traceId: string): Promise<void> {
    setTraceLoading(true);
    setError(null);
    try {
      setTrace(await invoke('observability:trace', { traceId }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setTraceLoading(false);
    }
  }

  async function clearLocalAnalytics(): Promise<void> {
    setClearing(true);
    setError(null);
    try {
      await invoke('observability:clearLocalData', undefined);
      setTrace(null);
      setCleared(true);
      setConfirmClear(false);
      setSummary((current) =>
        current
          ? {
              ...current,
              coverage: {
                ...current.coverage,
                instrumentedTurns: 0,
                percentage: 0,
              },
              performance: {
                ...current.performance,
                firstOutputP50Ms: null,
                firstOutputP95Ms: null,
              },
              interaction: {
                observedTurns: 0,
                toolUses: 0,
                fileEdits: 0,
                questions: 0,
                permissionRequests: 0,
                compactions: 0,
                toolUsesPerTurn: 0,
                fileEditsPerTurn: 0,
                questionsPerTurn: 0,
                permissionRequestsPerTurn: 0,
              },
              knowledge: {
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
                configuredRate: 0,
                usedRate: 0,
                noResultRate: 0,
                fallbackRate: 0,
              },
              efficiency: {
                ...current.efficiency,
                compactions: 0,
                compactionPreTokens: 0,
                compactionPostTokens: 0,
              },
              recentTraces: [],
            }
          : current,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setClearing(false);
    }
  }

  if (error && summary === null) {
    return <p className="text-sm text-danger">{error}</p>;
  }
  if (summary === null) {
    return <p className="text-sm text-fg-3">Loading local analytics…</p>;
  }

  const number = new Intl.NumberFormat();
  const completionRate = percentage(
    summary.overview.completed,
    summary.overview.turns,
  );
  const maximumDailyTurns = Math.max(
    1,
    ...summary.daily.map((point) => point.turns),
  );

  return (
    <div className="space-y-6" data-testid="local-analytics">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-2xs font-semibold uppercase tracking-caps text-accent">
            On-device only
          </p>
          <h2 className="mt-1 font-display text-lg font-semibold text-fg-1">
            Local analytics
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-fg-3">
            Billing and outcomes come from saved turns. Instrumentation adds
            timing, coverage, and content-free operation detail.
          </p>
        </div>
        {!confirmClear ? (
          <button
            type="button"
            className="flex items-center gap-2 rounded-md border border-border-1 px-3 py-2 text-xs text-fg-3 hover:border-danger/50 hover:text-danger"
            onClick={() => setConfirmClear(true)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Clear local analytics
          </button>
        ) : (
          <div className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-xs">
            <p className="text-fg-2">Delete derived spans only?</p>
            <p className="mt-1 text-fg-3">
              Chat, usage, and worker evidence stay intact.
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="rounded-md bg-danger px-3 py-1.5 font-medium text-white disabled:opacity-50"
                disabled={clearing}
                onClick={() => void clearLocalAnalytics()}
              >
                {clearing ? 'Clearing…' : 'Confirm clear'}
              </button>
              <button
                type="button"
                className="rounded-md border border-border-1 px-3 py-1.5 text-fg-2"
                disabled={clearing}
                onClick={() => setConfirmClear(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {cleared ? (
        <p className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-3 text-xs text-ok">
          Local instrumentation history cleared. Authoritative turn, billing,
          and delegation facts remain below.
        </p>
      ) : null}

      {summary.overview.turns === 0 ? (
        <div className="rounded-2 border border-border-1 bg-surface-panel px-5 py-12 text-center">
          <Activity className="mx-auto h-6 w-6 text-fg-3" aria-hidden />
          <p className="mt-3 text-sm text-fg-2">
            No completed turns in this month.
          </p>
          <p className="mt-1 text-xs text-fg-3">
            Analytics appear after a turn completes.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric
              label="Turns"
              value={number.format(summary.overview.turns)}
            />
            <Metric label="Completion" value={`${completionRate}%`} />
            <Metric
              label="Estimated spend"
              value={formatUsdMicros(summary.overview.estimatedCostMicros)}
            />
            <Metric
              label="Instrumentation"
              value={`${summary.coverage.percentage}%`}
            />
          </div>

          <section className="grid gap-3 lg:grid-cols-2">
            <AnalyticsCard
              title="Reliability"
              subtitle="Authoritative saved turn outcomes"
            >
              <MetricGrid
                rows={[
                  [
                    'Completed',
                    `${number.format(summary.overview.completed)} (${summary.overview.completedRate}%)`,
                  ],
                  [
                    'Errors',
                    `${number.format(summary.overview.error)} (${summary.overview.errorRate}%)`,
                  ],
                  [
                    'Interrupted',
                    `${number.format(summary.overview.interrupted)} (${summary.overview.interruptedRate}%)`,
                  ],
                  [
                    'Coverage',
                    `${summary.coverage.instrumentedTurns}/${summary.coverage.eligibleTurns} turns`,
                  ],
                ]}
              />
              {summary.coverage.percentage < 100 ? (
                <p className="mt-4 rounded-md bg-warn/10 px-3 py-2 text-xs text-warn">
                  Some turns have no completed span. Outcome totals still
                  include them.
                </p>
              ) : null}
            </AnalyticsCard>
            <AnalyticsCard
              title="Performance"
              subtitle="Nearest-rank p50 and p95"
            >
              <MetricGrid
                rows={[
                  [
                    'Turn p50',
                    formatOptionalLatency(
                      summary.performance.turnDurationP50Ms,
                    ),
                  ],
                  [
                    'Turn p95',
                    formatOptionalLatency(
                      summary.performance.turnDurationP95Ms,
                    ),
                  ],
                  [
                    'First output p50',
                    formatOptionalLatency(summary.performance.firstOutputP50Ms),
                  ],
                  [
                    'First output p95',
                    formatOptionalLatency(summary.performance.firstOutputP95Ms),
                  ],
                ]}
              />
            </AnalyticsCard>
          </section>

          <AnalyticsCard title="Daily trend" subtitle="Turns by UTC start day">
            <div
              className="flex h-32 items-end gap-1 border-b border-border-1"
              role="img"
              aria-label={`${summary.overview.turns} turns across ${summary.daily.length} daily buckets`}
            >
              {summary.daily.map((point) => (
                <div
                  key={point.day}
                  className="group flex min-w-0 flex-1 flex-col items-center justify-end"
                  title={`${point.day}: ${point.turns} turns, ${point.completed} completed, ${point.error} errors, ${point.interrupted} interrupted`}
                >
                  <span className="sr-only">
                    {point.day}: {point.turns} turns
                  </span>
                  <span
                    className="w-full max-w-5 rounded-t-sm bg-accent/80 group-hover:bg-accent"
                    style={{
                      height: `${Math.max(2, (point.turns / maximumDailyTurns) * 112)}px`,
                    }}
                  />
                </div>
              ))}
            </div>
          </AnalyticsCard>

          <section className="grid gap-3 md:grid-cols-2">
            <BreakdownCard
              title="Providers"
              rows={summary.breakdowns.provider}
            />
            <BreakdownCard title="Models" rows={summary.breakdowns.model} />
            <BreakdownCard title="Modes" rows={summary.breakdowns.mode} />
            <BreakdownCard title="Origins" rows={summary.breakdowns.origin} />
          </section>

          <section className="grid gap-3 lg:grid-cols-2">
            <AnalyticsCard
              title="Efficiency"
              subtitle="Usage facts plus compaction events"
            >
              <MetricGrid
                rows={[
                  [
                    'Cache read share',
                    `${summary.efficiency.cacheReadPercentage}%`,
                  ],
                  [
                    'Tokens / completed turn',
                    summary.efficiency.tokensPerCompletedTurn === null
                      ? '—'
                      : number.format(
                          summary.efficiency.tokensPerCompletedTurn,
                        ),
                  ],
                  [
                    'Compactions',
                    number.format(summary.efficiency.compactions),
                  ],
                  [
                    'Compaction reduction',
                    number.format(
                      Math.max(
                        0,
                        summary.efficiency.compactionPreTokens -
                          summary.efficiency.compactionPostTokens,
                      ),
                    ),
                  ],
                ]}
              />
            </AnalyticsCard>
            <AnalyticsCard
              title="Interaction"
              subtitle={`Content-free event counters across ${summary.interaction.observedTurns} instrumented turns`}
            >
              <MetricGrid
                rows={[
                  [
                    'Tool uses',
                    `${number.format(summary.interaction.toolUses)} · ${summary.interaction.toolUsesPerTurn}/turn`,
                  ],
                  [
                    'File edits',
                    `${number.format(summary.interaction.fileEdits)} · ${summary.interaction.fileEditsPerTurn}/turn`,
                  ],
                  [
                    'Questions',
                    `${number.format(summary.interaction.questions)} · ${summary.interaction.questionsPerTurn}/turn`,
                  ],
                  [
                    'Permission requests',
                    `${number.format(summary.interaction.permissionRequests)} · ${summary.interaction.permissionRequestsPerTurn}/turn`,
                  ],
                ]}
              />
            </AnalyticsCard>
            <AnalyticsCard
              title="Knowledge"
              subtitle={`Retrieval lifecycle from ${summary.knowledge.statusReported} reported statuses, never query text`}
            >
              <MetricGrid
                rows={[
                  [
                    'Configured / used',
                    `${summary.knowledge.configuredRate}% / ${summary.knowledge.usedRate}%`,
                  ],
                  ['Prepared', number.format(summary.knowledge.prepared)],
                  [
                    'Searched / read',
                    `${summary.knowledge.searched} / ${summary.knowledge.read}`,
                  ],
                  [
                    'No result / unused',
                    `${summary.knowledge.noResults} / ${summary.knowledge.unused} · ${summary.knowledge.noResultRate}% no result`,
                  ],
                  [
                    'Fallback / failed',
                    `${summary.knowledge.fallback} / ${summary.knowledge.failed} · ${summary.knowledge.fallbackRate}% fallback`,
                  ],
                  [
                    'Context tokens',
                    number.format(summary.knowledge.contextTokens),
                  ],
                ]}
              />
            </AnalyticsCard>
            <AnalyticsCard
              title="Delegation"
              subtitle="Worker facts; avoided tokens are estimated"
            >
              <MetricGrid
                rows={[
                  ['Calls', number.format(summary.delegation.calls)],
                  [
                    'Success / fallback',
                    `${summary.delegation.completedCalls} / ${summary.delegation.fallbackCalls}`,
                  ],
                  [
                    'Worker tokens (actual)',
                    summary.delegation.workerUsageReportedCalls === 0
                      ? '—'
                      : number.format(summary.delegation.workerTokens),
                  ],
                  [
                    'Latency p50 / p95',
                    `${formatOptionalLatency(summary.delegation.latencyP50Ms)} / ${formatOptionalLatency(summary.delegation.latencyP95Ms)}`,
                  ],
                  [
                    'Coordinator tokens avoided (estimate)',
                    `≈${number.format(summary.delegation.estimatedCoordinatorTokensAvoided)}`,
                  ],
                ]}
              />
            </AnalyticsCard>
          </section>

          <AnalyticsCard
            title="Content-free waterfall"
            subtitle="Named local operations and relative timing only"
          >
            {summary.recentTraces.length === 0 ? (
              <p className="py-6 text-center text-sm text-fg-3">
                No instrumented turns in this range.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {summary.recentTraces.map((row) => (
                  <button
                    key={row.traceId}
                    type="button"
                    className="rounded-md border border-border-1 px-3 py-2 text-left text-xs text-fg-2 hover:border-accent/50"
                    onClick={() => void openTrace(row.traceId)}
                  >
                    <span className="font-medium text-fg-1">
                      {row.displayLabel}
                    </span>
                    <span className="ml-2 capitalize text-fg-3">
                      {row.outcome}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {traceLoading ? (
              <p className="mt-4 text-xs text-fg-3">Loading trace…</p>
            ) : null}
            {trace ? <TraceWaterfall trace={trace} /> : null}
          </AnalyticsCard>
        </>
      )}
    </div>
  );
}

function AnalyticsCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className="rounded-2 border border-border-1 bg-surface-panel p-5">
      <h3 className="font-display text-sm font-semibold text-fg-1">{title}</h3>
      <p className="mb-4 mt-1 text-xs text-fg-3">{subtitle}</p>
      {children}
    </section>
  );
}

function MetricGrid({
  rows,
}: {
  rows: ReadonlyArray<readonly [string, string]>;
}): React.JSX.Element {
  return (
    <dl className="grid grid-cols-2 gap-x-5 gap-y-4">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-fg-3">{label}</dt>
          <dd className="mt-1 font-mono text-sm text-fg-1">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function BreakdownCard({
  title,
  rows,
}: {
  title: string;
  rows: AnalyticsBreakdownRow[];
}): React.JSX.Element {
  const maximum = Math.max(1, ...rows.map((row) => row.turns));
  return (
    <AnalyticsCard title={title} subtitle="Share of authoritative turns">
      <div className="space-y-3">
        {rows.map((row) => (
          <div key={row.label}>
            <div className="mb-1 flex justify-between gap-3 text-xs">
              <span className="truncate text-fg-2">{row.label}</span>
              <span className="font-mono text-fg-3">{row.turns}</span>
            </div>
            <div className="h-1.5 rounded-full bg-bg-3">
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: `${(row.turns / maximum) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </AnalyticsCard>
  );
}

function TraceWaterfall({
  trace,
}: {
  trace: LocalAnalyticsTraceDetail;
}): React.JSX.Element {
  const total = Math.max(1, trace.durationMs);
  return (
    <div className="mt-5 border-t border-border-1 pt-4">
      <div className="mb-3 flex items-center justify-between text-xs">
        <span className="font-medium text-fg-1">{trace.displayLabel}</span>
        <span className="font-mono text-fg-3">
          {formatLatency(trace.durationMs)}
        </span>
      </div>
      <div className="space-y-2">
        {trace.spans.map((span) => (
          <div
            key={span.spanId}
            className="grid grid-cols-[10rem_1fr] items-center gap-3"
          >
            <div className="min-w-0">
              <p className="truncate text-xs text-fg-2">
                {span.name.replace('harness.', '')}
              </p>
              <p className="truncate text-2xs text-fg-3">
                {[span.outcome, span.provider, span.model]
                  .filter(Boolean)
                  .join(' · ') || 'operation'}
              </p>
            </div>
            <div className="relative h-5 overflow-hidden rounded bg-bg-3">
              <span
                className={`absolute top-1 h-3 rounded ${
                  span.status === 'error' ? 'bg-danger' : 'bg-accent'
                }`}
                style={{
                  left: `${Math.min(98, (span.startOffsetMs / total) * 100)}%`,
                  width: `${Math.max(2, (span.durationMs / total) * 100)}%`,
                }}
                title={`${span.name}: ${formatLatency(span.durationMs)}`}
              />
            </div>
          </div>
        ))}
      </div>
      {trace.events.length > 0 ? (
        <ul className="mt-4 flex flex-wrap gap-2 text-2xs text-fg-3">
          {trace.events.map((event, index) => (
            <li
              key={`${event.name}:${event.offsetMs}:${index}`}
              className="rounded bg-bg-3 px-2 py-1"
            >
              {event.name.replace('harness.', '')} ·{' '}
              {formatLatency(event.offsetMs)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function percentage(value: number, total: number): number {
  return total === 0 ? 0 : Math.round((value / total) * 100);
}

function formatOptionalLatency(milliseconds: number | null): string {
  return milliseconds === null ? '—' : formatLatency(milliseconds);
}

function DelegationUsageSection({
  projectSelected,
  usage,
  error,
}: {
  projectSelected: boolean;
  usage: MonthlyWorkerDelegationUsage | null;
  error: string | null;
}): React.JSX.Element {
  const number = new Intl.NumberFormat();
  const completedRate =
    usage && usage.calls > 0
      ? Math.round((usage.completedCalls / usage.calls) * 100)
      : 0;
  const fallbackRate =
    usage && usage.calls > 0
      ? Math.round((usage.fallbackCalls / usage.calls) * 100)
      : 0;
  const actualWorkerTokens = usage?.workerTotalTokens ?? 0;

  return (
    <section
      className="mt-6 border-y border-border-1 py-5"
      data-testid="delegation-usage"
    >
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-2xs font-semibold uppercase tracking-caps text-accent">
            Project routing
          </p>
          <h2 className="mt-1 font-display text-base font-semibold text-fg-1">
            Worker delegation
          </h2>
          <p className="mt-1 text-xs text-fg-3">
            Token avoidance is counterfactual and always shown as an estimate.
          </p>
        </div>
        {usage && usage.calls > 0 ? (
          <p className="shrink-0 font-mono text-xs text-fg-2">
            {completedRate}% success · {fallbackRate}% fallback
          </p>
        ) : null}
      </div>

      {!projectSelected ? (
        <p className="py-8 text-center text-sm text-fg-3">
          Select a project workspace to view delegation usage.
        </p>
      ) : error ? (
        <p className="py-6 text-sm text-danger">{error}</p>
      ) : usage === null ? (
        <p className="py-8 text-center text-sm text-fg-3">
          Loading delegation usage…
        </p>
      ) : usage.calls === 0 ? (
        <p className="py-8 text-center text-sm text-fg-3">
          No worker calls for this project this month.
        </p>
      ) : (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 border-l-2 border-accent pl-4 sm:grid-cols-3">
            <DelegationMetric
              label="Calls"
              value={number.format(usage.calls)}
            />
            <DelegationMetric
              label="Completed"
              value={number.format(usage.completedCalls)}
            />
            <DelegationMetric
              label="Bytes shunted"
              value={formatBytes(usage.bytesShunted)}
            />
            <DelegationMetric
              label="Worker tokens (actual)"
              value={
                usage.workerUsageReportedCalls > 0
                  ? number.format(actualWorkerTokens)
                  : '—'
              }
            />
            <DelegationMetric
              label="Coordinator tokens avoided (estimate)"
              value={`≈${number.format(usage.estimatedCoordinatorTokensAvoided)}`}
            />
            <DelegationMetric
              label="Median latency"
              value={
                usage.medianLatencyMs === null
                  ? '—'
                  : formatLatency(usage.medianLatencyMs)
              }
            />
          </dl>
          {usage.failedCalls > 0 || usage.cancelledCalls > 0 ? (
            <p className="mt-4 text-xs text-fg-3">
              {usage.failedCalls} failed · {usage.cancelledCalls} cancelled
            </p>
          ) : null}
          <p className="mt-2 text-xs text-fg-3">
            Worker usage reported for {usage.workerUsageReportedCalls} of{' '}
            {usage.calls} calls.
          </p>
        </>
      )}
    </section>
  );
}

function DelegationMetric({
  label,
  value,
}: {
  label: string;
  value: string;
}): React.JSX.Element {
  return (
    <div>
      <dt className="text-xs text-fg-3">{label}</dt>
      <dd className="mt-1 font-display text-lg font-semibold text-fg-1">
        {value}
      </dd>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${new Intl.NumberFormat().format(bytes)} B`;
}

function formatLatency(milliseconds: number): string {
  return milliseconds >= 1000
    ? `${(milliseconds / 1000).toFixed(1)} s`
    : `${new Intl.NumberFormat().format(milliseconds)} ms`;
}

function Metric({
  label,
  value,
}: {
  label: string;
  value: string;
}): React.JSX.Element {
  return (
    <div className="rounded-2 border border-border-1 bg-surface-panel p-4">
      <p className="text-xs uppercase tracking-caps text-fg-3">{label}</p>
      <p className="mt-2 font-display text-2xl font-semibold text-fg-1">
        {value}
      </p>
    </div>
  );
}
