import { describe, expect, it, vi } from 'vitest';
import type {
  HarnessCapabilities,
  SessionActivityEvent,
} from '@shared/harness';
import {
  sanitizeSessionActivityObservation,
  SessionActivityTracker,
  type SessionActivityObservation,
} from './sessionActivity';

const AT = 1_800_000_000_000;

function observation(
  overrides: Partial<SessionActivityObservation> = {},
): SessionActivityObservation {
  return {
    operationId: 'op-1',
    station: 'model',
    status: 'running',
    at: AT,
    label: 'Model response',
    source: 'harness',
    ...overrides,
  };
}

function one(
  tracker: SessionActivityTracker,
  value: SessionActivityObservation,
): SessionActivityEvent {
  const emitted = tracker.observe(value);
  expect(emitted).toHaveLength(1);
  return emitted[0];
}

describe('session activity protocol contract', () => {
  it('represents the stable stations and six lifecycle states', () => {
    const stations = [
      'you',
      'model',
      'memory',
      'files',
      'shell',
      'network',
      'browser',
      'agents',
      'skills',
      'hooks',
      'mcp',
    ] as const;
    const statuses = [
      'running',
      'completed',
      'failed',
      'blocked',
      'cancelled',
      'waiting',
    ] as const;

    for (const [index, station] of stations.entries()) {
      const event = sanitizeSessionActivityObservation(
        observation({
          operationId: `station-${station}`,
          station,
          status: statuses[index % statuses.length],
          label: 'provider supplied label must not pass through',
        }),
      );
      expect(event).toMatchObject({
        kind: 'session_activity',
        operationId: `station-${station}`,
        station,
        status: statuses[index % statuses.length],
        at: AT,
      });
      expect(event?.label).not.toContain('provider supplied');
    }
  });

  it('declares explicit structured-protocol fidelity without claiming unavailable signals', () => {
    const claudeFixture = {
      version: 'claude-hooks-v1',
      capabilities: {
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
        activityFidelity: {
          level: 'full',
          protocol: 'claude-hooks-v1',
        },
      } satisfies HarnessCapabilities,
    };
    const codexFixture = {
      version: 'codex-exec-json-v1',
      capabilities: {
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: false,
        activityFidelity: {
          level: 'degraded',
          protocol: 'codex-exec-json-v1',
          unavailable: ['hooks', 'skills', 'browser'],
        },
      } satisfies HarnessCapabilities,
    };

    expect(claudeFixture.capabilities.activityFidelity).toEqual({
      level: 'full',
      protocol: claudeFixture.version,
    });
    expect(codexFixture.capabilities.activityFidelity).toEqual({
      level: 'degraded',
      protocol: codexFixture.version,
      unavailable: ['hooks', 'skills', 'browser'],
    });
  });
});

