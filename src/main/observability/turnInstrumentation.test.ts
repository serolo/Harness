import { SpanStatusCode, type Span, type Tracer } from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';

import type { WorkerDelegationEvidence } from '@shared/delegation';
import { TurnInstrumentation } from './turnInstrumentation';

interface CapturedSpan {
  name: string;
  attributes: Record<string, unknown>;
  events: Array<{ name: string; attributes?: Record<string, unknown> }>;
  status?: { code: SpanStatusCode };
  endCount: number;
  parentProvided: boolean;
}

function capturingTracer(): { tracer: Tracer; spans: CapturedSpan[] } {
  const spans: CapturedSpan[] = [];
  const tracer = {
    startSpan: vi.fn(
      (
        name: string,
        options?: { attributes?: Record<string, unknown> },
        parent?: unknown,
      ) => {
        const captured: CapturedSpan = {
          name,
          attributes: { ...options?.attributes },
          events: [],
          endCount: 0,
          parentProvided: parent !== undefined,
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
          addEvent(name: string, attributes?: Record<string, unknown>) {
            captured.events.push({ name, attributes });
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
            traceId: 'a'.repeat(32),
            spanId: 'b'.repeat(16),
            traceFlags: 1,
          }),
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

describe('TurnInstrumentation', () => {
  it('records closed counts and safe categories, then ends a turn exactly once', () => {
    const capture = capturingTracer();
    let now = 1_000;
    const instrumentation = new TurnInstrumentation(capture.tracer, () => now);

    instrumentation.startTurn({
      turnId: '019abcde-0000-7000-8000-000000000001',
      harness: 'codex',
      mode: 'default',
      origin: 'manual',
    });
    instrumentation.observe('019abcde-0000-7000-8000-000000000001', {
      kind: 'model_info',
      model: 'gpt-6.1-sol',
    });
    now = 1_250;
    instrumentation.observe('019abcde-0000-7000-8000-000000000001', {
      kind: 'tool_use',
      name: 'ReadSecretFile',
      input: { path: '/Users/private/secret.txt', token: 'do-not-store' },
    });
    instrumentation.observe('019abcde-0000-7000-8000-000000000001', {
      kind: 'file_edit',
      path: '/Users/private/secret.txt',
      op: 'modify',
    });
    instrumentation.observe('019abcde-0000-7000-8000-000000000001', {
      kind: 'question_request',
      questions: [
        { question: 'private question' },
        { question: 'another private question' },
      ],
    });
    instrumentation.observe('019abcde-0000-7000-8000-000000000001', {
      kind: 'context_compaction',
      trigger: 'private trigger',
      preTokens: 800,
      postTokens: 300,
      cumulativeDroppedTokens: 500,
      durationMs: 20,
    });

    expect(
      instrumentation.endTurn('019abcde-0000-7000-8000-000000000001', {
        outcome: 'completed',
        usage: {
          inputTokens: 1_000,
          outputTokens: 200,
          cachedInputTokens: 400,
        },
      }),
    ).toBe(true);
    expect(
      instrumentation.endTurn('019abcde-0000-7000-8000-000000000001', {
        outcome: 'error',
      }),
    ).toBe(false);

    const [turn] = capture.spans;
    expect(turn).toMatchObject({
      name: 'harness.agent.turn',
      status: { code: SpanStatusCode.OK },
      endCount: 1,
      attributes: {
        'gen_ai.request.model': 'gpt-6.1-sol',
        'harness.time_to_first_output_ms': 250,
        'harness.count.tool_uses': 1,
        'harness.count.file_edits': 1,
        'harness.count.questions': 2,
        'harness.count.compactions': 1,
        'gen_ai.usage.input_tokens': 1_000,
        'gen_ai.usage.output_tokens': 200,
      },
    });
    expect(turn?.events).toContainEqual({
      name: 'harness.agent.tool_used',
      attributes: { 'harness.tool.category': 'read' },
    });
    const serialized = JSON.stringify(turn);
    expect(serialized).not.toContain('/Users/private');
    expect(serialized).not.toContain('do-not-store');
    expect(serialized).not.toContain('private question');
    expect(serialized).not.toContain('private trigger');
  });

  it('creates explicitly parented worker spans and normalizes fallback details', () => {
    const capture = capturingTracer();
    const instrumentation = new TurnInstrumentation(capture.tracer);
    const turnId = '019abcde-0000-7000-8000-000000000002';
    instrumentation.startTurn({
      turnId,
      harness: 'claude_code',
      origin: 'meta',
    });
    const worker = instrumentation.startWorker(
      turnId,
      'bulk_read',
      'gemini',
      'gemini-safe-model',
    );
    const evidence: WorkerDelegationEvidence = {
      invocationId: '019abcde-0000-7000-8000-000000000003',
      operation: 'bulk_read',
      provider: 'gemini',
      model: 'gemini-safe-model',
      status: 'fallback',
      paths: ['private/source.ts'],
      inputBytes: 50,
      outputBytes: 10,
      estimatedCoordinatorTokensAvoided: 20,
      latencyMs: 45,
      fallbackReason: 'Provider executable missing at /private/bin',
      createdAt: 1,
    };
    instrumentation.endWorker(worker, evidence);
    instrumentation.endWorker(worker, evidence);

    const workerSpan = capture.spans[1];
    expect(workerSpan).toMatchObject({
      name: 'harness.worker.invoke',
      parentProvided: true,
      endCount: 1,
      status: { code: SpanStatusCode.ERROR },
      attributes: {
        'harness.worker.outcome': 'fallback',
        'harness.worker.fallback_category': 'provider_unavailable',
        'harness.worker.latency_ms': 45,
      },
    });
    expect(JSON.stringify(workerSpan)).not.toContain('private/source.ts');
    expect(JSON.stringify(workerSpan)).not.toContain('/private/bin');
  });

  it('ends all active turns as interrupted without throwing', () => {
    const capture = capturingTracer();
    const instrumentation = new TurnInstrumentation(capture.tracer);
    instrumentation.startTurn({
      turnId: '019abcde-0000-7000-8000-000000000004',
      harness: 'cursor',
      origin: 'unknown',
    });
    instrumentation.observe('019abcde-0000-7000-8000-000000000004', {
      kind: 'turn_end',
    });
    instrumentation.startWorker(
      '019abcde-0000-7000-8000-000000000004',
      'code_write',
      'kimi',
    );

    instrumentation.endAll();

    expect(capture.spans[0]).toMatchObject({
      endCount: 1,
      status: { code: SpanStatusCode.ERROR },
      attributes: {
        'harness.turn.outcome': 'interrupted',
        'error.type': 'cancelled',
      },
    });
    expect(capture.spans[0]?.attributes).not.toHaveProperty(
      'harness.time_to_first_output_ms',
    );
    expect(capture.spans[1]).toMatchObject({
      endCount: 1,
      status: { code: SpanStatusCode.ERROR },
      attributes: {
        'harness.worker.outcome': 'cancelled',
        'error.type': 'cancelled',
      },
    });
  });
});
