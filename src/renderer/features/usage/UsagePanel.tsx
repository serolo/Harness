import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import type { MonthlyUsage } from '@shared/billing';
import type { MonthlyWorkerDelegationUsage } from '@shared/delegation';
import type { HarnessId } from '@shared/harness';
import type { UsageCoachFeature } from '@shared/usageCoach';
import { formatUsdMicros } from '@shared/billing';
import { invoke } from '@renderer/ipc';
import { IconButton } from '@renderer/components/ui';
import { AnalyticsDashboard } from './analytics/AnalyticsDashboard';

export interface UsagePanelProps {
  onClose: () => void;
  projectId?: string | null;
}

export interface WorkspaceMetricsPanelProps {
  onClose: () => void;
  workspaceId: string;
  workspaceName: string;
  onTryModel?: (harness: HarnessId, model: string) => void;
  onOpenFeature?: (feature: UsageCoachFeature) => void;
}

type AnalyticsScope =
  | { kind: 'project'; projectId: string | null }
  | { kind: 'workspace'; workspaceId: string };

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
          <AnalyticsView
            request={request}
            scope={{ kind: 'project', projectId }}
          />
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

export function WorkspaceMetricsPanel({
  onClose,
  workspaceId,
  workspaceName,
  onTryModel,
  onOpenFeature,
}: WorkspaceMetricsPanelProps): React.JSX.Element {
  const [month, setMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const request = useMemo(() => monthRequest(month), [month]);
  const title = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
  }).format(month);
  const currentMonth = monthKey(new Date());

  return (
    <div
      className="flex h-[720px] max-h-[86vh] flex-col"
      data-testid="workspace-metrics-panel"
    >
      <header className="flex items-center gap-3 border-b border-border-1 px-5 py-4">
        <IconButton label="Close workspace metrics" size="sm" onClick={onClose}>
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </IconButton>
        <div className="min-w-0">
          <h1 className="font-display text-lg font-semibold text-fg-1">
            Workspace metrics
          </h1>
          <p className="truncate text-xs text-fg-3">{workspaceName}</p>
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

      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        <AnalyticsView
          request={request}
          scope={{ kind: 'workspace', workspaceId }}
          scopeLabel={workspaceName}
          onTryModel={onTryModel}
          onOpenFeature={onOpenFeature}
        />
      </div>
    </div>
  );
}

function AnalyticsView({
  request,
  scope,
  scopeLabel,
  onTryModel,
  onOpenFeature,
}: {
  request: ReturnType<typeof monthRequest>;
  scope: AnalyticsScope;
  scopeLabel?: string;
  onTryModel?: (harness: HarnessId, model: string) => void;
  onOpenFeature?: (feature: UsageCoachFeature) => void;
}): React.JSX.Element {
  const dashboardScope =
    scope.kind === 'workspace'
      ? scope
      : scope.projectId === null
        ? ({ kind: 'all' } as const)
        : ({ kind: 'project', projectId: scope.projectId } as const);
  const label =
    scopeLabel ??
    (dashboardScope.kind === 'all' ? 'All projects' : 'Selected project');

  return (
    <AnalyticsDashboard
      scope={dashboardScope}
      scopeLabel={label}
      startAt={request.startAt}
      endAt={request.endAt}
      onTryModel={onTryModel}
      onOpenFeature={onOpenFeature}
    />
  );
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
