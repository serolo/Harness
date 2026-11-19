import { useEffect, useRef } from 'react';
import type {
  LocalAnalyticsComparisonRow,
  LocalAnalyticsMetricId,
  LocalAnalyticsMetricUnit,
  LocalAnalyticsPeriodComparison,
  LocalAnalyticsTraceDetailV2,
  LocalAnalyticsTraceRow,
  LocalAnalyticsTrendPoint,
} from '@shared/observability';
import { formatUsdMicros } from '@shared/billing';

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function formatDate(value: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(value);
}

function formatDuration(value: number): string {
  return value < 1_000
    ? `${Math.round(value)} ms`
    : `${(value / 1_000).toFixed(1)} s`;
}

function formatComparisonValue(
  value: number | null,
  unit: LocalAnalyticsMetricUnit,
  delta = false,
): string {
  if (value === null) return 'Unavailable';
  const prefix = delta && value > 0 ? '+' : '';
  if (unit === 'usd_micros') return `${prefix}${formatUsdMicros(value)}`;
  if (unit === 'timestamp_ms') {
    if (delta) return `${prefix}${formatNumber(value)} ms`;
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(value);
  }
  if (unit === 'milliseconds') return `${prefix}${formatNumber(value)} ms`;
  if (unit === 'percent') return `${prefix}${formatNumber(value)}%`;
  if (unit === 'tokens') return `${prefix}${formatNumber(value)} tokens`;
  if (unit === 'bytes') return `${prefix}${formatNumber(value)} B`;
  return `${prefix}${formatNumber(value)}`;
}

