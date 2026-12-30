import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { TurnsRepo } from '../db/repos/turns';
import { EventsRepo } from '../db/repos/events';
import { removeTestDirectory } from '../test-utils';
import { DevShellChat } from './devShellChat';
import { seedChatProfile } from './devShellChatSeed';
import type { DevShellWorkspaceSession } from './devShellWorkspace';

const id = 'dev-workspace';
const empty = 'dev-empty';
const list = 'chat:contexts:list';
const history = 'chat:history';
const selected = { workspaceId: id };
const emptyRequest = { workspaceId: empty };

describe('offline chat stream storage', () => {
  let temporary: string;
  let file: string;
  let db: AppDatabase;
  let serial: Promise<void>;
  const verify = vi.fn(async () => {});
  const emit = vi.fn();
  const guarded: Pick<DevShellWorkspaceSession, 'withFixtureWorkspace'> = {
    withFixtureWorkspace<T>(
      workspaceId: string,
      action: (path: string, verify: () => Promise<void>) => Promise<T>,
    ) {
      const result = serial.then(() => action(workspaceId, verify));
      serial = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  function workspace() {
    return new WorkspacesRepo(db).getById(id);
  }
  beforeEach(async () => {
    temporary = mkdtempSync(join(tmpdir(), 'dev-chat-session-'));
    const root = realpathSync(temporary);
    const create = (name: string) => {
      const path = join(root, name);
      mkdirSync(path);
      return path;
    };
    const profile = create('profile');
    await seedChatProfile(
      profile,
      create('repository'),
      create('development'),
      create('empty'),
    );
    file = join(profile, 'app.db');
    db = openDbAtPath(file);
    serial = Promise.resolve();
    emit.mockClear();
    verify.mockClear();
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await db.destroy();
    removeTestDirectory(temporary);
  });
  const streamId = (n: number) =>
    '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  async function setup(holdStop = false) {
    const chat = await DevShellChat.open(db, guarded, emit, {
      stream: true,
      ...(holdStop ? { holdStop: true as const } : {}),
    });
    const load = async (request = selected) => {
      const tabs = (await chat.invoke(
        list,
        request,
        'main',
      )) as ChatContextRecord[];
      const { turns } = (await chat.invoke(
        history,
        request,
        'main',
      )) as ChatHistory;
      return { tabs, turns };
    };
    const { tabs } = await load();
    const extra = await load(emptyRequest);
    const all = [...tabs, ...extra.tabs];
    const selector = (i: number) => ({
      workspaceId: all[i].workspaceId,
      contextId: all[i].id,
    });
    const request = (i: number) => ({
      ...selector(i),
      prompt: 'Test ' + i,
      attachments: [],
      sessionId: null,
    });
    const start = (i: number, n = i, p: unknown = request(i)) => {
      const frames: TurnStreamChunk[] = [];
      const controller = new AbortController();
      const done = chat.stream!.start(
        'main',
        streamId(n),
        p,
        controller.signal,
        (v) => frames.push(v),
      );
      const stop = (force = false) =>
        chat.stream!.interrupt(
          'main',
          { ...selector(i), streamId: streamId(n) },
          force,
        );
      return { frames, done, stop, controller };
    };
    emit.mockClear();
    vi.useFakeTimers();
    return { chat, start, load, request };
  }
  it('persists ordered deltas before publication, scopes stop to one live sibling and restores exact rows', async () => {
    const { start, load } = await setup();
    const a = start(0);
    const b = start(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(a.frames).toEqual([
      {
        kind: 'started',
        turnId: expect.any(String),
        sessionId: '',
        mode: 'default',
      },
      { kind: 'event', event: { kind: 'text', delta: 'Research ' } },
    ]);
    const busy = await load();
    expect(
      busy.turns.slice(3).map((t) => [t.idx, t.status, t.events.length]),
    ).toEqual([
      [3, 'streaming', 2],
      [4, 'streaming', 2],
    ]);
    a.stop();
    a.stop();
    await vi.advanceTimersByTimeAsync(200);
    await a.done;
    expect(a.frames.slice(2)).toEqual([
      { kind: 'event', event: { kind: 'turn_end' } },
    ]);
    expect((await workspace())?.status).toBe('working');
    await vi.advanceTimersByTimeAsync(10000);
    await b.done;
    expect(b.frames.slice(1)).toEqual([
      ...['Delivery ', 'offline ', 'reply ', 'ready.'].map((delta) => ({
        kind: 'event',
        event: { kind: 'text', delta },
      })),
      { kind: 'event', event: { kind: 'turn_end' } },
    ]);
    expect((await workspace())?.status).toBe('needs_attention');
    const { turns } = await load();
    expect(emit.mock.calls.map(([, e]) => e.status)).toEqual([
      'working',
      'needs_attention',
      'idle',
    ]);
    expect(
      turns
        .slice(3)
        .map((t) => [t.status, t.sessionId, t.events.map((e) => e.kind)]),
    ).toEqual([
      ['interrupted', null, ['user_message', 'text']],
      ['completed', null, ['user_message', 'text', 'text', 'text', 'text']],
    ]);
    await db.destroy();
    db = openDbAtPath(file);
    const restored = await setup();
    expect((await restored.load()).turns).toEqual(turns);
  });
  it('reserves before async checkout, rejects duplicate and third send, and ignores stale Force on the next owner', async () => {
    const { start, load } = await setup();
    const a = start(0);
    const b = start(1);
    await expect(
      Promise.resolve().then(() => start(0, 2).done),
    ).rejects.toThrow();
    await expect(
      Promise.resolve().then(() => start(2, 3).done),
    ).rejects.toThrow();
    a.stop(true);
    await vi.advanceTimersByTimeAsync(1000);
    await a.done;
    const next = start(0, 4);
    a.stop(true);
    await vi.advanceTimersByTimeAsync(10000);
    await Promise.all([b.done, next.done]);
    expect((await load()).turns.slice(3).map((t) => t.status)).toEqual([
      'interrupted',
      'completed',
      'completed',
    ]);
  });
  it('can escalate one held graceful stop without losing the durable prefix', async () => {
    const { start, load } = await setup(true);
    const job = start(2);
    await vi.advanceTimersByTimeAsync(500);
    job.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(job.frames).toHaveLength(2);
    job.stop(true);
    await vi.advanceTimersByTimeAsync(50);
    await job.done;
    expect((await load(emptyRequest)).turns[0].status).toBe('interrupted');
    expect(job.frames).toHaveLength(3);
  });
  it('rejects cross-workspace, malformed, credential-bearing or oversized requests before mutation', async () => {
    const { start, request, load } = await setup();
    for (const change of [
      { workspaceId: empty },
      { contextId: null },
      { sessionId: 'resume' },
      { sessionId: undefined },
      { attachments: [{}] },
      { harness: 'codex' },
      { forkSession: true },
      { mode: 'default' },
      { prompt: '\u0000' },
      { prompt: '\ud800' },
      { prompt: '🙂'.repeat(257) },
      { prompt: ' \n' },
    ])
      await expect(
        Promise.resolve().then(
          () => start(0, 0, { ...request(0), ...change }).done,
        ),
      ).rejects.toThrow();
    expect((await load()).turns).toHaveLength(3);
    expect(emit).not.toHaveBeenCalled();
  });
  it('rolls back the entire initial turn when prompt persistence fails', async () => {
    const { start, load } = await setup();
    vi.spyOn(EventsRepo.prototype, 'append').mockRejectedValueOnce(
      new Error('injected'),
    );
    const job = start(0);
    await expect(job.done).rejects.toThrow();
    expect(job.frames).toEqual([]);
    expect((await load()).turns).toHaveLength(3);
    expect(emit).not.toHaveBeenCalled();
    expect((await workspace())?.status).toBe('idle');
  });
  it('rejects foreign metadata even when it is on a different tab', async () => {
    const { start } = await setup();
    await sql`UPDATE turns SET cache_write_input_tokens=1 WHERE idx=1`.execute(
      db,
    );
    await expect(Promise.resolve().then(() => start(0).done)).rejects.toThrow();
    expect(await new TurnsRepo(db).listByWorkspace(id)).toHaveLength(3);
  });
  it('cannot exhaust storage mid-reply and never partially inserts an over-limit send', async () => {
    const { start, load } = await setup();
    let admitted = 0;
    for (let n = 0; n < 33; n++) {
      const done = Promise.resolve()
        .then(() => start(0, n).done)
        .then(
          () => true,
          () => false,
        );
      await vi.advanceTimersByTimeAsync(10000);
      if (!(await done)) break;
      admitted++;
    }
    expect(admitted).toBeGreaterThan(0);
    expect(admitted * 5 + 7).toBeLessThanOrEqual(128);
    const rows = (await load()).turns;
    expect(rows.length).toBe(3 + admitted);
    expect(
      rows
        .slice(3)
        .every((t) => t.status === 'completed' && t.events.length === 5),
    ).toBe(true);
  });
});
