import {
  CURATED_MODEL_GROUPS,
  runtimeCuratedModel,
} from '@shared/modelCatalog';
import type { HarnessId } from '@shared/harness';
import {
  USAGE_COACH_SCHEMA_VERSION,
  type UsageCoachDispositionRequest,
  type UsageCoachExplainRequest,
  type UsageCoachListQuery,
  type UsageCoachListResult,
  type UsageCoachRecommendation,
  type UsageCoachRecordActionRequest,
} from '@shared/usageCoach';
import { AppError } from '@shared/errors';
import { activePricingVersion } from '@shared/billing';
import type { ObservabilityAnalyticsRepo } from '../db/repos/observabilityAnalytics';
import type { UsageCoachRepo } from '../db/repos/usageCoach';
import type { HarnessSupervisor } from '../harness/supervisor';
import type { EphemeralAnalysisService } from '../harness/ephemeralAnalysis';
import { loadUsageCoachEvidence } from './evidence';
import { evaluateUsageCoach, type RunnableCoachModel } from './rules';

const FINGERPRINT_PATTERN = /^uc-[0-9a-f]{32}$/;

export interface UsageCoachCounters {
  evaluated: number;
  emitted: number;
  explainRequested: number;
  explainSucceeded: number;
  explainFailed: number;
  dismissed: number;
  snoozed: number;
  tried: number;
  featureOpened: number;
}

export interface UsageCoachServiceOptions {
  analytics: () => Promise<ObservabilityAnalyticsRepo>;
  repo: UsageCoachRepo;
  harness: HarnessSupervisor;
  analysis: EphemeralAnalysisService;
  pricingVersion?: () => string;
  now?: () => number;
}

/** Deterministic local coaching plus an optional, explicitly invoked explanation. */
export class UsageCoachService {
  private readonly now: () => number;
  private generation = 0;
  private readonly counters: UsageCoachCounters = {
    evaluated: 0,
    emitted: 0,
    explainRequested: 0,
    explainSucceeded: 0,
    explainFailed: 0,
    dismissed: 0,
    snoozed: 0,
    tried: 0,
    featureOpened: 0,
  };

  constructor(private readonly options: UsageCoachServiceOptions) {
    this.now = options.now ?? Date.now;
  }

  async list(query: UsageCoachListQuery): Promise<UsageCoachListResult> {
    const evidence = await loadUsageCoachEvidence(
      await this.options.analytics(),
      query,
    );
    const runnableModels = await this.runnableModels();
    const result = evaluateUsageCoach(evidence, {
      runnableModels,
      pricingVersion: this.currentPricingVersion(),
    });
    this.counters.evaluated += 1;
    this.counters.emitted += result.recommendations.length;

    const preferences = await this.options.repo.preferences(query.scope);
    const preferenceByFingerprint = new Map(
      preferences.map((preference) => [preference.fingerprint, preference]),
    );
    const recommendations = await Promise.all(
      result.recommendations.map(async (recommendation) => {
        const preference = preferenceByFingerprint.get(
          recommendation.fingerprint,
        );
        const disposition =
          preference?.disposition === 'dismissed'
            ? { state: 'dismissed' as const }
            : preference?.disposition === 'snoozed' &&
                (preference.snoozedUntil ?? 0) > this.now()
              ? {
                  state: 'snoozed' as const,
                  snoozedUntil: preference.snoozedUntil ?? undefined,
                }
              : { state: 'active' as const };
        return this.withCachedExplanation({
          ...recommendation,
          disposition,
        });
      }),
    );
    return {
      schemaVersion: USAGE_COACH_SCHEMA_VERSION,
      scope: query.scope,
      range: { startAt: query.startAt, endAt: query.endAt },
      recommendations,
      unmetRequirements: result.unmetRequirements,
      explanationSupported: this.hasAnalysisProvider(),
    };
  }

