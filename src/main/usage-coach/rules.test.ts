import { describe, expect, it } from 'vitest';
import type { UsageCoachTurnEvidence } from '../db/repos/observabilityAnalytics';
import type { UsageCoachEvidence } from './evidence';
import { evaluateUsageCoach } from './rules';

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
    usage: {
      inputTokens: 20_000,
      cachedInputTokens: 5_000,
      cacheWriteInputTokens: 1_000,
      outputTokens: 2_000,
    },
    hasPersistedPrice: true,
    contextTokens: 80_000,
    toolCounts: { read: 0, search: 0, edit: 0 },
    knowledgeConfigured: false,
    knowledgeUsed: false,
    compactionCount: 0,
    skillsAvailable: null,
    skillsAccessed: null,
    ...overrides,
  };
}

function evidence(
  turns: UsageCoachTurnEvidence[],
  overrides: Partial<UsageCoachEvidence> = {},
): UsageCoachEvidence {
  return {
    scope: { kind: 'workspace', workspaceId: 'workspace-1' },
    range: { startAt: 1, endAt: 2 },
    turns,
    totalEligibleTurns: turns.length,
    workerCalls: 0,
    capped: false,
    ...overrides,
  };
}

const haiku = {
  harness: 'claude_code' as const,
  model: 'claude-haiku-5-5',
  label: 'Haiku 5.5',
  contextWindowTokens: 1_000_000,
};

