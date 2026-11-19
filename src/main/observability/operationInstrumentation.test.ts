import {
  SpanStatusCode,
  TraceFlags,
  type Span,
  type SpanContext,
  type Tracer,
} from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';

import { OperationInstrumentation } from './operationInstrumentation';

interface CapturedSpan {
  name: string;
  attributes: Record<string, unknown>;
  status?: { code: SpanStatusCode };
  endCount: number;
  parentTraceId: string | null;
}

function capturingTracer(): { tracer: Tracer; spans: CapturedSpan[] } {
  const spans: CapturedSpan[] = [];
  const tracer = {
    startSpan: vi.fn(
      (
        name: string,
        options?: { attributes?: Record<string, unknown> },
        parent?: { getValue?: unknown },
      ) => {
        const captured: CapturedSpan = {
          name,
          attributes: { ...options?.attributes },
          endCount: 0,
          parentTraceId: parent === undefined ? null : 'a'.repeat(32),
        };
        spans.push(captured);
        const span = {
          setAttribute(key: string, value: unknown) {
            captured.attributes[key] = value;
            return span;
          },
          setAttributes(values: Record<string, unknown>) {
            Object.assign(captured.attributes, values);
            return span;
          },
          setStatus(status: { code: SpanStatusCode }) {
            captured.status = status;
            return span;
          },
          end() {
            captured.endCount += 1;
          },
          spanContext: () => ({
            traceId: 'c'.repeat(32),
            spanId: 'd'.repeat(16),
            traceFlags: TraceFlags.SAMPLED,
          }),
          addEvent: () => span,
          isRecording: () => true,
          updateName: () => span,
          recordException: () => span,
        } as unknown as Span;
        return span;
      },
    ),
  } as unknown as Tracer;
  return { tracer, spans };
}

const parent: SpanContext = {
  traceId: 'a'.repeat(32),
  spanId: 'b'.repeat(16),
  traceFlags: TraceFlags.SAMPLED,
};

describe('OperationInstrumentation', () => {
  it('parents a real post-turn operation and ends it exactly once', () => {
    const capture = capturingTracer();
    const instrumentation = new OperationInstrumentation(capture.tracer);
    const handle = instrumentation.start({
      name: 'harness.checkpoint.snapshot',
      turnId: '019abcde-0000-7000-8000-000000000001',
      parent,
    });

    expect(instrumentation.end(handle, { outcome: 'completed' })).toBe(true);
    expect(
      instrumentation.end(handle, {
        outcome: 'error',
        errorType: 'application',
      }),
    ).toBe(false);
    expect(capture.spans).toEqual([
      expect.objectContaining({
        name: 'harness.checkpoint.snapshot',
        parentTraceId: 'a'.repeat(32),
        endCount: 1,
        status: { code: SpanStatusCode.OK },
        attributes: expect.objectContaining({
          'harness.operation.outcome': 'completed',
        }),
      }),
    ]);
  });

  it('records only closed knowledge extraction facts and no content-bearing detail', () => {
    const capture = capturingTracer();
    const instrumentation = new OperationInstrumentation(capture.tracer);
    const handle = instrumentation.start({
      name: 'harness.knowledge.reconcile',
      turnId: '019abcde-0000-7000-8000-000000000002',
      parent,
    });
    instrumentation.end(handle, {
      outcome: 'error',
      errorType: 'application',
      attributes: {
        'harness.knowledge.extraction.status': 'failed',
        'harness.knowledge.extraction.reason': 'processing',
        'harness.knowledge.proposal_count': 0,
        'harness.knowledge.rejected_count': 2,
      },
    });

    expect(capture.spans[0]).toMatchObject({
      endCount: 1,
      status: { code: SpanStatusCode.ERROR },
      attributes: {
        'harness.internal.local_entity.type': 'turn',
        'harness.internal.local_entity.id':
          '019abcde-0000-7000-8000-000000000002',
        'harness.operation.outcome': 'error',
        'error.type': 'application',
        'harness.knowledge.extraction.status': 'failed',
        'harness.knowledge.extraction.reason': 'processing',
        'harness.knowledge.proposal_count': 0,
        'harness.knowledge.rejected_count': 2,
      },
    });
    expect(capture.spans[0]?.attributes).not.toHaveProperty('error.message');
    expect(capture.spans[0]?.attributes).not.toHaveProperty(
      'harness.knowledge.content',
    );
  });

  it('is fail-open when tracer methods throw', () => {
    const tracer = {
      startSpan: vi.fn(() => {
        throw new Error('private database path /secret/repo');
      }),
    } as unknown as Tracer;
    const instrumentation = new OperationInstrumentation(tracer);

    expect(() =>
      instrumentation.start({
        name: 'harness.diff.reconcile',
        turnId: '019abcde-0000-7000-8000-000000000003',
        parent,
      }),
    ).not.toThrow();
    expect(instrumentation.end(undefined, { outcome: 'completed' })).toBe(
      false,
    );
  });

  it('is fail-open when span completion throws and still consumes the handle once', () => {
    const brokenSpan = {
      setAttribute: vi.fn(() => brokenSpan),
      setAttributes: vi.fn(() => brokenSpan),
      setStatus: vi.fn(() => {
        throw new Error(
          'raw exporter failure at /Users/alice/private-repository',
        );
      }),
      end: vi.fn(() => {
        throw new Error(
          'raw exporter failure at /Users/alice/private-repository',
        );
      }),
      spanContext: () => ({
        traceId: 'c'.repeat(32),
        spanId: 'd'.repeat(16),
        traceFlags: TraceFlags.SAMPLED,
      }),
    } as unknown as Span;
    const tracer = {
      startSpan: vi.fn(() => brokenSpan),
    } as unknown as Tracer;
    const instrumentation = new OperationInstrumentation(tracer);
    const handle = instrumentation.start({
      name: 'harness.checks.refresh',
      turnId: '019abcde-0000-7000-8000-000000000004',
      parent,
    });

    let firstResult: boolean | undefined;
    expect(() => {
      firstResult = instrumentation.end(handle, { outcome: 'completed' });
    }).not.toThrow();
    expect(firstResult).toBe(false);
    expect(instrumentation.end(handle, { outcome: 'completed' })).toBe(false);
    expect(brokenSpan.setStatus).toHaveBeenCalledTimes(1);
  });
});
