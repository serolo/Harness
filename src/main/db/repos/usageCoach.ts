import { createHash } from 'node:crypto';

import type { HarnessId } from '@shared/harness';
import type {
  UsageCoachDisposition,
  UsageCoachRecommendation,
} from '@shared/usageCoach';
import type { LocalAnalyticsScope } from '@shared/observability';
import type { AppDatabase } from '../index';
import type {
  UsageCoachExplanationsTable,
  UsageCoachPreferencesTable,
} from '../schema';

const EXPLANATION_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
const MAX_EXPLANATIONS = 200;
const FAILED_SUMMARY = 'Explanation unavailable.';
const FAILED_CAVEAT = 'No generated explanation was retained.';

type AnalysisAttemptStatus = 'failed' | 'cancelled' | 'timed_out';

export interface StoredUsageCoachPreference {
  fingerprint: string;
  disposition: 'dismissed' | 'snoozed';
  snoozedUntil: number | null;
}

export interface StoredUsageCoachExplanation {
  fingerprint: string;
  summary: string;
  caveat: string;
  provider: HarnessId;
  model: string | null;
  generatedAt: number;
}

function scopeParts(scope: LocalAnalyticsScope): {
  kind: UsageCoachPreferencesTable['scope_kind'];
  id: string;
} {
  if (scope.kind === 'project')
    return { kind: scope.kind, id: scope.projectId };
  if (scope.kind === 'workspace')
    return { kind: scope.kind, id: scope.workspaceId };
  return { kind: 'all', id: '' };
}

export class UsageCoachRepo {
  constructor(
    private readonly db: AppDatabase,
    private readonly now: () => number = Date.now,
  ) {}

  async preferences(
    scope: LocalAnalyticsScope,
  ): Promise<StoredUsageCoachPreference[]> {
    const key = scopeParts(scope);
    const rows = await this.db
      .selectFrom('usage_coach_preferences')
      .select(['fingerprint', 'disposition', 'snoozed_until'])
      .where('scope_kind', '=', key.kind)
      .where('scope_id', '=', key.id)
      .execute();
    return rows.map((row) => ({
      fingerprint: row.fingerprint,
      disposition: row.disposition,
      snoozedUntil: row.snoozed_until,
    }));
  }

  async setDisposition(
    scope: LocalAnalyticsScope,
    recommendation: UsageCoachRecommendation,
    disposition: UsageCoachDisposition,
    pricingVersion: string,
  ): Promise<void> {
    if (disposition === 'active') {
      await this.clearDisposition(scope, recommendation.fingerprint);
      return;
    }
    const timestamp = this.now();
    const key = scopeParts(scope);
    const row: UsageCoachPreferencesTable = {
      fingerprint: recommendation.fingerprint,
      scope_kind: key.kind,
      scope_id: key.id,
      rule_id: recommendation.ruleId,
      target_key: recommendation.targetKey,
      evidence_digest: recommendationEvidenceDigest(recommendation),
      pricing_version: pricingVersion,
      disposition,
      snoozed_until:
        disposition === 'snoozed'
          ? timestamp + 30 * 24 * 60 * 60 * 1_000
          : null,
      created_at: timestamp,
      updated_at: timestamp,
    };
    await this.db
      .insertInto('usage_coach_preferences')
      .values(row)
      .onConflict((conflict) =>
        conflict.column('fingerprint').doUpdateSet({
          disposition: row.disposition,
          snoozed_until: row.snoozed_until,
          evidence_digest: row.evidence_digest,
          pricing_version: row.pricing_version,
          updated_at: row.updated_at,
        }),
      )
      .execute();
  }

  async clearDisposition(
    scope: LocalAnalyticsScope,
    fingerprint: string,
  ): Promise<void> {
    const key = scopeParts(scope);
    await this.db
      .deleteFrom('usage_coach_preferences')
      .where('fingerprint', '=', fingerprint)
      .where('scope_kind', '=', key.kind)
      .where('scope_id', '=', key.id)
      .execute();
  }

  async explanation(
    fingerprint: string,
  ): Promise<StoredUsageCoachExplanation | null> {
    const row = await this.db
      .selectFrom('usage_coach_explanations')
      .selectAll()
      .where('fingerprint', '=', fingerprint)
      .where('status', '=', 'succeeded')
      .where('generated_at', '>=', this.now() - EXPLANATION_RETENTION_MS)
      .executeTakeFirst();
    return row ? explanationFromRow(row) : null;
  }

