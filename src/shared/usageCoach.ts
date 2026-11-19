import type { HarnessId } from './harness';
import type {
  LocalAnalyticsEvidence,
  LocalAnalyticsMetricUnit,
  LocalAnalyticsScope,
} from './observability';

export const USAGE_COACH_SCHEMA_VERSION = 1 as const;

export type UsageCoachRuleId =
  | 'model.lower_cost_experiment.v1'
  | 'feature.project_knowledge.v1'
  | 'feature.worker_delegation.v1'
  | 'feature.context_reset.v1'
  | 'feature.skills.v1'
  | 'data_trust.coverage.v1';

export type UsageCoachCategory = 'model' | 'feature' | 'data_trust';
export type UsageCoachConfidence = 'low' | 'medium' | 'high';
export type UsageCoachFeature =
  'knowledge' | 'tasks' | 'skills' | 'agents' | 'context';
export type UsageCoachDisposition = 'dismissed' | 'snoozed' | 'active';
export type UsageCoachRecordedAction = 'tried' | 'feature_opened';

export interface UsageCoachCoverage {
  eligible: number;
  observed: number;
  percentage: number | null;
  status: 'complete' | 'partial' | 'unavailable';
  note?: string;
}

export interface UsageCoachEvidenceItem {
  key: string;
  label: string;
  value: number | null;
  unit: LocalAnalyticsMetricUnit;
  evidenceClass: LocalAnalyticsEvidence;
  coverage: UsageCoachCoverage;
}

export type UsageCoachAction =
  | {
      kind: 'try_model';
      harness: HarnessId;
      model: string;
      label: string;
    }
  | { kind: 'open_feature'; feature: UsageCoachFeature; label: string }
  | { kind: 'dismiss'; label: string }
  | { kind: 'snooze'; days: 30; label: string }
  | { kind: 'explain'; label: string };

export interface UsageCoachExplanation {
  status: 'available' | 'unavailable' | 'failed';
  summary?: string;
  caveat?: string;
  generatedAt?: number;
}

export interface UsageCoachRecommendation {
  fingerprint: string;
  ruleId: UsageCoachRuleId;
  supportingRuleIds: UsageCoachRuleId[];
  category: UsageCoachCategory;
  targetKey: string;
  title: string;
  rationale: string;
  limitation: string;
  confidence: UsageCoachConfidence;
  observedSamples: number;
  eligibleSamples: number;
  coverage: UsageCoachCoverage;
  estimatedSavingsMicros: number | null;
  evidence: UsageCoachEvidenceItem[];
  actions: UsageCoachAction[];
  explanation?: UsageCoachExplanation;
  /** Exact-scope local preference. Omitted is equivalent to active. */
  disposition?: {
    state: UsageCoachDisposition;
    snoozedUntil?: number;
  };
}

export interface UsageCoachListQuery {
  scope: LocalAnalyticsScope;
  startAt: number;
  endAt: number;
}

export interface UsageCoachListResult {
  schemaVersion: typeof USAGE_COACH_SCHEMA_VERSION;
  scope: LocalAnalyticsScope;
  range: { startAt: number; endAt: number };
  recommendations: UsageCoachRecommendation[];
  unmetRequirements: string[];
  explanationSupported: boolean;
}

export interface UsageCoachDispositionRequest extends UsageCoachListQuery {
  fingerprint: string;
  disposition: UsageCoachDisposition;
}

export interface UsageCoachExplainRequest extends UsageCoachListQuery {
  fingerprint: string;
}

export interface UsageCoachRecordActionRequest extends UsageCoachListQuery {
  fingerprint: string;
  action: UsageCoachRecordedAction;
}

/** Main-generated, positive-allowlist payload supplied to optional analysis. */
export interface UsageCoachAnalysisEnvelope {
  schemaVersion: typeof USAGE_COACH_SCHEMA_VERSION;
  ruleId: UsageCoachRuleId;
  title: string;
  rationale: string;
  limitation: string;
  confidence: UsageCoachConfidence;
  evidence: Array<{
    label: string;
    value: number | null;
    unit: LocalAnalyticsMetricUnit;
    observed: number;
    eligible: number;
  }>;
}