  async setDisposition(
    request: UsageCoachDispositionRequest,
  ): Promise<UsageCoachListResult> {
    if (request.disposition === 'active') {
      if (!FINGERPRINT_PATTERN.test(request.fingerprint)) {
        throw new AppError(
          'invalid_input',
          'invalid recommendation fingerprint',
        );
      }
      const current = await this.list(request);
      if (
        !current.recommendations.some(
          (recommendation) =>
            recommendation.fingerprint === request.fingerprint &&
            (recommendation.disposition?.state ?? 'active') !== 'active',
        )
      ) {
        throw new AppError('conflict', 'recommendation is no longer current');
      }
      await this.options.repo.clearDisposition(
        request.scope,
        request.fingerprint,
      );
      return this.list(request);
    }
    const recommendation = await this.requireCurrent(request);
    await this.options.repo.setDisposition(
      request.scope,
      recommendation,
      request.disposition,
      this.currentPricingVersion(),
    );
    if (request.disposition === 'dismissed') this.counters.dismissed += 1;
    if (request.disposition === 'snoozed') this.counters.snoozed += 1;
    return this.list(request);
  }

  async recordAction(request: UsageCoachRecordActionRequest): Promise<void> {
    await this.requireCurrent(request);
    if (request.action === 'tried') this.counters.tried += 1;
    else this.counters.featureOpened += 1;
  }

  async explain(
    request: UsageCoachExplainRequest,
  ): Promise<UsageCoachRecommendation> {
    const recommendation = await this.requireCurrent(request);
    const cached = await this.options.repo.explanation(
      recommendation.fingerprint,
    );
    if (cached) return this.withExplanation(recommendation, cached);

    this.counters.explainRequested += 1;
    const provider = this.analysisTarget(recommendation);
    if (!provider) {
      this.counters.explainFailed += 1;
      return {
        ...recommendation,
        explanation: { status: 'unavailable' },
      };
    }
    const generation = this.generation;
    const result = await this.options.analysis.analyze({
      provider: provider.harness,
      model: provider.model,
      recommendation: {
        fingerprint: recommendation.fingerprint,
        ruleId: recommendation.ruleId,
        category: categoryForAnalysis(recommendation),
        confidence: recommendation.confidence,
        headline: recommendation.title,
        action: primaryActionLabel(recommendation),
        limitation: recommendation.limitation,
        evidence: recommendation.evidence.map((item) => ({
          metricId: item.key,
          value: item.value,
          unit: analysisUnit(item.unit),
          evidenceClass:
            item.evidenceClass === 'estimated'
              ? 'estimated'
              : item.evidenceClass === 'partial'
                ? 'partial'
                : item.evidenceClass === 'unavailable'
                  ? 'unavailable'
                  : 'measured',
          observedSamples: item.coverage.observed,
          eligibleSamples: item.coverage.eligible,
          coverage:
            item.coverage.percentage === null
              ? null
              : item.coverage.percentage / 100,
        })),
      },
    });
    if (generation !== this.generation) {
      this.counters.explainFailed += 1;
      return { ...recommendation, explanation: { status: 'failed' } };
    }
    if (result.status !== 'succeeded') {
      this.counters.explainFailed += 1;
      if (
        result.status === 'failed' ||
        result.status === 'unsafe_response' ||
        result.status === 'timed_out' ||
        result.status === 'cancelled'
      ) {
        await this.options.repo.recordExplanationAttempt({
          recommendation,
          provider: provider.harness,
          model: provider.model ?? null,
          pricingVersion: this.currentPricingVersion(),
          status:
            result.status === 'timed_out' || result.status === 'cancelled'
              ? result.status
              : 'failed',
          inputTokens: null,
          outputTokens: null,
          costMicros: null,
        });
      }
      return {
        ...recommendation,
        explanation: {
          status: result.status === 'unavailable' ? 'unavailable' : 'failed',
        },
      };
    }
    await this.options.repo.storeExplanation({
      recommendation,
      summary: result.summary,
      caveat: result.caveat,
      provider: provider.harness,
      model: result.usage?.model ?? provider.model ?? null,
      pricingVersion: this.currentPricingVersion(),
      inputTokens: result.usage?.inputTokens ?? null,
      outputTokens: result.usage?.outputTokens ?? null,
      costMicros: null,
    });
    this.counters.explainSucceeded += 1;
    return {
      ...recommendation,
      explanation: {
        status: 'available',
        summary: result.summary,
        caveat: result.caveat,
        generatedAt: this.now(),
      },
    };
  }

  async clearDerivedExplanations(): Promise<number> {
    this.generation += 1;
    return this.options.repo.clearExplanations();
  }

  snapshotCounters(): UsageCoachCounters {
    return { ...this.counters };
  }

