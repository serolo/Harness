import { createHash } from 'node:crypto';
import { calculateCounterfactualBilling } from '@shared/billing';
import type { HarnessId } from '@shared/harness';
import { contextWindowTokensForCuratedModel } from '@shared/modelCatalog';
import type {
  UsageCoachAction,
  UsageCoachConfidence,
  UsageCoachCoverage,
  UsageCoachEvidenceItem,
  UsageCoachFeature,
  UsageCoachRecommendation,
  UsageCoachRuleId,
} from '@shared/usageCoach';
import type { UsageCoachEvidence } from './evidence';

const MODEL_MIN_SAMPLE = 10;
const FEATURE_MIN_SAMPLE = 8;
const CONTEXT_MIN_SAMPLE = 5;
const MIN_COVERAGE_PERCENTAGE = 80;
const MAX_RECOMMENDATIONS = 5;

export interface RunnableCoachModel {
  harness: HarnessId;
  model: string;
  label: string;
  contextWindowTokens?: number;
}

export interface EvaluateUsageCoachOptions {
  runnableModels?: readonly RunnableCoachModel[];
  pricingVersion?: string;
}

export interface UsageCoachRuleResult {
  recommendations: UsageCoachRecommendation[];
  unmetRequirements: string[];
}

function percentage(observed: number, eligible: number): number | null {
  return eligible === 0
    ? null
    : Math.round((Math.min(observed, eligible) / eligible) * 10_000) / 100;
}

function coverage(
  observed: number,
  eligible: number,
  note?: string,
): UsageCoachCoverage {
  const value = percentage(observed, eligible);
  return {
    observed: Math.min(observed, eligible),
    eligible,
    percentage: value,
    status:
      eligible === 0
        ? 'unavailable'
        : observed >= eligible
          ? 'complete'
          : 'partial',
    ...(note === undefined ? {} : { note }),
  };
}

function evidence(
  key: string,
  label: string,
  value: number | null,
  unit: UsageCoachEvidenceItem['unit'],
  itemCoverage: UsageCoachCoverage,
  evidenceClass: UsageCoachEvidenceItem['evidenceClass'] = 'measured',
): UsageCoachEvidenceItem {
  return { key, label, value, unit, coverage: itemCoverage, evidenceClass };
}

function percentile(
  values: readonly number[],
  quantile: number,
): number | null {
  if (values.length === 0) return null;
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.max(0, Math.ceil(ordered.length * quantile) - 1)]!;
}

function fingerprint(parts: readonly (string | number | null)[]): string {
  // The digest is a durable local identity, not an auth token. 128 bits keeps
  // disposition/cache primary keys collision-resistant without exposing inputs.
  return `uc-${createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32)}`;
}

function scopeKey(source: UsageCoachEvidence): string {
  if (source.scope.kind === 'workspace')
    return `workspace:${source.scope.workspaceId}`;
  if (source.scope.kind === 'project')
    return `project:${source.scope.projectId}`;
  return 'all';
}

function standardActions(primary?: UsageCoachAction): UsageCoachAction[] {
  return [
    ...(primary === undefined ? [] : [primary]),
    { kind: 'snooze' as const, days: 30 as const, label: 'Snooze 30 days' },
    { kind: 'dismiss' as const, label: 'Dismiss' },
    { kind: 'explain' as const, label: 'Explain' },
  ];
}

