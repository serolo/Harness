import { describe, expect, it } from 'vitest';
import type { LocalAnalyticsDashboard } from '@shared/observability';
import { openDbAtPath } from '../src/main/db/openAtPath';
import { ObservabilityAnalyticsRepo } from '../src/main/db/repos/observabilityAnalytics';
import { seedDevShellAnalytics } from '../src/main/tauri/devShellAnalyticsSeed';
import { loadReplay } from '../spikes/tauri-dev-shell/analytics-rs/reference.mjs';
import { dashboard } from '../spikes/tauri-dev-shell/analytics-rs/fixtures.mjs';

const replay = await loadReplay();
const run = (input: unknown) => JSON.parse(replay(JSON.stringify(input)));

describe('verification-only analytics replay', () => {
  const sample = {
    eligible: 3,
    observed: 2,
    current: [['tokens.input', 0, 'tokens']],
    previous: [],
  };

  it('matches real dashboard coverage and period rows from the two seeded intervals', async () => {
    const db = openDbAtPath(':memory:');
    try {
      const epoch = Date.UTC(2026, 1, 14, 12);
      const interval = 90 * 86_400_000;
      await seedDevShellAnalytics(db, epoch);
      const repo = new ObservabilityAnalyticsRepo(db);
      const current = await repo.dashboard({
        scope: { kind: 'all' },
        startAt: epoch,
        endAt: epoch + interval,
        comparison: 'previous_period',
      });
      const previous = await repo.dashboard({
        scope: { kind: 'all' },
        startAt: epoch - interval,
        endAt: epoch,
        comparison: 'none',
      });
      const ids = [
        'turns.total',
        'tokens.input',
        'tokens.output',
        'cost.estimated',
      ];
      const rows = ({ metrics }: LocalAnalyticsDashboard) =>
        ids.map((id) => {
          const row = metrics.find((metric) => metric.metricId === id)!;
          return [row.metricId, row.value, row.unit];
        });
      const { eligible, observed, percentage, status } = current.metrics.find(
        (row) => row.metricId === 'tokens.input',
      )!.coverage;
      expect(dashboard).toStrictEqual({
        eligible,
        observed,
        current: rows(current),
        previous: rows(previous),
      });
      const result = run(dashboard);
      expect(result).toStrictEqual([
        [eligible, observed, percentage, status],
        ids.map((id) => {
          const row = current.periodComparisons!.find(
            (item) => item.metricId === id,
          )!;
          return [row.metricId, row.current, row.previous, row.delta, row.unit];
        }),
      ]);
      expect(result).toStrictEqual([
        [4, 3, 75, 'partial'],
        [
          ['turns.total', 4, 1, 3, 'count'],
          ['tokens.input', 600, 50, 550, 'tokens'],
          ['tokens.output', 120, 0, 120, 'tokens'],
          ['cost.estimated', 375_000, 25_000, 350_000, 'usd_micros'],
        ],
      ]);
    } finally {
      await db.destroy();
    }
  });

  it.each([
    [0, 0, 0, 0, 'unavailable'],
    [0, 1, 0, 0, 'unavailable'],
    [1, 0, 0, 0, 'partial'],
    [1, 1, 1, 100, 'complete'],
    [3, 2, 2, 66.67, 'partial'],
    [3, -1, 0, 0, 'partial'],
    [3, 4, 3, 100, 'complete'],
    [100_000, 1, 1, 0, 'partial'],
    [100_000, 99_999, 99_999, 100, 'partial'],
  ] as const)(
    'bounds and rounds coverage for %i eligible and %i observed',
    (eligible, observed, bounded, percentage, status) => {
      expect(run({ ...sample, eligible, observed })).toStrictEqual([
        [eligible, bounded, percentage, status],
        [['tokens.input', 0, null, null, 'tokens']],
      ]);
    },
  );

  it('joins prior values by ID, preserving current order, nulls and measured zero', () => {
    expect(
      run({
        eligible: 32,
        observed: 1,
        current: [
          ['tokens.output', 0, 'tokens'],
          ['cost.estimated', null, 'usd_micros'],
          ['turns.total', 1, 'count'],
          ['tokens.input', 31, 'tokens'],
        ],
        previous: [
          ['turns.total', 0, 'count'],
          ['cost.estimated', 250_000, 'usd_micros'],
          ['tokens.output', 7, 'tokens'],
        ],
      }),
    ).toStrictEqual([
      [32, 1, 3.13, 'partial'],
      [
        ['tokens.output', 0, 7, -7, 'tokens'],
        ['cost.estimated', null, 250_000, null, 'usd_micros'],
        ['turns.total', 1, 0, 1, 'count'],
        ['tokens.input', 31, null, null, 'tokens'],
      ],
    ]);
  });

  it('keeps an explicitly null prior distinct from zero at the safe integer limit', () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(
      run({
        eligible: max,
        observed: max,
        current: [
          ['turns.total', max, 'count'],
          ['tokens.input', 0, 'tokens'],
        ],
        previous: [
          ['tokens.input', max, 'tokens'],
          ['turns.total', null, 'count'],
        ],
      }),
    ).toStrictEqual([
      [max, max, 100, 'complete'],
      [
        ['turns.total', max, null, null, 'count'],
        ['tokens.input', 0, max, -max, 'tokens'],
      ],
    ]);
  });

  it('rejects malformed records and non-finite JSON numbers before projection', () => {
    // JSON.stringify(Infinity) would silently turn the test value into null.
    const valid = JSON.stringify(sample);
    for (const input of [
      '{',
      '[]',
      'null',
      '{}',
      valid.replace('"eligible":3', '"eligible":1e999'),
      valid.replace('"observed":2', '"observed":-1e999'),
      valid.replace(',0,', ',1e999,'),
      ...[
        { extra: true },
        { eligible: -1 },
        { eligible: null },
        { eligible: 1.2 },
        { eligible: Number.MAX_SAFE_INTEGER + 1 },
        { observed: '2' },
        { observed: 0.5 },
        { observed: Number.MIN_SAFE_INTEGER - 1 },
        { current: [] },
        { previous: null },
        { previous: undefined },
      ].map((fields) => JSON.stringify({ ...sample, ...fields })),
    ])
      expect(replay(input), input).toBe('');
  });

  it.each(['current', 'previous'])(
    'rejects wrong units, unknown or repeated IDs and invalid values in %s',
    (period) => {
      for (const rows of [
        [null],
        [['tokens.input', 1]],
        [['tokens.input', 1, 'tokens', null]],
        [['tokens.input', 1, 'count']],
        [['cost.estimated', 1, 'usd']],
        [['tokens.unknown', 1, 'tokens']],
        [['__proto__', 1, 'count']],
        [...sample.current, ['tokens.input', 2, 'tokens']],
        ...[-1, 0.5, '0', false, Number.MAX_SAFE_INTEGER + 1].map((value) => [
          ['tokens.input', value, 'tokens'],
        ]),
      ]) {
        const input = JSON.stringify({ ...sample, [period]: rows });
        expect(replay(input), input).toBe('');
      }
    },
  );
});
