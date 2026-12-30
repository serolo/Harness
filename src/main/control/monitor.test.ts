import { describe, expect, it } from 'vitest';
import { Monitor } from './monitor';

const running = { turnId: 'turn', workspaceId: 'ws', status: 'running' };
const completed = {
  ...running,
  status: 'completed',
  usage: { inputTokens: 30, outputTokens: 6, costMicros: 901 },
};

describe('Desktop observation', () => {
  it('delivers a changed snapshot once to new and returning readers', async () => {
    const monitor = new Monitor();
    const page = (status: string, cursor?: string) =>
      monitor.page('desktop', 'workspace', 'ws', cursor, async () => ({
        workspaceId: 'ws',
        status,
      }));
    const first = await page('idle');
    const second = await page('working');
    expect(second.events).toMatchObject([
      { type: 'snapshot', status: 'working' },
    ]);
    expect((await page('working', first.cursor)).events).toEqual(second.events);
  });
  it('subscribes before reading, strips content and lets two readers independently reconnect', async () => {
    const monitor = new Monitor();
    const read = async () => ({ ...running, text: 'secret' });
    const page = (cursor?: string) =>
      monitor.page('desktop', 'session', 'turn', cursor, read);
    const first = page();
    const change = {
      ...running,
      type: 'activity',
      text: 'secret',
      usage: { inputTokens: 0, prompt: 'secret' },
    };
    monitor.publish('session', 'turn', change);
    const initial = await first;
    expect(initial.events).toMatchObject([
      {
        version: 1,
        instanceId: 'desktop',
        ...running,
        type: 'snapshot',
        sequence: 1,
      },
      { type: 'activity', sequence: 2, usage: { inputTokens: 0 } },
    ]);
    expect(JSON.stringify(initial)).not.toContain('secret');
    monitor.publish('session', 'other', change);
    monitor.publish('workspace', 'turn', change);
    monitor.publish('session', 'turn', change);
    const [a, b] = await Promise.all([
      page(initial.cursor),
      page(initial.cursor),
    ]);
    expect(a.events).toMatchObject([
      { type: 'activity', sequence: 3, cursor: a.cursor },
    ]);
    expect(b).toEqual(a);
    expect((await page(a.cursor)).events).toEqual([]);
  });

  it('resyncs a slow reader and invalidates its cursor on restart', async () => {
    const monitor = new Monitor();
    const read = async () => running;
    const slow = await monitor.page('host', 'session', 'turn', undefined, read);
    for (let i = 0; i < 150; i++)
      monitor.publish('session', 'turn', { type: 'activity' });
    const replay = await monitor.page(
      'host',
      'session',
      'turn',
      slow.cursor,
      read,
    );
    expect(replay.events).toMatchObject([
      { type: 'resync_required' },
      { type: 'snapshot', ...running, cursor: replay.cursor },
    ]);
    const restart = await new Monitor().page(
      'new',
      'session',
      'turn',
      replay.cursor,
      async () => ({ ...running, status: 'interrupted' }),
    );
    expect(restart).toMatchObject({
      done: true,
      events: [
        { type: 'resync_required' },
        { instanceId: 'new', type: 'terminal', status: 'interrupted' },
      ],
    });
    expect(restart.cursor).not.toEqual(replay.cursor);
  });

  it('recovers a lost exit with actual usage even if an earlier running read resolves late', async () => {
    const monitor = new Monitor();
    const start = await monitor.page(
      'host',
      'session',
      'turn',
      undefined,
      async () => running,
    );
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const late = monitor.page(
      'host',
      'session',
      'turn',
      start.cursor,
      async () => {
        await waiting;
        return running;
      },
    );
    const final = await monitor.page(
      'host',
      'session',
      'turn',
      start.cursor,
      async () => completed,
    );
    release();
    expect(final).toMatchObject({
      done: true,
      events: [{ type: 'terminal', ...completed }],
    });
    expect(await late).toEqual(final);
    expect(
      await monitor.page(
        'host',
        'session',
        'turn',
        final.cursor,
        async () => completed,
      ),
    ).toMatchObject({ done: true, events: [] });
  });
});