  shutdown(): Promise<void> {
    this.generation += 1;
    return this.options.analysis.shutdown();
  }

  private async requireCurrent(
    request: UsageCoachListQuery & { fingerprint: string },
  ): Promise<UsageCoachRecommendation> {
    if (!FINGERPRINT_PATTERN.test(request.fingerprint)) {
      throw new AppError('invalid_input', 'invalid recommendation fingerprint');
    }
    const result = await this.list(request);
    const recommendation = result.recommendations.find(
      (candidate) =>
        candidate.fingerprint === request.fingerprint &&
        (candidate.disposition?.state ?? 'active') === 'active',
    );
    if (!recommendation) {
      throw new AppError('conflict', 'recommendation is no longer current');
    }
    return recommendation;
  }

  private async runnableModels(): Promise<RunnableCoachModel[]> {
    try {
      const harnesses = await this.options.harness.listHarnesses();
      const runnable = new Set(
        harnesses
          .filter((item) => item.detect.installed && item.detect.authenticated)
          .map((item) => item.id),
      );
      return CURATED_MODEL_GROUPS.flatMap((group) =>
        group.options.flatMap((option) =>
          option.harness && runnable.has(option.harness)
            ? [
                {
                  harness: option.harness,
                  model: runtimeCuratedModel(option),
                  label: option.label,
                  ...(option.contextWindowTokens === undefined
                    ? {}
                    : { contextWindowTokens: option.contextWindowTokens }),
                },
              ]
            : [],
        ),
      );
    } catch {
      return [];
    }
  }

  private hasAnalysisProvider(): boolean {
    return (['claude_code', 'codex', 'cursor'] as const).some((provider) =>
      this.options.analysis.isAvailable(provider),
    );
  }

  private currentPricingVersion(): string {
    return this.options.pricingVersion?.() ?? activePricingVersion();
  }

  private analysisTarget(
    recommendation: UsageCoachRecommendation,
  ): { harness: HarnessId; model?: string } | null {
    const modelAction = recommendation.actions.find(
      (action) => action.kind === 'try_model',
    );
    if (
      modelAction?.kind === 'try_model' &&
      this.options.analysis.isAvailable(modelAction.harness)
    ) {
      return { harness: modelAction.harness, model: modelAction.model };
    }
    for (const harness of ['claude_code', 'codex', 'cursor'] as const) {
      if (this.options.analysis.isAvailable(harness)) return { harness };
    }
    return null;
  }

  private async withCachedExplanation(
    recommendation: UsageCoachRecommendation,
  ): Promise<UsageCoachRecommendation> {
    const cached = await this.options.repo.explanation(
      recommendation.fingerprint,
    );
    return cached
      ? this.withExplanation(recommendation, cached)
      : recommendation;
  }

  private withExplanation(
    recommendation: UsageCoachRecommendation,
    explanation: {
      summary: string;
      caveat: string;
      generatedAt: number;
    },
  ): UsageCoachRecommendation {
    return {
      ...recommendation,
      explanation: {
        status: 'available',
        summary: explanation.summary,
        caveat: explanation.caveat,
        generatedAt: explanation.generatedAt,
      },
    };
  }
}

function categoryForAnalysis(
  recommendation: UsageCoachRecommendation,
): 'model' | 'knowledge' | 'delegation' | 'context' | 'skills' | 'data_trust' {
  if (recommendation.category === 'model') return 'model';
  if (recommendation.category === 'data_trust') return 'data_trust';
  if (recommendation.ruleId.includes('knowledge')) return 'knowledge';
  if (recommendation.ruleId.includes('delegation')) return 'delegation';
  if (recommendation.ruleId.includes('context')) return 'context';
  return 'skills';
}

function primaryActionLabel(recommendation: UsageCoachRecommendation): string {
  return (
    recommendation.actions.find(
      (action) => action.kind === 'try_model' || action.kind === 'open_feature',
    )?.label ?? 'Review this local evidence'
  );
}

function analysisUnit(
  unit: UsageCoachRecommendation['evidence'][number]['unit'],
): 'count' | 'percent' | 'tokens' | 'milliseconds' | 'usd' {
  if (unit === 'usd_micros') return 'usd';
  if (unit === 'timestamp_ms') return 'milliseconds';
  if (unit === 'bytes') return 'count';
  return unit;
}
