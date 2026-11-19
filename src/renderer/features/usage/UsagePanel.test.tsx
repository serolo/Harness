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

function monthlyUsage(overrides: Record<string, unknown> = {}) {
  return {
    month: '2026-07',
    totalCostMicros: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    turns: 0,
    unpricedTurns: 0,
    models: [],
    ...overrides,
  };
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
  it('preserves monthly usage totals and per-model billing estimates', async () => {
    const invoke = vi.fn(() =>
      Promise.resolve(
        monthlyUsage({
          totalCostMicros: 1_250_000,
          inputTokens: 10_000,
          cachedInputTokens: 2_000,
          outputTokens: 1_000,
          turns: 3,
          unpricedTurns: 1,
          models: [
            {
              harness: 'codex',
              model: 'codex-gpt-5-6-terra',
              costMicros: 1_250_000,
              inputTokens: 10_000,
              cachedInputTokens: 2_000,
              outputTokens: 1_000,
              turns: 2,
            },
          ],
        }),
      ),
    );
    installApi(invoke);
    render(<UsagePanel onClose={vi.fn()} />);

    expect(await screen.findByText('codex-gpt-5-6-terra')).toBeVisible();
    expect(screen.getAllByText('$1.25')).toHaveLength(2);
    expect(screen.getByText(/1 turn could not be priced/)).toBeVisible();
    expect(invoke).toHaveBeenCalledWith(
      'usage:monthly',
      expect.objectContaining({
        month: expect.stringMatching(/^\d{4}-\d{2}$/),
      }),
    );
  });

  it('preserves delegation evidence without presenting unreported worker tokens as zero', async () => {
    const invoke = vi.fn((channel: string) =>
      Promise.resolve(
        channel === 'delegation:monthly'
          ? {
              projectId: 'project-1',
              month: '2026-07',
              calls: 1,
              completedCalls: 1,
              fallbackCalls: 0,
              failedCalls: 0,
              cancelledCalls: 0,
              bytesShunted: 1_024,
              workerInputTokens: 0,
              workerOutputTokens: 0,
              workerTotalTokens: 0,
              workerUsageReportedCalls: 0,
              estimatedCoordinatorTokensAvoided: 128,
              medianLatencyMs: 50,
            }
          : monthlyUsage(),
      ),
    );
    installApi(invoke);
    render(<UsagePanel onClose={vi.fn()} projectId="project-1" />);

    const section = await screen.findByTestId('delegation-usage');
    expect(section).toHaveTextContent('Worker tokens (actual)—');
    expect(section).toHaveTextContent('Worker usage reported for 0 of 1 calls');
    expect(section).toHaveTextContent('Coordinator tokens avoided (estimate)');
  });

  it('maps all and project entries to exact V2 scopes with global-only clearing', async () => {
    const invoke = vi.fn((channel: string, request?: unknown) => {
      if (channel === 'usage:monthly') return Promise.resolve(monthlyUsage());
      if (channel === 'delegation:monthly') {
        return Promise.resolve({
          projectId: 'project-a',
          month: '2026-07',
          calls: 0,
          completedCalls: 0,
          fallbackCalls: 0,
          failedCalls: 0,
          cancelledCalls: 0,
          bytesShunted: 0,
          workerInputTokens: 0,
          workerOutputTokens: 0,
          workerTotalTokens: 0,
          workerUsageReportedCalls: 0,
          estimatedCoordinatorTokensAvoided: 0,
          medianLatencyMs: null,
        });
      }
      if (channel === 'observability:dashboard') {
        return Promise.resolve(
          dashboard((request as { scope: LocalAnalyticsScope }).scope),
        );
      }
      if (channel === 'observability:clearLocalData')
        return Promise.resolve({ deletedCount: 1 });
      return Promise.reject(new Error(`unexpected channel: ${channel}`));
    });
    installApi(invoke);
    const { unmount } = render(<UsagePanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'analytics' }));

    expect(await screen.findByText('All projects')).toBeVisible();
    const allRequest = invoke.mock.calls.find(
      ([channel]) => channel === 'observability:dashboard',
    )?.[1] as { scope: LocalAnalyticsScope; startAt: number; endAt: number };
    expect(allRequest.scope).toEqual({ kind: 'all' });
    expect(allRequest.endAt - allRequest.startAt).toBeGreaterThanOrEqual(
      28 * 24 * 60 * 60 * 1_000,
    );
    expect(allRequest.endAt - allRequest.startAt).toBeLessThanOrEqual(
      31 * 24 * 60 * 60 * 1_000,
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
    unmount();

    render(<UsagePanel onClose={vi.fn()} projectId="project-a" />);
    fireEvent.click(screen.getByRole('button', { name: 'analytics' }));
    expect(await screen.findByText('Selected project')).toBeVisible();
    expect(invoke).toHaveBeenCalledWith(
      'observability:dashboard',
      expect.objectContaining({
        scope: { kind: 'project', projectId: 'project-a' },
      }),
    );
    expect(
      screen.queryByRole('button', { name: 'Clear all local analytics' }),
    ).not.toBeInTheDocument();
  });

  it('shows V2 overview loading, empty, and bounded error states', async () => {
    let resolveDashboard!: (value: LocalAnalyticsDashboard) => void;
    const pending = new Promise<LocalAnalyticsDashboard>((resolve) => {
      resolveDashboard = resolve;
    });
    const invoke = vi.fn((channel: string) =>
      channel === 'observability:dashboard'
        ? pending
        : Promise.resolve(monthlyUsage()),
    );
    installApi(invoke);
    const { unmount } = render(<UsagePanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'analytics' }));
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
          : Promise.resolve(monthlyUsage()),
      ),
    );
    render(<UsagePanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'analytics' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Local analytics unavailable',
    );
  });
});

