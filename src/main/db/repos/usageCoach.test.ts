import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { UsageCoachRecommendation } from '@shared/usageCoach';
import { removeTestDirectory } from '../../test-utils';
import { openDb, type AppDatabase } from '../index';
import { UsageCoachRepo } from './usageCoach';

let directory: string;
let db: AppDatabase;
let now: number;
let repo: UsageCoachRepo;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'harness-usage-coach-repo-'));
  db = openDb(join(directory, 'test.db'));
  now = Date.UTC(2026, 10, 19);
  repo = new UsageCoachRepo(db, () => now);
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(directory);
});

function recommendation(
  fingerprint = 'uc-12345678123456781234567812345678',
): UsageCoachRecommendation {
  return {
    fingerprint,
    ruleId: 'model.lower_cost_experiment.v1',
    supportingRuleIds: ['model.lower_cost_experiment.v1'],
    category: 'model',
    targetKey: 'model:codex:gpt-6.1-sol',
    title: 'Try a lower-cost model once',
    rationale: 'The same reported token mix has a lower estimated list price.',
    limitation: 'This does not measure answer quality.',
    confidence: 'low',
    observedSamples: 10,
    eligibleSamples: 10,
    coverage: {
      observed: 10,
      eligible: 10,
      percentage: 100,
      status: 'complete',
    },
    estimatedSavingsMicros: 10_000,
    evidence: [],
    actions: [{ kind: 'dismiss', label: 'Dismiss' }],
  };
}

describe('UsageCoachRepo', () => {
  it('isolates preferences by exact scope and removes only an explicitly restored fingerprint', async () => {
    const item = recommendation();
    await repo.setDisposition(
      { kind: 'workspace', workspaceId: 'workspace-a' },
      item,
      'dismissed',
      'test-pricing-v1',
    );

    await expect(
      repo.preferences({ kind: 'workspace', workspaceId: 'workspace-a' }),
    ).resolves.toEqual([
      {
        fingerprint: item.fingerprint,
        disposition: 'dismissed',
        snoozedUntil: null,
      },
    ]);
    await expect(
      repo.preferences({ kind: 'workspace', workspaceId: 'workspace-b' }),
    ).resolves.toEqual([]);

    await repo.setDisposition(
      { kind: 'workspace', workspaceId: 'workspace-a' },
      item,
      'active',
      'test-pricing-v1',
    );
    await expect(
      repo.preferences({ kind: 'workspace', workspaceId: 'workspace-a' }),
    ).resolves.toEqual([]);
  });

  it('persists a 30-day snooze and updates the same fingerprint deterministically', async () => {
    const item = recommendation();
    await repo.setDisposition(
      { kind: 'all' },
      item,
      'snoozed',
      'test-pricing-v1',
    );
    const expectedExpiry = now + 30 * 24 * 60 * 60 * 1_000;

    await expect(repo.preferences({ kind: 'all' })).resolves.toEqual([
      {
        fingerprint: item.fingerprint,
        disposition: 'snoozed',
        snoozedUntil: expectedExpiry,
      },
    ]);

    now += 1_000;
    await repo.setDisposition(
      { kind: 'all' },
      item,
      'dismissed',
      'test-pricing-v2',
    );
    await expect(repo.preferences({ kind: 'all' })).resolves.toEqual([
      {
        fingerprint: item.fingerprint,
        disposition: 'dismissed',
        snoozedUntil: null,
      },
    ]);
  });

  it('clears explanation cache without deleting durable preferences', async () => {
    const item = recommendation();
    await repo.setDisposition(
      { kind: 'all' },
      item,
      'dismissed',
      'test-pricing-v1',
    );
    await repo.storeExplanation({
      recommendation: item,
      summary: 'A bounded local explanation.',
      caveat: 'This does not measure quality.',
      provider: 'codex',
      model: 'gpt-6.1-sol',
      pricingVersion: 'test-pricing-v1',
      inputTokens: 20,
      outputTokens: 10,
      costMicros: null,
    });
    await expect(repo.explanation(item.fingerprint)).resolves.toMatchObject({
      summary: 'A bounded local explanation.',
      caveat: 'This does not measure quality.',
    });

    await expect(repo.clearExplanations()).resolves.toBe(1);
    await expect(repo.explanation(item.fingerprint)).resolves.toBeNull();
    await expect(repo.preferences({ kind: 'all' })).resolves.toHaveLength(1);
  });

  it('does not return explanation copy after the 30-day cache window', async () => {
    const item = recommendation();
    await repo.storeExplanation({
      recommendation: item,
      summary: 'A bounded local explanation.',
      caveat: 'This does not measure quality.',
      provider: 'codex',
      model: null,
      pricingVersion: 'test-pricing-v1',
      inputTokens: null,
      outputTokens: null,
      costMicros: null,
    });
    now += 30 * 24 * 60 * 60 * 1_000 + 1;

    await expect(repo.explanation(item.fingerprint)).resolves.toBeNull();
  });

  it('persists content-free evidence and pricing metadata for preferences and explanations', async () => {
    const item = recommendation();
    await repo.setDisposition(
      { kind: 'all' },
      item,
      'dismissed',
      'test-pricing-v3',
    );
    await repo.storeExplanation({
      recommendation: item,
      summary: 'A bounded local explanation.',
      caveat: 'This does not measure quality.',
      provider: 'codex',
      model: 'gpt-6.1-sol',
      pricingVersion: 'test-pricing-v3',
      inputTokens: 20,
      outputTokens: 10,
      costMicros: 12,
    });

    const preference = await db
      .selectFrom('usage_coach_preferences')
      .select(['evidence_digest', 'pricing_version'])
      .executeTakeFirstOrThrow();
    const explanation = await db
      .selectFrom('usage_coach_explanations')
      .select(['evidence_digest', 'pricing_version', 'status'])
      .executeTakeFirstOrThrow();
    expect(preference).toEqual({
      evidence_digest: expect.stringMatching(/^[0-9a-f]{64}$/),
      pricing_version: 'test-pricing-v3',
    });
    expect(explanation).toEqual({
      evidence_digest: preference.evidence_digest,
      pricing_version: 'test-pricing-v3',
      status: 'succeeded',
    });
  });

  it.each(['failed', 'cancelled', 'timed_out'] as const)(
    'persists bounded %s accounting without exposing it as cached explanation copy',
    async (status) => {
      const item = recommendation();
      await repo.recordExplanationAttempt({
        recommendation: item,
        provider: 'codex',
        model: 'gpt-6.1-sol',
        pricingVersion: 'test-pricing-v1',
        status,
        inputTokens: 20,
        outputTokens: 0,
        costMicros: null,
      });

      await expect(repo.explanation(item.fingerprint)).resolves.toBeNull();
      const row = await db
        .selectFrom('usage_coach_explanations')
        .selectAll()
        .where('fingerprint', '=', item.fingerprint)
        .executeTakeFirstOrThrow();
      expect(row).toMatchObject({
        status,
        summary: 'Explanation unavailable.',
        caveat: 'No generated explanation was retained.',
        input_tokens: 20,
        output_tokens: 0,
        pricing_version: 'test-pricing-v1',
      });
    },
  );
});
