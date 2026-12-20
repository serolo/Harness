import { createHash } from 'node:crypto';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory } from '@shared/ipc';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { RESUME_PROMPT as prompt } from '@shared/sessionRecovery';
import type { DevShellChatStream } from './devShellChatStream';
import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';

const workspaceId = 'dev-workspace';
const reply = ['Development ', 'offline ', 'reply ', 'ready.'];
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const message = 'Show an offline fork example.';
const owner = 'main:1';
const workspace = { workspaceId };
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const marker = (id: string) => 'offline48-' + sha('harness/offline48/' + id);
function digest(turn: TurnRecord) {
  const events = turn.events.map(({ id, turnId, ts, kind, event }) => [
    id,
    turnId,
    ts,
    kind,
    event.kind === 'text'
      ? event.delta
      : event.kind === 'user_message'
        ? event.text
        : null,
  ]);
  return sha(
    JSON.stringify([
      turn.id,
      workspaceId,
      turn.idx,
      turn.startedAt,
      turn.endedAt,
      turn.sessionId,
      turn.harness,
      turn.model,
      turn.mode,
      turn.status,
      events,
    ]),
  );
}

describe('ordinary offline fork creation', () => {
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
  async function load(
    chat: DevShellChatStream,
    privateRead = false,
    feed = owner,
  ) {
    const tabs = (await chat.read(
      workspaceId,
      true,
      feed,
    )) as ChatContextRecord[];
    const history = (await chat.read(
      workspaceId,
      false,
      feed,
      privateRead,
    )) as ChatHistory;
    return { tabs, history };
  }

  async function example() {
    const chat = await open();
    const {
      tabs: [normal],
    } = await load(chat);
    const source = await chat.example(workspace, owner);
    const {
      history: {
        turns: [turn],
      },
    } = await load(chat);
    return {
      chat,
      normal,
      source,
      turn,
      target: { workspaceId, turnId: turn.id },
    };
  }
  function send(
    chat: DevShellChatStream,
    n: number,
    contextId: string,
    resume?: string,
  ) {
    return chat.start(
      'main',
      streamId(n),
      {
        workspaceId,
        contextId,
        sessionId: null,
        prompt: resume ? prompt : message,
        attachments: [],
      },
      new AbortController().signal,
      vi.fn(),
      resume,
    );
  }
  async function complete(sent: Promise<void>) {
    await Promise.all([sent, vi.advanceTimersByTimeAsync(10000)]);
  }

  it('creates the explicit offline example in a separate conversation after ordered reads', async () => {
    const chat = await open();
    const { tabs, history } = await load(chat, true);
    expect(history).toEqual({
      turns: [],
      ordinaryExampleAvailable: true,
      ordinaryRevision: 2,
    });
    expect(tabs).toHaveLength(1);
    expect((await load(chat)).history).toEqual({ turns: [] });
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const start = vi.spyOn(chat, 'start');
    const source = await chat.example(workspace, owner);
    expect(source).toMatchObject({
      workspaceId,
      label: 'Offline fork example',
      position: 1,
      forkSession: false,
      initialSessionId: null,
      initialHarness: null,
      initialModel: null,
    });
    expect(source.id).not.toBe(tabs[0].id);
    const visible = await load(chat);
    const [turn] = visible.history.turns;
    expect(visible).toEqual({
      tabs: [...tabs, source],
      history: { turns: [turn] },
    });
    expect(turn).toMatchObject({
      workspaceId,
      idx: 0,
      contextId: source.id,
      mode: 'default',
      status: 'completed',
      sessionId: marker(turn.id),
      harness: 'codex',
      model: 'offline-example-v1',
    });
    expect(turn.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(turn.events.map((e) => e.event)).toEqual([
      { kind: 'user_message', text: message },
      ...reply.map((delta) => ({ kind: 'text', delta })),
    ]);
    expect((await load(chat, true)).history).toEqual({
      turns: [turn],
      ordinaryRevision: 8,
      ordinaryExampleWitness: {
        digest: digest(turn),
        owner: sha(source.id),
        cleared: false,
        detached: false,
      },
    });
    const before = await rows();
    const child = await chat.fork({ workspaceId, turnId: turn.id }, owner);
    expect(child).toMatchObject({
      workspaceId,
      label: 'Forked chat',
      position: 2,
      forkSession: true,
      initialSessionId: turn.sessionId,
      initialHarness: turn.harness,
      initialModel: turn.model,
    });
    const after = await rows();
    expect(after.tabs).toHaveLength(3);
    expect({ ...after, tabs: after.tabs.slice(0, 2) }).toEqual(before);
    expect(await load(chat)).toEqual({
      tabs: [...visible.tabs, child],
      history: visible.history,
    });
    expect(start).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('does not treat a matching user prompt or title as a source and resolves by turn ID even when a sibling is newer', async () => {
    const { chat, normal, target, turn } = await example();
    await chat.edit('chat:contexts:rename', {
      contextId: normal.id,
      label: 'Offline fork example',
    });
    await load(chat);
    await complete(send(chat, 1, normal.id));
    const {
      history: { turns },
    } = await load(chat);
    expect(turns[1]).toMatchObject({
      sessionId: null,
      model: null,
      harness: null,
    });
    expect(turns[1].events.map((e) => e.event)).toEqual(
      turn.events.map((e) => e.event),
    );
    await expect(
      chat.fork({ workspaceId, turnId: turns[1].id }, owner),
    ).rejects.toThrow();
    await load(chat);
    await chat.clear('chat:clearContext', {
      workspaceId,
      contextId: normal.id,
    });
    await load(chat);
    expect(await chat.fork(target, owner)).toMatchObject({
      initialSessionId: turn.sessionId,
    });
    expect((await load(chat)).history.turns).toEqual([turn]);
  });

  it('rejects forged Send and Resume on either draft-only tab before allocating the stream ID and blocks fork while a normal sibling is running', async () => {
    const { chat, normal, source, target, turn } = await example();
    const child = await chat.fork(target, owner);
    const before = await rows();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    for (const tab of [source, child]) {
      await load(chat);
      await expect(send(chat, 1, tab.id)).rejects.toThrow();
      await load(chat);
      await expect(send(chat, 1, tab.id, turn.id)).rejects.toThrow();
    }
    expect(await rows()).toEqual(before);
    await load(chat);
    const job = send(chat, 1, normal.id);
    await vi.advanceTimersByTimeAsync(500);
    expect(chat.busy).toBe(true);
    await expect(chat.fork(target, owner)).rejects.toThrow();
    await complete(job);
    const snapshot = await load(chat);
    expect(snapshot.tabs[2]).toEqual(child);
    expect(snapshot.history.turns.map((t) => t.contextId)).toEqual([
      source.id,
      normal.id,
    ]);
    expect(claim).not.toHaveBeenCalled();
  });

  it('allows multiple deliberate forks, rename and close with unconsumed seeds and no chaining', async () => {
    const { chat, source, turn, target } = await example();
    const first = await chat.fork(target, owner);
    await expect(chat.fork(target, owner)).rejects.toThrow();
    await load(chat);
    await expect(
      chat.fork({ workspaceId, turnId: first.id }, owner),
    ).rejects.toThrow();
    await load(chat);
    const second = await chat.fork(target, owner);
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({
      position: 3,
      initialSessionId: turn.sessionId,
    });
    for (const contextId of [first.id, source.id]) {
      await load(chat);
      await chat.edit('chat:contexts:rename', { contextId, label: 'Renamed' });
    }
    const { tabs } = await load(chat);
    expect(tabs.slice(1)).toEqual([
      { ...source, label: 'Renamed' },
      { ...first, label: 'Renamed' },
      second,
    ]);
    await expect(
      chat.clear('chat:clearContext', { workspaceId, contextId: first.id }),
    ).rejects.toThrow();
    await load(chat);
    await chat.edit('chat:contexts:close', { contextId: first.id });
    const after = await load(chat);
    expect(after.tabs).toEqual(tabs.filter((t) => t.id !== first.id));
    expect(after.history.turns).toEqual([turn]);
    expect(await chat.fork(target, owner)).toMatchObject({
      position: 4,
      initialSessionId: turn.sessionId,
    });
  });

  it('requires two free slots for the example and one for the child without reserving capacity', async () => {
    const chat = await open();
    for (let i = 1; i < 7; i++) {
      await load(chat);
      await chat.edit('chat:contexts:create', workspace);
    }
    const { tabs, history } = await load(chat, true);
    expect(history).not.toHaveProperty('ordinaryExampleAvailable');
    await expect(chat.example(workspace, owner)).rejects.toThrow();
    await load(chat);
    await chat.edit('chat:contexts:close', { contextId: tabs[1].id });
    expect((await load(chat, true)).history).toHaveProperty(
      'ordinaryExampleAvailable',
      true,
    );
    await chat.example(workspace, owner);
    await load(chat);
    await chat.edit('chat:contexts:create', workspace);
    const full = await load(chat);
    const target = { workspaceId, turnId: full.history.turns[0].id };
    expect(full.tabs).toHaveLength(8);
    await expect(chat.fork(target, owner)).rejects.toThrow();
    await load(chat);
    await chat.edit('chat:contexts:close', { contextId: tabs[2].id });
    await load(chat);
    await chat.fork(target, owner);
    expect((await load(chat)).tabs).toHaveLength(8);
    await expect(chat.fork(target, owner)).rejects.toThrow();
  });

  for (const op of ['example', 'fork'] as const) {
    const prepare = async () => {
      const { chat, target } =
        op === 'fork'
          ? await example()
          : { chat: await open(), target: workspace };
      const { tabs } = await load(chat);
      const act = (req: unknown = target, feed = owner) => chat[op](req, feed);
      return { chat, act, target, normal: tabs[0].id };
    };
    it(
      'rejects malformed, overbroad and unbound ' +
        op +
        ' requests without reading getters',
      async () => {
        const { chat, act, target } = await prepare();
        const getter = vi.fn(() => workspaceId);
        const before = await rows();
        const bad = [
          null,
          [],
          Object.create(target),
          { ...target, [Symbol()]: 1 },
          { ...target, workspaceId: 'dev-empty' },
          Object.defineProperty({ ...target }, 'workspaceId', {
            get: getter,
            enumerable: true,
          }),
          ...[
            'sessionId',
            'initialSessionId',
            'harness',
            'model',
            'label',
            'prompt',
            'path',
            'ordinaryExample',
            'ordinaryForkToken',
            'contextId',
          ].map((key) => ({ ...target, [key]: null })),
          ...(op === 'fork'
            ? [
                workspace,
                { workspaceId, turnId: '01923456-aaaa-7abc-8bcd-0123456789ab' },
              ]
            : [{ workspaceId, turnId: null }]),
        ];
        for (const request of bad) {
          await load(chat);
          await expect(act(request)).rejects.toThrow();
        }
        expect(getter).not.toHaveBeenCalled();
        for (const wrong of ['main', 'main:0', 'other:1', 'main:2']) {
          await load(chat);
          await expect(act(target, wrong)).rejects.toThrow();
        }
        await chat.read(workspaceId, true, owner);
        await expect(act()).rejects.toThrow();
        await load(chat, false, 'main:2');
        await expect(act()).rejects.toThrow();
        expect(await rows()).toEqual(before);
      },
    );
    it(
      'copies the ' +
        op +
        ' request and admits a single mutation against the read',
      async () => {
        const { chat, act, target, normal } = await prepare();
        const input = { ...target };
        const sent = act(input);
        input.workspaceId = 'foreign';
        if ('turnId' in input) input.turnId = 'forged';
        const results = await Promise.allSettled([
          act(),
          chat.edit('chat:contexts:create', workspace),
          chat.clear('chat:clear', workspace),
          chat.read(workspaceId, true),
          send(chat, 1, normal),
        ]);
        await sent;
        expect(results.map((r) => r.status)).toEqual(
          results.map(() => 'rejected'),
        );
        await expect(act()).rejects.toThrow();
        expect((await load(chat)).tabs).toHaveLength(op === 'example' ? 2 : 3);
      },
    );
    it(
      'invalidates a queued ' + op + ' when the document feed retires',
      async () => {
        const { chat, act } = await prepare();
        const before = await rows();
        const pending = act();
        chat.retire(owner);
        await expect(pending).rejects.toMatchObject({ code: 'conflict' });
        expect(await rows()).toEqual(before);
        await expect(act()).rejects.toThrow();
      },
    );
  }
});
