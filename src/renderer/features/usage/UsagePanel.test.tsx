import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type {
  LocalAnalyticsDashboard,
  LocalAnalyticsPanelData,
  LocalAnalyticsScope,
  LocalAnalyticsTraceDetailV2,
} from '@shared/observability';
import { UsagePanel, WorkspaceMetricsPanel } from './UsagePanel';

const traceA = 'a'.repeat(32);
const traceB = 'b'.repeat(32);

function dashboard(scope: LocalAnalyticsScope): LocalAnalyticsDashboard {
  return {
    schemaVersion: 2,
    scope,
    range: { startAt: 1, endAt: 2 },
    previousRange: null,
    metrics: [
      {
        metricId: 'turns.total',
        evidence: 'measured',
        value: 1,
        unit: 'count',
        coverage: {
          eligible: 1,
          observed: 1,
          percentage: 100,
          status: 'complete',
        },
      },
    ],
    catalog: [
      {
        id: 'turns.total',
        label: 'Observed turns',
        unit: 'count',
        evidence: 'measured',
        source: 'turns',
        supportedScopes: ['all', 'project', 'workspace'],
        exportable: true,
      },
    ],
  };
}

function tracesPanel(
  scope: LocalAnalyticsScope,
  traceId = traceA,
  displayLabel = 'Turn 1',
): LocalAnalyticsPanelData {
  return {
    schemaVersion: 2,
    scope,
    range: { startAt: 1, endAt: 2 },
    panel: 'traces',
    metrics: [],
    trends: [],
    comparisons: [],
    associations: [],
    traces: [
      {
        traceId,
        displayLabel,
        startedAt: 1,
        durationMs: 250,
        outcome: 'completed',
        provider: 'codex',
        requestedModel: 'requested-model',
        resolvedModel: 'resolved-model',
        origin: 'manual',
        firstVisibleOutputMs: 40,
      },
    ],
  };
}

function traceDetail(
  scope: LocalAnalyticsScope,
  traceId = traceA,
  displayLabel = 'Turn 1 detail',
): LocalAnalyticsTraceDetailV2 {
  return {
    scope,
    traceId,
    displayLabel,
    startedAt: 1,
    durationMs: 250,
    requestedModel: 'requested-model',
    resolvedModel: 'resolved-model',
    origin: 'manual',
    firstVisibleOutputMs: 40,
    spans: [
      {
        spanId: 'c'.repeat(16),
        parentSpanId: null,
        name: 'harness.agent.turn',
        startOffsetMs: 0,
        durationMs: 250,
        status: 'ok',
        operation: 'invoke_agent',
        outcome: 'completed',
        provider: 'codex',
        model: 'resolved-model',
        errorType: null,
      },
    ],
    events: [],
  };
}

function metricPanel(
  scope: LocalAnalyticsScope,
  panel: LocalAnalyticsPanelData['panel'],
) {
  return {
    schemaVersion: 2 as const,
    scope,
    range: { startAt: 1, endAt: 2 },
    panel,
    metrics: [],
    trends: [],
    comparisons: [],
    associations: [],
    traces: [],
  } satisfies LocalAnalyticsPanelData;
}