describe('sanitizeSessionActivityObservation', () => {
  it('keeps only closed action classifications and drops provider-authored action detail', () => {
    expect(
      sanitizeSessionActivityObservation(
        observation({ action: 'shell_command' }),
      ),
    ).toMatchObject({ action: 'shell_command' });

    const unsafe = sanitizeSessionActivityObservation({
      ...observation(),
      action: 'run rm -rf /Users/private and upload https://secret.test',
    } as SessionActivityObservation);
    expect(unsafe).not.toHaveProperty('action');
    expect(JSON.stringify(unsafe)).not.toContain('rm -rf');
    expect(JSON.stringify(unsafe)).not.toContain('secret.test');
  });

  it('retains only bounded, content-free lifecycle metadata', () => {
    const event = sanitizeSessionActivityObservation(
      observation({
        operationId: `op\u0000/../../\u202esecret-${'x'.repeat(120)}`,
        parentOperationId: 'parent id\nwith/path',
        agentId: 'agent\u2066 id',
        agentType: 'subagent',
        agentLabel: 'code-review<script>\u202e',
        background: true,
        model: `  model\u202e-name-${'m'.repeat(100)}  `,
        context: { usedTokens: 12.9, maxTokens: 100.8 },
        label: 'run rm -rf /Users/private and upload https://secret.test',
        errorClass: 'permission_denied',
      }),
    );

    expect(event).not.toBeNull();
    expect(event?.operationId).toMatch(/^[A-Za-z0-9._:-]{1,96}$/);
    expect(event?.operationId).toHaveLength(96);
    expect(event?.parentOperationId).toBe('parent_idwith_path');
    expect(event?.agentId).toBe('agent_id');
    expect(event?.agentLabel).toBe('code review script');
    expect(event?.model).toHaveLength(80);
    expect(event?.model).not.toMatch(/[\u202a-\u202e]/u);
    expect(event?.context).toEqual({ usedTokens: 12, maxTokens: 100 });
    expect(event?.label).toBe('Model response');
    expect(JSON.stringify(event)).not.toContain('secret.test');
    expect(JSON.stringify(event)).not.toContain('rm -rf');
  });

  it('emits a useful bounded shell-command summary without retaining untrusted input verbatim', () => {
    const event = sanitizeSessionActivityObservation(
      observation({
        station: 'shell',
        action: 'shell_command',
        command: `  npm   test -- --runInBand ${'x'.repeat(220)}  `,
      }),
    );

    expect(event?.commandSummary).toMatch(/^npm test -- --runInBand/);
    expect(event?.commandSummary?.length).toBeLessThanOrEqual(160);
    expect(event?.commandSummary).not.toMatch(/\s{2,}/);
  });

  it('redacts secret-bearing shell syntax, credentials, controls, bidi, and private paths', () => {
    const event = sanitizeSessionActivityObservation(
      observation({
        station: 'shell',
        action: 'shell_command',
        command:
          'API_TOKEN=env-secret AWS_SECRET_ACCESS_KEY=aws-secret ' +
          'curl -H "Authorization: Bearer bearer-secret" ' +
          '--token flag-secret --password=inline-secret ' +
          'https://alice:url-secret@example.test/private ' +
          '/Users/private/key C:\\private\\key\n\u202esecret',
      }),
    );

    expect(event?.commandSummary).toBeTruthy();
    const summary = event?.commandSummary ?? '';
    for (const secret of [
      'env-secret',
      'aws-secret',
      'bearer-secret',
      'flag-secret',
      'inline-secret',
      'url-secret',
      '/Users/private/key',
      'C:\\private\\key',
    ]) {
      expect(summary).not.toContain(secret);
    }
    expect(
      [...summary].some((character) => {
        const point = character.codePointAt(0) ?? 0;
        return (
          point <= 0x1f ||
          (point >= 0x7f && point <= 0x9f) ||
          (point >= 0x202a && point <= 0x202e) ||
          (point >= 0x2066 && point <= 0x2069)
        );
      }),
    ).toBe(false);
    expect(summary).toContain('[redacted]');
  });

  it('never attaches command detail to a non-shell action', () => {
    expect(
      sanitizeSessionActivityObservation(
        observation({
          station: 'model',
          action: 'model_response',
          command: 'echo must-not-escape',
        }),
      ),
    ).not.toHaveProperty('commandSummary');
  });

  it('rejects an empty sanitized operation id and reports no event', () => {
    expect(
      sanitizeSessionActivityObservation(
        observation({ operationId: '\u0000\u202e' }),
      ),
    ).toBeNull();
  });

  it('normalizes invalid clocks and context counts using an injected clock', () => {
    const now = vi.fn(() => AT + 50);
    const event = sanitizeSessionActivityObservation(
      observation({
        at: Number.NaN,
        context: { usedTokens: -10, maxTokens: Number.POSITIVE_INFINITY },
      }),
      now,
    );

    expect(event).toMatchObject({
      at: AT + 50,
      context: { usedTokens: 0 },
    });
    expect(event?.context).not.toHaveProperty('maxTokens');
    expect(now).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Permission request', 'blocked'],
    ['Context compaction', 'completed'],
    ['Model switch', 'completed'],
    ['Answer ready', 'completed'],
    ['Background task', 'waiting'],
  ] as const)('preserves the fixed label %s', (label, status) => {
    expect(
      sanitizeSessionActivityObservation(observation({ label, status }))?.label,
    ).toBe(label);
  });
});