function featureRecommendation(input: {
  source: UsageCoachEvidence;
  ruleId: UsageCoachRuleId;
  feature: UsageCoachFeature;
  title: string;
  rationale: string;
  limitation: string;
  confidence: UsageCoachConfidence;
  observed: number;
  eligible: number;
  evidence: UsageCoachEvidenceItem[];
}): UsageCoachRecommendation {
  const targetKey = `feature:${input.feature}`;
  return {
    fingerprint: fingerprint([
      input.ruleId,
      scopeKey(input.source),
      targetKey,
      Math.floor(input.observed / 5),
      Math.floor(input.eligible / 5),
    ]),
    ruleId: input.ruleId,
    supportingRuleIds: [input.ruleId],
    category: input.ruleId.startsWith('data_trust') ? 'data_trust' : 'feature',
    targetKey,
    title: input.title,
    rationale: input.rationale,
    limitation: input.limitation,
    confidence: input.confidence,
    observedSamples: input.observed,
    eligibleSamples: input.eligible,
    coverage: coverage(input.observed, input.eligible),
    estimatedSavingsMicros: null,
    evidence: input.evidence,
    actions: standardActions(
      input.ruleId.startsWith('data_trust')
        ? undefined
        : {
            kind: 'open_feature',
            feature: input.feature,
            label: 'Open feature',
          },
    ),
  };
}