describe('WorkspaceMetricsPanel', () => {
  it('keeps month, lazy trace, and dashboard requests captured to its workspace', async () => {
    const scope = { kind: 'workspace', workspaceId: 'workspace-a' } as const;
    const invoke = vi.fn((channel: string, _request?: unknown) => {
      if (channel === 'observability:dashboard')
        return Promise.resolve(dashboard(scope));
      if (channel === 'observability:dashboardPanel')
        return Promise.resolve(tracesPanel(scope));
      if (channel === 'observability:scopedTrace')
        return Promise.resolve(traceDetail(scope));
      return Promise.reject(new Error(`unexpected channel: ${channel}`));
    });
    installApi(invoke);
    render(
      <WorkspaceMetricsPanel
        workspaceId="workspace-a"
        workspaceName="Alpha workspace"
        onClose={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole('heading', {
        name: 'Alpha workspace',
        level: 2,
      }),
    ).toBeVisible();
    expect(invoke).toHaveBeenCalledWith(
      'observability:dashboard',
      expect.objectContaining({ scope }),
    );
    expect(invoke).not.toHaveBeenCalledWith('usage:monthly', expect.anything());
    expect(
      screen.queryByRole('button', { name: 'Clear all local analytics' }),
    ).not.toBeInTheDocument();
    const first = invoke.mock.calls.find(
      ([channel]) => channel === 'observability:dashboard',
    )?.[1] as { startAt: number };
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => {
      const requests = invoke.mock.calls.filter(
        ([channel]) => channel === 'observability:dashboard',
      );
      expect(requests).toHaveLength(2);
      expect(requests[1]?.[1]).toEqual(expect.objectContaining({ scope }));
      expect((requests[1]?.[1] as { startAt: number }).startAt).toBeLessThan(
        first.startAt,
      );
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Traces' }));
    fireEvent.click(await screen.findByRole('button', { name: /Turn 1/i }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('observability:scopedTrace', {
        scope,
        traceId: traceA,
      }),
    );
    expect(await screen.findByText('Turn 1 detail')).toBeVisible();
  });

  it('ignores a stale scoped trace after changing months', async () => {
    const scope = { kind: 'workspace', workspaceId: 'workspace-a' } as const;
    let dashboards = 0;
    let panels = 0;
    let resolveOld!: (value: LocalAnalyticsTraceDetailV2) => void;
    let resolveNew!: (value: LocalAnalyticsTraceDetailV2) => void;
    const oldTrace = new Promise<LocalAnalyticsTraceDetailV2>((resolve) => {
      resolveOld = resolve;
    });
    const newTrace = new Promise<LocalAnalyticsTraceDetailV2>((resolve) => {
      resolveNew = resolve;
    });
    const invoke = vi.fn(
      (channel: string, request?: { traceId?: string }): Promise<unknown> => {
        if (channel === 'observability:dashboard') {
          dashboards += 1;
          return Promise.resolve(dashboard(scope));
        }
        if (channel === 'observability:dashboardPanel') {
          panels += 1;
          return Promise.resolve(
            panels === 1
              ? tracesPanel(scope, traceA, 'Turn 1')
              : tracesPanel(scope, traceB, 'Turn 2'),
          );
        }
        if (channel === 'observability:scopedTrace')
          return request?.traceId === traceA ? oldTrace : newTrace;
        return Promise.reject(new Error(`unexpected channel: ${channel}`));
      },
    );
    installApi(invoke);
    render(
      <WorkspaceMetricsPanel
        workspaceId="workspace-a"
        workspaceName="Alpha workspace"
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(dashboards).toBe(1));
    fireEvent.click(screen.getByRole('tab', { name: 'Traces' }));
    fireEvent.click(await screen.findByRole('button', { name: /Turn 1/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => expect(dashboards).toBe(2));
    fireEvent.click(screen.getByRole('tab', { name: 'Traces' }));
    fireEvent.click(await screen.findByRole('button', { name: /Turn 2/i }));

    await act(async () => {
      resolveOld(traceDetail(scope, traceA, 'Stale Turn 1 detail'));
      await oldTrace;
    });
    expect(screen.queryByText('Stale Turn 1 detail')).not.toBeInTheDocument();
    expect(screen.getByText('Loading trace detail…')).toBeVisible();
    await act(async () => {
      resolveNew(traceDetail(scope, traceB, 'Turn 2 detail'));
      await newTrace;
    });
    expect(await screen.findByText('Turn 2 detail')).toBeVisible();
  });
});
