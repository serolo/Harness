import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type {
  LocalAnalyticsMetricDefinition,
  LocalAnalyticsPanelData,
} from '@shared/observability';
import { AnalyticsPanels } from './AnalyticsPanels';

const definitions: LocalAnalyticsMetricDefinition[] = [
  {
    id: 'tokens.input',
    label: 'Input tokens',
    unit: 'tokens',
    evidence: 'measured',
    source: 'turns',
    supportedScopes: ['all', 'project', 'workspace'],
    exportable: true,
  },
  {
    id: 'cost.estimated',
    label: 'Estimated cost',
    unit: 'usd_micros',
    evidence: 'estimated',
    source: 'turns',
    supportedScopes: ['all', 'project', 'workspace'],
    exportable: true,
    denominator: 'priced turns',
  },
  {
    id: 'provider.true_ttft',
    label: 'True time to first token',
    unit: 'milliseconds',
    evidence: 'unavailable',
    source: 'provider_native',
    supportedScopes: ['all', 'project', 'workspace'],
    exportable: false,
    unavailableReason: 'The provider does not report this signal.',
  },
  {
    id: 'health.last_successful_export_at',
    label: 'Last successful local export',
    unit: 'timestamp_ms',
    evidence: 'measured',
    source: 'process_health',
    supportedScopes: ['all'],
    exportable: false,
  },
];

function data(): LocalAnalyticsPanelData {
  return {
    schemaVersion: 2,
    scope: { kind: 'workspace', workspaceId: 'workspace-a' },
    range: { startAt: 1, endAt: 2 },
    panel: 'cost_tokens',
    metrics: [
      {
        metricId: 'tokens.input',
        evidence: 'measured',
        value: 1200,
        unit: 'tokens',
        coverage: {
          eligible: 4,
          observed: 3,
          percentage: 75,
          status: 'partial',
          note: 'Usage reported for 3 of 4 turns.',
        },
      },
      {
        metricId: 'cost.estimated',
        evidence: 'estimated',
        value: 125000,
        unit: 'usd_micros',
        coverage: {
          eligible: 4,
          observed: 2,
          percentage: 50,
          status: 'partial',
        },
      },
      {
        metricId: 'provider.true_ttft',
        evidence: 'unavailable',
        value: null,
        unit: 'milliseconds',
        coverage: {
          eligible: 4,
          observed: 0,
          percentage: 0,
          status: 'unavailable',
        },
      },
    ],
    trends: [],
    comparisons: [],
    associations: [
      {
        label: 'Knowledge used',
        sampleSize: 2,
        eligible: false,
        explanation:
          'Too few observations. This is correlation, not causation or a recommendation.',
        metrics: [],
      },
    ],
    traces: [],
  };
}