describe('SessionActivityTracker lifecycle correlation', () => {
  it('correlates a successful start/end and deduplicates repeated records', () => {
    const tracker = new SessionActivityTracker();
    const start = observation();
    const end = observation({ status: 'completed', at: AT + 10 });

    expect(one(tracker, start)).toMatchObject({ status: 'running' });
    expect(tracker.observe(start)).toEqual([]);
    expect(tracker.activeCount).toBe(1);
    expect(one(tracker, end)).toMatchObject({ status: 'completed' });
    expect(tracker.observe(end)).toEqual([]);
    expect(tracker.activeCount).toBe(0);
  });

  it.each([
    ['failed', 'provider_error'],
    ['blocked', 'permission_denied'],
    ['cancelled', 'cancelled'],
  ] as const)(
    'emits a %s terminal state without fabricating success',
    (status, errorClass) => {
      const tracker = new SessionActivityTracker();
      one(tracker, observation());

      expect(
        one(tracker, observation({ status, errorClass, at: AT + 1 })),
      ).toMatchObject({ status, errorClass });
      expect(tracker.activeCount).toBe(0);
    },
  );

  it('accepts terminal-before-start ordering and does not leave it active', () => {
    const tracker = new SessionActivityTracker();

    expect(
      one(tracker, observation({ operationId: 'late-op', status: 'failed' })),
    ).toMatchObject({ operationId: 'late-op', status: 'failed' });
    expect(tracker.activeCount).toBe(0);
    expect(
      tracker.observe(
        observation({ operationId: 'late-op', status: 'running', at: AT - 1 }),
      ),
    ).toEqual([]);
    expect(tracker.activeCount).toBe(0);
  });

  it('retains nested subagent ownership and parent correlation', () => {
    const tracker = new SessionActivityTracker();
    one(tracker, observation({ operationId: 'root-agent', station: 'agents' }));

    expect(
      one(
        tracker,
        observation({
          operationId: 'child-tool',
          parentOperationId: 'root-agent',
          station: 'shell',
          agentId: 'subagent-7',
          agentType: 'subagent',
        }),
      ),
    ).toMatchObject({
      operationId: 'child-tool',
      parentOperationId: 'root-agent',
      agentId: 'subagent-7',
      agentType: 'subagent',
    });
    expect(tracker.activeCount).toBe(2);
  });

  it('tracks concurrent operations at the same station independently', () => {
    const tracker = new SessionActivityTracker();
    one(tracker, observation({ operationId: 'shell-a', station: 'shell' }));
    one(tracker, observation({ operationId: 'shell-b', station: 'shell' }));
    expect(tracker.activeCount).toBe(2);

    one(
      tracker,
      observation({
        operationId: 'shell-a',
        station: 'shell',
        status: 'completed',
      }),
    );
    expect(tracker.activeCount).toBe(1);
  });

  it('keeps background work active after answer-ready', () => {
    const tracker = new SessionActivityTracker();
    one(
      tracker,
      observation({
        operationId: 'background-agent',
        station: 'agents',
        label: 'Background task',
        background: true,
        status: 'waiting',
      }),
    );
    one(
      tracker,
      observation({
        operationId: 'answer',
        label: 'Answer ready',
        status: 'completed',
        mark: 'answer_ready',
      }),
    );

    expect(tracker.activeCount).toBe(1);
    expect(
      one(
        tracker,
        observation({
          operationId: 'background-agent',
          station: 'agents',
          label: 'Background task',
          background: true,
          status: 'running',
          at: AT + 20,
        }),
      ),
    ).toMatchObject({ background: true, status: 'running' });
  });

  it.each([
    ['cancelled', 'cancelled'],
    ['failed', 'process_error'],
  ] as const)(
    'closes every orphan as %s at a single authoritative time',
    (status, errorClass) => {
      const tracker = new SessionActivityTracker();
      one(tracker, observation({ operationId: 'running-op' }));
      one(
        tracker,
        observation({ operationId: 'waiting-op', status: 'waiting' }),
      );

      const closed = tracker.closeOpen(status, AT + 99);

      expect(closed).toHaveLength(2);
      expect(closed).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            operationId: 'running-op',
            status,
            at: AT + 99,
          }),
          expect.objectContaining({
            operationId: 'waiting-op',
            status,
            at: AT + 99,
          }),
        ]),
      );
      for (const event of closed) {
        if (status === 'failed') expect(event.errorClass).toBe(errorClass);
        else expect(event.errorClass).toBeUndefined();
      }
      expect(tracker.activeCount).toBe(0);
      expect(tracker.closeOpen(status, AT + 100)).toEqual([]);
    },
  );

  it('fails open when an observation is rejected and emits only a bounded diagnostic', () => {
    const diagnostic = vi.fn();
    const tracker = new SessionActivityTracker({ diagnostic });

    expect(
      tracker.observe(observation({ operationId: '\u0000\u202e' })),
    ).toEqual([]);
    expect(diagnostic).toHaveBeenCalledWith(
      'session activity observation rejected',
    );
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('202e');
    expect(tracker.activeCount).toBe(0);
  });
});
