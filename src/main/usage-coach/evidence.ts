import type { UsageCoachListQuery } from '@shared/usageCoach';
import { MODEL_PATTERN } from '@shared/tasks';
import type {
  UsageCoachEvidenceProjection,
  UsageCoachTurnEvidence,
} from '../db/repos/observabilityAnalytics';
import type { ObservabilityAnalyticsRepo } from '../db/repos/observabilityAnalytics';

const MAX_TURNS = 2_000;

export interface UsageCoachEvidence {
  scope: UsageCoachEvidenceProjection['scope'];
  range: UsageCoachEvidenceProjection['range'];
  turns: UsageCoachTurnEvidence[];
  totalEligibleTurns: number;
  workerCalls: number;
  capped: boolean;
}

function boundedInteger(value: number): number {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function sanitizeTurn(turn: UsageCoachTurnEvidence): UsageCoachTurnEvidence {
  const boundedModel = (value: string | null): string | null =>
    value !== null && MODEL_PATTERN.test(value) ? value : null;
  const boundedOptional = (value: number | undefined): number | undefined =>
    value === undefined ? undefined : boundedInteger(value);
  return {
    ...turn,
    effort:
      turn.effort === 'low' ||
      turn.effort === 'medium' ||
      turn.effort === 'high' ||
      turn.effort === 'xhigh' ||
      turn.effort === 'max'
        ? turn.effort
        : null,
    model: boundedModel(turn.model),
    resolvedModel: boundedModel(turn.resolvedModel),
    usage:
      turn.usage === null
        ? null
        : {
            inputTokens: boundedOptional(turn.usage.inputTokens),
            outputTokens: boundedOptional(turn.usage.outputTokens),
            cachedInputTokens: boundedOptional(turn.usage.cachedInputTokens),
            cacheWriteInputTokens: boundedOptional(
              turn.usage.cacheWriteInputTokens,
            ),
          },
    contextTokens:
      turn.contextTokens === null ? null : boundedInteger(turn.contextTokens),
    toolCounts:
      turn.toolCounts === null
        ? null
        : {
            read: boundedInteger(turn.toolCounts.read),
            search: boundedInteger(turn.toolCounts.search),
            edit: boundedInteger(turn.toolCounts.edit),
          },
    compactionCount:
      turn.compactionCount === null
        ? null
        : boundedInteger(turn.compactionCount),
    skillsAvailable:
      turn.skillsAvailable === null
        ? null
        : boundedInteger(turn.skillsAvailable),
    skillsAccessed:
      turn.skillsAccessed === null ? null : boundedInteger(turn.skillsAccessed),
  };
}

/** Apply a second positive-allowlist pass before rules or optional analysis. */
export function sanitizeUsageCoachEvidence(
  projection: UsageCoachEvidenceProjection,
): UsageCoachEvidence {
  const turns = projection.turns.slice(-MAX_TURNS).map(sanitizeTurn);
  return {
    scope: projection.scope,
    range: projection.range,
    turns,
    totalEligibleTurns: boundedInteger(projection.totalEligibleTurns),
    workerCalls: boundedInteger(projection.workerCalls),
    capped: projection.capped || projection.turns.length > turns.length,
  };
}

export async function loadUsageCoachEvidence(
  repo: ObservabilityAnalyticsRepo,
  query: UsageCoachListQuery,
): Promise<UsageCoachEvidence> {
  return sanitizeUsageCoachEvidence(await repo.usageCoachEvidence(query));
}
