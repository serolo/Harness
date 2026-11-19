import {
  ArrowRight,
  BrainCircuit,
  Clock3,
  Lightbulb,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type {
  UsageCoachAction,
  UsageCoachListResult,
  UsageCoachRecommendation,
} from '@shared/usageCoach';
import { formatUsdMicros } from '@shared/billing';

export interface UsageCoachPanelProps {
  data: UsageCoachListResult | null;
  loading: boolean;
  error: string | null;
  busyFingerprint: string | null;
  explanationFailures?: Readonly<Record<string, true>>;
  staleResponseIgnored?: boolean;
  canTryModel?: boolean;
  canOpenFeature?: boolean;
  /** Compatibility shorthand when both workspace actions share availability. */
  canTargetWorkspace?: boolean;
  onRetry: () => void;
  onRestore?: (recommendation: UsageCoachRecommendation) => void;
  onAction: (
    recommendation: UsageCoachRecommendation,
    action: UsageCoachAction,
  ) => void;
}

const number = new Intl.NumberFormat();
const date = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

function scopeLabel(data: UsageCoachListResult): string {
  if (data.scope.kind === 'workspace') return 'Workspace scope';
  if (data.scope.kind === 'project') return 'Project scope';
  return 'Global scope';
}

function rangeLabel(data: UsageCoachListResult): string {
  return `${date.format(data.range.startAt)}–${date.format(data.range.endAt)}`;
}

function evidenceValue(
  value: number | null,
  unit: UsageCoachRecommendation['evidence'][number]['unit'],
): string {
  if (value === null) return 'Unavailable';
  if (unit === 'percent') return `${Math.round(value)}%`;
  if (unit === 'usd_micros') return formatUsdMicros(Math.round(value));
  if (unit === 'milliseconds') {
    return value >= 1_000
      ? `${(value / 1_000).toFixed(1)} s`
      : `${Math.round(value)} ms`;
  }
  return number.format(Math.round(value));
}

function actionDisabled(
  action: UsageCoachAction,
  canTryModel: boolean,
  canOpenFeature: boolean,
): boolean {
  if (action.kind === 'try_model') return !canTryModel;
  if (action.kind === 'open_feature') return !canOpenFeature;
  return false;
}

export function UsageCoachPanel({
  data,
  loading,
  error,
  busyFingerprint,
  explanationFailures = {},
  staleResponseIgnored = false,
  canTryModel,
  canOpenFeature,
  canTargetWorkspace,
  onRetry,
  onRestore,
  onAction,
}: UsageCoachPanelProps): React.JSX.Element {
  const modelActionAvailable = canTryModel ?? canTargetWorkspace ?? false;
  const featureActionAvailable = canOpenFeature ?? canTargetWorkspace ?? false;
  if (loading) {
    return (
      <div className="border-l-2 border-accent py-10 pl-5" role="status">
        <p className="font-display text-base font-semibold text-fg-1">
          Reading local evidence…
        </p>
        <p className="mt-1 text-xs text-fg-3">
          Candidate detection is deterministic and stays on this device.
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="border-l-2 border-danger bg-danger-muted px-4 py-4"
        role="alert"
      >
        <p className="text-sm text-danger">{error}</p>
        <button
          type="button"
          className="mt-3 inline-flex items-center gap-2 border border-border-1 px-3 py-1.5 text-xs font-medium text-fg-2 hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          onClick={onRetry}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Retry recommendations
        </button>
      </div>
    );
  }

  if (!data || data.recommendations.length === 0) {
    return (
      <section
        className="border-y border-border-1 py-10"
        aria-labelledby="coach-empty-title"
      >
        <p className="text-2xs font-semibold uppercase tracking-caps text-accent">
          Evidence threshold
        </p>
        <h2
          id="coach-empty-title"
          className="mt-2 font-display text-xl font-semibold text-fg-1"
        >
          Not enough local evidence yet
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-fg-3">
          Harness waits for comparable samples and adequate coverage before
          suggesting a change. It does not infer quality or repeated work from
          activity volume alone.
        </p>
        {data?.unmetRequirements.length ? (
          <ul className="mt-5 grid gap-2 text-xs text-fg-2 sm:grid-cols-2">
            {data.unmetRequirements.map((requirement) => (
              <li key={requirement} className="border-l-2 border-border-2 pl-3">
                {requirement}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  }

  const activeRecommendations = data.recommendations.filter(
    (recommendation) =>
      (recommendation.disposition?.state ?? 'active') === 'active',
  );
  const suppressedRecommendations = data.recommendations.filter(
    (recommendation) =>
      (recommendation.disposition?.state ?? 'active') !== 'active',
  );

  return (
    <div className="space-y-4" data-testid="usage-coach-panel">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border-1 pb-4">
        <div>
          <p className="text-2xs font-semibold uppercase tracking-caps text-accent">
            Local usage coach
          </p>
          <h2 className="mt-1 font-display text-lg font-semibold text-fg-1">
            Decisions worth considering
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-fg-3">
            Rules identify opportunities. Optional AI copy only explains the
            measured evidence.
          </p>
        </div>
        <p className="font-mono text-2xs uppercase tracking-caps text-fg-3">
          {activeRecommendations.length} active ·{' '}
          {suppressedRecommendations.length} saved
        </p>
      </header>

      {staleResponseIgnored ? (
        <div
          className="border-l-2 border-warn bg-warn-muted px-4 py-3"
          role="status"
          aria-label="Stale recommendation response"
        >
          <p className="text-xs font-medium text-fg-2">
            An outdated recommendation response was ignored.
          </p>
          <p className="mt-1 text-2xs leading-5 text-fg-3">
            The cards below match the current scope and period.
          </p>
        </div>
      ) : null}

      {!data.explanationSupported ? (
        <p
          className="border-l-2 border-border-2 pl-3 text-xs leading-5 text-fg-3"
          role="status"
        >
          AI explanation is unavailable because no local provider has proved the
          required no-tools isolation. Deterministic evidence remains fully
          available.
        </p>
      ) : null}

      {activeRecommendations.length === 0 ? (
        <div className="border-l-2 border-border-2 py-3 pl-4" role="status">
          <p className="text-sm font-medium text-fg-1">
            No active recommendations
          </p>
          <p className="mt-1 text-xs leading-5 text-fg-3">
            Qualified recommendations are saved below so you can restore them.
          </p>
        </div>
      ) : null}

      {activeRecommendations.map((recommendation, index) => {
        const busy = busyFingerprint === recommendation.fingerprint;
        const explanationFailed =
          recommendation.explanation?.status === 'failed' ||
          explanationFailures[recommendation.fingerprint] === true;
        return (
          <article
            key={recommendation.fingerprint}
            className="relative border-y border-border-1 py-5 sm:grid sm:grid-cols-[2.1fr_1fr] sm:gap-8"
            aria-labelledby={`coach-${index}-title`}
          >
            <div>
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-2 bg-accent-muted text-accent">
                  <Lightbulb className="h-4 w-4" aria-hidden />
                </span>
                <div>
                  <p className="text-2xs font-semibold uppercase tracking-caps text-fg-3">
                    {recommendation.confidence} confidence ·{' '}
                    {recommendation.observedSamples} observed
                  </p>
                  <h3
                    id={`coach-${index}-title`}
                    className="font-display text-base font-semibold text-fg-1"
                  >
                    {recommendation.title}
                  </h3>
                </div>
              </div>
              <p className="mt-3 font-mono text-2xs text-fg-3">
                {recommendation.ruleId} · {scopeLabel(data)} ·{' '}
                {rangeLabel(data)}
              </p>
              <p className="mt-4 text-sm leading-6 text-fg-2">
                {recommendation.rationale}
              </p>
              <p className="mt-2 border-l-2 border-warn pl-3 text-xs leading-5 text-fg-3">
                {recommendation.limitation}
              </p>

              {recommendation.explanation?.status === 'available' ? (
                <section
                  className="mt-4 border-l-2 border-info bg-info-muted px-4 py-3"
                  aria-label="Optional AI explanation"
                >
                  <div className="flex items-center gap-2 text-2xs font-semibold uppercase tracking-caps text-info">
                    <BrainCircuit className="h-3.5 w-3.5" aria-hidden />
                    AI explanation · not a measured fact
                  </div>
                  <p className="mt-2 text-xs leading-5 text-fg-2">
                    {recommendation.explanation.summary}
                  </p>
                  {recommendation.explanation.caveat ? (
                    <p className="mt-1 text-2xs text-fg-3">
                      {recommendation.explanation.caveat}
                    </p>
                  ) : null}
                </section>
              ) : explanationFailed ? (
                <p
                  className="mt-4 border-l-2 border-warn bg-warn-muted px-4 py-3 text-xs leading-5 text-fg-2"
                  role="status"
                >
                  AI explanation failed. The deterministic evidence below is
                  unchanged; you can retry the explanation.
                </p>
              ) : recommendation.explanation?.status === 'unavailable' ? (
                <p
                  className="mt-4 border-l-2 border-border-2 px-4 py-3 text-xs leading-5 text-fg-3"
                  role="status"
                >
                  AI explanation is unavailable. Deterministic evidence remains
                  available.
                </p>
              ) : null}

              <div className="mt-5 flex flex-wrap gap-2">
                {recommendation.actions
                  .filter(
                    (action) =>
                      action.kind !== 'explain' || data.explanationSupported,
                  )
                  .map((action) => {
                    const actionUnavailable = actionDisabled(
                      action,
                      modelActionAvailable,
                      featureActionAvailable,
                    );
                    const disabled = busy || actionUnavailable;
                    return (
                      <button
                        key={action.kind}
                        type="button"
                        disabled={disabled}
                        title={
                          actionUnavailable
                            ? 'Open workspace metrics to apply this action to an exact workspace.'
                            : undefined
                        }
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-40 ${
                          action.kind === 'try_model' ||
                          action.kind === 'open_feature'
                            ? 'bg-accent text-white hover:bg-accent-hover'
                            : 'border border-border-1 text-fg-2 hover:border-accent hover:text-fg-1'
                        }`}
                        onClick={() => onAction(recommendation, action)}
                      >
                        {action.kind === 'snooze' ? (
                          <Clock3 className="h-3.5 w-3.5" aria-hidden />
                        ) : null}
                        {action.kind === 'explain' && explanationFailed
                          ? 'Retry explanation'
                          : action.label}
                        {action.kind === 'try_model' ||
                        action.kind === 'open_feature' ? (
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                        ) : null}
                      </button>
                    );
                  })}
              </div>
              {busy ? (
                <p className="mt-2 text-xs text-fg-3" role="status">
                  Updating recommendation…
                </p>
              ) : null}
            </div>

            <dl className="mt-5 divide-y divide-border-1 border-t border-border-1 sm:mt-0">
              {recommendation.estimatedSavingsMicros !== null ? (
                <div className="py-3">
                  <dt className="text-2xs uppercase tracking-caps text-fg-3">
                    Estimated list-price savings
                  </dt>
                  <dd className="mt-1 font-display text-xl font-semibold text-fg-1">
                    {formatUsdMicros(recommendation.estimatedSavingsMicros)}
                  </dd>
                </div>
              ) : null}
              {recommendation.evidence.slice(0, 4).map((item) => (
                <div
                  key={item.key}
                  className="flex items-end justify-between gap-4 py-3"
                >
                  <dt>
                    <span className="block text-xs text-fg-2">
                      {item.label}
                    </span>
                    <span className="text-2xs capitalize text-fg-3">
                      {item.evidenceClass.replace('_', ' ')}
                    </span>
                  </dt>
                  <dd className="font-mono text-sm text-fg-1">
                    {evidenceValue(item.value, item.unit)}
                  </dd>
                </div>
              ))}
              <div className="py-3">
                <dt className="text-2xs uppercase tracking-caps text-fg-3">
                  Coverage
                </dt>
                <dd className="mt-1 text-xs text-fg-2">
                  {recommendation.coverage.percentage === null
                    ? 'Unavailable'
                    : `${Math.round(recommendation.coverage.percentage)}%`}{' '}
                  · {recommendation.coverage.status}
                </dd>
              </div>
            </dl>
          </article>
        );
      })}

      {suppressedRecommendations.length > 0 ? (
        <section
          className="border-t border-border-1 pt-5"
          aria-labelledby="coach-saved-title"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-2xs font-semibold uppercase tracking-caps text-fg-3">
                Local preferences
              </p>
              <h3
                id="coach-saved-title"
                className="mt-1 font-display text-base font-semibold text-fg-1"
              >
                Saved for later
              </h3>
            </div>
            <p className="text-2xs text-fg-3">
              Restore reactivates only this exact recommendation.
            </p>
          </div>
          <ul className="mt-3 divide-y divide-border-1 border-y border-border-1">
            {suppressedRecommendations.map((recommendation) => {
              const disposition = recommendation.disposition;
              const snoozedUntil = disposition?.snoozedUntil;
              return (
                <li
                  key={recommendation.fingerprint}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-medium text-fg-1">
                      {recommendation.title}
                    </p>
                    <p className="mt-1 text-xs text-fg-3">
                      {disposition?.state === 'snoozed'
                        ? `Snoozed${snoozedUntil ? ` until ${date.format(snoozedUntil)}` : ''}`
                        : 'Dismissed'}{' '}
                      · {recommendation.ruleId} · {scopeLabel(data)} ·{' '}
                      {rangeLabel(data)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyFingerprint === recommendation.fingerprint}
                    className="inline-flex shrink-0 items-center justify-center gap-2 border border-border-1 px-3 py-2 text-xs font-medium text-fg-2 transition-colors hover:border-accent hover:text-fg-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() => onRestore?.(recommendation)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    Restore
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
