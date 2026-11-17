import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-base';
import type { ObservabilityRepo } from '../db/repos/observability';
import { sanitizeSpan } from './policy';

const EXPORT_SUCCESS = 0;
const EXPORT_FAILURE = 1;

export interface SqliteSpanExporterOptions {
  log?: (message: string) => void;
  /** Future enterprise fan-out seam. Sinks receive only the approved portable projection. */
  sanitizedSinks?: readonly SanitizedSpanSink[];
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

  constructor(
    private readonly repo: ObservabilityRepo,
    options: SqliteSpanExporterOptions = {},
  ) {
    this.log = options.log ?? (() => undefined);
    this.sanitizedSinks = options.sanitizedSinks ?? [];
  }

  export(
    spans: ReadableSpan[],
    resultCallback: Parameters<SpanExporter['export']>[1],
  ): void {
    if (this.shutdownComplete) {
      resultCallback({
        code: EXPORT_FAILURE,
        error: new Error('local observability exporter is shut down'),
      });
      return;
    }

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
      if (!sanitized) return [];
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
        const results = await Promise.allSettled(
          this.sanitizedSinks.map(async (sink) => sink.export(portable)),
        );
        if (results.some((result) => result.status === 'rejected')) {
          this.log('[observability] sanitized fan-out sink failed');
        }
        resultCallback({ code: EXPORT_SUCCESS });
      },
      (_error: unknown) => {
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