describe('AnalyticsPanels', () => {
  it('labels facts, estimates, coverage denominators, and unavailable signals without turning missing into zero', () => {
    render(<AnalyticsPanels data={data()} catalog={definitions} />);

    const tokens = screen.getByTestId('metric-tokens.input');
    expect(tokens).toHaveTextContent('Measured');
    expect(tokens).toHaveTextContent('1,200');
    expect(tokens).toHaveTextContent('3 of 4');
    expect(tokens).toHaveTextContent('75%');

    const cost = screen.getByTestId('metric-cost.estimated');
    expect(cost).toHaveTextContent('Estimate');
    expect(cost).toHaveTextContent('priced turns');
    expect(cost).not.toHaveTextContent('invoice');

    const unavailable = screen.getByTestId('metric-provider.true_ttft');
    expect(unavailable).toHaveTextContent('Unavailable');
    expect(unavailable).toHaveTextContent(
      'The provider does not report this signal.',
    );
    expect(unavailable).not.toHaveTextContent(/(^|\D)0(\D|$)/);
  });

  it('keeps association language non-causal and exposes the sample threshold state', () => {
    render(<AnalyticsPanels data={data()} catalog={definitions} />);

    const association = screen.getByText('Knowledge used').closest('section');
    expect(association).not.toBeNull();
    expect(within(association!).getByText(/2 observations/i)).toBeVisible();
    expect(
      within(association!).getByText(/correlation, not causation/i),
    ).toBeVisible();
    expect(
      within(association!).getByText(/too few observations/i),
    ).toBeVisible();
    expect(association).not.toHaveTextContent(
      /improves|saves time|recommended/i,
    );
  });

  it('renders export timestamps as a date and time instead of a duration', () => {
    const exportedAt = Date.UTC(2026, 10, 18, 12, 34, 56);
    render(
      <AnalyticsPanels
        data={{
          ...data(),
          metrics: [
            {
              metricId: 'health.last_successful_export_at',
              evidence: 'measured',
              value: exportedAt,
              unit: 'timestamp_ms',
              coverage: {
                eligible: 1,
                observed: 1,
                percentage: 100,
                status: 'complete',
              },
            },
          ],
        }}
        catalog={definitions}
      />,
    );

    const timestamp = screen.getByTestId(
      'metric-health.last_successful_export_at',
    );
    expect(timestamp).toHaveTextContent('2026');
    expect(timestamp).not.toHaveTextContent(/\d+(?:\.\d)? s/);
  });

  it('renders current, previous, and delta values in an accessible period table without converting unavailable cells to zero', () => {
    render(
      <AnalyticsPanels
        data={{
          ...data(),
          periodComparisons: [
            {
              metricId: 'tokens.input',
              current: 1_200,
              previous: 1_000,
              delta: 200,
              unit: 'tokens',
            },
            {
              metricId: 'provider.true_ttft',
              current: null,
              previous: null,
              delta: null,
              unit: 'milliseconds',
            },
          ],
        }}
        catalog={definitions}
      />,
    );

    const table = screen.getByRole('table', {
      name: 'Previous-period comparison data',
    });
    expect(
      within(table).getByRole('columnheader', { name: 'Current period' }),
    ).toBeVisible();
    expect(
      within(table).getByRole('columnheader', { name: 'Previous period' }),
    ).toBeVisible();
    expect(
      within(table).getByRole('columnheader', { name: 'Change' }),
    ).toBeVisible();

    const tokens = within(table).getByRole('row', { name: /Input tokens/i });
    expect(tokens).toHaveTextContent('1,200 tokens');
    expect(tokens).toHaveTextContent('1,000 tokens');
    expect(tokens).toHaveTextContent('+200 tokens');

    const unavailable = within(table).getByRole('row', {
      name: /True time to first token/i,
    });
    expect(unavailable).toHaveTextContent('Unavailable');
    expect(unavailable).not.toHaveTextContent(/(^|\s)0(\s|$)/);
    expect(
      screen.getByText(/not a quality or productivity judgment/i),
    ).toBeVisible();
  });

  it('shows matched and unmatched cohort samples, values, and coverage while preserving non-causal language', () => {
    render(
      <AnalyticsPanels
        data={{
          ...data(),
          associations: [
            {
              label: 'Knowledge evidence cohorts',
              sampleSize: 12,
              eligible: true,
              explanation:
                'Matched observations only. This is correlation, not causation or a recommendation.',
              metrics: [],
              cohorts: [
                {
                  label: 'Matched: knowledge used',
                  sampleSize: 7,
                  eligible: true,
                  metrics: [
                    {
                      metricId: 'tokens.input',
                      evidence: 'association',
                      value: 1_200,
                      unit: 'tokens',
                      coverage: {
                        eligible: 7,
                        observed: 6,
                        percentage: 86,
                        status: 'partial',
                      },
                    },
                  ],
                },
                {
                  label: 'Unmatched: knowledge not used',
                  sampleSize: 5,
                  eligible: true,
                  metrics: [
                    {
                      metricId: 'tokens.input',
                      evidence: 'association',
                      value: 800,
                      unit: 'tokens',
                      coverage: {
                        eligible: 5,
                        observed: 4,
                        percentage: 80,
                        status: 'partial',
                      },
                    },
                  ],
                },
              ],
            },
          ],
        }}
        catalog={definitions}
      />,
    );

    const table = screen.getByRole('table', {
      name: 'Knowledge evidence cohorts cohort comparison',
    });
    for (const heading of [
      'Cohort',
      'Sample',
      'Measure',
      'Value',
      'Coverage',
    ]) {
      expect(
        within(table).getByRole('columnheader', { name: heading }),
      ).toBeVisible();
    }
    const matched = within(table).getByRole('row', {
      name: /Matched: knowledge used/i,
    });
    expect(matched).toHaveTextContent('7 observations');
    expect(matched).toHaveTextContent('Input tokens');
    expect(matched).toHaveTextContent('1,200');
    expect(matched).toHaveTextContent('6 of 7 · 86%');

    const unmatched = within(table).getByRole('row', {
      name: /Unmatched: knowledge not used/i,
    });
    expect(unmatched).toHaveTextContent('5 observations');
    expect(unmatched).toHaveTextContent('800');
    expect(unmatched).toHaveTextContent('4 of 5 · 80%');
    expect(screen.getAllByText(/correlation, not causation/i)).not.toHaveLength(
      0,
    );
    expect(
      screen.getByText(/Matched observations only/i),
    ).not.toHaveTextContent(/improves|caused|recommended/i);
  });
});
