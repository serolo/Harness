import { describe, expect, it } from 'vitest';

import { INTERNAL_ATTRIBUTE_KEYS } from './catalog';
import { sanitizeSpan } from './policy';

describe('local observability privacy policy', () => {
  it('keeps only the closed turn attribute, resource, and event catalog', () => {
    const safe = sanitizeSpan({
      name: 'harness.agent.turn',
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.provider.name': 'codex',
        'gen_ai.request.model': 'gpt-6.1-sol',
        'gen_ai.usage.input_tokens': 1_000,
        'harness.turn.outcome': 'completed',
        'harness.count.tool_uses': 2,
        prompt: 'private prompt',
        command: 'curl https://example.test?token=secret',
        path: '/Users/person/private/repository',
        account_id: 'account-secret',
        session_id: 'provider-session-secret',
        'error.message': 'raw provider error',
        [INTERNAL_ATTRIBUTE_KEYS.localEntityType]: 'turn',
        [INTERNAL_ATTRIBUTE_KEYS.localEntityId]: 'local-turn-id',
      },
      resource: {
        'service.name': 'harness',
        'service.version': '1.2.3',
        'os.type': 'darwin',
        'host.arch': 'arm64',
        'deployment.environment.name': 'development',
        'host.name': 'Sebastians-Mac',
        'user.email': 'person@example.test',
      },
      events: [
        {
          name: 'harness.agent.tool_used',
          timeMs: 1_000,
          attributes: {
            'harness.tool.category': 'read',
            input: '/Users/person/private/repository/secret.ts',
            output: 'secret source',
          },
        },
        {
          name: 'exception',
          timeMs: 1_001,
          attributes: {
            'exception.message': 'token=secret',
            'exception.stacktrace': '/Users/person/private/repository/file.ts',
          },
        },
      ],
    });

    expect(safe).not.toBeNull();
    expect(safe?.attributes).toEqual({
      'gen_ai.operation.name': 'invoke_agent',
      'gen_ai.provider.name': 'codex',
      'gen_ai.request.model': 'gpt-6.1-sol',
      'gen_ai.usage.input_tokens': 1_000,
      'harness.turn.outcome': 'completed',
      'harness.count.tool_uses': 2,
    });
    expect(safe?.resource).toEqual({
      'service.name': 'harness',
      'service.version': '1.2.3',
      'os.type': 'darwin',
      'host.arch': 'arm64',
      'deployment.environment.name': 'development',
    });
    expect(safe?.events).toEqual([
      {
        name: 'harness.agent.tool_used',
        timeMs: 1_000,
        attributes: { 'harness.tool.category': 'read' },
      },
    ]);
    expect(safe?.localEntity).toEqual({ type: 'turn', id: 'local-turn-id' });

    const serializedExportable = JSON.stringify({
      attributes: safe?.attributes,
      resource: safe?.resource,
      events: safe?.events,
    });
    for (const secret of [
      'private prompt',
      'curl',
      '/Users/person',
      'account-secret',
      'provider-session-secret',
      'raw provider error',
      'token=secret',
      'local-turn-id',
    ]) {
      expect(serializedExportable).not.toContain(secret);
    }
  });

  it('rejects unknown span names instead of accepting arbitrary attribute bags', () => {
    expect(
      sanitizeSpan({
        name: 'third.party.dynamic.span',
        attributes: { prompt: 'secret' },
        resource: { 'service.name': 'harness' },
        events: [],
      }),
    ).toBeNull();
  });

  it('normalizes invalid enums, non-finite numbers, controls, and oversized strings', () => {
    const safe = sanitizeSpan({
      name: 'harness.worker.invoke',
      attributes: {
        'gen_ai.provider.name': `kimi\n${'x'.repeat(2_000)}`,
        'harness.worker.operation': 'delete_everything',
        'harness.worker.outcome': 'completed',
        'harness.worker.latency_ms': Number.POSITIVE_INFINITY,
        'harness.worker.input_bytes': -1,
      },
      resource: {
        'service.name': 'harness',
        'service.version': '1.2.3',
        'os.type': 'darwin',
        'host.arch': 'arm64',
        'deployment.environment.name': 'development',
      },
      events: [],
    });

    expect(safe).not.toBeNull();
    expect(safe?.attributes['harness.worker.operation']).toBeUndefined();
    expect(safe?.attributes['harness.worker.latency_ms']).toBeUndefined();
    expect(safe?.attributes['harness.worker.input_bytes']).toBeUndefined();
    const provider = safe?.attributes['gen_ai.provider.name'];
    expect(typeof provider).toBe('string');
    expect(String(provider)).not.toMatch(/[\r\n\t]/);
    expect(String(provider).length).toBeLessThanOrEqual(128);
  });
});