function installApi(invoke: ReturnType<typeof vi.fn>): void {
  (window as unknown as { api: unknown }).api = {
    invoke,
    on: vi.fn(() => () => {}),
    stream: vi.fn(),
    cancelStream: vi.fn(),
    getPathForFile: vi.fn(),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('UsagePanel', () => {
  it('uses one Harness-global scope for Usage and every analytics tab', async () => {
    const invoke = vi.fn((channel: string, request?: unknown) => {
      if (channel === 'observability:dashboard') {
        return Promise.resolve(
          dashboard((request as { scope: LocalAnalyticsScope }).scope),
        );
      }
      if (channel === 'observability:dashboardPanel') {
        const query = request as {
          scope: LocalAnalyticsScope;
          panel: LocalAnalyticsPanelData['panel'];
        };
        return Promise.resolve(metricPanel(query.scope, query.panel));
      }
      if (channel === 'observability:clearLocalData')
        return Promise.resolve({ deletedCount: 1 });
      return Promise.reject(new Error(`unexpected channel: ${channel}`));
    });
    installApi(invoke);
    render(<UsagePanel onClose={vi.fn()} />);

    expect(screen.getByTestId('usage-panel')).toHaveClass(
      'h-full',
      'w-full',
      'overflow-hidden',
    );
    expect(screen.getByTestId('usage-panel')).not.toHaveClass(
      'h-[720px]',
      'max-h-[86vh]',
    );
    const titlebar = screen.getByTestId('usage-titlebar');
    expect(titlebar).toHaveClass('h-titlebar', 'shrink-0', 'pl-[88px]');
    expect(screen.getByTestId('usage-scroll-area')).toHaveClass(
      'min-h-0',
      'flex-1',
      'overflow-y-auto',
    );
    expect(await screen.findByText('Harness usage')).toBeVisible();
    expect(screen.getByText('Harness-wide local analytics')).toBeVisible();
    const allRequest = invoke.mock.calls.find(
      ([channel]) => channel === 'observability:dashboard',
    )?.[1] as {
      scope: LocalAnalyticsScope;
      startAt: number;
      endAt: number;
      comparison: string;
    };
    expect(allRequest.scope).toEqual({ kind: 'all' });
    expect(allRequest.comparison).toBe('previous_period');
    expect(allRequest.endAt - allRequest.startAt).toBeGreaterThanOrEqual(
      28 * 24 * 60 * 60 * 1_000,
    );
    expect(allRequest.endAt - allRequest.startAt).toBeLessThanOrEqual(
      31 * 24 * 60 * 60 * 1_000,
    );
    expect(
      invoke.mock.calls.some(
        ([channel]) =>
          channel === 'usage:monthly' || channel === 'delegation:monthly',
      ),
    ).toBe(false);
    expect(screen.queryByText('Selected project')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:dashboardPanel',
        expect.objectContaining({
          scope: { kind: 'all' },
          startAt: allRequest.startAt,
          endAt: allRequest.endAt,
          comparison: 'previous_period',
          panel: 'cost_tokens',
        }),
      ),
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Clear all local analytics' }),
    );
    expect(
      screen.getByText(/across every project and workspace/i),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm global clear' }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:clearLocalData',
        undefined,
      ),
    );
  });

  it('shows V2 overview loading, empty, and bounded error states', async () => {
    let resolveDashboard!: (value: LocalAnalyticsDashboard) => void;
    const pending = new Promise<LocalAnalyticsDashboard>((resolve) => {
      resolveDashboard = resolve;
    });
    const invoke = vi.fn((channel: string) => {
      if (channel === 'observability:dashboard') return pending;
      return Promise.reject(new Error(`unexpected channel: ${channel}`));
    });
    installApi(invoke);
    const { unmount } = render(<UsagePanel onClose={vi.fn()} />);
    expect(screen.getByText('Loading local analytics…')).toBeVisible();
    resolveDashboard({ ...dashboard({ kind: 'all' }), metrics: [] });
    expect(
      await screen.findByText(
        'No measures are available for this view and range.',
      ),
    ).toBeVisible();
    unmount();

    installApi(
      vi.fn((channel: string) =>
        channel === 'observability:dashboard'
          ? Promise.reject(new Error('Local analytics unavailable'))
          : Promise.reject(new Error(`unexpected channel: ${channel}`)),
      ),
    );
    render(<UsagePanel onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Local analytics unavailable',
    );
  });
});

