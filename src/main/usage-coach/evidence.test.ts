import { describe, expect, it } from 'vitest';
import type {
  UsageCoachEvidenceProjection,
  UsageCoachTurnEvidence,
} from '../db/repos/observabilityAnalytics';
import { sanitizeUsageCoachEvidence } from './evidence';

function turn(
  overrides: Partial<UsageCoachTurnEvidence> = {},
): UsageCoachTurnEvidence {
  return {
    harness: 'claude_code',
    model: 'claude-sonnet-5-5',
    resolvedModel: 'claude-sonnet-5-5',
    mode: 'default',
    effort: 'high',
    origin: 'manual',
    outcome: 'completed',
    usage: { inputTokens: 100, outputTokens: 20 },
    hasPersistedPrice: true,
    contextTokens: 120,
    toolCounts: { read: 1, search: 0, edit: 0 },
    knowledgeConfigured: false,
    knowledgeUsed: false,
    compactionCount: 0,
    skillsAvailable: 1,
    skillsAccessed: 0,
    ...overrides,
  };
}

function projection(
  turns: UsageCoachTurnEvidence[],
): UsageCoachEvidenceProjection {
  return {
    scope: { kind: 'workspace', workspaceId: 'workspace-1' },
    range: { startAt: 1, endAt: 2 },
    turns,
    totalEligibleTurns: turns.length,
    workerCalls: 0,
    capped: false,
  };
}

describe('sanitizeUsageCoachEvidence', () => {
  it('normalizes invalid numeric evidence without turning missing values into zero', () => {
    const result = sanitizeUsageCoachEvidence(
      projection([
        turn({
          usage: {
            inputTokens: -10,
            outputTokens: undefined,
            cachedInputTokens: -1,
          },
          contextTokens: -5,
          toolCounts: { read: -2, search: 3, edit: -4 },
          compactionCount: -1,
          skillsAvailable: -1,
          skillsAccessed: -1,
        }),
        turn({ usage: null, contextTokens: null, toolCounts: null }),
      ]),
    );

    expect(result.turns[0]).toMatchObject({
      usage: { inputTokens: 0, cachedInputTokens: 0 },
      contextTokens: 0,
      toolCounts: { read: 0, search: 3, edit: 0 },
      compactionCount: 0,
      skillsAvailable: 0,
      skillsAccessed: 0,
    });
    expect(result.turns[0]?.usage?.outputTokens).toBeUndefined();
    expect(result.turns[1]).toMatchObject({
      usage: null,
      contextTokens: null,
      toolCounts: null,
    });
  });

  it('keeps only the newest bounded turn set and reports partial coverage', () => {
    const turns = Array.from({ length: 2_001 }, (_, index) =>
      turn({ contextTokens: index }),
    );

    const result = sanitizeUsageCoachEvidence(projection(turns));

    expect(result.turns).toHaveLength(2_000);
    expect(result.turns[0]?.contextTokens).toBe(1);
    expect(result.turns.at(-1)?.contextTokens).toBe(2_000);
    expect(result.totalEligibleTurns).toBe(2_001);
    expect(result.capped).toBe(true);
  });

  it('removes path-like and oversized model values at the second allowlist pass', () => {
    const result = sanitizeUsageCoachEvidence(
      projection([
        turn({
          model: '/Users/alice/private/model',
          resolvedModel: 'x'.repeat(129),
        }),
      ]),
    );

    expect(result.turns[0]?.model).toBeNull();
    expect(result.turns[0]?.resolvedModel).toBeNull();
    expect(JSON.stringify(result)).not.toContain('/Users/alice');
  });
});
