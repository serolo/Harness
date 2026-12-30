import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { RESUME_PROMPT as prompt } from '@shared/sessionRecovery';
import { DevShellChatStream } from './devShellChatStream';
import { ordinarySnapshot } from './devShellChatStreamStore';
import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';

const workspaceId = 'dev-workspace';
const reply = ['Development ', 'offline ', 'reply ', 'ready.'];
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const message = '  A 🐙\n  test   ';

describe('ordinary conversation history clearing', () => {
  let temp: string;
  let file: string;
  let db: AppDatabase;
  const emit = vi.fn();
  const verify = vi.fn(async () => {});
  let tail: Promise<void>;
  const guard = {
    withFixtureWorkspace<T>(
      id: string,
      action: (path: string, verify: () => Promise<void>) => Promise<T>,
    ) {
      expect(id).toBe(workspaceId);
      const result = tail.then(() => action(join(temp, 'development'), verify));
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };

  beforeEach(async () => {
    temp = mkdtempSync(join(tmpdir(), 'ordinary-chat-'));
    file = join(temp, 'app.db');
    db = openDbAtPath(file);
    tail = Promise.resolve();
    emit.mockClear();
    verify.mockReset().mockResolvedValue(undefined);
    await sql`INSERT INTO projects (id,name,origin_url,default_branch,repo_path,created_at,directory_name)
      VALUES ('dev-project','Tauri Development','https://invalid.example/dev-shell.git','main',${join(temp, 'repository')},100,'tauri-development')`.execute(
      db,
    );
    await sql`INSERT INTO workspaces (id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,created_at,is_pinned)
      VALUES ('dev-workspace','dev-project','Development','feature/tauri-dev-shell','main',${join(temp, 'development')},'idle','branch','feature/tauri-dev-shell','codex',200,1)`.execute(
      db,
    );
    vi.useFakeTimers();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await db.destroy();
    removeTestDirectory(temp);
  });

  const open = (generation = 1) =>
    openOrdinaryChat(db, guard, emit, generation);
  const rows = async () => ({
    tabs: await db.selectFrom('chat_contexts').selectAll().execute(),
    turns: await db.selectFrom('turns').selectAll().orderBy('idx').execute(),
    events: await db
      .selectFrom('events')
      .selectAll()
      .orderBy('ts')
      .orderBy('id')
      .execute(),
    status: (
      await db
        .selectFrom('workspaces')
        .select('status')
        .where('id', '=', workspaceId)
        .executeTakeFirstOrThrow()
    ).status,
  });
  async function setup(observeResume?: (input: { prompt: string }) => void) {
    const chat = observeResume
      ? new DevShellChatStream(
          db,
          guard,
          emit,
          { stream: true, ordinary: true, observeResume },
          await ordinarySnapshot(db),
        )
      : await open();
    const load = async (owner = 'main:1') => {
      const tabs = (await chat.read(
        workspaceId,
        true,
        owner,
      )) as ChatContextRecord[];
      const history = (await chat.read(
        workspaceId,
        false,
        owner,
      )) as ChatHistory;
      return { tabs, turns: history.turns };
    };
    const { tabs } = await load();
    const selector = { workspaceId, contextId: tabs[0].id };
    const request = {
      ...selector,
      prompt: message,
      sessionId: null,
      attachments: [],
    };
    const start = (
      n: number,
      change: Partial<typeof request> = {},
      source?: string,
    ) => {
      const frames: TurnStreamChunk[] = [];
      const controller = new AbortController();
      const done = chat.start(
        'main',
        streamId(n),
        { ...request, ...change },
        controller.signal,
        (value) => frames.push(value),
        source,
      );
      const stop = (force = false) =>
        chat.interrupt(
          'main',
          {
            ...selector,
            contextId: change.contextId ?? selector.contextId,
            streamId: streamId(n),
          },
          force,
        );
      return { frames, done, stop, controller };
    };
    return { chat, start, load, request };
  }

  it('admits one bound context clear against a viewed read', async () => {
    const { chat, start, load, request } = await setup();
    await Promise.all([start(1).done, vi.advanceTimersByTimeAsync(10000)]);
    await load();
    await chat.clear('chat:clearContext', {
      workspaceId,
      contextId: request.contextId,
    });
    expect((await load()).turns).toEqual([]);
    expect((await rows()).turns[0].reverted_at).toBeGreaterThan(0);
  });
  it('opens a legitimately reverted history after restart and keeps it hidden', async () => {
    const { start } = await setup();
    await Promise.all([start(1).done, vi.advanceTimersByTimeAsync(10000)]);
    await sql`UPDATE turns SET reverted_at=12345`.execute(db);
    const next = await open(2);
    await next.read(workspaceId, true, 'main:2');
    expect(await next.read(workspaceId, false, 'main:2')).toEqual({
      turns: [],
    });
  });
  const context = 'chat:clearContext';
  const all = 'chat:clear';
  const create = 'chat:contexts:create';
  const close = 'chat:contexts:close';
  const workspace = { workspaceId };
  const selector = (contextId: string) => ({ workspaceId, contextId });
  type Job = ReturnType<Awaited<ReturnType<typeof setup>>['start']>;
  async function interrupt(job: Job, force = false) {
    await vi.advanceTimersByTimeAsync(500);
    job.stop(force);
    await Promise.all([job.done, vi.advanceTimersByTimeAsync(300)]);
  }
  async function complete(job: Job) {
    await Promise.all([job.done, vi.advanceTimersByTimeAsync(10000)]);
  }
  it('invalidates only the cleared interruption and excludes both retained and sibling content from later recovery', async () => {
    const observer = vi.fn();
    const {
      chat,
      start,
      request: { contextId: a },
      load,
    } = await setup(observer);
    await chat.edit(create, workspace);
    const b = (await load()).tabs[1].id;
    await interrupt(start(1, { prompt: 'hidden' }));
    await load();
    await interrupt(start(2, { contextId: b, prompt: 'sibling' }), true);
    const before = await load();
    await chat.clear(context, selector(a));
    expect(await load()).toEqual({
      tabs: before.tabs,
      turns: [before.turns[1]],
    });
    await expect(
      start(3, { prompt }, before.turns[0].id).done,
    ).rejects.toThrow();
    await load();
    await complete(start(4, { contextId: b, prompt }, before.turns[1].id));
    await load();
    await interrupt(start(5, { prompt: 'visible' }));
    const visible = await load();
    expect(visible.tabs).toEqual(before.tabs);
    expect(visible.turns.map((t) => t.idx)).toEqual([1, 2, 3]);
    await complete(start(6, { prompt }, visible.turns[2].id));
    const after = await load();
    expect(after.turns[3]).toMatchObject({
      idx: 4,
      contextId: a,
      status: 'completed',
      sessionId: null,
    });
    expect(after.turns[3].events.slice(1).map((e) => e.event)).toEqual(
      reply.map((delta) => ({ kind: 'text', delta })),
    );
    expect(observer).toHaveBeenCalledTimes(2);
    for (const [index, term] of ['sibling', 'visible'].entries()) {
      const input = observer.mock.calls[index][0];
      expect(input).toMatchObject({
        sessionId: null,
        recovered: true,
        prompt: expect.stringContaining(term),
      });
      expect(input.prompt).not.toContain('hidden');
      expect(input.prompt).not.toContain(index ? 'sibling' : 'visible');
    }
  });
  it('allows workspace clear for detached history alone without reviving hidden rows or reusing an index', async () => {
    const {
      chat,
      start,
      load,
      request: { contextId },
    } = await setup();
    await complete(start(1));
    await load();
    await chat.edit(close, { contextId });
    const { tabs } = await load();
    await expect(chat.clear(context, selector(contextId))).rejects.toThrow();
    await chat.read(workspaceId, true);
    expect(await chat.read(workspaceId, false)).toStrictEqual({
      turns: [],
      ordinaryDetached: true,
    });
    await chat.clear(all, workspace);
    await chat.read(workspaceId, true);
    expect(await chat.read(workspaceId, false)).toStrictEqual({ turns: [] });
    await expect(chat.clear(all, workspace)).rejects.toThrow();
    await load();
    await complete(start(2, { contextId: tabs[0].id }));
    expect((await load()).turns).toMatchObject([
      { idx: 1, contextId: tabs[0].id },
    ]);
  });
  it.each(['Untitled', 'Manual'])(
    'only names a %s tab on a new first visible send at the eight-tab boundary',
    async (label) => {
      const {
        chat,
        start,
        load,
        request: { contextId },
      } = await setup();
      await complete(start(1));
      await load();
      await chat.edit('chat:contexts:rename', { contextId, label });
      for (let i = 1; i < 8; i++) {
        await load();
        await chat.edit(create, { workspaceId, label });
      }
      const before = await load();
      expect(before.tabs).toHaveLength(8);
      await chat.clear(all, workspace);
      expect(await load()).toEqual({ tabs: before.tabs, turns: [] });
      await complete(start(2, { prompt: '  Next  test  ' }));
      const after = await load();
      expect(after.tabs[0].label).toBe(
        label === 'Untitled' ? 'Next test' : label,
      );
      expect(after.tabs.slice(1)).toEqual(before.tabs.slice(1));
      expect(after.turns).toMatchObject([{ idx: 1 }]);
    },
  );
  it('rejects malformed, overbroad, wrong owner, foreign and unviewed clears', async () => {
    const {
      chat,
      start,
      load,
      request: { contextId },
    } = await setup();
    await complete(start(1));
    await load();
    await chat.read(workspaceId, true);
    const before = await rows();
    await expect(chat.clear(all, workspace)).rejects.toThrow();
    const get = vi.fn(() => contextId);
    const bad: [string, unknown, string?][] = [
      [context, null],
      [context, workspace],
      [context, { workspaceId, contextId: null }],
      [context, selector('task:forged')],
      [context, selector('01923456-aaaa-7abc-8bcd-0123456789ac')],
      [
        context,
        Object.defineProperty({ ...workspace }, 'contextId', {
          get,
          enumerable: true,
        }),
      ],
      [context, { ...selector(contextId), ordinaryClearToken: 'abc' }],
      [all, { workspaceId: 'dev-empty' }],
      [all, { workspaceId: 'other' }],
      [all, selector(contextId)],
      [all, Object.create(workspace)],
      [all, { ...workspace, [Symbol()]: 1 }],
      [all, workspace, 'main:2'],
      [all, workspace, 'main'],
      [all, workspace, 'foreign:1'],
      [close, { contextId }],
      ['chat:contexts:fork', { ...workspace, turnId: before.turns[0].id }],
    ];
    for (const [route, payload, owner] of bad) {
      await load();
      await expect(chat.clear(route, payload, owner)).rejects.toThrow();
    }
    expect(get).not.toHaveBeenCalled();
    expect(await rows()).toEqual(before);
  });
  it('serializes one reservation ahead of edits, clears, new reads, Send and Resume and copies scalar targets', async () => {
    const {
      chat,
      start,
      load,
      request: { contextId },
    } = await setup();
    await interrupt(start(1));
    const before = await load();
    const target = selector(contextId);
    const pending = chat.clear(context, target);
    target.contextId = 'forged';
    for (const result of await Promise.allSettled([
      chat.clear(all, workspace),
      chat.clear(context, selector(contextId)),
      chat.edit(close, { contextId }),
      chat.edit(create, workspace),
      chat.read(workspaceId, true),
      start(2).done,
      start(3, { prompt }, before.turns[0].id).done,
    ]))
      expect(result.status).toBe('rejected');
    await pending;
    await expect(chat.clear(all, workspace)).rejects.toThrow();
    expect(await load()).toEqual({ tabs: before.tabs, turns: [] });
    expect((await rows()).turns).toHaveLength(1);
  });
  it.each([false, true])(
    'refuses all clears during a reply and interruption settlement (force %s)',
    async (force) => {
      const {
        chat,
        start,
        request: { contextId: a },
        load,
      } = await setup();
      await complete(start(1));
      await load();
      await chat.edit(create, workspace);
      const b = (await load()).tabs[1].id;
      const deny = async () => {
        for (const id of [a, b])
          await expect(chat.clear(context, selector(id))).rejects.toThrow();
        await expect(chat.clear(all, workspace)).rejects.toThrow();
      };
      emit.mockClear();
      const job = start(2, { contextId: b });
      await deny();
      await vi.advanceTimersByTimeAsync(500);
      await deny();
      job.stop(force);
      await deny();
      await Promise.all([job.done, vi.advanceTimersByTimeAsync(300)]);
      await deny();
      expect((await load()).turns.map((t) => t.status)).toEqual([
        'completed',
        'interrupted',
      ]);
      expect(emit.mock.calls.map(([, p]) => p.status)).toEqual([
        'working',
        'needs_attention',
        'idle',
      ]);
    },
  );
  it.each(['queue', 'commit', 'checkout'])(
    'rolls back on ownership loss at %s',
    async (point) => {
      const { chat, start, load } = await setup();
      await complete(start(1));
      await load();
      const before = await rows();
      if (point !== 'queue')
        verify
          .mockResolvedValueOnce(undefined)
          .mockImplementationOnce(async () => {
            if (point === 'checkout') throw new Error('checkout replaced');
            chat.retire('main:1');
          });
      const pending = chat.clear(all, workspace);
      if (point === 'queue') chat.retire('main:1');
      await expect(pending).rejects.toThrow();
      expect(await rows()).toEqual(before);
      await expect(chat.clear(all, workspace)).rejects.toThrow();
      expect((await load('main:2')).turns).toHaveLength(1);
    },
  );
});