describe('evaluateUsageCoach', () => {
  it('withholds model advice below the ten-turn minimum and explains the gap', () => {
    const result = evaluateUsageCoach(
      evidence(Array.from({ length: 9 }, () => turn())),
      { runnableModels: [haiku] },
    );

    expect(
      result.recommendations.some((item) => item.category === 'model'),
    ).toBe(false);
    expect(result.unmetRequirements).toContain(
      'Model coaching needs at least 10 comparable manual turns.',
    );
  });

  it('offers a same-provider lower-price experiment with structured evidence', () => {
    const result = evaluateUsageCoach(
      evidence(Array.from({ length: 10 }, () => turn())),
      { runnableModels: [haiku], pricingVersion: 'test-pricing-v1' },
    );
    const recommendation = result.recommendations.find(
      (item) => item.ruleId === 'model.lower_cost_experiment.v1',
    );

    expect(recommendation).toMatchObject({
      category: 'model',
      confidence: 'low',
      observedSamples: 10,
      eligibleSamples: 10,
      coverage: { status: 'complete', percentage: 100 },
    });
    expect(recommendation?.fingerprint).toMatch(/^uc-[a-f0-9]{32}$/);
    expect(recommendation?.estimatedSavingsMicros).toBeGreaterThan(0);
    expect(recommendation?.limitation).toContain('low-confidence experiment');
    expect(recommendation?.actions[0]).toEqual({
      kind: 'try_model',
      harness: 'claude_code',
      model: 'claude-haiku-5-5',
      label: 'Try Haiku 5.5 once',
    });
    expect(recommendation?.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'estimated_list_price_savings',
          evidenceClass: 'estimated',
          value: expect.any(Number),
        }),
      ]),
    );
  });

  it.each([
    {
      name: 'less than eighty percent usage coverage',
      turns: Array.from({ length: 10 }, (_, index) =>
        turn({ usage: index < 7 ? turn().usage : null }),
      ),
      unmet: 'Model coaching needs at least 80% usage and pricing coverage.',
    },
    {
      name: 'elevated terminal failures',
      turns: Array.from({ length: 10 }, (_, index) =>
        turn({ outcome: index < 2 ? 'error' : 'completed' }),
      ),
      unmet:
        'Model coaching is suppressed while reliability evidence is elevated.',
    },
    {
      name: 'one watchdog outcome',
      turns: Array.from({ length: 10 }, (_, index) =>
        turn({ outcome: index === 0 ? 'watchdog' : 'completed' }),
      ),
      unmet:
        'Model coaching is suppressed while reliability evidence is elevated.',
    },
  ])('suppresses a cheaper-model action for $name', ({ turns, unmet }) => {
    const result = evaluateUsageCoach(evidence(turns), {
      runnableModels: [haiku],
    });

    expect(
      result.recommendations.some((item) => item.category === 'model'),
    ).toBe(false);
    expect(result.unmetRequirements).toContain(unmet);
  });

  it('rejects cross-provider and context-unsafe model targets', () => {
    const result = evaluateUsageCoach(
      evidence(
        Array.from({ length: 10 }, () => turn({ contextTokens: 200_000 })),
      ),
      {
        runnableModels: [
          {
            harness: 'codex',
            model: 'gpt-5.4-mini',
            label: 'Mini',
            contextWindowTokens: 500_000,
          },
          { ...haiku, contextWindowTokens: 100_000 },
        ],
      },
    );

    expect(
      result.recommendations.some((item) => item.category === 'model'),
    ).toBe(false);
    expect(result.unmetRequirements).toContain(
      'No lower-cost runnable model met pricing and context requirements.',
    );
  });

  it('compares target reliability only within the same mode and effort cohort', () => {
    const current = Array.from({ length: 10 }, () => turn());
    const unlikeTarget = [
      ...Array.from({ length: 5 }, () =>
        turn({
          model: 'claude-haiku-5-5',
          resolvedModel: 'claude-haiku-5-5',
          effort: 'low',
        }),
      ),
      ...Array.from({ length: 5 }, () =>
        turn({
          model: 'claude-haiku-5-5',
          resolvedModel: 'claude-haiku-5-5',
          mode: 'plan',
        }),
      ),
    ];
    const withoutComparableTarget = evaluateUsageCoach(
      evidence([...current, ...unlikeTarget]),
      { runnableModels: [haiku] },
    );
    expect(
      withoutComparableTarget.recommendations.find(
        (item) => item.ruleId === 'model.lower_cost_experiment.v1',
      )?.confidence,
    ).toBe('low');

    const matchingTarget = Array.from({ length: 5 }, () =>
      turn({
        model: 'claude-haiku-5-5',
        resolvedModel: 'claude-haiku-5-5',
      }),
    );
    const withComparableTarget = evaluateUsageCoach(
      evidence([...current, ...unlikeTarget, ...matchingTarget]),
      { runnableModels: [haiku] },
    );
    expect(
      withComparableTarget.recommendations.find(
        (item) => item.ruleId === 'model.lower_cost_experiment.v1',
      )?.confidence,
    ).toBe('medium');
  });

  it('suggests Project Knowledge without claiming repeated content', () => {
    const result = evaluateUsageCoach(
      evidence(
        Array.from({ length: 8 }, () =>
          turn({
            usage: null,
            hasPersistedPrice: false,
            toolCounts: { read: 1, search: 1, edit: 0 },
          }),
        ),
      ),
    );
    const recommendation = result.recommendations.find(
      (item) => item.ruleId === 'feature.project_knowledge.v1',
    );

    expect(recommendation).toMatchObject({
      title: 'Explore Project Knowledge',
      confidence: 'medium',
      estimatedSavingsMicros: null,
    });
    expect(recommendation?.actions[0]).toMatchObject({
      kind: 'open_feature',
      feature: 'knowledge',
    });
    expect(
      `${recommendation?.title} ${recommendation?.rationale}`.toLowerCase(),
    ).not.toContain('repeated');
  });

  it('does not invent scheduling or custom-agent advice from volume alone', () => {
    const result = evaluateUsageCoach(
      evidence(
        Array.from({ length: 30 }, () =>
          turn({
            usage: null,
            hasPersistedPrice: false,
            toolCounts: { read: 8, search: 8, edit: 8 },
          }),
        ),
      ),
    );
    const copy = result.recommendations
      .flatMap((item) => [item.title, item.rationale, item.limitation])
      .join(' ')
      .toLowerCase();

    expect(copy).not.toContain('schedule');
    expect(copy).not.toContain('custom agent');
    expect(copy).not.toMatch(/will save|will improve|guaranteed/);
  });
});