function humanize(value: string): string {
  return value
    .replace(/^harness\./, '')
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function sentenceCase(value: string): string {
  const words = value.replaceAll('_', ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

export function AnalyticsTrendChart({
  title,
  points,
  labels,
}: {
  title: string;
  points: LocalAnalyticsTrendPoint[];
  labels: Partial<Record<LocalAnalyticsMetricId, string>>;
}): React.JSX.Element {
  const metricIds = Array.from(
    new Set(
      points.flatMap((point) => point.values.map((value) => value.metricId)),
    ),
  );

  if (points.length === 0) {
    return (
      <p className="py-6 text-sm text-fg-3">No trend samples in this range.</p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table
        className="w-full border-collapse text-left text-xs"
        aria-label={`${title} data`}
      >
        <thead>
          <tr className="border-b border-border-1 text-fg-3">
            <th className="px-3 py-2 font-medium">UTC day</th>
            {metricIds.map((metricId) => (
              <th key={metricId} className="px-3 py-2 font-medium">
                {labels[metricId] ?? humanize(metricId)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-1">
          {points.map((point) => (
            <tr key={point.bucketStart}>
              <th className="whitespace-nowrap px-3 py-3 font-medium text-fg-2">
                {formatDate(point.bucketStart)}
              </th>
              {metricIds.map((metricId) => {
                const value = point.values.find(
                  (candidate) => candidate.metricId === metricId,
                );
                return (
                  <td key={metricId} className="px-3 py-3 text-fg-2">
                    {value?.value === null || value === undefined ? (
                      <span className="text-fg-3">Not reported</span>
                    ) : (
                      <>
                        <span className="font-mono text-fg-1">
                          {formatNumber(value.value)}
                        </span>
                        <span className="ml-2 text-fg-3">
                          {value.observed} observed
                        </span>
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AnalyticsComparisonChart({
  title,
  rows,
  metricId,
}: {
  title: string;
  rows: LocalAnalyticsComparisonRow[];
  metricId: LocalAnalyticsMetricId;
}): React.JSX.Element {
  if (rows.length === 0) {
    return (
      <p className="py-6 text-sm text-fg-3">
        No comparison samples in this range.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table
        className="w-full border-collapse text-left text-xs"
        aria-label={`${title} comparison data`}
      >
        <thead>
          <tr className="border-b border-border-1 text-fg-3">
            <th className="px-3 py-2 font-medium">Group</th>
            <th className="px-3 py-2 font-medium">Sample</th>
            <th className="px-3 py-2 font-medium">Value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-1">
          {rows.map((row) => {
            const metric = row.metrics.find(
              (candidate) => candidate.metricId === metricId,
            );
            return (
              <tr key={`${row.label}:${row.isOther}`}>
                <th className="px-3 py-3 font-medium text-fg-1">
                  {row.label}
                  {row.isOther ? (
                    <span className="ml-2 text-fg-3">(combined remainder)</span>
                  ) : null}
                </th>
                <td className="px-3 py-3 text-fg-2">
                  {row.sampleSize} observations
                </td>
                <td className="px-3 py-3 font-mono text-fg-1">
                  {metric?.value === null || metric === undefined
                    ? 'Not reported'
                    : formatNumber(metric.value)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AnalyticsPeriodComparisonTable({
  title,
  comparisons,
  labels,
}: {
  title: string;
  comparisons: LocalAnalyticsPeriodComparison[];
  labels: Partial<Record<LocalAnalyticsMetricId, string>>;
}): React.JSX.Element {
  if (comparisons.length === 0) {
    return (
      <p className="py-6 text-sm text-fg-3">
        No previous-period comparison is available.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table
        className="w-full border-collapse text-left text-xs"
        aria-label={`${title} data`}
      >
        <thead>
          <tr className="border-b border-border-1 text-fg-3">
            <th className="px-3 py-2 font-medium">Measure</th>
            <th className="px-3 py-2 font-medium">Unit</th>
            <th className="px-3 py-2 font-medium">Current period</th>
            <th className="px-3 py-2 font-medium">Previous period</th>
            <th className="px-3 py-2 font-medium">Change</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-1">
          {comparisons.map((comparison) => (
            <tr key={comparison.metricId}>
              <th className="px-3 py-3 font-medium text-fg-1">
                {labels[comparison.metricId] ?? humanize(comparison.metricId)}
              </th>
              <td className="px-3 py-3 text-fg-3">
                {humanize(comparison.unit)}
              </td>
              <td className="px-3 py-3 font-mono text-fg-2">
                {formatComparisonValue(comparison.current, comparison.unit)}
              </td>
              <td className="px-3 py-3 font-mono text-fg-2">
                {formatComparisonValue(comparison.previous, comparison.unit)}
              </td>
              <td className="px-3 py-3 font-mono text-fg-1">
                {formatComparisonValue(comparison.delta, comparison.unit, true)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AnalyticsTraceExplorer({
  traces,
  selectedTraceId,
  detail,
  loading,
  onSelect,
}: {
  traces: LocalAnalyticsTraceRow[];
  selectedTraceId: string | null;
  detail: LocalAnalyticsTraceDetailV2 | null;
  loading: boolean;
  onSelect: (traceId: string) => void;
}): React.JSX.Element {
  const detailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (detail && detail.traceId === selectedTraceId)
      detailRef.current?.focus();
  }, [detail, selectedTraceId]);

  if (traces.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-fg-3">
        No instrumented traces in this range.
      </p>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <div className="space-y-2" aria-label="Traces">
        {traces.map((trace) => {
          const selected = trace.traceId === selectedTraceId;
          return (
            <button
              key={trace.traceId}
              type="button"
              aria-expanded={selected}
              aria-pressed={selected}
              className={`w-full border-l-2 px-3 py-2 text-left transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                selected
                  ? 'border-accent bg-accent-muted text-fg-1'
                  : 'border-border-1 text-fg-2 hover:border-border-2 hover:bg-bg-3'
              }`}
              onClick={() => onSelect(trace.traceId)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(trace.traceId);
                }
              }}
            >
              <span className="block truncate text-sm font-medium">
                {trace.displayLabel}
              </span>
              <span className="mt-1 block text-2xs text-fg-3">
                {humanize(trace.outcome)} · {formatDuration(trace.durationMs)}
              </span>
            </button>
          );
        })}
      </div>

      <div
        ref={detailRef}
        tabIndex={-1}
        className="min-w-0 border-l border-border-1 pl-4 focus:outline-none"
        aria-live="polite"
      >
        {loading ? (
          <p className="text-sm text-fg-3">Loading trace detail…</p>
        ) : null}
        {!loading && selectedTraceId && detail === null ? (
          <p className="text-sm text-fg-3">
            Trace detail is unavailable for this scope.
          </p>
        ) : null}
        {detail ? <TraceDetail detail={detail} /> : null}
      </div>
    </div>
  );
}

function TraceDetail({
  detail,
}: {
  detail: LocalAnalyticsTraceDetailV2;
}): React.JSX.Element {
  const total = Math.max(1, detail.durationMs);
  return (
    <section aria-label={`${detail.displayLabel} detail`}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="font-display text-base font-semibold text-fg-1">
            {detail.displayLabel}
          </h3>
          <p className="mt-1 text-xs text-fg-3">
            First visible output:{' '}
            {detail.firstVisibleOutputMs === null
              ? 'Not reported'
              : formatDuration(detail.firstVisibleOutputMs)}
          </p>
        </div>
        <span className="font-mono text-xs text-fg-2">
          {formatDuration(detail.durationMs)}
        </span>
      </div>

      <div className="space-y-2" aria-hidden="true">
        {detail.spans.map((span) => (
          <div
            key={span.spanId}
            className="grid grid-cols-[9rem_1fr] items-center gap-3 text-xs"
          >
            <span className="truncate text-fg-2">
              {span.name.replace('harness.', '')}
            </span>
            <div className="relative h-4 overflow-hidden bg-bg-3">
              <span
                className={`absolute top-1 h-2 ${span.status === 'error' ? 'bg-danger' : 'bg-accent'}`}
                style={{
                  left: `${Math.min(98, (span.startOffsetMs / total) * 100)}%`,
                  width: `${Math.max(2, (span.durationMs / total) * 100)}%`,
                }}
              />
            </div>
          </div>
        ))}
      </div>

      <ul
        className="mt-5 space-y-2 border-t border-border-1 pt-4"
        role="tree"
        aria-label="Trace span tree"
      >
        {detail.spans.map((span) => (
          <li
            key={span.spanId}
            role="treeitem"
            aria-level={span.parentSpanId ? 2 : 1}
            className="text-xs"
          >
            <span className="font-medium text-fg-1">
              {span.name.replace('harness.', '')}
            </span>
            <span className="ml-2 text-fg-3">
              {formatDuration(span.durationMs)} · {humanize(span.status)}
            </span>
            {span.errorType ? (
              <span className="ml-2 text-danger">
                {sentenceCase(span.errorType)}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
