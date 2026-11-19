import { trace } from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';

import { ObservabilityHealth } from './health';

describe('ObservabilityHealth', () => {
  it('reports bounded process-lifetime export, sanitization, prune, and retention facts', () => {
    const health = new ObservabilityHealth(() => 1_234);
    health.recordExportAttempt(3);
    health.recordExportSuccess(2);
    health.recordExportFailure('storage');
    health.recordSanitization({ rejected: 1, truncated: 2 });
    health.recordPrune({ expired: 4, overflow: 5 });

    expect(health.snapshot({ retainedRows: 40_000, maxRows: 50_000 })).toEqual({
      processStartedAt: 1_234,
      exportAttempts: 3,
      exportedSpans: 2,
      exportFailures: { storage: 1, fan_out: 0, timeout: 0, unknown: 0 },
      rejectedSpans: 1,
      truncatedSpans: 2,
      prunedExpiredSpans: 4,
      prunedOverflowSpans: 5,
      lastSuccessfulExportAt: 1_234,
      retainedRows: 40_000,
      retentionCapacity: 50_000,
      retentionPercentage: 80,
    });
  });

  it('clamps invalid counts and capacity instead of producing negative or non-finite telemetry', () => {
    const health = new ObservabilityHealth(() => 10);
    health.recordExportAttempt(-1);
    health.recordExportSuccess(Number.POSITIVE_INFINITY);
    health.recordSanitization({ rejected: -10, truncated: Number.NaN });
    health.recordPrune({ expired: -1, overflow: -1 });

    const snapshot = health.snapshot({ retainedRows: 4, maxRows: 0 });
    expect(snapshot).toMatchObject({
      exportAttempts: 0,
      exportedSpans: 0,
      rejectedSpans: 0,
      truncatedSpans: 0,
      prunedExpiredSpans: 0,
      prunedOverflowSpans: 0,
      retentionPercentage: 0,
    });
    expect(JSON.stringify(snapshot)).not.toContain('NaN');
    expect(JSON.stringify(snapshot)).not.toContain('Infinity');
  });

  it('accepts only a closed failure category and has no raw error storage surface', () => {
    const health = new ObservabilityHealth();
    health.recordExportFailure('fan_out');
    health.recordExportFailure('timeout');
    health.recordExportFailure(
      'database failure at /Users/alice/private-repository' as never,
    );

    const serialized = JSON.stringify(
      health.snapshot({ retainedRows: 0, maxRows: 50_000 }),
    );
    expect(serialized).toContain('"fan_out":1');
    expect(serialized).toContain('"timeout":1');
    expect(serialized).toContain('"unknown":1');
    expect(serialized).not.toContain('/Users/alice/private-repository');
    expect(serialized).not.toContain('message');
    expect(serialized).not.toContain('stack');
    expect(serialized).not.toContain('errorText');
  });

  it('updates health without recursively creating telemetry about telemetry', () => {
    const getTracer = vi.spyOn(trace, 'getTracer');
    try {
      const health = new ObservabilityHealth(() => 42);
      health.recordExportAttempt(1);
      health.recordExportFailure('unknown');
      health.recordPrune({ expired: 1, overflow: 0 });
      health.snapshot({ retainedRows: 1, maxRows: 10 });

      expect(getTracer).not.toHaveBeenCalled();
    } finally {
      getTracer.mockRestore();
    }
  });
});