  async storeExplanation(input: {
    recommendation: UsageCoachRecommendation;
    summary: string;
    caveat: string;
    provider: HarnessId;
    model: string | null;
    pricingVersion: string;
    inputTokens: number | null;
    outputTokens: number | null;
    costMicros: number | null;
  }): Promise<void> {
    const row: UsageCoachExplanationsTable = {
      fingerprint: input.recommendation.fingerprint,
      summary: input.summary,
      caveat: input.caveat,
      provider: input.provider,
      model: input.model,
      evidence_digest: recommendationEvidenceDigest(input.recommendation),
      pricing_version: input.pricingVersion,
      status: 'succeeded',
      input_tokens: input.inputTokens,
      output_tokens: input.outputTokens,
      cost_micros: input.costMicros,
      generated_at: this.now(),
    };
    await this.db
      .insertInto('usage_coach_explanations')
      .values(row)
      .onConflict((conflict) => conflict.column('fingerprint').doUpdateSet(row))
      .execute();
    await this.pruneExplanations();
  }

  /** Persist only closed failure status and bounded accounting, never raw failure text. */
  async recordExplanationAttempt(input: {
    recommendation: UsageCoachRecommendation;
    provider: HarnessId;
    model: string | null;
    pricingVersion: string;
    status: AnalysisAttemptStatus;
    inputTokens: number | null;
    outputTokens: number | null;
    costMicros: number | null;
  }): Promise<void> {
    const row: UsageCoachExplanationsTable = {
      fingerprint: input.recommendation.fingerprint,
      summary: FAILED_SUMMARY,
      caveat: FAILED_CAVEAT,
      provider: input.provider,
      model: input.model,
      evidence_digest: recommendationEvidenceDigest(input.recommendation),
      pricing_version: input.pricingVersion,
      status: input.status,
      input_tokens: input.inputTokens,
      output_tokens: input.outputTokens,
      cost_micros: input.costMicros,
      generated_at: this.now(),
    };
    await this.db
      .insertInto('usage_coach_explanations')
      .values(row)
      .onConflict((conflict) => conflict.column('fingerprint').doUpdateSet(row))
      .execute();
    await this.pruneExplanations();
  }

  async clearExplanations(): Promise<number> {
    const result = await this.db
      .deleteFrom('usage_coach_explanations')
      .executeTakeFirst();
    return Number(result.numDeletedRows ?? 0);
  }

  private async pruneExplanations(): Promise<void> {
    const cutoff = this.now() - EXPLANATION_RETENTION_MS;
    await this.db
      .deleteFrom('usage_coach_explanations')
      .where('generated_at', '<', cutoff)
      .execute();
    const overflow = await this.db
      .selectFrom('usage_coach_explanations')
      .select('fingerprint')
      .orderBy('generated_at', 'desc')
      .limit(-1)
      .offset(MAX_EXPLANATIONS)
      .execute();
    if (overflow.length === 0) return;
    await this.db
      .deleteFrom('usage_coach_explanations')
      .where(
        'fingerprint',
        'in',
        overflow.map((row) => row.fingerprint),
      )
      .execute();
  }
}

/** Digest only the closed numeric evidence envelope; no generated or private copy enters storage. */
function recommendationEvidenceDigest(
  recommendation: UsageCoachRecommendation,
): string {
  const evidence = [...recommendation.evidence]
    .sort((left, right) => left.key.localeCompare(right.key))
    .map((item) => ({
      key: item.key,
      value: item.value,
      unit: item.unit,
      evidenceClass: item.evidenceClass,
      coverage: item.coverage,
    }));
  return createHash('sha256')
    .update(
      JSON.stringify({
        ruleId: recommendation.ruleId,
        observedSamples: recommendation.observedSamples,
        eligibleSamples: recommendation.eligibleSamples,
        coverage: recommendation.coverage,
        estimatedSavingsMicros: recommendation.estimatedSavingsMicros,
        evidence,
      }),
    )
    .digest('hex');
}

function explanationFromRow(
  row: UsageCoachExplanationsTable,
): StoredUsageCoachExplanation {
  return {
    fingerprint: row.fingerprint,
    summary: row.summary,
    caveat: row.caveat,
    provider: row.provider,
    model: row.model,
    generatedAt: row.generated_at,
  };
}