function lowerCostRecommendation(
  source: UsageCoachEvidence,
  options: EvaluateUsageCoachOptions,
): { recommendation: UsageCoachRecommendation | null; unmet?: string } {
  const cohorts = new Map<string, typeof source.turns>();
  for (const turn of source.turns) {
    if (
      turn.origin !== 'manual' ||
      turn.harness === null ||
      turn.model === null
    )
      continue;
    const key = [
      turn.harness,
      turn.model,
      turn.mode ?? 'unknown',
      turn.effort ?? 'unknown',
      turn.origin,
    ].join('\u0000');
    const current = cohorts.get(key) ?? [];
    current.push(turn);
    cohorts.set(key, current);
  }
  const cohort = [...cohorts.values()].sort((a, b) => b.length - a.length)[0];
  if (cohort === undefined || cohort.length < MODEL_MIN_SAMPLE)
    return {
      recommendation: null,
      unmet: `Model coaching needs at least ${MODEL_MIN_SAMPLE} comparable manual turns.`,
    };
  const sample = cohort[0]!;
  if (sample.harness === null || sample.model === null)
    return { recommendation: null };
  const usageTurns = cohort.filter((turn) => turn.usage !== null);
  const pricedTurns = cohort.filter((turn) => turn.hasPersistedPrice);
  const usageCoverage = percentage(usageTurns.length, cohort.length) ?? 0;
  const priceCoverage = percentage(pricedTurns.length, cohort.length) ?? 0;
  const adverse = cohort.filter((turn) => turn.outcome !== 'completed').length;
  const watchdogs = cohort.filter((turn) => turn.outcome === 'watchdog').length;
  if (
    usageCoverage < MIN_COVERAGE_PERCENTAGE ||
    priceCoverage < MIN_COVERAGE_PERCENTAGE
  )
    return {
      recommendation: null,
      unmet: 'Model coaching needs at least 80% usage and pricing coverage.',
    };
  if (adverse / cohort.length > 0.1 || watchdogs > 0)
    return {
      recommendation: null,
      unmet:
        'Model coaching is suppressed while reliability evidence is elevated.',
    };

  const contextP95 = percentile(
    cohort.flatMap((turn) =>
      turn.contextTokens === null ? [] : [turn.contextTokens],
    ),
    0.95,
  );
  const candidates = (options.runnableModels ?? []).filter(
    (candidate) =>
      candidate.harness === sample.harness && candidate.model !== sample.model,
  );
  const estimates = candidates.flatMap((candidate) => {
    const capacity =
      candidate.contextWindowTokens ??
      contextWindowTokensForCuratedModel(candidate.model);
    if (
      contextP95 !== null &&
      (capacity === undefined || contextP95 > capacity * 0.8)
    )
      return [];
    const replays = usageTurns.flatMap((turn) => {
      const result = calculateCounterfactualBilling(
        sample.harness!,
        sample.model!,
        candidate.model,
        turn.usage ?? undefined,
      );
      return result === null ? [] : [result];
    });
    if (percentage(replays.length, cohort.length)! < MIN_COVERAGE_PERCENTAGE)
      return [];
    const savings = replays.reduce(
      (total, replay) => total + replay.estimatedSavingsMicros,
      0,
    );
    const targetCost = replays.reduce(
      (total, replay) => total + replay.target.costMicros,
      0,
    );
    const currentCost = replays.reduce(
      (total, replay) => total + replay.current.costMicros,
      0,
    );
    return savings > 0 && targetCost < currentCost
      ? [{ candidate, replays, savings, currentCost }]
      : [];
  });
  const best = estimates.sort((a, b) => b.savings - a.savings)[0];
  if (best === undefined)
    return {
      recommendation: null,
      unmet:
        'No lower-cost runnable model met pricing and context requirements.',
    };
  const targetCohort = source.turns.filter(
    (turn) =>
      turn.harness === best.candidate.harness &&
      turn.model === best.candidate.model &&
      turn.origin === sample.origin &&
      turn.mode === sample.mode &&
      turn.effort === sample.effort,
  );
  const targetAdverse = targetCohort.filter(
    (turn) => turn.outcome !== 'completed',
  ).length;
  const comparableTarget =
    targetCohort.length >= 5 &&
    targetAdverse / targetCohort.length <= adverse / cohort.length + 0.05;
  const confidence: UsageCoachConfidence = comparableTarget
    ? targetCohort.length >= 10
      ? 'high'
      : 'medium'
    : 'low';
  const targetKey = `model:${best.candidate.harness}:${best.candidate.model}`;
  const ruleId = 'model.lower_cost_experiment.v1' as const;
  const roundedSavings = Math.round(best.savings / 10_000) * 10_000;
  return {
    recommendation: {
      fingerprint: fingerprint([
        ruleId,
        scopeKey(source),
        targetKey,
        options.pricingVersion ?? 'current',
        Math.floor(cohort.length / 5),
        roundedSavings,
      ]),
      ruleId,
      supportingRuleIds: [ruleId],
      category: 'model',
      targetKey,
      title: `Try ${best.candidate.label} once`,
      rationale:
        'The same reported token mix has a lower estimated list price on this compatible model.',
      limitation: comparableTarget
        ? 'This process comparison does not measure answer quality or guarantee realized savings.'
        : 'No comparable target cohort is available; treat this as a low-confidence experiment, not a quality claim.',
      confidence,
      observedSamples: best.replays.length,
      eligibleSamples: cohort.length,
      coverage: coverage(best.replays.length, cohort.length),
      estimatedSavingsMicros: best.savings,
      evidence: [
        evidence(
          'estimated_list_price_savings',
          'Estimated list-price savings',
          best.savings,
          'usd_micros',
          coverage(best.replays.length, cohort.length),
          'estimated',
        ),
        evidence(
          'process_completion',
          'Normally completed turns',
          cohort.length - adverse,
          'count',
          coverage(cohort.length, cohort.length),
        ),
        evidence(
          'context_p95',
          'Reported context p95',
          contextP95,
          'tokens',
          coverage(
            cohort.filter((turn) => turn.contextTokens !== null).length,
            cohort.length,
          ),
        ),
      ],
      actions: standardActions({
        kind: 'try_model',
        harness: best.candidate.harness,
        model: best.candidate.model,
        label: `Try ${best.candidate.label} once`,
      }),
    },
  };
}

