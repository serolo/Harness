import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { UsagePanel } from './UsagePanel';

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
});
