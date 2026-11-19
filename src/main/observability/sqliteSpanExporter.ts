import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-base';
import type { ObservabilityRepo } from '../db/repos/observability';
import type { ExportFailureCategory } from './health';
import { sanitizeSpan } from './policy';

const EXPORT_SUCCESS = 0;
const EXPORT_FAILURE = 1;

function recordHealth(record: (() => void) | undefined): void {
  try {
    record?.();
  } catch {
    // Health accounting is best-effort and may never affect export completion.
  }
}

export interface SqliteSpanExporterOptions {
  log?: (message: string) => void;
  /** Future enterprise fan-out seam. Sinks receive only the approved portable projection. */
  sanitizedSinks?: readonly SanitizedSpanSink[];
  health?: ObservabilityHealthRecorder;
}

export interface ObservabilityHealthRecorder {
  recordExportAttempt(count: number): void;
  recordExportSuccess(count: number): void;
  recordExportFailure(category: ExportFailureCategory): void;
  recordSanitization(input: { rejected: number; truncated: number }): void;
}

export interface SanitizedPortableSpan {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  scopeName: string;
  scopeVersion: string | null;
  startTime: number;
  endTime: number;
  durationMs: number;
  statusCode: number;
  errorType: string | null;
  attributes: Record<string, unknown>;
  resource: Record<string, unknown>;
  events: unknown[];
}

/** A future OTLP adapter must implement this sanitized boundary, never SpanExporter directly. */
export interface SanitizedSpanSink {
  export(spans: readonly SanitizedPortableSpan[]): Promise<void>;
  forceFlush?(): Promise<void>;
  shutdown?(): Promise<void>;
}

function hrTimeToMilliseconds(time: readonly [number, number]): number {
  return time[0] * 1_000 + time[1] / 1_000_000;
}

/**
 * Final privacy boundary between the OTEL SDK and SQLite. Only sanitized projections
 * leave this class; export failures are reported to the processor and never thrown.
 */
export class SqliteSpanExporter implements SpanExporter {
  private shutdownComplete = false;
  private readonly log: (message: string) => void;
  private readonly sanitizedSinks: readonly SanitizedSpanSink[];
  private readonly health: ObservabilityHealthRecorder | undefined;

  constructor(
    private readonly repo: ObservabilityRepo,
    options: SqliteSpanExporterOptions = {},
  ) {
    this.log = options.log ?? (() => undefined);
    this.sanitizedSinks = options.sanitizedSinks ?? [];
    this.health = options.health;
  }

  export(
    spans: ReadableSpan[],
    resultCallback: Parameters<SpanExporter['export']>[1],
  ): void {
    recordHealth(() => this.health?.recordExportAttempt(spans.length));
    if (this.shutdownComplete) {
      recordHealth(() => this.health?.recordExportFailure('unknown'));
      resultCallback({
        code: EXPORT_FAILURE,
        error: new Error('local observability exporter is shut down'),
      });
      return;
    }

    let rejected = 0;
    let truncated = 0;
    const rows = spans.flatMap((span) => {
      const sanitized = sanitizeSpan({
        name: span.name,
        attributes: span.attributes,
        resource: span.resource.attributes,
        events: span.events.map((event) => ({
          name: event.name,
          timeMs: hrTimeToMilliseconds(event.time),
          attributes: event.attributes,
        })),
      });
      if (!sanitized) {
        rejected += 1;
        return [];
      }
      if (
        sanitized.attributes['_truncated'] === true ||
        sanitized.resource['_truncated'] === true ||
        span.droppedAttributesCount > 0 ||
        span.droppedEventsCount > 0 ||
        (span.events.length > 0 && sanitized.events.length === 0)
      ) {
        truncated += 1;
      }
      const context = span.spanContext();
      const startTime = hrTimeToMilliseconds(span.startTime);
      const endTime = hrTimeToMilliseconds(span.endTime);
      return [
        {
          traceId: context.traceId,
          spanId: context.spanId,
          parentSpanId: span.parentSpanContext?.spanId ?? null,
          name: sanitized.name,
          scopeName: span.instrumentationScope.name,
          scopeVersion: span.instrumentationScope.version ?? null,
          startTime,
          endTime,
          durationMs: hrTimeToMilliseconds(span.duration),
          statusCode: span.status.code,
          errorType: sanitized.errorType,
          attributesJson: JSON.stringify(sanitized.attributes),
          resourceJson: JSON.stringify(sanitized.resource),
          eventsJson: JSON.stringify(sanitized.events),
          localEntityType: sanitized.localEntity?.type ?? null,
          localEntityId: sanitized.localEntity?.id ?? null,
          createdAt: endTime,
        },
      ];
    });
    recordHealth(() =>
      this.health?.recordSanitization({ rejected, truncated }),
    );

    const portable: SanitizedPortableSpan[] = rows.map((row) => ({
      traceId: row.traceId,
      spanId: row.spanId,
      parentSpanId: row.parentSpanId,
      name: row.name,
      scopeName: row.scopeName,
      scopeVersion: row.scopeVersion,
      startTime: row.startTime,
      endTime: row.endTime,
      durationMs: row.durationMs,
      statusCode: row.statusCode,
      errorType: row.errorType,
      attributes: JSON.parse(row.attributesJson) as Record<string, unknown>,
      resource: JSON.parse(row.resourceJson) as Record<string, unknown>,
      events: JSON.parse(row.eventsJson ?? '[]') as unknown[],
    }));

    void this.repo.insertBatch(rows).then(
      async () => {
        recordHealth(() => this.health?.recordExportSuccess(rows.length));
        const results = await Promise.allSettled(
          this.sanitizedSinks.map(async (sink) => sink.export(portable)),
        );
        if (results.some((result) => result.status === 'rejected')) {
          recordHealth(() => this.health?.recordExportFailure('fan_out'));
          this.log('[observability] sanitized fan-out sink failed');
        }
        resultCallback({ code: EXPORT_SUCCESS });
      },
      (_error: unknown) => {
        recordHealth(() => this.health?.recordExportFailure('storage'));
        // Never interpolate the database error: it can contain paths or row content.
        this.log('[observability] local span export failed');
        resultCallback({
          code: EXPORT_FAILURE,
          // The processor may surface callback errors through diagnostics. Hand it a
          // fixed message rather than the raw SQLite exception.
          error: new Error('local span export failed'),
        });
      },
    );
  }

  async forceFlush(): Promise<void> {
    // insertBatch resolves before its export callback, so the processor owns pending work.
    await Promise.allSettled(
      this.sanitizedSinks.map(async (sink) => sink.forceFlush?.()),
    );
  }

  async shutdown(): Promise<void> {
    this.shutdownComplete = true;
    await Promise.allSettled(
      this.sanitizedSinks.map(async (sink) => sink.shutdown?.()),
    );
  }
}
