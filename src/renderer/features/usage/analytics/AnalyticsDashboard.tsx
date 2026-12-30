import { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type {
  LocalAnalyticsDashboard as DashboardData,
  LocalAnalyticsDashboardQuery,
  LocalAnalyticsDimension,
  LocalAnalyticsPanel,
  LocalAnalyticsPanelData,
  LocalAnalyticsScope,
  LocalAnalyticsTraceDetailV2,
} from '@shared/observability';
import type {
  UsageCoachAction,
  UsageCoachFeature,
  UsageCoachRecommendation,
} from '@shared/usageCoach';
import { invoke } from '@renderer/ipc';
import { AnalyticsPanels } from './AnalyticsPanels';
import { AnalyticsTraceExplorer } from './AnalyticsCharts';
import { UsageCoachPanel } from './UsageCoachPanel';
import { useUsageCoach } from '../coach/useUsageCoach';

const VIEWS: ReadonlyArray<{
  label: string;
  panel: LocalAnalyticsPanel | null;
  coach?: true;
}> = [
  { label: 'Overview', panel: null },
  { label: 'Recommendations', panel: null, coach: true },
  { label: 'Cost & Tokens', panel: 'cost_tokens' },
  { label: 'Speed & Reliability', panel: 'speed_reliability' },
  { label: 'Interactions & Context', panel: 'interactions_context' },
  { label: 'Knowledge & Delegation', panel: 'knowledge_delegation' },
  { label: 'Automation & Agents', panel: 'automation_agents' },
  { label: 'Data Trust', panel: 'data_trust' },
  { label: 'Traces', panel: 'traces' },
];

const DIMENSIONS: ReadonlyArray<{
  value: LocalAnalyticsDimension | '';
  label: string;
}> = [
  { value: '', label: 'Panel breakdown' },
  { value: 'provider', label: 'Provider' },
  { value: 'model', label: 'Model' },
  { value: 'mode', label: 'Mode' },
  { value: 'origin', label: 'Origin' },
  { value: 'effort', label: 'Effort' },
];

function defaultRange(): { startAt: number; endAt: number } {
  const endAt = Date.now();
  return { startAt: endAt - 30 * 24 * 60 * 60 * 1_000, endAt };
}

function scopeKindLabel(scope: LocalAnalyticsScope): string {
  if (scope.kind === 'workspace') return 'Workspace scope';
  if (scope.kind === 'project') return 'Project scope';
  return 'Global scope';
}

function toPanelData(
  overview: DashboardData,
  includePeriodComparisons: boolean,
): LocalAnalyticsPanelData {
  const data: LocalAnalyticsPanelData = {
    schemaVersion: overview.schemaVersion,
    scope: overview.scope,
    range: overview.range,
    panel: 'data_trust',
    metrics: overview.metrics,
    trends: [],
    comparisons: [],
    associations: [],
    traces: [],
  };
  if (includePeriodComparisons && overview.periodComparisons !== undefined) {
    data.periodComparisons = overview.periodComparisons;
  }
  return data;
}

function panelDataForScope(
  data: LocalAnalyticsPanelData,
  includePeriodComparisons: boolean,
): LocalAnalyticsPanelData {
  if (includePeriodComparisons || data.periodComparisons === undefined) {
    return data;
  }
  const scoped = { ...data };
  delete scoped.periodComparisons;
  return scoped;
}

interface DashboardProps {
  scope: LocalAnalyticsScope;
  scopeLabel: string;
  startAt?: number;
  endAt?: number;
  /** The compact right-workbench shell already owns scoped context and can omit this hero. */
  showHeader?: boolean;
  onTryModel?: (
    harness: 'claude_code' | 'codex' | 'cursor',
    model: string,
  ) => void;
  onOpenFeature?: (feature: UsageCoachFeature) => void;
  overviewOnly?: boolean;
}

export function AnalyticsDashboard(props: DashboardProps): React.JSX.Element {
  if (!props.overviewOnly) return <FullDashboard {...props} />;

  const { scope, startAt, endAt } = props;
  if (
    scope.kind === 'project' ||
    (scope.kind === 'workspace' && scope.workspaceId !== 'dev-workspace')
  ) {
    return <p role="status">Analytics unavailable for this selection.</p>;
  }
  // Changing the range or scope retires the old result before the next
  // paint. An equivalent scope object from a parent render is still one read.
  return (
    <DisposableOverview
      key={`${scope.kind}:${startAt}:${endAt}`}
      scope={scope}
      scopeLabel={props.scopeLabel}
      showHeader={props.showHeader}
      startAt={startAt}
      endAt={endAt}
    />
  );
}

const CAPABILITY_DENIED =
  'Capability unavailable in the Tauri development shell.';

function DisposableOverview({
  scope,
  scopeLabel,
  showHeader = true,
  startAt,
  endAt,
}: Omit<
  DashboardProps,
  'onTryModel' | 'onOpenFeature' | 'overviewOnly'
>): React.JSX.Element {
  const [query] = useState<LocalAnalyticsDashboardQuery>(() => {
    const fallback = defaultRange();
    return {
      scope: { ...scope },
      comparison: scope.kind === 'all' ? 'previous_period' : 'none',
      startAt: startAt ?? fallback.startAt,
      endAt: endAt ?? fallback.endAt,
    };
  });
  const [overview, setOverview] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    if (closed) return;
    let active = true;
    const close = (event: Event) => {
      if (event instanceof PageTransitionEvent && event.persisted) return;
      active = false;
      setClosed(true);
    };
    window.addEventListener('pagehide', close);
    window.addEventListener('beforeunload', close);
    // StrictMode retires its initial setup synchronously. Yield once so only
    // the surviving setup sends a request, including on an explicit retry.
    queueMicrotask(() => {
      if (!active) return;
      void invoke('observability:dashboard', query)
        .then((result) => {
          if (active) setOverview(result);
        })
        .catch((reason: unknown) => {
          if (!active) return;
          setError(
            reason instanceof Error && reason.message === CAPABILITY_DENIED
              ? CAPABILITY_DENIED
              : 'Analytics could not be loaded.',
          );
        });
    });
    return () => {
      active = false;
      window.removeEventListener('pagehide', close);
      window.removeEventListener('beforeunload', close);
    };
  }, [attempt, closed, query]);

  if (closed)
    return <p role="alert">Session closed. Relaunch the development shell.</p>;
  return (
    <section className="space-y-5" data-testid="analytics-dashboard">
      <header className="border-b border-border-1 pb-3">
        {showHeader && (
          <h2 className="font-display text-xl font-semibold text-fg-1">
            {scopeLabel}
          </h2>
        )}
        <p className="text-xs font-medium text-fg-2">
          Synthetic data · Read-only overview
        </p>
      </header>
      <p role="status" aria-live="polite" className="sr-only">
        {error
          ? 'Analytics overview failed to load'
          : overview
            ? 'Analytics overview loaded'
            : 'Loading analytics overview'}
      </p>
      {error ? (
        <div
          role="alert"
          className="border-l-2 border-danger bg-danger-muted px-4 py-3 text-sm text-danger"
        >
          <p>{error}</p>
          <button
            type="button"
            aria-label="Retry overview"
            className="mt-3 border border-border-1 px-3 py-1.5 text-xs font-medium text-fg-2 hover:border-accent"
            onClick={() => {
              setError(null);
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </button>
        </div>
      ) : overview ? (
        <DashboardEvidence overview={overview}>
          {overview.metrics.some(
            (metric) => metric.metricId === 'turns.total' && metric.value === 0,
          ) && (
            <p className="text-sm text-fg-2">
              No eligible turns in this period.
            </p>
          )}
          <AnalyticsPanels
            data={toPanelData(overview, query.scope.kind === 'all')}
            catalog={overview.catalog}
          />
        </DashboardEvidence>
      ) : (
        <p className="py-10 text-center text-sm text-fg-3">
          Loading local analytics…
        </p>
      )}
    </section>
  );
}

function FullDashboard({
  scope,
  scopeLabel,
  startAt,
  endAt,
  showHeader = true,
  onTryModel,
  onOpenFeature,
}: DashboardProps): React.JSX.Element {
  const fallbackRange = useMemo(defaultRange, []);
  const range = useMemo(
    () => ({
      startAt: startAt ?? fallbackRange.startAt,
      endAt: endAt ?? fallbackRange.endAt,
    }),
    [endAt, fallbackRange.endAt, fallbackRange.startAt, startAt],
  );
  const includePeriodComparisons = scope.kind === 'all';
  const comparison = includePeriodComparisons
    ? ('previous_period' as const)
    : ('none' as const);
  const [overview, setOverview] = useState<DashboardData | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [selectedPanel, setSelectedPanel] =
    useState<LocalAnalyticsPanel | null>(null);
  const [coachSelected, setCoachSelected] = useState(false);
  const [dimension, setDimension] = useState<
    LocalAnalyticsDimension | undefined
  >(undefined);
  const [panelData, setPanelData] = useState<LocalAnalyticsPanelData | null>(
    null,
  );
  const [panelError, setPanelError] = useState<string | null>(null);
  const [status, setStatus] = useState('Loading analytics overview');
  const [overviewRetryKey, setOverviewRetryKey] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [trace, setTrace] = useState<LocalAnalyticsTraceDetailV2 | null>(null);
  const [traceLoading, setTraceLoading] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const overviewGeneration = useRef(0);
  const panelGeneration = useRef(0);
  const traceGeneration = useRef(0);
  const queryIdentity = `${scope.kind}:${scope.kind === 'project' ? scope.projectId : scope.kind === 'workspace' ? scope.workspaceId : 'all'}:${range.startAt}:${range.endAt}`;
  const previousQueryIdentity = useRef<string | null>(null);

  useEffect(() => {
    const queryChanged = previousQueryIdentity.current !== queryIdentity;
    previousQueryIdentity.current = queryIdentity;
    const generation = overviewGeneration.current + 1;
    overviewGeneration.current = generation;
    panelGeneration.current += 1;
    traceGeneration.current += 1;
    setOverview(null);
    setOverviewError(null);
    setPanelData(null);
    setPanelError(null);
    if (queryChanged) {
      setSelectedPanel(null);
      setCoachSelected(false);
      setDimension(undefined);
    }
    setSelectedTraceId(null);
    setTrace(null);
    setStatus('Loading analytics overview');
    void invoke('observability:dashboard', {
      scope,
      ...range,
      comparison,
    })
      .then((result) => {
        if (overviewGeneration.current !== generation) return;
        setOverview(result);
        setStatus('Analytics overview loaded');
      })
      .catch((reason: unknown) => {
        if (overviewGeneration.current !== generation) return;
        const message =
          reason instanceof Error ? reason.message : String(reason);
        setOverviewError(message);
        setStatus('Analytics overview failed to load');
      });
  }, [comparison, overviewRetryKey, queryIdentity, range, scope]);

  const coachQuery = useMemo(
    () => ({ scope, startAt: range.startAt, endAt: range.endAt }),
    [range.endAt, range.startAt, scope],
  );
  const coach = useUsageCoach(coachQuery, coachSelected);

  async function handleCoachAction(
    recommendation: UsageCoachRecommendation,
    action: UsageCoachAction,
  ): Promise<void> {
    if (action.kind === 'dismiss') {
      await coach.setDisposition(recommendation.fingerprint, 'dismissed');
      return;
    }
    if (action.kind === 'snooze') {
      await coach.setDisposition(recommendation.fingerprint, 'snoozed');
      return;
    }
    if (action.kind === 'explain') {
      await coach.explain(recommendation.fingerprint);
      return;
    }
    if (action.kind === 'try_model') {
      onTryModel?.(action.harness, action.model);
      await coach.recordAction(recommendation.fingerprint, 'tried');
      return;
    }
    onOpenFeature?.(action.feature);
    await coach.recordAction(recommendation.fingerprint, 'feature_opened');
  }

  useEffect(() => {
    if (selectedPanel === null) return;
    const generation = panelGeneration.current + 1;
    panelGeneration.current = generation;
    setPanelData(null);
    setPanelError(null);
    setStatus(
      `Loading ${VIEWS.find((view) => view.panel === selectedPanel)?.label ?? 'analytics'} view`,
    );
    void invoke('observability:dashboardPanel', {
      scope,
      ...range,
      comparison,
      panel: selectedPanel,
      ...(dimension ? { dimension } : {}),
      limit: 10,
    })
      .then((result) => {
        if (panelGeneration.current !== generation) return;
        setPanelData(result);
        setStatus(
          `${VIEWS.find((view) => view.panel === selectedPanel)?.label ?? 'Analytics'} loaded`,
        );
      })
      .catch((reason: unknown) => {
        if (panelGeneration.current !== generation) return;
        setPanelError(
          reason instanceof Error ? reason.message : String(reason),
        );
        setStatus('Analytics view failed to load');
      });
    return () => {
      panelGeneration.current += 1;
    };
  }, [comparison, dimension, range, retryKey, scope, selectedPanel]);

  async function selectTrace(traceId: string): Promise<void> {
    const generation = traceGeneration.current + 1;
    traceGeneration.current = generation;
    setSelectedTraceId(traceId);
    setTrace(null);
    setTraceLoading(true);
    setStatus('Loading trace detail');
    try {
      const result = await invoke('observability:scopedTrace', {
        scope,
        traceId,
      });
      if (traceGeneration.current !== generation) return;
      setTrace(result);
      setStatus(result ? 'Trace detail loaded' : 'Trace detail unavailable');
    } catch (reason) {
      if (traceGeneration.current !== generation) return;
      setPanelError(reason instanceof Error ? reason.message : String(reason));
      setStatus('Trace detail failed to load');
    } finally {
      if (traceGeneration.current === generation) setTraceLoading(false);
    }
  }

  async function clearAll(): Promise<void> {
    if (scope.kind !== 'all') return;
    setClearing(true);
    setStatus('Clearing all local analytics');
    try {
      await invoke('observability:clearLocalData', undefined);
      setConfirmClear(false);
      setOverviewRetryKey((value) => value + 1);
      setRetryKey((value) => value + 1);
      coach.retry();
      setStatus('All local analytics cleared');
    } catch (reason) {
      setPanelError(reason instanceof Error ? reason.message : String(reason));
      setStatus('Local analytics could not be cleared');
    } finally {
      setClearing(false);
    }
  }

  const activeView =
    (coachSelected
      ? VIEWS.find((view) => view.coach)
      : VIEWS.find((view) => !view.coach && view.panel === selectedPanel)) ??
    VIEWS[0];

  return (
    <section className="space-y-5" data-testid="analytics-dashboard">
      {showHeader ? (
        <header className="border-b border-border-1 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-2xs font-semibold uppercase tracking-caps text-accent">
                {scopeKindLabel(scope)}
              </p>
              <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-fg-1">
                {scopeLabel}
              </h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-fg-3">
                Local evidence for mindful AI decisions. Completion is a process
                outcome, not a quality score.
              </p>
            </div>
            {scope.kind === 'all' ? (
              <div className="max-w-xs text-right">
                <button
                  type="button"
                  className="inline-flex items-center gap-2 border border-border-1 px-3 py-2 text-xs text-fg-2 transition-colors duration-fast hover:border-danger hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  aria-label="Clear all local analytics"
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  Clear all local analytics
                </button>
                <p className="mt-2 text-2xs text-fg-3">
                  This affects every project and workspace, but never deletes
                  turns or billing facts.
                </p>
              </div>
            ) : null}
          </div>
          {confirmClear ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-l-2 border-danger bg-danger-muted px-4 py-3 text-xs">
              <p className="text-fg-2">
                Confirm removal of derived instrumentation across every project
                and workspace.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="bg-danger px-3 py-1.5 font-medium text-white"
                  disabled={clearing}
                  onClick={() => void clearAll()}
                >
                  {clearing ? 'Clearing…' : 'Confirm global clear'}
                </button>
                <button
                  type="button"
                  className="border border-border-1 px-3 py-1.5 text-fg-2"
                  disabled={clearing}
                  onClick={() => setConfirmClear(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
        </header>
      ) : null}

      <nav
        className="overflow-x-auto border-b border-border-1"
        role="tablist"
        aria-label="Analytics views"
      >
        <div className="flex min-w-max gap-5">
          {VIEWS.map((view) => {
            const selected = view.coach
              ? coachSelected
              : !coachSelected && view.panel === selectedPanel;
            return (
              <button
                key={view.label}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`border-b-2 pb-2 text-xs font-medium transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                  selected
                    ? 'border-accent text-fg-1'
                    : 'border-transparent text-fg-3 hover:text-fg-2'
                }`}
                onClick={() => {
                  setCoachSelected(view.coach === true);
                  setSelectedPanel(view.panel);
                  setDimension(undefined);
                  setPanelError(null);
                }}
              >
                {view.label}
              </button>
            );
          })}
        </div>
      </nav>

      {!coachSelected &&
      selectedPanel !== null &&
      selectedPanel !== 'traces' ? (
        <div className="flex items-center justify-end gap-3">
          <label
            htmlFor="analytics-comparison-dimension"
            className="text-xs font-medium text-fg-2"
          >
            Compare by
          </label>
          <select
            id="analytics-comparison-dimension"
            className="h-control rounded-2 border border-border-1 bg-surface-well px-3 text-xs text-fg-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            value={dimension ?? ''}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDimension(
                value === '' ? undefined : (value as LocalAnalyticsDimension),
              );
              setPanelError(null);
            }}
          >
            {DIMENSIONS.map((option) => (
              <option key={option.value || 'panel'} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <p role="status" aria-live="polite" className="sr-only">
        {coachSelected ? coach.status : status}
      </p>
      {overviewError ? (
        <p
          role="alert"
          className="border-l-2 border-danger bg-danger-muted px-4 py-3 text-sm text-danger"
        >
          {overviewError}
        </p>
      ) : null}

      {overview === null && overviewError === null ? (
        <p className="py-10 text-center text-sm text-fg-3">
          Loading local analytics…
        </p>
      ) : null}

      {overview ? (
        <DashboardEvidence overview={overview}>
          {coachSelected ? (
            <UsageCoachPanel
              data={coach.data}
              loading={coach.loading}
              error={coach.error}
              busyFingerprint={coach.busyFingerprint}
              explanationFailures={coach.explanationFailures}
              staleResponseIgnored={coach.staleResponseIgnored}
              canTryModel={
                scope.kind === 'workspace' && onTryModel !== undefined
              }
              canOpenFeature={
                scope.kind === 'workspace' && onOpenFeature !== undefined
              }
              onRetry={coach.retry}
              onRestore={(recommendation) =>
                void coach.setDisposition(recommendation.fingerprint, 'active')
              }
              onAction={(recommendation, action) =>
                void handleCoachAction(recommendation, action)
              }
            />
          ) : selectedPanel === null ? (
            <AnalyticsPanels
              data={toPanelData(overview, includePeriodComparisons)}
              catalog={overview.catalog}
            />
          ) : null}

          {!coachSelected && selectedPanel !== null && panelError ? (
            <div
              role="alert"
              className="border-l-2 border-danger bg-danger-muted px-4 py-3"
            >
              <p className="text-sm text-danger">{panelError}</p>
              <button
                type="button"
                className="mt-3 border border-border-1 px-3 py-1.5 text-xs font-medium text-fg-2 hover:border-accent"
                aria-label={`Retry ${activeView.label}`}
                onClick={() => setRetryKey((value) => value + 1)}
              >
                Retry {activeView.label}
              </button>
            </div>
          ) : null}

          {!coachSelected &&
          selectedPanel !== null &&
          panelData === null &&
          panelError === null ? (
            <p className="py-10 text-center text-sm text-fg-3">
              Loading {activeView.label}…
            </p>
          ) : null}

          {!coachSelected && panelData && selectedPanel !== 'traces' ? (
            <AnalyticsPanels
              data={panelDataForScope(panelData, includePeriodComparisons)}
              catalog={overview.catalog}
              comparisonLabel={
                DIMENSIONS.find((option) => option.value === (dimension ?? ''))
                  ?.label ?? 'Panel breakdown'
              }
            />
          ) : null}

          {!coachSelected && panelData && selectedPanel === 'traces' ? (
            <AnalyticsTraceExplorer
              traces={panelData.traces}
              selectedTraceId={selectedTraceId}
              detail={trace}
              loading={traceLoading}
              onSelect={(traceId) => void selectTrace(traceId)}
            />
          ) : null}
        </DashboardEvidence>
      ) : null}
    </section>
  );
}

function DashboardEvidence({
  overview,
  children,
}: {
  overview: DashboardData;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <>
      <section
        className="border-l-2 border-info bg-info-muted px-4 py-3"
        aria-label="Evidence guide"
      >
        <p className="text-xs leading-relaxed text-fg-2">
          <strong>Measured</strong> values are local facts.{' '}
          <strong>Estimates</strong> are modeled, not invoices.{' '}
          <strong>Associations</strong> are correlation, not causation. Missing
          signals remain unavailable.
        </p>
      </section>

      {children}
      <section
        className="border-t border-border-1 pt-4"
        aria-label="Unavailable provider signals"
      >
        <h2 className="font-display text-sm font-semibold text-fg-1">
          Provider-native limits
        </h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {overview.catalog
            .filter((definition) => definition.evidence === 'unavailable')
            .slice(0, 6)
            .map((definition) => (
              <div
                key={definition.id}
                className="border-l-2 border-border-1 pl-3"
              >
                <p className="text-xs font-medium text-fg-2">
                  {definition.label}
                </p>
                <p className="mt-1 text-2xs text-fg-3">
                  {definition.unavailableReason ??
                    'Unavailable from the provider.'}
                </p>
              </div>
            ))}
        </div>
      </section>
    </>
  );
}
