import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  LocalAnalyticsComparisonRow,
  LocalAnalyticsTraceDetailV2,
  LocalAnalyticsTraceRow,
  LocalAnalyticsTrendPoint,
} from '@shared/observability';
import {
  AnalyticsComparisonChart,
  AnalyticsTraceExplorer,
  AnalyticsTrendChart,
} from './AnalyticsCharts';

describe('AnalyticsCharts', () => {
  it('provides a readable table equivalent for a trend instead of a mouse-only chart', () => {
    const points: LocalAnalyticsTrendPoint[] = [
      {
        bucketStart: Date.UTC(2026, 10, 1),
        values: [
          { metricId: 'turns.completed', value: 3, observed: 4 },
          { metricId: 'turns.error', value: null, observed: 0 },
        ],
      },
    ];

    render(
      <AnalyticsTrendChart
        title="Turn outcomes over time"
        points={points}
        labels={{
          'turns.completed': 'Completed process outcomes',
          'turns.error': 'Provider errors',
        }}
      />,
    );

    const table = screen.getByRole('table', {
      name: 'Turn outcomes over time data',
    });
    expect(within(table).getByText('Completed process outcomes')).toBeVisible();
    expect(within(table).getByText('3')).toBeVisible();
    expect(within(table).getByText(/4 observed/i)).toBeVisible();
    expect(within(table).getByText('Not reported')).toBeVisible();
  });

  it('renders bounded comparisons including Other with sample sizes and status text', () => {
    const rows: LocalAnalyticsComparisonRow[] = [
      {
        label: 'gpt-6.2',
        sampleSize: 8,
        isOther: false,
        metrics: [],
      },
      {
        label: 'Other',
        sampleSize: 5,
        isOther: true,
        metrics: [],
      },
    ];

    render(
      <AnalyticsComparisonChart
        title="Models"
        rows={rows}
        metricId="turns.completed"
      />,
    );

    const table = screen.getByRole('table', { name: 'Models comparison data' });
    expect(within(table).getByText('gpt-6.2')).toBeVisible();
    expect(within(table).getByText('8 observations')).toBeVisible();
    expect(within(table).getByText('Other')).toBeVisible();
    expect(within(table).getByText('5 observations')).toBeVisible();
  });

  it('supports keyboard trace selection and exposes an equivalent semantic span tree', () => {
    const traces: LocalAnalyticsTraceRow[] = [
      {
        traceId: 'a'.repeat(32),
        displayLabel: 'Turn 1',
        startedAt: 1,
        durationMs: 90,
        outcome: 'watchdog',
        provider: 'codex',
        requestedModel: 'requested-model',
        resolvedModel: 'resolved-model',
        origin: 'scheduled',
        firstVisibleOutputMs: null,
      },
    ];
    const detail: LocalAnalyticsTraceDetailV2 = {
      scope: { kind: 'project', projectId: 'project-a' },
      traceId: 'a'.repeat(32),
      displayLabel: 'Turn 1',
      startedAt: 1,
      durationMs: 90,
      requestedModel: 'requested-model',
      resolvedModel: 'resolved-model',
      origin: 'scheduled',
      firstVisibleOutputMs: null,
      spans: [
        {
          spanId: 'b'.repeat(16),
          parentSpanId: null,
          name: 'harness.agent.turn',
          startOffsetMs: 0,
          durationMs: 90,
          status: 'error',
          operation: 'invoke_agent',
          outcome: 'watchdog',
          provider: 'codex',
          model: 'resolved-model',
          errorType: 'watchdog_timeout',
        },
      ],
      events: [],
    };
    const onSelect = vi.fn();

    render(
      <AnalyticsTraceExplorer
        traces={traces}
        selectedTraceId={null}
        detail={null}
        loading={false}
        onSelect={onSelect}
      />,
    );
    const row = screen.getByRole('button', { name: /Turn 1/i });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('a'.repeat(32));

    render(
      <AnalyticsTraceExplorer
        traces={traces}
        selectedTraceId={'a'.repeat(32)}
        detail={detail}
        loading={false}
        onSelect={onSelect}
      />,
    );
    expect(
      screen.getByRole('tree', { name: 'Trace span tree' }),
    ).toHaveTextContent('agent.turn');
    expect(screen.getByText('Watchdog timeout')).toBeVisible();
    expect(
      screen.getByText('First visible output: Not reported'),
    ).toBeVisible();
  });
});
