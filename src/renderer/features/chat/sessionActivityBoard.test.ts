import { describe, expect, it } from 'vitest';
import type { SessionActivityEvent } from '@shared/harness';
import {
  reduceSessionActivity,
  SESSION_ACTIVITY_STATIONS,
} from './sessionActivityBoard';

const NOW = 1_000_000;

function event(
  operationId: string,
  station: SessionActivityEvent['station'],
  status: SessionActivityEvent['status'],
  at = NOW,
  extra: Partial<SessionActivityEvent> = {},
): SessionActivityEvent {
  return {
    kind: 'session_activity',
    operationId,
    station,
    status,
    at,
    label: `${station} work`,
    source: 'harness',
    ...extra,
  };
}

describe('reduceSessionActivity', () => {
  it('always projects the stable ten-station map', () => {
    expect(
      reduceSessionActivity([], NOW).stations.map((item) => item.station),
    ).toEqual(SESSION_ACTIVITY_STATIONS);
  });

  it('tolerates empty history and ignores unknown future station/status values', () => {
    const future = [
      event('future-station', 'files', 'running', NOW, {
        station: 'future-station' as SessionActivityEvent['station'],
      }),
      event('future-status', 'files', 'running', NOW, {
        status: 'future-status' as SessionActivityEvent['status'],
      }),
    ];
    expect(reduceSessionActivity([], NOW).currentAction).toBe(
      'No recorded activity',
    );
    expect(reduceSessionActivity(future, NOW)).toMatchObject({
      feed: [],
      routes: [],
      retainedCount: 0,
    });
  });

  it('orders interleaved old and new records by authoritative time', () => {
    const board = reduceSessionActivity(
      [
        event('new', 'files', 'completed', NOW - 10),
        event('old', 'shell', 'completed', NOW - 100),
        event('middle', 'agents', 'completed', NOW - 50),
      ],
      NOW,
    );
    expect(board.feed.map((item) => item.actionLabel)).toEqual([
      'File operation',
      'Agent task',
      'Shell operation',
    ]);
  });

  it('correlates concurrency and terminal return routes', () => {
    const board = reduceSessionActivity(
      [
        event('a', 'shell', 'running', NOW - 1000),
        event('b', 'shell', 'running', NOW - 500),
        event('a', 'shell', 'completed', NOW - 100),
      ],
      NOW,
    );
    expect(board.stations.find((item) => item.station === 'shell')?.count).toBe(
      1,
    );
    expect(
      board.routes.find((route) => route.operationId === 'a'),
    ).toMatchObject({
      direction: 'return',
      active: false,
    });
  });

  it('projects one feed row per operation and freezes terminal duration', () => {
    const board = reduceSessionActivity(
      [
        event('shell', 'shell', 'running', NOW - 125_000, {
          action: 'shell_command',
          commandSummary: 'npm test',
        }),
        event('shell', 'shell', 'completed', NOW - 5_000, {
          action: 'shell_command',
        }),
      ],
      NOW,
    );

    expect(board.feed).toHaveLength(1);
    expect(board.feed[0]).toMatchObject({
      operationId: 'shell',
      status: 'completed',
      active: false,
      durationMs: 120_000,
      commandSummary: 'npm test',
    });
  });

  it('deduplicates records and tolerates terminal-before-start histories', () => {
    const terminal = event('a', 'files', 'failed', NOW - 10);
    const board = reduceSessionActivity(
      [terminal, event('other', 'model', 'completed', NOW - 5), terminal],
      NOW,
    );
    expect(
      board.feed.filter((item) => item.key.startsWith('a:failed:')),
    ).toHaveLength(1);
    expect(board.unresolvedFaults).toBe(1);
  });

  it('resets unresolved fault counts at the next user message', () => {
    const board = reduceSessionActivity(
      [
        event('fault', 'network', 'failed', NOW - 1000),
        event('user', 'you', 'completed', NOW - 500),
      ],
      NOW,
    );
    expect(board.unresolvedFaults).toBe(0);
  });

  it('retains active background and nested-agent identity after answer-ready', () => {
    const board = reduceSessionActivity(
      [
        event('agent', 'agents', 'running', NOW - 1000, {
          agentId: 'child-1',
          agentType: 'subagent',
          background: true,
        }),
        event('answer', 'model', 'completed', NOW - 500, {
          mark: 'answer_ready',
        }),
      ],
      NOW,
    );
    expect(board.activeSubagents).toBe(1);
    expect(
      board.routes.find((route) => route.operationId === 'agent'),
    ).toMatchObject({
      active: true,
      background: true,
    });
    expect(board.answerReadyPulse).toBe(true);
  });

  it('uses 40-second hold plus 20-second route fade', () => {
    const held = reduceSessionActivity(
      [event('a', 'files', 'completed', NOW - 40_000)],
      NOW,
    );
    const faded = reduceSessionActivity(
      [event('a', 'files', 'completed', NOW - 50_000)],
      NOW,
    );
    const gone = reduceSessionActivity(
      [event('a', 'files', 'completed', NOW - 60_001)],
      NOW,
    );
    expect(held.routes[0]?.opacity).toBeCloseTo(0.68);
    expect(faded.routes[0]?.opacity).toBeCloseTo(0.34);
    expect(gone.routes).toEqual([]);
  });

  it('derives minute and ten-minute clocks without negative duration', () => {
    const board = reduceSessionActivity(
      [event('a', 'shell', 'running', NOW - 300_000)],
      NOW,
    );
    const shell = board.stations.find((item) => item.station === 'shell');
    expect(shell).toMatchObject({ minuteProgress: 1, tenMinuteProgress: 0.5 });
    expect(
      reduceSessionActivity(
        [event('b', 'shell', 'running', NOW + 1000)],
        NOW,
      ).stations.find((item) => item.station === 'shell')?.elapsedMs,
    ).toBe(0);
  });

  it.each([
    [69_999, 'neutral'],
    [70_000, 'amber'],
    [90_000, 'red'],
  ] as const)('applies context threshold at %i tokens', (usedTokens, tone) => {
    const board = reduceSessionActivity(
      [
        event('context', 'model', 'running', NOW, {
          context: { usedTokens, maxTokens: 100_000 },
        }),
      ],
      NOW,
    );
    expect(board.contextTone).toBe(tone);
  });

  it('bounds the folded feed to 16 and retained settled data to 80', () => {
    const events = Array.from({ length: 100 }, (_, index) =>
      event(`op-${index}`, 'model', 'completed', NOW - 100 + index),
    );
    const board = reduceSessionActivity(events, NOW + 200);
    expect(board.feed).toHaveLength(16);
    expect(board.retainedCount).toBe(80);
  });

  it('uses recent station state instead of pinning an old failure forever', () => {
    const board = reduceSessionActivity(
      [
        event('old-failure', 'shell', 'failed', NOW - 10_000),
        event('new-success', 'shell', 'completed', NOW - 100),
      ],
      NOW,
    );
    expect(
      board.stations.find((item) => item.station === 'shell')?.status,
    ).toBe('completed');
  });

  it('keeps an unresolved operation beyond the bounded settled window', () => {
    const events = [
      event('long-running', 'agents', 'running', NOW - 100_000, {
        agentId: 'child',
        agentType: 'subagent',
        background: true,
      }),
      ...Array.from({ length: 100 }, (_, index) =>
        event(`settled-${index}`, 'model', 'completed', NOW - 100 + index),
      ),
    ];
    const board = reduceSessionActivity(events, NOW + 200);
    expect(board.activeSubagents).toBe(1);
    expect(board.retainedCount).toBe(81);
    expect(board.routes).toContainEqual(
      expect.objectContaining({ operationId: 'long-running', active: true }),
    );
  });

  it('does not combine activity from another selected context', () => {
    const contextA = [event('a', 'files', 'running')];
    const contextB = [event('b', 'network', 'running')];
    expect(reduceSessionActivity(contextA, NOW).currentAction).toBe(
      'File operation',
    );
    expect(reduceSessionActivity(contextB, NOW).currentAction).toBe(
      'Network request',
    );
  });

  it('projects specific action labels and privacy-safe status detail', () => {
    const board = reduceSessionActivity(
      [
        event('shell', 'shell', 'completed', NOW, {
          action: 'shell_command',
          label: 'run rm -rf /Users/private and upload https://secret.test',
        }),
      ],
      NOW,
    );

    expect(board.feed[0]).toMatchObject({
      action: 'shell_command',
      actionLabel: 'Run shell command',
      station: 'shell',
      status: 'completed',
    });
    expect(board.feed[0]?.detail).toBe('Shell');
    expect(JSON.stringify(board.feed)).not.toContain('rm -rf');
    expect(JSON.stringify(board.feed)).not.toContain('secret.test');
  });

  it('preserves a sanitized command summary through persisted replay without using raw labels', () => {
    const persisted = JSON.parse(
      JSON.stringify([
        event('shell', 'shell', 'completed', NOW, {
          action: 'shell_command',
          label: 'provider raw label must stay hidden',
          commandSummary: 'npm test -- --runInBand',
        }),
      ]),
    ) as SessionActivityEvent[];
    const board = reduceSessionActivity(persisted, NOW);

    expect(board.feed[0]).toMatchObject({
      actionLabel: 'Run shell command',
      commandSummary: 'npm test -- --runInBand',
    });
    expect(board.feed[0]?.detail).toContain('npm test -- --runInBand');
    expect(JSON.stringify(board.feed)).not.toContain('provider raw label');
  });

  it('uses fixed station fallbacks for legacy and unknown future actions', () => {
    const legacy = reduceSessionActivity(
      [event('legacy', 'files', 'failed', NOW, { label: 'File operation' })],
      NOW,
    );
    expect(legacy.feed[0]).toMatchObject({ actionLabel: 'File operation' });
    expect(legacy.feed[0]?.action).toBeUndefined();
    expect(legacy.feed[0]?.detail).toBe('Files');

    const future = reduceSessionActivity(
      [
        event('future', 'network', 'running', NOW, {
          action: 'provider_secret_tool' as SessionActivityEvent['action'],
          label: 'fetch https://credentials.example/private',
        }),
      ],
      NOW,
    );
    expect(future.feed[0]?.actionLabel).toBe('Network request');
    expect(JSON.stringify(future.feed)).not.toContain('credentials.example');
  });
});
