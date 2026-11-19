import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ObservabilityAnalyticsRepo } from '../db/repos/observabilityAnalytics';
import type { HarnessSupervisor } from '../harness/supervisor';
import type { EphemeralAnalysisService } from '../harness/ephemeralAnalysis';
import { removeTestDirectory } from '../test-utils';
import { openDb, type AppDatabase } from '../db';
import { UsageCoachRepo } from '../db/repos/usageCoach';
import { UsageCoachService } from './service';

const query = {
  scope: { kind: 'workspace', workspaceId: 'workspace-a' } as const,
  startAt: 1,
  endAt: 2,
};

let directory: string;
let db: AppDatabase;
let now: number;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'harness-usage-coach-service-'));
  db = openDb(join(directory, 'test.db'));
  now = Date.UTC(2026, 10, 19);
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(directory);
});

function projection() {
  return {
    scope: query.scope,
    range: { startAt: query.startAt, endAt: query.endAt },
    totalEligibleTurns: 10,
    workerCalls: 0,
    capped: false,
    turns: Array.from({ length: 10 }, () => ({
      harness: 'claude_code' as const,
      model: 'claude-sonnet-5-5',
      resolvedModel: 'claude-sonnet-5-5',
      mode: 'default',
      effort: 'high',
      origin: 'manual' as const,
      outcome: 'completed' as const,
      usage: { inputTokens: 2_000, outputTokens: 500 },
      hasPersistedPrice: true,
      contextTokens: 20_000,
      toolCounts: { read: 0, search: 0, edit: 0 },
      knowledgeConfigured: false,
      knowledgeUsed: false,
      compactionCount: 0,
      skillsAvailable: 0,
      skillsAccessed: 0,
    })),
  };
}

function service(analysisOverrides: Partial<EphemeralAnalysisService> = {}): {
  service: UsageCoachService;
  repo: UsageCoachRepo;
  analysis: EphemeralAnalysisService;
} {
  const analytics = {
    usageCoachEvidence: vi.fn(async () => projection()),
  } as unknown as ObservabilityAnalyticsRepo;
  const harness = {
    listHarnesses: vi.fn(async () => [
      {
        id: 'claude_code',
        detect: { installed: true, authenticated: true },
        capabilities: {},
      },
    ]),
  } as unknown as HarnessSupervisor;
  const analysis = {
    isAvailable: vi.fn(() => false),
    analyze: vi.fn(),
    shutdown: vi.fn(async () => undefined),
    ...analysisOverrides,
  } as unknown as EphemeralAnalysisService;
  const repo = new UsageCoachRepo(db, () => now);
  return {
    repo,
    analysis,
    service: new UsageCoachService({
      analytics: async () => analytics,
      repo,
      harness,
      analysis,
      now: () => now,
    }),
  };
}