export function evaluateUsageCoach(
  source: UsageCoachEvidence,
  options: EvaluateUsageCoachOptions = {},
): UsageCoachRuleResult {
  const recommendations: UsageCoachRecommendation[] = [];
  const unmetRequirements: string[] = [];
  const model = lowerCostRecommendation(source, options);
  if (model.recommendation !== null) recommendations.push(model.recommendation);
  if (model.unmet !== undefined) unmetRequirements.push(model.unmet);

  const toolObserved = source.turns.filter((turn) => turn.toolCounts !== null);
  const totalSearchRead = toolObserved.reduce(
    (total, turn) =>
      total + (turn.toolCounts?.read ?? 0) + (turn.toolCounts?.search ?? 0),
    0,
  );
  const knowledgeObserved = source.turns.filter(
    (turn) => turn.knowledgeConfigured !== null,
  );
  const knowledgeUsed = knowledgeObserved.filter(
    (turn) => turn.knowledgeUsed === true,
  ).length;
  if (
    source.scope.kind !== 'all' &&
    toolObserved.length >= FEATURE_MIN_SAMPLE &&
    totalSearchRead >= toolObserved.length * 2 &&
    knowledgeUsed / Math.max(1, knowledgeObserved.length) < 0.2
  ) {
    recommendations.push(
      featureRecommendation({
        source,
        ruleId: 'feature.project_knowledge.v1',
        feature: 'knowledge',
        title: 'Explore Project Knowledge',
        rationale:
          'Search and read activity is frequent while measured Project Knowledge use is low.',
        limitation:
          'Activity categories do not show whether the same information was requested or whether Knowledge would change an outcome.',
        confidence:
          knowledgeObserved.length >= FEATURE_MIN_SAMPLE ? 'medium' : 'low',
        observed: toolObserved.length,
        eligible: source.turns.length,
        evidence: [
          evidence(
            'search_read_activity',
            'Search and read activity',
            totalSearchRead,
            'count',
            coverage(toolObserved.length, source.turns.length),
          ),
          evidence(
            'knowledge_used_turns',
            'Turns with measured Knowledge use',
            knowledgeUsed,
            'count',
            coverage(knowledgeObserved.length, source.turns.length),
          ),
        ],
      }),
    );
  }

  const delegationEligible = toolObserved.filter(
    (turn) =>
      turn.origin === 'manual' &&
      (turn.harness === 'claude_code' || turn.harness === 'codex'),
  );
  const delegationActivity = delegationEligible.reduce(
    (total, turn) =>
      total +
      (turn.toolCounts?.read ?? 0) +
      (turn.toolCounts?.search ?? 0) +
      (turn.toolCounts?.edit ?? 0),
    0,
  );
  if (
    delegationEligible.length >= FEATURE_MIN_SAMPLE &&
    delegationActivity >= delegationEligible.length * 3 &&
    source.workerCalls === 0
  ) {
    recommendations.push(
      featureRecommendation({
        source,
        ruleId: 'feature.worker_delegation.v1',
        feature: 'agents',
        title: 'Review worker delegation',
        rationale:
          'Eligible manual turns show substantial closed-category tool activity and no measured worker calls.',
        limitation:
          'Tool volume does not prove that work can be split safely or that delegation would reduce cost or time.',
        confidence: 'low',
        observed: delegationEligible.length,
        eligible: source.turns.length,
        evidence: [
          evidence(
            'delegation_activity',
            'Eligible read, search, and edit activity',
            delegationActivity,
            'count',
            coverage(delegationEligible.length, source.turns.length),
          ),
          evidence(
            'worker_calls',
            'Measured worker calls',
            source.workerCalls,
            'count',
            coverage(source.turns.length, source.turns.length),
          ),
        ],
      }),
    );
  }

  const contextObserved = source.turns.filter(
    (turn) => turn.contextTokens !== null,
  );
  const contextPressure = contextObserved.flatMap((turn) => {
    const capacity = contextWindowTokensForCuratedModel(
      turn.resolvedModel ?? turn.model ?? undefined,
    );
    return capacity === undefined || turn.contextTokens === null
      ? []
      : [turn.contextTokens / capacity];
  });
  const compactions = source.turns.reduce(
    (total, turn) => total + (turn.compactionCount ?? 0),
    0,
  );
  const pressureP95 = percentile(contextPressure, 0.95);
  if (
    contextObserved.length >= CONTEXT_MIN_SAMPLE &&
    ((pressureP95 ?? 0) >= 0.75 || compactions >= 3)
  ) {
    recommendations.push(
      featureRecommendation({
        source,
        ruleId: 'feature.context_reset.v1',
        feature: 'context',
        title: 'Consider a fresh context',
        rationale:
          'Reported context pressure or measured compaction activity is elevated in this range.',
        limitation:
          'Context size alone does not measure answer quality; preserve needed context before starting fresh.',
        confidence:
          contextPressure.length >= CONTEXT_MIN_SAMPLE ? 'medium' : 'low',
        observed: contextObserved.length,
        eligible: source.turns.length,
        evidence: [
          evidence(
            'context_pressure_p95',
            'Context-to-capacity p95',
            pressureP95 === null
              ? null
              : Math.round(pressureP95 * 10_000) / 100,
            'percent',
            coverage(contextPressure.length, source.turns.length),
            'estimated',
          ),
          evidence(
            'compactions',
            'Measured compactions',
            compactions,
            'count',
            coverage(
              source.turns.filter((turn) => turn.compactionCount !== null)
                .length,
              source.turns.length,
            ),
          ),
        ],
      }),
    );
  }

  const skillObserved = source.turns.filter(
    (turn) => turn.skillsAvailable !== null && turn.skillsAccessed !== null,
  );
  const skillsAvailable = skillObserved.reduce(
    (total, turn) => total + (turn.skillsAvailable ?? 0),
    0,
  );
  const skillsAccessed = skillObserved.reduce(
    (total, turn) => total + (turn.skillsAccessed ?? 0),
    0,
  );
  if (
    skillObserved.length >= FEATURE_MIN_SAMPLE &&
    skillsAvailable > 0 &&
    skillsAccessed / skillsAvailable < 0.2
  ) {
    recommendations.push(
      featureRecommendation({
        source,
        ruleId: 'feature.skills.v1',
        feature: 'skills',
        title: 'Browse available skills',
        rationale:
          'Measured skill availability is higher than deterministic access in this range.',
        limitation:
          'Availability and access do not prove that a skill was useful, followed, or caused an outcome.',
        confidence: 'low',
        observed: skillObserved.length,
        eligible: source.turns.length,
        evidence: [
          evidence(
            'skills_available',
            'Skills made available',
            skillsAvailable,
            'count',
            coverage(skillObserved.length, source.turns.length),
          ),
          evidence(
            'skills_accessed',
            'Skills deterministically accessed',
            skillsAccessed,
            'count',
            coverage(skillObserved.length, source.turns.length),
          ),
        ],
      }),
    );
  }

  if (
    source.turns.length > 0 &&
    percentage(toolObserved.length, source.turns.length)! <
      MIN_COVERAGE_PERCENTAGE
  ) {
    recommendations.push(
      featureRecommendation({
        source,
        ruleId: 'data_trust.coverage.v1',
        feature: 'context',
        title: 'More local evidence is needed',
        rationale:
          'Closed-category instrumentation coverage is below the threshold for feature coaching.',
        limitation:
          'This is a data-coverage notice, not a claim about how the model or user performed.',
        confidence: 'high',
        observed: toolObserved.length,
        eligible: source.turns.length,
        evidence: [
          evidence(
            'tool_coverage',
            'Closed tool-category coverage',
            percentage(toolObserved.length, source.turns.length),
            'percent',
            coverage(toolObserved.length, source.turns.length),
            'partial',
          ),
        ],
      }),
    );
  }

  const ranked = [...recommendations].sort((left, right) => {
    const rank = { high: 3, medium: 2, low: 1 } as const;
    return rank[right.confidence] - rank[left.confidence];
  });
  const seenTargets = new Set<string>();
  return {
    recommendations: ranked
      .filter((candidate) => {
        if (seenTargets.has(candidate.targetKey)) return false;
        seenTargets.add(candidate.targetKey);
        return true;
      })
      .slice(0, MAX_RECOMMENDATIONS),
    unmetRequirements: [...new Set(unmetRequirements)].slice(0, 5),
  };
}
