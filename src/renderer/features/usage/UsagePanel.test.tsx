import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UsagePanel } from './UsagePanel';

function emptyAnalyticsSummary() {
  return {
    range: { startAt: 1, endAt: 2, projectId: null },
    coverage: { eligibleTurns: 0, instrumentedTurns: 0, percentage: 0 },
    overview: {
      turns: 0,
      completed: 0,
      error: 0,
      interrupted: 0,
      estimatedCostMicros: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      completedRate: 0,
      errorRate: 0,
      interruptedRate: 0,
    },
    performance: {
      turnDurationP50Ms: null,
      turnDurationP95Ms: null,
      firstOutputP50Ms: null,
      firstOutputP95Ms: null,
    },
    efficiency: {
      cacheReadPercentage: 0,
      tokensPerCompletedTurn: null,
      compactions: 0,
      compactionPreTokens: 0,
      compactionPostTokens: 0,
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
    delegation: {
      calls: 0,
      completedCalls: 0,
      fallbackCalls: 0,
      failedCalls: 0,
      cancelledCalls: 0,
      workerTokens: 0,
      workerUsageReportedCalls: 0,
      latencyP50Ms: null,
      latencyP95Ms: null,
      estimatedCoordinatorTokensAvoided: 0,
    },
    daily: [],
    breakdowns: { provider: [], model: [], mode: [], origin: [] },
    recentTraces: [],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('UsagePanel', () => {
  it('renders the monthly total and per-model breakdown', async () => {
    const invoke = vi.fn(() =>
      Promise.resolve({
        month: '2026-07',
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
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(),
      cancelStream: vi.fn(),
      getPathForFile: vi.fn(),
    };

    render(<UsagePanel onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText('codex-gpt-5-6-terra')).toBeInTheDocument(),
    );
    expect(screen.getAllByText('$1.25')).toHaveLength(2);
    expect(screen.getByText(/1 turn could not be priced/)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith(
      'usage:monthly',
      expect.objectContaining({
        month: expect.stringMatching(/^\d{4}-\d{2}$/),
      }),
    );
  });

  it('renders project delegation outcomes and labels counterfactual savings as estimates', async () => {
    const invoke = vi.fn((channel: string) => {
      if (channel === 'delegation:monthly') {
        return Promise.resolve({
          projectId: 'project-1',
          month: '2026-07',
          calls: 5,
          completedCalls: 4,
          fallbackCalls: 1,
          failedCalls: 0,
          cancelledCalls: 0,
          bytesShunted: 12_288,
          workerInputTokens: 3_000,
          workerOutputTokens: 250,
          workerTotalTokens: 3_400,
          workerUsageReportedCalls: 4,
          estimatedCoordinatorTokensAvoided: 8_400,
          medianLatencyMs: 1_250,
        });
      }
      return Promise.resolve({
        month: '2026-07',
        totalCostMicros: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        turns: 0,
        unpricedTurns: 0,
        models: [],
      });
    });
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(),
      cancelStream: vi.fn(),
      getPathForFile: vi.fn(),
    };

    render(<UsagePanel onClose={vi.fn()} projectId="project-1" />);

    expect(await screen.findByTestId('delegation-usage')).toHaveTextContent(
      '80% success · 20% fallback',
    );
    expect(screen.getByTestId('delegation-usage')).toHaveTextContent(
      'Worker tokens (actual)',
    );
    expect(screen.getByTestId('delegation-usage')).toHaveTextContent('3,400');
    expect(screen.getByTestId('delegation-usage')).toHaveTextContent(
      'Worker usage reported for 4 of 5 calls',
    );
    expect(screen.getByTestId('delegation-usage')).toHaveTextContent(
      'Coordinator tokens avoided (estimate)',
    );
    expect(screen.getByTestId('delegation-usage')).toHaveTextContent('≈8,400');
    expect(screen.getByTestId('delegation-usage')).not.toHaveTextContent('$');
    expect(invoke).toHaveBeenCalledWith(
      'delegation:monthly',
      expect.objectContaining({
        projectId: 'project-1',
        month: expect.stringMatching(/^\d{4}-\d{2}$/),
      }),
    );
  });

  it('does not present zero as actual worker usage when providers report none', async () => {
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
          : {
              month: '2026-07',
              totalCostMicros: 0,
              inputTokens: 0,
              cachedInputTokens: 0,
              outputTokens: 0,
              turns: 0,
              unpricedTurns: 0,
              models: [],
            },
      ),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(),
      cancelStream: vi.fn(),
      getPathForFile: vi.fn(),
    };

    render(<UsagePanel onClose={vi.fn()} projectId="project-1" />);

    const section = await screen.findByTestId('delegation-usage');
    expect(section).toHaveTextContent('Worker tokens (actual)—');
    expect(section).toHaveTextContent('Worker usage reported for 0 of 1 calls');
  });

  it('renders local analytics, opens a safe waterfall, and confirms derived-data clearing', async () => {
    const summary = {
      range: { startAt: 1, endAt: 2, projectId: null },
      coverage: { eligibleTurns: 2, instrumentedTurns: 1, percentage: 50 },
      overview: {
        turns: 2,
        completed: 1,
        error: 1,
        interrupted: 0,
        estimatedCostMicros: 500_000,
        inputTokens: 1_000,
        outputTokens: 200,
        cachedInputTokens: 400,
        completedRate: 50,
        errorRate: 50,
        interruptedRate: 0,
      },
      performance: {
        turnDurationP50Ms: 1_500,
        turnDurationP95Ms: 3_000,
        firstOutputP50Ms: 250,
        firstOutputP95Ms: 400,
      },
      efficiency: {
        cacheReadPercentage: 40,
        tokensPerCompletedTurn: 1_200,
        compactions: 1,
        compactionPreTokens: 900,
        compactionPostTokens: 300,
      },
      interaction: {
        observedTurns: 1,
        toolUses: 4,
        fileEdits: 2,
        questions: 1,
        permissionRequests: 1,
        compactions: 1,
        toolUsesPerTurn: 2,
        fileEditsPerTurn: 1,
        questionsPerTurn: 0.5,
        permissionRequestsPerTurn: 0.5,
      },
      knowledge: {
        statusReported: 1,
        notConfigured: 0,
        prepared: 1,
        searched: 1,
        read: 1,
        noResults: 0,
        unused: 0,
        fallback: 0,
        failed: 0,
        contextTokens: 250,
        configuredRate: 100,
        usedRate: 100,
        noResultRate: 0,
        fallbackRate: 0,
      },
      delegation: {
        calls: 1,
        completedCalls: 1,
        fallbackCalls: 0,
        failedCalls: 0,
        cancelledCalls: 0,
        workerTokens: 100,
        workerUsageReportedCalls: 1,
        latencyP50Ms: 300,
        latencyP95Ms: 300,
        estimatedCoordinatorTokensAvoided: 700,
      },
      daily: [
        {
          day: '2026-07-01',
          turns: 2,
          completed: 1,
          error: 1,
          interrupted: 0,
        },
      ],
      breakdowns: {
        provider: [{ label: 'codex', turns: 2 }],
        model: [{ label: 'gpt-6.1-sol', turns: 2 }],
        mode: [{ label: 'default', turns: 2 }],
        origin: [{ label: 'manual', turns: 2 }],
      },
      recentTraces: [
        {
          traceId: 'a'.repeat(32),
          displayLabel: 'Turn 1',
          startedAt: 1,
          durationMs: 1_500,
          outcome: 'completed' as const,
        },
      ],
    };
    const invoke = vi.fn((channel: string) => {
      if (channel === 'observability:summary') return Promise.resolve(summary);
      if (channel === 'observability:trace') {
        return Promise.resolve({
          traceId: 'a'.repeat(32),
          displayLabel: 'Turn 1',
          startedAt: 1,
          durationMs: 1_500,
          spans: [
            {
              spanId: 'b'.repeat(16),
              parentSpanId: null,
              name: 'harness.agent.turn',
              startOffsetMs: 0,
              durationMs: 1_500,
              status: 'ok',
              operation: 'invoke_agent',
              outcome: 'completed',
              provider: 'codex',
              model: 'gpt-6.1-sol',
              errorType: null,
            },
          ],
          events: [],
        });
      }
      if (channel === 'observability:clearLocalData') {
        return Promise.resolve({ deletedCount: 1 });
      }
      return Promise.resolve({
        month: '2026-07',
        totalCostMicros: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        turns: 0,
        unpricedTurns: 0,
        models: [],
      });
    });
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(),
      cancelStream: vi.fn(),
      getPathForFile: vi.fn(),
    };

    render(<UsagePanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'analytics' }));

    const analytics = await screen.findByTestId('local-analytics');
    expect(analytics).toHaveTextContent('On-device only');
    expect(analytics).toHaveTextContent('Reliability');
    expect(analytics).toHaveTextContent('First output p95');
    expect(analytics).toHaveTextContent('Some turns have no completed span');
    expect(invoke).toHaveBeenCalledWith(
      'observability:summary',
      expect.objectContaining({ startAt: expect.any(Number) }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Turn 1/i }));
    expect(await screen.findByText('agent.turn')).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('observability:trace', {
      traceId: 'a'.repeat(32),
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Clear local analytics' }),
    );
    expect(screen.getByText('Delete derived spans only?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm clear' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'observability:clearLocalData',
        undefined,
      ),
    );
    expect(
      await screen.findByText(/Local instrumentation history cleared/),
    ).toBeInTheDocument();
  });

  it('shows analytics loading and no-data states', async () => {
    let resolveSummary!: (
      value: ReturnType<typeof emptyAnalyticsSummary>,
    ) => void;
    const summaryPromise = new Promise<
      ReturnType<typeof emptyAnalyticsSummary>
    >((resolve) => {
      resolveSummary = resolve;
    });
    const invoke = vi.fn((channel: string) =>
      channel === 'observability:summary'
        ? summaryPromise
        : Promise.resolve({
            month: '2026-07',
            totalCostMicros: 0,
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 0,
            turns: 0,
            unpricedTurns: 0,
            models: [],
          }),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(),
      cancelStream: vi.fn(),
      getPathForFile: vi.fn(),
    };

    render(<UsagePanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'analytics' }));
    expect(screen.getByText('Loading local analytics…')).toBeInTheDocument();
    resolveSummary(emptyAnalyticsSummary());
    expect(
      await screen.findByText('No completed turns in this month.'),
    ).toBeInTheDocument();
  });

  it('shows a bounded analytics error state', async () => {
    const invoke = vi.fn((channel: string) =>
      channel === 'observability:summary'
        ? Promise.reject(new Error('Local analytics unavailable'))
        : Promise.resolve({
            month: '2026-07',
            totalCostMicros: 0,
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 0,
            turns: 0,
            unpricedTurns: 0,
            models: [],
          }),
    );
    (window as unknown as { api: unknown }).api = {
      invoke,
      on: vi.fn(() => () => {}),
      stream: vi.fn(),
      cancelStream: vi.fn(),
      getPathForFile: vi.fn(),
    };

    render(<UsagePanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'analytics' }));
    expect(
      await screen.findByText('Local analytics unavailable'),
    ).toBeInTheDocument();
  });
});
