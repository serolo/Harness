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

function capturingTracer(eventLimit = Number.POSITIVE_INFINITY): {
  tracer: Tracer;
  spans: CapturedSpan[];
} {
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
            if (captured.events.length < eventLimit) {
              captured.events.push({ name, attributes });
            }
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

  it('keeps requested and resolved models distinct and emits bounded turn summaries', () => {
    const capture = capturingTracer();
    const instrumentation = new TurnInstrumentation(capture.tracer);
    const turnId = '019abcde-0000-7000-8000-000000000005';
    instrumentation.startTurn({
      turnId,
      harness: 'codex',
      model: 'requested-model',
      mode: 'plan',
      effort: 'xhigh',
      sessionKind: 'fork',
      origin: 'manual',
    });
    instrumentation.observe(turnId, {
      kind: 'model_info',
      model: 'resolved-model',
    });
    instrumentation.observe(turnId, {
      kind: 'context_usage',
      usage: {
        inputTokens: 700,
        outputTokens: 20,
        cachedInputTokens: 300,
      },
    });
    instrumentation.observe(turnId, {
      kind: 'tool_use',
      name: 'ReadSecretFile',
      input: { path: '/Users/private/source.ts' },
    });
    instrumentation.observe(turnId, {
      kind: 'tool_use',
      name: 'Bash',
      input: { command: 'private-command' },
    });
    instrumentation.observe(turnId, {
      kind: 'permission_request',
      toolName: 'Bash',
      description: 'private permission detail',
    });
    instrumentation.observe(turnId, {
      kind: 'file_edit',
      path: '/Users/private/source.ts',
      op: 'create',
    });
    instrumentation.observe(turnId, {
      kind: 'todo_update',
      todos: [
        {
          id: 'private-todo-id',
          body: 'private task',
          done: false,
          source: 'agent',
        },
      ],
    });
    instrumentation.observe(turnId, {
      kind: 'meta_skill_access',
      skills: [
        { slug: 'private-skill-one', digest: 'a'.repeat(64) },
        { slug: 'private-skill-two', digest: 'b'.repeat(64) },
      ],
    });

    expect(
      instrumentation.endTurn(turnId, {
        outcome: 'completed',
        usage: {
          inputTokens: 1_000,
          outputTokens: 100,
          cachedInputTokens: 400,
          cacheWriteInputTokens: 80,
        },
      }),
    ).toBe(true);

    const turn = capture.spans[0];
    expect(turn?.attributes).toMatchObject({
      'gen_ai.request.model': 'requested-model',
      'gen_ai.response.model': 'resolved-model',
      'harness.agent.effort': 'xhigh',
      'harness.turn.session_kind': 'fork',
      'harness.count.todo_updates': 1,
      'harness.count.context_snapshots': 1,
      'harness.count.skills_available': 2,
      'harness.count.skills_accessed': 2,
      'harness.context.latest_input_tokens': 700,
      'harness.context.latest_output_tokens': 20,
      'harness.context.latest_cached_input_tokens': 300,
      'gen_ai.usage.cache_creation.input_tokens': 80,
      'harness.tool.count.read': 1,
      'harness.tool.count.shell': 1,
      'harness.permission.count.shell': 1,
      'harness.file_edit.count.create': 1,
    });
    expect(instrumentation.takeCompletedContext(turnId)).toMatchObject({
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
    });
    expect(instrumentation.takeCompletedContext(turnId)).toBeUndefined();

    const serialized = JSON.stringify(turn);
    expect(serialized).not.toContain('/Users/private');
    expect(serialized).not.toContain('private-command');
    expect(serialized).not.toContain('private permission detail');
    expect(serialized).not.toContain('private-skill');
    expect(serialized).not.toContain('private task');
  });

  it('keeps exact closed rollups when ordinary span events exceed the SDK cap', () => {
    const capture = capturingTracer(32);
    const instrumentation = new TurnInstrumentation(capture.tracer);
    const turnId = '019abcde-0000-7000-8000-000000000006';
    instrumentation.startTurn({
      turnId,
      harness: 'codex',
      origin: 'manual',
    });

    for (let index = 0; index < 40; index += 1) {
      instrumentation.observe(turnId, {
        kind: 'tool_use',
        name: 'Read',
        input: { path: `/private/${index}` },
      });
    }
    instrumentation.observe(turnId, {
      kind: 'permission_request',
      toolName: 'Bash',
      description: 'private permission detail',
    });
    instrumentation.observe(turnId, {
      kind: 'file_edit',
      path: '/private/source.ts',
      op: 'modify',
    });
    instrumentation.observe(turnId, {
      kind: 'context_compaction',
      trigger: 'auto',
      preTokens: 900,
      postTokens: 300,
      cumulativeDroppedTokens: 600,
      durationMs: 25,
    });

    expect(instrumentation.endTurn(turnId, { outcome: 'completed' })).toBe(
      true,
    );
    expect(capture.spans[0]?.events).toHaveLength(32);
    expect(capture.spans[0]?.attributes).toMatchObject({
      'harness.count.tool_uses': 40,
      'harness.tool.count.read': 40,
      'harness.permission.count.shell': 1,
      'harness.file_edit.count.modify': 1,
      'harness.compaction.count.auto': 1,
      'harness.compaction.total_duration_ms': 25,
      'harness.compaction.total_reduction_tokens': 600,
    });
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
