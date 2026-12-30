import type {
  LocalAnalyticsMetricDefinition,
  LocalAnalyticsMetricUnit,
  LocalAnalyticsMetricValue,
  LocalAnalyticsPanelData,
} from '@shared/observability';
import { formatUsdMicros } from '@shared/billing';
import {
  AnalyticsComparisonChart,
  AnalyticsPeriodComparisonTable,
  AnalyticsTrendChart,
} from './AnalyticsCharts';

const EVIDENCE_LABELS = {
  measured: 'Measured',
  estimated: 'Estimate',
  association: 'Association',
  partial: 'Partial',
  unavailable: 'Unavailable',
} as const;

function formatMetric(value: number, unit: LocalAnalyticsMetricUnit): string {
  if (unit === 'usd_micros') return formatUsdMicros(value);
  if (unit === 'timestamp_ms') {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(value);
  }
  if (unit === 'milliseconds')
    return value < 1_000
      ? `${Math.round(value)} ms`
      : `${(value / 1_000).toFixed(1)} s`;
  if (unit === 'percent') return `${Math.round(value)}%`;
  if (unit === 'bytes') return `${new Intl.NumberFormat().format(value)} B`;
  return new Intl.NumberFormat().format(value);
}

function MetricItem({
  metric,
  definition,
}: {
  metric: LocalAnalyticsMetricValue;
  definition: LocalAnalyticsMetricDefinition | undefined;
}): React.JSX.Element {
  const unavailable =
    metric.value === null || metric.evidence === 'unavailable';
  return (
    <article
      className="border-l-2 border-border-1 py-1 pl-4"
      data-testid={`metric-${metric.metricId}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-sm font-medium text-fg-1">
          {definition?.label ?? metric.metricId}
        </h3>
        <span className="rounded-1 border border-border-1 bg-bg-3 px-2 py-0.5 text-2xs font-semibold uppercase tracking-caps text-fg-2">
          {EVIDENCE_LABELS[metric.evidence]}
        </span>
      </div>
      <p
        className={`mt-2 font-mono text-lg font-semibold ${unavailable ? 'text-fg-3' : 'text-fg-1'}`}
      >
        {metric.value === null || metric.evidence === 'unavailable'
          ? 'Unavailable'
          : formatMetric(metric.value, metric.unit)}
      </p>
      {metric.coverage.status !== 'unavailable' ? (
        <p className="mt-1 text-xs text-fg-3">
          {metric.coverage.observed} of {metric.coverage.eligible} observed ·{' '}
          {Math.round(metric.coverage.percentage)}% coverage
        </p>
      ) : null}
      {definition?.denominator ? (
        <p className="mt-1 text-xs text-fg-3">
          Denominator: {definition.denominator}
        </p>
      ) : null}
      {metric.coverage.note ? (
        <p className="mt-1 text-xs text-fg-3">{metric.coverage.note}</p>
      ) : null}
      {unavailable && definition?.unavailableReason ? (
        <p className="mt-2 text-xs leading-relaxed text-fg-3">
          {definition.unavailableReason}
        </p>
      ) : null}
    </article>
  );
}

export function AnalyticsPanels({
  data,
  catalog,
  comparisonLabel = 'Panel breakdown',
}: {
  data: LocalAnalyticsPanelData;
  catalog: LocalAnalyticsMetricDefinition[];
  comparisonLabel?: string;
}): React.JSX.Element {
  const catalogById = new Map(
    catalog.map((definition) => [definition.id, definition]),
  );
  const firstComparisonMetric = data.comparisons
    .flatMap((row) => row.metrics)
    .find((metric) => metric.value !== null)?.metricId;
  const trendLabels = Object.fromEntries(
    catalog.map((definition) => [definition.id, definition.label]),
  );

  return (
    <div className="space-y-7">
      {data.metrics.length === 0 ? (
        <section className="border-y border-border-1 py-10 text-center">
          <p className="text-sm text-fg-2">
            No measures are available for this view and range.
          </p>
          <p className="mt-1 text-xs text-fg-3">
            Unavailable provider signals remain listed in Data Trust.
          </p>
        </section>
      ) : (
        <section
          aria-label="Measures"
          className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3"
        >
          {data.metrics.map((metric) => (
            <MetricItem
              key={metric.metricId}
              metric={metric}
              definition={catalogById.get(metric.metricId)}
            />
          ))}
        </section>
      )}

      {data.periodComparisons && data.periodComparisons.length > 0 ? (
        <section className="border-t border-border-1 pt-5">
          <h2 className="font-display text-sm font-semibold text-fg-1">
            Previous-period comparison
          </h2>
          <p className="mb-3 mt-1 text-xs text-fg-3">
            Equal-length periods. Change is arithmetic context, not a quality or
            productivity judgment.
          </p>
          <AnalyticsPeriodComparisonTable
            title="Previous-period comparison"
            comparisons={data.periodComparisons}
            labels={trendLabels}
          />
        </section>
      ) : null}

      {data.trends.length > 0 ? (
        <section className="border-t border-border-1 pt-5">
          <h2 className="font-display text-sm font-semibold text-fg-1">
            Trend
          </h2>
          <p className="mb-3 mt-1 text-xs text-fg-3">
            Daily UTC facts with observed sample counts.
          </p>
          <AnalyticsTrendChart
            title="Analytics trend"
            points={data.trends}
            labels={trendLabels}
          />
        </section>
      ) : null}

      {data.comparisons.length > 0 && firstComparisonMetric ? (
        <section className="border-t border-border-1 pt-5">
          <h2 className="font-display text-sm font-semibold text-fg-1">
            {comparisonLabel} comparison
          </h2>
          <p className="mb-3 mt-1 text-xs text-fg-3">
            Top groups are shown individually; the remainder is combined as
            Other.
          </p>
          <AnalyticsComparisonChart
            title={comparisonLabel}
            rows={data.comparisons}
            metricId={firstComparisonMetric}
          />
        </section>
      ) : null}

      {data.associations.length > 0 ? (
        <section
          className="border-t border-border-1 pt-5"
          aria-label="Associations"
        >
          <h2 className="font-display text-sm font-semibold text-fg-1">
            Associations
          </h2>
          <p className="mt-1 text-xs text-fg-3">
            Cohort observations show correlation, not causation or a
            recommendation.
          </p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {data.associations.map((association) => (
              <section
                key={association.label}
                className="border-l-2 border-info bg-info-muted px-4 py-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium text-fg-1">
                    {association.label}
                  </h3>
                  <span className="text-xs text-fg-3">
                    {association.sampleSize} observations
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-fg-3">
                  {association.explanation}
                </p>
                {!association.eligible &&
                !/too few observations/i.test(association.explanation) ? (
                  <p className="mt-2 text-xs font-medium text-warn">
                    Too few observations for comparison.
                  </p>
                ) : null}
                {association.eligible && association.cohorts ? (
                  <div className="mt-4 overflow-x-auto">
                    <table
                      className="w-full border-collapse text-left text-2xs"
                      aria-label={`${association.label} cohort comparison`}
                    >
                      <thead>
                        <tr className="border-b border-border-1 text-fg-3">
                          <th className="py-2 pr-3 font-medium">Cohort</th>
                          <th className="px-3 py-2 font-medium">Sample</th>
                          <th className="px-3 py-2 font-medium">Measure</th>
                          <th className="px-3 py-2 font-medium">Value</th>
                          <th className="py-2 pl-3 font-medium">Coverage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-1">
                        {association.cohorts.flatMap((cohort) =>
                          cohort.metrics.map((metric) => (
                            <tr key={`${cohort.label}:${metric.metricId}`}>
                              <th className="py-2 pr-3 font-medium text-fg-1">
                                {cohort.label}
                              </th>
                              <td className="px-3 py-2 text-fg-2">
                                {cohort.sampleSize} observations ·{' '}
                                {cohort.eligible
                                  ? 'comparison eligible'
                                  : 'below sample threshold'}
                              </td>
                              <td className="px-3 py-2 text-fg-2">
                                {catalogById.get(metric.metricId)?.label ??
                                  metric.metricId}
                              </td>
                              <td className="px-3 py-2 font-mono text-fg-1">
                                {metric.value === null ||
                                metric.evidence === 'unavailable'
                                  ? 'Unavailable'
                                  : formatMetric(metric.value, metric.unit)}
                              </td>
                              <td className="py-2 pl-3 text-fg-3">
                                {metric.coverage.status === 'unavailable' ||
                                metric.evidence === 'unavailable'
                                  ? 'Unavailable'
                                  : `${metric.coverage.observed} of ${metric.coverage.eligible} · ${Math.round(metric.coverage.percentage)}%`}
                              </td>
                            </tr>
                          )),
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
