export type ExportFailureCategory =
  'storage' | 'fan_out' | 'timeout' | 'unknown';

export interface ObservabilityHealthSnapshot {
  processStartedAt: number;
  exportAttempts: number;
  exportedSpans: number;
  exportFailures: Record<ExportFailureCategory, number>;
  rejectedSpans: number;
  truncatedSpans: number;
  prunedExpiredSpans: number;
  prunedOverflowSpans: number;
  lastSuccessfulExportAt: number | null;
  retainedRows: number;
  retentionCapacity: number;
  retentionPercentage: number;
}

const FAILURE_CATEGORIES = new Set<ExportFailureCategory>([
  'storage',
  'fan_out',
  'timeout',
  'unknown',
]);

/** Process-lifetime counters intentionally kept outside the OTEL pipeline they describe. */
export class ObservabilityHealth {
  private readonly processStartedAt: number;
  private exportAttempts = 0;
  private exportedSpans = 0;
  private readonly exportFailures: Record<ExportFailureCategory, number> = {
    storage: 0,
    fan_out: 0,
    timeout: 0,
    unknown: 0,
  };
  private rejectedSpans = 0;
  private truncatedSpans = 0;
  private prunedExpiredSpans = 0;
  private prunedOverflowSpans = 0;
  private lastSuccessfulExportAt: number | null = null;

  constructor(private readonly now: () => number = Date.now) {
    this.processStartedAt = safeCount(this.now());
  }

  recordExportAttempt(count: number): void {
    this.exportAttempts += safeCount(count);
  }

  recordExportSuccess(count: number): void {
    const safe = safeCount(count);
    this.exportedSpans += safe;
    this.lastSuccessfulExportAt = safeCount(this.now());
  }

  recordExportFailure(category: ExportFailureCategory): void {
    const safeCategory = FAILURE_CATEGORIES.has(category)
      ? category
      : 'unknown';
    this.exportFailures[safeCategory] += 1;
  }

  recordSanitization(input: { rejected: number; truncated: number }): void {
    this.rejectedSpans += safeCount(input.rejected);
    this.truncatedSpans += safeCount(input.truncated);
  }

  recordPrune(input: { expired: number; overflow: number }): void {
    this.prunedExpiredSpans += safeCount(input.expired);
    this.prunedOverflowSpans += safeCount(input.overflow);
  }

  snapshot(input: {
    retainedRows: number;
    maxRows: number;
  }): ObservabilityHealthSnapshot {
    const retainedRows = safeCount(input.retainedRows);
    const retentionCapacity = safeCount(input.maxRows);
    const retentionPercentage =
      retentionCapacity === 0
        ? 0
        : Math.min(100, (retainedRows / retentionCapacity) * 100);
    return {
      processStartedAt: this.processStartedAt,
      exportAttempts: this.exportAttempts,
      exportedSpans: this.exportedSpans,
      exportFailures: { ...this.exportFailures },
      rejectedSpans: this.rejectedSpans,
      truncatedSpans: this.truncatedSpans,
      prunedExpiredSpans: this.prunedExpiredSpans,
      prunedOverflowSpans: this.prunedOverflowSpans,
      lastSuccessfulExportAt: this.lastSuccessfulExportAt,
      retainedRows,
      retentionCapacity,
      retentionPercentage,
    };
  }
}

function safeCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER);
}