/** Aggregate-only future transport; local identities and action targets are intentionally absent. */
export interface PortableUsageCoachAggregate {
  schemaVersion: typeof USAGE_COACH_SCHEMA_VERSION;
  ruleId: UsageCoachRuleId;
  category: UsageCoachCategory;
  confidence: UsageCoachConfidence;
  coverageBucket: 'low' | 'medium' | 'high';
  emittedCount: number;
}

const PORTABLE_RULE_IDS: readonly UsageCoachRuleId[] = [
  'model.lower_cost_experiment.v1',
  'feature.project_knowledge.v1',
  'feature.worker_delegation.v1',
  'feature.context_reset.v1',
  'feature.skills.v1',
  'data_trust.coverage.v1',
];
const PORTABLE_CATEGORIES: readonly UsageCoachCategory[] = [
  'model',
  'feature',
  'data_trust',
];
const PORTABLE_CONFIDENCES: readonly UsageCoachConfidence[] = [
  'low',
  'medium',
  'high',
];
const PORTABLE_COVERAGE_BUCKETS = ['low', 'medium', 'high'] as const;
const MAX_PORTABLE_AGGREGATES = 32;
const MAX_PORTABLE_EMITTED_COUNT = 1_000_000;

/**
 * Second positive-allowlist pass for any future enterprise boundary. Unknown
 * fields, local scope/model/action identities, and generated explanation copy
 * are discarded by construction.
 */
export function sanitizePortableUsageCoachAggregates(
  value: unknown,
): PortableUsageCoachAggregate[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_PORTABLE_AGGREGATES).flatMap((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
      return [];
    const candidate = entry as Record<string, unknown>;
    const ruleId = candidate['ruleId'];
    const category = candidate['category'];
    const confidence = candidate['confidence'];
    const coverageBucket = candidate['coverageBucket'];
    const emittedCount = candidate['emittedCount'];
    if (
      !PORTABLE_RULE_IDS.includes(ruleId as UsageCoachRuleId) ||
      !PORTABLE_CATEGORIES.includes(category as UsageCoachCategory) ||
      !PORTABLE_CONFIDENCES.includes(confidence as UsageCoachConfidence) ||
      !PORTABLE_COVERAGE_BUCKETS.includes(
        coverageBucket as (typeof PORTABLE_COVERAGE_BUCKETS)[number],
      ) ||
      typeof emittedCount !== 'number' ||
      !Number.isSafeInteger(emittedCount) ||
      emittedCount < 0
    ) {
      return [];
    }
    return [
      {
        schemaVersion: USAGE_COACH_SCHEMA_VERSION,
        ruleId: ruleId as UsageCoachRuleId,
        category: category as UsageCoachCategory,
        confidence: confidence as UsageCoachConfidence,
        coverageBucket:
          coverageBucket as PortableUsageCoachAggregate['coverageBucket'],
        emittedCount: Math.min(emittedCount, MAX_PORTABLE_EMITTED_COUNT),
      },
    ];
  });
}

/** Project local recommendations into the identity-free future aggregate shape. */
export function projectPortableUsageCoachAggregates(
  recommendations: readonly UsageCoachRecommendation[],
): PortableUsageCoachAggregate[] {
  const counts = new Map<string, PortableUsageCoachAggregate>();
  for (const recommendation of recommendations) {
    const percentage = recommendation.coverage.percentage;
    const coverageBucket =
      percentage === null || percentage < 50
        ? 'low'
        : percentage < 80
          ? 'medium'
          : 'high';
    const key = `${recommendation.ruleId}:${recommendation.category}:${recommendation.confidence}:${coverageBucket}`;
    const current = counts.get(key);
    counts.set(key, {
      schemaVersion: USAGE_COACH_SCHEMA_VERSION,
      ruleId: recommendation.ruleId,
      category: recommendation.category,
      confidence: recommendation.confidence,
      coverageBucket,
      emittedCount: Math.min(
        MAX_PORTABLE_EMITTED_COUNT,
        (current?.emittedCount ?? 0) + 1,
      ),
    });
  }
  return sanitizePortableUsageCoachAggregates([...counts.values()]);
}
