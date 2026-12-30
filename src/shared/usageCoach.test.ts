import { describe, expect, it } from 'vitest';

import type { UsageCoachRecommendation } from './usageCoach';
import {
  projectPortableUsageCoachAggregates,
  sanitizePortableUsageCoachAggregates,
} from './usageCoach';

function recommendation(): UsageCoachRecommendation {
  return {
    fingerprint: 'uc-12345678123456781234567812345678',
    ruleId: 'model.lower_cost_experiment.v1',
    supportingRuleIds: ['model.lower_cost_experiment.v1'],
    category: 'model',
    targetKey: 'model:codex:gpt-private',
    title: 'Private model label',
    rationale: 'Private prompt https://private.invalid',
    limitation: '/Users/alice/private session=req-123 token=secret',
    confidence: 'low',
    observedSamples: 10,
    eligibleSamples: 10,
    coverage: {
      eligible: 10,
      observed: 9,
      percentage: 90,
      status: 'partial',
    },
    estimatedSavingsMicros: 123,
    evidence: [],
    actions: [
      {
        kind: 'try_model',
        harness: 'codex',
        model: 'gpt-private',
        label: 'Try private model',
      },
    ],
    explanation: {
      status: 'available',
      summary: 'Generated private copy',
      caveat: 'Raw error secret',
    },
  };
}

describe('portable usage coach aggregate sanitizer', () => {
  it('projects only closed aggregate fields and strips local identities and copy', () => {
    const result = projectPortableUsageCoachAggregates([recommendation()]);

    expect(result).toEqual([
      {
        schemaVersion: 1,
        ruleId: 'model.lower_cost_experiment.v1',
        category: 'model',
        confidence: 'low',
        coverageBucket: 'high',
        emittedCount: 1,
      },
    ]);
    const serialized = JSON.stringify(result);
    for (const privateValue of [
      'uc-12345678123456781234567812345678',
      'gpt-private',
      'https://private.invalid',
      '/Users/alice',
      'req-123',
      'secret',
    ]) {
      expect(serialized).not.toContain(privateValue);
    }
  });

  it('drops unknown enums and fields while bounding aggregate counts', () => {
    const result = sanitizePortableUsageCoachAggregates([
      {
        ruleId: 'model.lower_cost_experiment.v1',
        category: 'model',
        confidence: 'medium',
        coverageBucket: 'medium',
        emittedCount: Number.MAX_SAFE_INTEGER,
        workspaceId: '/Users/alice/private',
        explanation: 'secret',
      },
      {
        ruleId: 'private.rule',
        category: 'tenant',
        confidence: 'certain',
        coverageBucket: 'perfect',
        emittedCount: 1,
      },
    ]);

    expect(result).toEqual([
      {
        schemaVersion: 1,
        ruleId: 'model.lower_cost_experiment.v1',
        category: 'model',
        confidence: 'medium',
        coverageBucket: 'medium',
        emittedCount: 1_000_000,
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('workspaceId');
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});
