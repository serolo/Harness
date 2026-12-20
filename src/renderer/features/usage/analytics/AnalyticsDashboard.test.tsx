import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  LocalAnalyticsDashboard,
  LocalAnalyticsPanelData,
} from '@shared/observability';
import { AnalyticsDashboard } from './AnalyticsDashboard';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function overview(): LocalAnalyticsDashboard {
  return {
    schemaVersion: 2,
    scope: { kind: 'workspace', workspaceId: 'workspace-a' },
    range: { startAt: 1, endAt: 2 },
    previousRange: null,
    metrics: [],
    catalog: [
      {
        id: 'provider.api_latency',
        label: 'Provider API latency',
        unit: 'milliseconds',
        evidence: 'unavailable',
        source: 'provider_native',
        supportedScopes: ['all', 'project', 'workspace'],
        exportable: false,
        unavailableReason: 'Provider-native signal is unavailable.',
      },
    ],
  };
}

function panel(
  name: LocalAnalyticsPanelData['panel'],
  marker: number,
): LocalAnalyticsPanelData {
  return {
    schemaVersion: 2,
    scope: { kind: 'workspace', workspaceId: 'workspace-a' },
    range: { startAt: 1, endAt: 2 },
    panel: name,
    metrics: [
      {
        metricId:
          name === 'speed_reliability' ? 'latency.turn_p95' : 'tokens.input',
        evidence: 'measured',
        value: marker,
        unit: name === 'speed_reliability' ? 'milliseconds' : 'tokens',
        coverage: {
          eligible: 1,
          observed: 1,
          percentage: 100,
          status: 'complete',
        },
      },
    ],
    trends: [],
    comparisons: [],
    associations: [],
    traces: [],
  };
}

function installApi(invoke: ReturnType<typeof vi.fn>) {
  (window as unknown as { api: unknown }).api = {
    invoke,
    on: vi.fn(() => () => {}),
    stream: vi.fn(),
    cancelStream: vi.fn(),
    getPathForFile: vi.fn(),
  };
}

afterEach(() => {
  delete (window as unknown as { api?: unknown }).api;
  vi.restoreAllMocks();
});