describe('UsageCoachService', () => {
  it('generates recommendations without analysis and revalidates exact fingerprints before dispositions', async () => {
    const fixture = service();
    const first = await fixture.service.list(query);
    expect(first.recommendations).toHaveLength(1);
    expect(first.recommendations[0]).toMatchObject({
      ruleId: 'model.lower_cost_experiment.v1',
      confidence: 'low',
    });
    expect(fixture.analysis.analyze).not.toHaveBeenCalled();

    const fingerprint = first.recommendations[0]!.fingerprint;
    const hidden = await fixture.service.setDisposition({
      ...query,
      fingerprint,
      disposition: 'dismissed',
    });
    expect(hidden.recommendations).toHaveLength(1);
    expect(hidden.recommendations[0]?.disposition).toEqual({
      state: 'dismissed',
    });

    const restored = await fixture.service.setDisposition({
      ...query,
      fingerprint,
      disposition: 'active',
    });
    expect(restored.recommendations[0]?.disposition).toEqual({
      state: 'active',
    });

    await expect(
      fixture.service.recordAction({
        ...query,
        fingerprint: 'uc-deadbeefdeadbeefdeadbeefdeadbeef',
        action: 'tried',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('persists snooze until expiry and then reevaluates the deterministic rule', async () => {
    const fixture = service();
    const first = await fixture.service.list(query);
    const fingerprint = first.recommendations[0]!.fingerprint;
    const hidden = await fixture.service.setDisposition({
      ...query,
      fingerprint,
      disposition: 'snoozed',
    });
    expect(hidden.recommendations[0]?.disposition).toEqual({
      state: 'snoozed',
      snoozedUntil: now + 30 * 24 * 60 * 60 * 1_000,
    });

    now += 30 * 24 * 60 * 60 * 1_000 + 1;
    const visible = await fixture.service.list(query);
    expect(visible.recommendations[0]?.fingerprint).toBe(fingerprint);
    expect(visible.recommendations[0]?.disposition).toEqual({
      state: 'active',
    });
  });

  it('keeps deterministic evidence when no provider proves analysis isolation', async () => {
    const fixture = service();
    const first = await fixture.service.list(query);
    const explained = await fixture.service.explain({
      ...query,
      fingerprint: first.recommendations[0]!.fingerprint,
    });

    expect(explained.explanation).toEqual({ status: 'unavailable' });
    expect(explained.rationale).toMatch(/estimated list price/i);
    expect(fixture.analysis.analyze).not.toHaveBeenCalled();
  });

  it('discards a late explanation after derived analytics are cleared', async () => {
    let resolveAnalysis!: (value: {
      status: 'succeeded';
      summary: string;
      caveat: string;
    }) => void;
    const analysisResult = new Promise<{
      status: 'succeeded';
      summary: string;
      caveat: string;
    }>((resolve) => {
      resolveAnalysis = resolve;
    });
    const fixture = service({
      isAvailable: vi.fn((provider) => provider === 'claude_code'),
      analyze: vi.fn(() => analysisResult),
    });
    const first = await fixture.service.list(query);
    const pending = fixture.service.explain({
      ...query,
      fingerprint: first.recommendations[0]!.fingerprint,
    });
    await vi.waitFor(() => expect(fixture.analysis.analyze).toHaveBeenCalled());

    await fixture.service.clearDerivedExplanations();
    resolveAnalysis({
      status: 'succeeded',
      summary: 'Stale generated copy.',
      caveat: 'This must not be cached.',
    });

    await expect(pending).resolves.toMatchObject({
      explanation: { status: 'failed' },
    });
    await expect(
      fixture.repo.explanation(first.recommendations[0]!.fingerprint),
    ).resolves.toBeNull();
  });

  it.each([
    {
      result: { status: 'timed_out' as const, reason: 'timeout' as const },
      storedStatus: 'timed_out',
    },
    {
      result: { status: 'cancelled' as const, reason: 'cancelled' as const },
      storedStatus: 'cancelled',
    },
    {
      result: {
        status: 'failed' as const,
        reason: 'provider_failure' as const,
      },
      storedStatus: 'failed',
    },
  ])(
    'persists closed $storedStatus accounting without caching generated copy',
    async ({ result, storedStatus }) => {
      const fixture = service({
        isAvailable: vi.fn((provider) => provider === 'claude_code'),
        analyze: vi.fn(async () => result),
      });
      const first = await fixture.service.list(query);
      const fingerprint = first.recommendations[0]!.fingerprint;

      const explained = await fixture.service.explain({
        ...query,
        fingerprint,
      });

      expect(explained.explanation).toEqual({ status: 'failed' });
      await expect(fixture.repo.explanation(fingerprint)).resolves.toBeNull();
      await expect(
        db
          .selectFrom('usage_coach_explanations')
          .select(['status', 'summary', 'caveat'])
          .where('fingerprint', '=', fingerprint)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({
        status: storedStatus,
        summary: 'Explanation unavailable.',
        caveat: 'No generated explanation was retained.',
      });
    },
  );
});