describe('WorkspaceMetricsPanel', () => {
  it('uses one stable 12-month workspace range across cost, traces, and recommendations', async () => {
    const scope = { kind: 'workspace', workspaceId: 'workspace-a' } as const;
    const invoke = vi.fn((channel: string, request?: unknown) => {
      if (channel === 'observability:dashboard')
        return Promise.resolve(dashboard(scope));
      if (channel === 'observability:dashboardPanel') {
        const panel = (request as { panel: LocalAnalyticsPanelData['panel'] })
          .panel;
        return Promise.resolve(
          panel === 'traces' ? tracesPanel(scope) : metricPanel(scope, panel),
        );
      }
      if (channel === 'usageCoach:list') {
        const query = request as { startAt: number; endAt: number };
        return Promise.resolve({
          schemaVersion: 1,
          scope,
          range: { startAt: query.startAt, endAt: query.endAt },
          recommendations: [],
          unmetRequirements: [],
          explanationSupported: false,
        });
      }
      if (channel === 'observability:scopedTrace')
        return Promise.resolve(traceDetail(scope));
      return Promise.reject(new Error(`unexpected channel: ${channel}`));
    });
    installApi(invoke);
    render(
      <WorkspaceMetricsPanel
        workspaceId="workspace-a"
        workspaceName="Alpha workspace"
      />,
    );

    expect(screen.getByTestId('workspace-metrics-panel')).toHaveClass(
      'h-full',
      'overflow-hidden',
    );
    expect(screen.getByTestId('workspace-metrics-panel')).not.toHaveClass(
      'bg-surface-panel',
    );
    expect(
      screen.queryByRole('button', { name: 'Close workspace metrics' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Last 12 months')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Previous month' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Next month' }),
    ).not.toBeInTheDocument();
    expect(await screen.findByText('Alpha workspace')).toBeVisible();
    expect(screen.queryByText('Workspace scope')).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Local evidence for mindful AI decisions/i),
    ).not.toBeInTheDocument();
    const dashboardRequest = invoke.mock.calls.find(
      ([channel]) => channel === 'observability:dashboard',
    )?.[1] as {
      scope: LocalAnalyticsScope;
      startAt: number;
      endAt: number;
      comparison: string;
    };
    expect(dashboardRequest).toEqual(
      expect.objectContaining({ scope, comparison: 'none' }),
    );
    expect(dashboardRequest.endAt - dashboardRequest.startAt).toBe(
      366 * 24 * 60 * 60 * 1_000,
    );
    expect(invoke).not.toHaveBeenCalledWith('usage:monthly', expect.anything());
    expect(
      screen.queryByRole('button', { name: 'Clear all local analytics' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:dashboardPanel',
        expect.objectContaining({
          scope,
          startAt: dashboardRequest.startAt,
          endAt: dashboardRequest.endAt,
          comparison: 'none',
          panel: 'cost_tokens',
        }),
      ),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Recommendations' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('usageCoach:list', {
        scope,
        startAt: dashboardRequest.startAt,
        endAt: dashboardRequest.endAt,
      }),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Traces' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:dashboardPanel',
        expect.objectContaining({
          scope,
          startAt: dashboardRequest.startAt,
          endAt: dashboardRequest.endAt,
          comparison: 'none',
          panel: 'traces',
        }),
      ),
    );
    fireEvent.click(await screen.findByRole('button', { name: /Turn 1/i }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('observability:scopedTrace', {
        scope,
        traceId: traceA,
      }),
    );
    expect(await screen.findByText('Turn 1 detail')).toBeVisible();
  });

  it('ignores a stale scoped trace after the workspace scope changes', async () => {
    const scopeA = { kind: 'workspace', workspaceId: 'workspace-a' } as const;
    const scopeB = { kind: 'workspace', workspaceId: 'workspace-b' } as const;
    let resolveOld!: (value: LocalAnalyticsTraceDetailV2) => void;
    let resolveNew!: (value: LocalAnalyticsTraceDetailV2) => void;
    const oldTrace = new Promise<LocalAnalyticsTraceDetailV2>((resolve) => {
      resolveOld = resolve;
    });
    const newTrace = new Promise<LocalAnalyticsTraceDetailV2>((resolve) => {
      resolveNew = resolve;
    });
    const invoke = vi.fn(
      (
        channel: string,
        request?: { traceId?: string; scope?: LocalAnalyticsScope },
      ): Promise<unknown> => {
        if (channel === 'observability:dashboard') {
          return Promise.resolve(dashboard(request?.scope ?? scopeA));
        }
        if (channel === 'observability:dashboardPanel') {
          return Promise.resolve(
            request?.scope?.kind === 'workspace' &&
              request.scope.workspaceId === 'workspace-b'
              ? tracesPanel(scopeB, traceB, 'Turn 2')
              : tracesPanel(scopeA, traceA, 'Turn 1'),
          );
        }
        if (channel === 'observability:scopedTrace')
          return request?.traceId === traceA ? oldTrace : newTrace;
        return Promise.reject(new Error(`unexpected channel: ${channel}`));
      },
    );
    installApi(invoke);
    const { rerender } = render(
      <WorkspaceMetricsPanel
        workspaceId="workspace-a"
        workspaceName="Alpha workspace"
      />,
    );
    await waitFor(() => {
      expect(screen.getAllByText('Alpha workspace')).not.toHaveLength(0);
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Traces' }));
    fireEvent.click(await screen.findByRole('button', { name: /Turn 1/i }));
    rerender(
      <WorkspaceMetricsPanel
        workspaceId="workspace-b"
        workspaceName="Beta workspace"
      />,
    );
    await waitFor(() => {
      expect(screen.getAllByText('Beta workspace')).not.toHaveLength(0);
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Traces' }));
    fireEvent.click(await screen.findByRole('button', { name: /Turn 2/i }));

    await act(async () => {
      resolveOld(traceDetail(scopeA, traceA, 'Stale Turn 1 detail'));
      await oldTrace;
    });
    expect(screen.queryByText('Stale Turn 1 detail')).not.toBeInTheDocument();
    expect(screen.getByText('Loading trace detail…')).toBeVisible();
    await act(async () => {
      resolveNew(traceDetail(scopeB, traceB, 'Turn 2 detail'));
      await newTrace;
    });
    expect(await screen.findByText('Turn 2 detail')).toBeVisible();
  });
});

describe('disposable analytics panels', () => {
  it('pages through local leap February and the March DST transition without replaying a stale month', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2024, 2, 31, 23, 59));
    try {
      const march = {
        scope: { kind: 'all' },
        startAt: +new Date(2024, 2, 1),
        endAt: +new Date(2024, 3, 1),
        comparison: 'previous_period',
      };
      const february = {
        ...march,
        startAt: +new Date(2024, 1, 1),
        endAt: march.startAt,
      };
      let old!: (value: LocalAnalyticsDashboard) => void;
      const pending = new Promise<LocalAnalyticsDashboard>((resolve) => {
        old = resolve;
      });
      const fresh = dashboard({ kind: 'all' });
      const stale = dashboard({ kind: 'all' });
      stale.metrics[0]!.value = 73;
      const invoke = vi
        .fn()
        .mockResolvedValueOnce(fresh)
        .mockReturnValueOnce(pending)
        .mockResolvedValueOnce(fresh);
      installApi(invoke);
      const { rerender } = render(
        <UsagePanel overviewOnly onClose={vi.fn()} />,
      );
      await screen.findByTestId('metric-turns.total');
      rerender(<UsagePanel overviewOnly onClose={vi.fn()} />);
      const next = screen.getByRole('button', { name: 'Next month' });
      expect(next).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
      await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId('metric-turns.total')).toBeNull();
      expect(next).toBeEnabled();
      fireEvent.click(next);
      await screen.findByTestId('metric-turns.total');
      await act(async () => old(stale));
      expect(next).toBeDisabled();
      expect(screen.queryByText('73')).toBeNull();
      expect(screen.getByText('1')).toBeVisible();
      expect(screen.getByText(/synthetic/i)).toBeVisible();
      expect(screen.getByText(/read.only/i)).toBeVisible();
      expect(invoke.mock.calls).toEqual([
        ['observability:dashboard', march],
        ['observability:dashboard', february],
        ['observability:dashboard', march],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('captures one rolling interval across StrictMode effects and unrelated renders without exposing period or detail controls', async () => {
    const endAt = Date.UTC(2024, 2, 31, 12);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(endAt);
    const scope = { kind: 'workspace', workspaceId: 'dev-workspace' } as const;
    const invoke = vi.fn().mockResolvedValue({
      ...dashboard(scope),
      periodComparisons: [
        {
          metricId: 'turns.total',
          current: 1,
          previous: 2,
          delta: -1,
          unit: 'count',
        },
      ],
    });
    installApi(invoke);
    const view = () => (
      <StrictMode>
        <WorkspaceMetricsPanel
          overviewOnly
          workspaceId={scope.workspaceId}
          workspaceName="Development"
          onTryModel={vi.fn()}
          onOpenFeature={vi.fn()}
        />
      </StrictMode>
    );
    const { rerender } = render(view());
    await screen.findByTestId('metric-turns.total');
    clock.mockReturnValue(endAt + 60_000);
    rerender(view());
    expect(screen.getByText('Development')).toBeVisible();
    expect(screen.getByText(/synthetic/i)).toBeVisible();
    expect(screen.getByText(/read.only/i)).toBeVisible();
    expect(screen.queryByText(/previous.period/i)).toBeNull();
    expect(screen.queryAllByRole('button', { hidden: true })).toHaveLength(0);
    expect(screen.queryAllByRole('tab', { hidden: true })).toHaveLength(0);
    expect(invoke.mock.calls).toEqual([
      [
        'observability:dashboard',
        { scope, startAt: endAt - 366 * 86_400_000, endAt, comparison: 'none' },
      ],
    ]);
  });
});