describe('AnalyticsDashboard', () => {
  it('can omit its hero when a scoped workbench already provides context', async () => {
    const invoke = vi.fn((channel: string) =>
      channel === 'observability:dashboard'
        ? Promise.resolve(overview())
        : Promise.reject(new Error(`unexpected channel: ${channel}`)),
    );
    installApi(invoke);

    render(
      <AnalyticsDashboard
        scope={{ kind: 'workspace', workspaceId: 'workspace-a' }}
        scopeLabel="Alpha workspace"
        showHeader={false}
      />,
    );

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:dashboard',
        expect.objectContaining({
          scope: { kind: 'workspace', workspaceId: 'workspace-a' },
        }),
      ),
    );
    expect(screen.queryByText('Workspace scope')).not.toBeInTheDocument();
    expect(screen.queryByText('Alpha workspace')).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Local evidence for mindful AI decisions/i),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeVisible();
  });

  it('keeps the captured scope visible and loads each decision view lazily', async () => {
    const invoke = vi.fn((channel: string, request?: unknown) => {
      if (channel === 'observability:dashboard')
        return Promise.resolve(overview());
      if (channel === 'observability:dashboardPanel') {
        const selected = (
          request as { panel: LocalAnalyticsPanelData['panel'] }
        ).panel;
        return Promise.resolve(panel(selected, 1200));
      }
      return Promise.reject(new Error(`unexpected channel: ${channel}`));
    });
    installApi(invoke);

    render(
      <AnalyticsDashboard
        scope={{ kind: 'workspace', workspaceId: 'workspace-a' }}
        scopeLabel="Alpha workspace"
      />,
    );

    expect(await screen.findByText('Alpha workspace')).toBeVisible();
    expect(screen.getByText(/workspace scope/i)).toBeVisible();
    expect(invoke).toHaveBeenCalledWith(
      'observability:dashboard',
      expect.objectContaining({
        scope: { kind: 'workspace', workspaceId: 'workspace-a' },
        comparison: 'none',
      }),
    );
    expect(invoke).not.toHaveBeenCalledWith(
      'observability:dashboardPanel',
      expect.anything(),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:dashboardPanel',
        expect.objectContaining({
          scope: { kind: 'workspace', workspaceId: 'workspace-a' },
          comparison: 'none',
          panel: 'cost_tokens',
        }),
      ),
    );
    expect(screen.getByRole('status')).toHaveTextContent(/loaded/i);
  });

  it('uses temporal comparison only globally and suppresses scoped period rows defensively', async () => {
    const scopedOverview = {
      ...overview(),
      periodComparisons: [
        {
          metricId: 'turns.total' as const,
          current: 2,
          previous: 1,
          delta: 1,
          unit: 'count' as const,
        },
      ],
    };
    const invoke = vi.fn((channel: string, request?: unknown) => {
      if (channel === 'observability:dashboard') {
        return Promise.resolve(scopedOverview);
      }
      if (channel === 'observability:dashboardPanel') {
        const selected = (
          request as { panel: LocalAnalyticsPanelData['panel'] }
        ).panel;
        return Promise.resolve({
          ...panel(selected, 1),
          periodComparisons: scopedOverview.periodComparisons,
        });
      }
      return Promise.reject(new Error(`unexpected channel: ${channel}`));
    });
    installApi(invoke);

    const { unmount } = render(
      <AnalyticsDashboard
        scope={{ kind: 'workspace', workspaceId: 'workspace-a' }}
        scopeLabel="Alpha workspace"
      />,
    );
    await screen.findByText('Alpha workspace');
    expect(invoke).toHaveBeenCalledWith(
      'observability:dashboard',
      expect.objectContaining({ comparison: 'none' }),
    );
    expect(
      screen.queryByText('Previous-period comparison'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:dashboardPanel',
        expect.objectContaining({
          scope: { kind: 'workspace', workspaceId: 'workspace-a' },
          comparison: 'none',
          panel: 'cost_tokens',
        }),
      ),
    );
    expect(
      screen.queryByText('Previous-period comparison'),
    ).not.toBeInTheDocument();
    unmount();

    const globalInvoke = vi.fn((channel: string) =>
      channel === 'observability:dashboard'
        ? Promise.resolve(scopedOverview)
        : Promise.reject(new Error(`unexpected channel: ${channel}`)),
    );
    installApi(globalInvoke);
    render(
      <AnalyticsDashboard scope={{ kind: 'all' }} scopeLabel="Harness usage" />,
    );
    await screen.findByText('Harness usage');
    expect(globalInvoke).toHaveBeenCalledWith(
      'observability:dashboard',
      expect.objectContaining({ comparison: 'previous_period' }),
    );
    expect(screen.getByText('Previous-period comparison')).toBeVisible();
  });

  it('offers bounded comparison dimensions only on metric panels and keeps dimension requests scoped and race-safe', async () => {
    const defaultPanel = deferred<LocalAnalyticsPanelData>();
    const modelPanel = deferred<LocalAnalyticsPanelData>();
    const scope = { kind: 'workspace', workspaceId: 'workspace-a' } as const;
    const invoke = vi.fn(
      (
        channel: string,
        request?: {
          panel?: LocalAnalyticsPanelData['panel'];
          dimension?: string;
        },
      ) => {
        if (channel === 'observability:dashboard')
          return Promise.resolve(overview());
        if (request?.panel === 'traces')
          return Promise.resolve(panel('traces', 0));
        if (request?.dimension === 'model') return modelPanel.promise;
        if (channel === 'observability:dashboardPanel')
          return defaultPanel.promise;
        return Promise.reject(new Error(`unexpected channel: ${channel}`));
      },
    );
    installApi(invoke);

    render(<AnalyticsDashboard scope={scope} scopeLabel="Alpha workspace" />);
    await screen.findByText('Alpha workspace');
    expect(screen.queryByLabelText('Compare by')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    const select = screen.getByLabelText('Compare by');
    expect(select).toBeVisible();
    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual([
      'Panel breakdown',
      'Provider',
      'Model',
      'Mode',
      'Origin',
      'Effort',
    ]);
    const defaultRequest = invoke.mock.calls.find(
      ([channel, request]) =>
        channel === 'observability:dashboardPanel' &&
        (request as { panel?: string })?.panel === 'cost_tokens',
    )?.[1] as Record<string, unknown>;
    expect(defaultRequest).toEqual(
      expect.objectContaining({ scope, panel: 'cost_tokens' }),
    );
    expect(defaultRequest).not.toHaveProperty('dimension');

    fireEvent.change(select, { target: { value: 'model' } });
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:dashboardPanel',
        expect.objectContaining({
          scope,
          panel: 'cost_tokens',
          dimension: 'model',
        }),
      ),
    );
    await act(async () => {
      modelPanel.resolve(panel('cost_tokens', 222));
      await modelPanel.promise;
    });
    expect(await screen.findByText('222')).toBeVisible();

    await act(async () => {
      defaultPanel.resolve(panel('cost_tokens', 999_999));
      await defaultPanel.promise;
    });
    expect(screen.getByText('222')).toBeVisible();
    expect(screen.queryByText('999,999')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(screen.queryByLabelText('Compare by')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Traces' }));
    expect(screen.queryByLabelText('Compare by')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Traces loaded'),
    );
  });

  it('offers per-view retry and announces bounded errors without discarding the overview', async () => {
    let panelCalls = 0;
    const invoke = vi.fn((channel: string) => {
      if (channel === 'observability:dashboard')
        return Promise.resolve(overview());
      if (channel === 'observability:dashboardPanel') {
        panelCalls += 1;
        return panelCalls === 1
          ? Promise.reject(new Error('Panel unavailable'))
          : Promise.resolve(panel('cost_tokens', 99));
      }
      return Promise.reject(new Error(`unexpected channel: ${channel}`));
    });
    installApi(invoke);

    render(
      <AnalyticsDashboard scope={{ kind: 'all' }} scopeLabel="All projects" />,
    );
    await screen.findByText('All projects');
    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Panel unavailable',
    );
    expect(screen.getByText('Provider API latency')).toBeVisible();

    fireEvent.click(
      screen.getByRole('button', { name: /retry cost & tokens/i }),
    );
    await waitFor(() => expect(panelCalls).toBe(2));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ignores a late response from a previously selected view', async () => {
    const oldPanel = deferred<LocalAnalyticsPanelData>();
    const currentPanel = deferred<LocalAnalyticsPanelData>();
    const invoke = vi.fn(
      (
        channel: string,
        request?: { panel?: LocalAnalyticsPanelData['panel'] },
      ) => {
        if (channel === 'observability:dashboard')
          return Promise.resolve(overview());
        if (request?.panel === 'cost_tokens') return oldPanel.promise;
        if (request?.panel === 'speed_reliability') return currentPanel.promise;
        return Promise.reject(new Error(`unexpected channel: ${channel}`));
      },
    );
    installApi(invoke);

    render(
      <AnalyticsDashboard
        scope={{ kind: 'workspace', workspaceId: 'workspace-a' }}
        scopeLabel="Alpha workspace"
      />,
    );
    await screen.findByText('Alpha workspace');
    fireEvent.click(screen.getByRole('tab', { name: 'Cost & Tokens' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Speed & Reliability' }));

    await act(async () => {
      currentPanel.resolve(panel('speed_reliability', 222));
      await currentPanel.promise;
    });
    expect(await screen.findByText('222 ms')).toBeVisible();

    await act(async () => {
      oldPanel.resolve(panel('cost_tokens', 999999));
      await oldPanel.promise;
    });
    expect(screen.getByText('222 ms')).toBeVisible();
    expect(screen.queryByText('999,999')).not.toBeInTheDocument();
  });

  it('shows destructive clearing only for an explicitly global scope', async () => {
    const invoke = vi.fn((channel: string) =>
      channel === 'observability:dashboard'
        ? Promise.resolve(overview())
        : Promise.reject(new Error(`unexpected channel: ${channel}`)),
    );
    installApi(invoke);

    const { rerender } = render(
      <AnalyticsDashboard
        scope={{ kind: 'project', projectId: 'project-a' }}
        scopeLabel="Project A"
      />,
    );
    await screen.findByText('Project A');
    expect(
      screen.queryByRole('button', { name: /clear all local analytics/i }),
    ).not.toBeInTheDocument();

    rerender(
      <AnalyticsDashboard scope={{ kind: 'all' }} scopeLabel="All projects" />,
    );
    expect(
      await screen.findByRole('button', { name: /clear all local analytics/i }),
    ).toBeVisible();
    expect(
      screen.getByText(/affects every project and workspace/i),
    ).toBeVisible();
  });
});

describe('disposable analytics overview', () => {
  const scope = { kind: 'all' } as const;
  const props = {
    scope,
    scopeLabel: 'Harness usage',
    startAt: 10,
    endAt: 20,
    overviewOnly: true,
  };
  const query = {
    scope,
    startAt: 10,
    endAt: 20,
    comparison: 'previous_period',
  };

  function data(turns: number): LocalAnalyticsDashboard {
    return {
      ...overview(),
      scope,
      range: { startAt: 10, endAt: 20 },
      previousRange: { startAt: 0, endAt: 10 },
      metrics: [
        {
          metricId: 'turns.total',
          evidence: 'measured',
          unit: 'count',
          value: turns,
          coverage: {
            eligible: turns,
            observed: turns,
            status: turns ? 'complete' : 'unavailable',
            percentage: turns ? 100 : 0,
          },
        },
        {
          metricId: 'tokens.input',
          evidence: 'measured',
          unit: 'tokens',
          value: turns ? 371 : null,
          coverage: {
            eligible: turns,
            observed: turns ? 3 : 0,
            status: turns ? 'partial' : 'unavailable',
            percentage: turns ? 75 : 0,
          },
        },
      ],
      periodComparisons: [
        {
          metricId: 'turns.total',
          unit: 'count',
          current: turns,
          previous: 2,
          delta: turns - 2,
        },
      ],
    };
  }

  it('renders actual measured cards, coverage, unavailable evidence and period values without unsupported controls', async () => {
    const invoke = vi.fn().mockResolvedValue(data(4));
    installApi(invoke);
    render(<AnalyticsDashboard {...props} />);

    const turns = await screen.findByTestId('metric-turns.total');
    expect(within(turns).getByText('4')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent(/overview loaded/i);
    const input = screen.getByTestId('metric-tokens.input');
    expect(within(input).getByText('371')).toBeVisible();
    expect(input).toHaveTextContent('3 of 4 observed · 75% coverage');
    expect(screen.getByLabelText('Evidence guide')).toHaveTextContent(
      'Estimates',
    );
    expect(
      screen.getByLabelText('Unavailable provider signals'),
    ).toHaveTextContent('Provider-native signal is unavailable.');
    const table = screen.getByRole('table', {
      name: 'Previous-period comparison data',
    });
    expect(
      within(table)
        .getAllByRole('cell')
        .slice(1)
        .map((cell) => cell.textContent),
    ).toEqual(['4', '2', '+2']);
    expect(screen.queryAllByRole('tab', { hidden: true })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { hidden: true })).toHaveLength(0);
    expect(invoke.mock.calls).toEqual([['observability:dashboard', query]]);
  });

  it('hides raw failures and zeroes until an explicit retry finds no eligible turns despite populated count metrics', async () => {
    const failed = deferred<LocalAnalyticsDashboard>();
    const retry = deferred<LocalAnalyticsDashboard>();
    const invoke = vi
      .fn()
      .mockReturnValueOnce(failed.promise)
      .mockReturnValueOnce(retry.promise);
    installApi(invoke);
    const { rerender } = render(<AnalyticsDashboard {...props} />);
    expect(screen.getByText('Loading local analytics…')).toBeVisible();
    await act(async () => failed.reject(new Error('sensitive-diagnostic')));
    expect(screen.getByRole('alert')).toBeVisible();
    expect(document.body).not.toHaveTextContent(
      /sensitive-diagnostic|no eligible turns/i,
    );
    expect(screen.queryByTestId('metric-turns.total')).toBeNull();
    rerender(<AnalyticsDashboard {...props} scope={{ kind: 'all' }} />);
    expect(invoke).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: /^retry/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Loading local analytics…')).toBeVisible();
    await act(async () => retry.resolve(data(0)));
    expect(screen.getByText(/no eligible turns/i)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(invoke.mock.calls).toEqual([
      ['observability:dashboard', query],
      ['observability:dashboard', query],
    ]);
  });
});
