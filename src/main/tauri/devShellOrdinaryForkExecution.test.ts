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
const owner = 'main:1';
const workspace = { workspaceId };
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const marker = (id: string) => 'child49-' + sha('harness/offline49/' + id);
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

describe('ordinary offline fork execution', () => {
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
    )) as ChatHistory & { ordinaryChildRevision: number };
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
  async function pending() {
    const { chat, normal, source, turn, target } = await example();
    const child = await chat.fork(target, owner);
    const { history } = await load(chat, true);
    const contextId = child.id;
    const arg = {
      workspaceId,
      contextId,
      prompt: 'Child literal.',
      attachments: [],
      sessionId: null,
    };
    const auth = {
      intent: 'first',
      contextId,
      sourceTurnId: turn.id,
      expectedLatestTurnId: null,
      feed: 1,
      generation: 1,
      revision: history.ordinaryChildRevision,
    };
    return { chat, normal, source, turn, child, arg, auth };
  }
  async function complete(sent: Promise<void>) {
    await Promise.all([sent, vi.advanceTimersByTimeAsync(10000)]);
  }
  function send(
    chat: DevShellChatStream,
    arg: unknown,
    auth?: unknown,
    n = 1,
    resume?: string,
    chunk = vi.fn(),
    controller = new AbortController(),
  ) {
    return chat.start(
      'main',
      streamId(n),
      arg,
      controller.signal,
      chunk,
      resume,
      undefined,
      auth,
    );
  }
  it('ends cleanly on Stop while the first child delta waits for the checkout guard', async () => {
    const { chat, child, arg, auth, turn } = await pending();
    const chunk = vi.fn();
    const sent = send(chat, arg, auth, 1, undefined, chunk);
    await vi.advanceTimersByTimeAsync(1);
    expect(chunk).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'started' }),
    );
    // Queue another checkout owner ahead of the first append, after A–C
    // have committed. The append wakes up to a Stop and has nothing to write.
    let release!: () => void;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    const checkout = vi.spyOn(guard, 'withFixtureWorkspace');
    try {
      await vi.advanceTimersByTimeAsync(500);
      expect(checkout).toHaveBeenCalledOnce();
      expect(chunk).toHaveBeenCalledOnce();
      chat.interrupt(
        'main',
        { workspaceId, contextId: child.id, streamId: streamId(1) },
        false,
      );
    } finally {
      release();
    }
    await expect(sent).resolves.toBeUndefined();
    expect(chat.busy).toBe(false);
    const { history, tabs } = await load(chat, true);
    expect(history.turns[0]).toEqual(turn);
    expect(tabs.at(-1)?.forkSession).toBe(false);
    const saved = history.turns[1];
    expect(saved).toMatchObject({
      contextId: child.id,
      sessionId: marker(child.id),
      status: 'interrupted',
    });
    expect(saved.events.map((row) => row.event)).toEqual([
      { kind: 'user_message', text: arg.prompt },
    ]);
    expect(chunk.mock.calls.map(([value]) => value)).toEqual([
      { kind: 'started', turnId: saved.id, mode: 'default', sessionId: '' },
      { kind: 'event', event: { kind: 'turn_end' } },
    ]);
  });
  it('consumes the selected seed once on an authorized first message and saves a distinct child session', async () => {
    const { chat, child, arg, auth, turn } = await pending();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const chunk = vi.fn();
    await complete(send(chat, arg, auth, 1, undefined, chunk));
    expect(claim).toHaveBeenCalledExactlyOnceWith(child.id, workspaceId);
    const { history, tabs } = await load(chat, true);
    expect(history.turns[0]).toEqual(turn);
    const saved = history.turns[1];
    expect(saved).toMatchObject({
      contextId: child.id,
      status: 'completed',
      sessionId: marker(child.id),
      harness: 'codex',
      model: 'offline-example-v1',
    });
    expect(tabs.at(-1)).toEqual({
      ...child,
      initialHarness: null,
      initialSessionId: null,
      initialModel: null,
      forkSession: false,
    });
    expect(history).toMatchObject({
      ordinaryChildWitnesses: [
        {
          id: saved.id,
          digest: digest(saved),
          owner: sha(child.id),
          clearedAt: null,
        },
      ],
    });
    expect(chunk.mock.calls.map(([value]) => value)).toEqual([
      { kind: 'started', turnId: saved.id, mode: 'default', sessionId: '' },
      ...reply.map((delta) => ({
        kind: 'event',
        event: { kind: 'text', delta },
      })),
      { kind: 'event', event: { kind: 'turn_end' } },
    ]);
    expect(saved.events.map((row) => row.event)).toEqual([
      { kind: 'user_message', text: arg.prompt },
      ...reply.map((delta) => ({ kind: 'text', delta })),
    ]);
    expect(emit.mock.calls.map(([, payload]) => payload.status)).toEqual([
      'working',
      'needs_attention',
      'idle',
    ]);
    const before = await rows();
    await expect(send(chat, arg, auth, 2)).rejects.toThrow();
    await load(chat, true);
    await expect(send(chat, arg, undefined, 3)).rejects.toThrow();
    await load(chat, true);
    await expect(
      chat.fork({ workspaceId, turnId: saved.id }, owner),
    ).rejects.toThrow();
    expect(await rows()).toEqual(before);
    expect(claim).toHaveBeenCalledOnce();
  });
  it('rejects forged selectors, extra and missing fields, mixed protocols and malformed prompts before claim', async () => {
    const { chat, arg, auth, normal, turn } = await pending();
    const before = await rows();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const invalid: unknown[] = [
      null,
      undefined,
      [],
      {},
      { ...auth, contextId: normal.id },
      { ...auth, intent: 'send' },
      { ...auth, intent: 'resume' },
      { ...auth, sourceTurnId: null },
      { ...auth, sourceTurnId: normal.id },
      { ...auth, feed: 2 },
      { ...auth, revision: 0 },
      { ...auth, revision: auth.revision - 1 },
      { ...auth, generation: 2 },
      { ...auth, expectedLatestTurnId: turn.id },
      { ...auth, token: '1'.repeat(32) },
      ...Object.keys(auth).map((key) =>
        Object.fromEntries(Object.entries(auth).filter(([k]) => key !== k)),
      ),
    ];
    let n = 0;
    for (const binding of invalid)
      await expect(send(chat, arg, binding, ++n)).rejects.toThrow();
    for (const patch of [
      { contextId: normal.id },
      { workspaceId: 'dev-empty' },
      { prompt: ' ' },
      { prompt: '🧪'.repeat(257) },
      { sessionId: turn.sessionId },
      { model: turn.model },
      { harness: turn.harness },
      { forkSession: true },
      { attachments: ['x'] },
    ])
      await expect(
        send(chat, { ...arg, ...patch }, auth, ++n),
      ).rejects.toThrow();
    await expect(
      send(chat, { ...arg, prompt }, auth, ++n, turn.id),
    ).rejects.toThrow();
    await expect(
      chat.start(
        'main',
        streamId(++n),
        arg,
        new AbortController().signal,
        vi.fn(),
        undefined,
        { intent: 'first', expectedLatestTurnId: null },
        auth,
      ),
    ).rejects.toThrow();
    await expect(
      chat.start(
        owner,
        streamId(++n),
        arg,
        new AbortController().signal,
        vi.fn(),
        undefined,
        undefined,
        auth,
      ),
    ).rejects.toThrow();
    expect(await rows()).toEqual(before);
    expect(claim).not.toHaveBeenCalled();
    expect(chat.busy).toBe(false);
  });
  it('rejects a superseded read even for identical data and retires the original feed', async () => {
    const { chat, arg, auth } = await pending();
    const before = await rows();
    const { history } = await load(chat, true);
    await expect(send(chat, arg, auth)).rejects.toThrow();
    const latest = { ...auth, revision: history.ordinaryChildRevision };
    chat.retire(owner);
    await expect(send(chat, arg, latest, 2)).rejects.toThrow();
    const replacement = await load(chat, true, 'main:2');
    await expect(
      send(
        chat,
        arg,
        { ...latest, revision: replacement.history.ordinaryChildRevision },
        3,
      ),
    ).rejects.toThrow();
    expect(await rows()).toEqual(before);
    await complete(
      send(
        chat,
        arg,
        {
          ...latest,
          feed: 2,
          revision: replacement.history.ordinaryChildRevision,
        },
        4,
      ),
    );
  });
  it.each(['lose', 'wrong winner', 'abort', 'retire', 'force'])(
    'rolls back conditional consumption on %s inside A',
    async (fault) => {
      const { chat, arg, auth, child } = await pending();
      const before = await rows();
      const controller = new AbortController();
      const original = ChatContextsRepo.prototype.claimForkSeed;
      const claim = vi
        .spyOn(ChatContextsRepo.prototype, 'claimForkSeed')
        .mockImplementationOnce(async function (
          this: ChatContextsRepo,
          id,
          workspace,
        ) {
          if (fault === 'lose') return null;
          const won = await original.call(this, id, workspace);
          if (fault === 'wrong winner')
            return { ...child, initialModel: 'other' };
          if (fault === 'abort') controller.abort();
          if (fault === 'retire') chat.retire(owner);
          if (fault === 'force')
            chat.interrupt(
              'main',
              { workspaceId, contextId: id, streamId: streamId(1) },
              true,
            );
          return won;
        });
      const sink = vi.fn();
      await expect(
        complete(send(chat, arg, auth, 1, undefined, sink, controller)),
      ).rejects.toThrow();
      expect(claim).toHaveBeenCalledOnce();
      expect(sink).not.toHaveBeenCalled();
      expect(await rows()).toEqual(before);
      expect(chat.busy).toBe(false);
    },
  );
  it('allows two fresh first Sends at eight tabs and rejects stale starts, edits and a ninth tab', async () => {
    const { chat, arg, auth, normal, child, turn } = await pending();
    await chat.edit('chat:contexts:rename', {
      contextId: child.id,
      label: 'Independent',
    });
    for (let i = 0; i < 5; i++) {
      await load(chat, true);
      await chat.fork({ workspaceId, turnId: turn.id }, owner);
    }
    const stale = await load(chat, true);
    await expect(
      chat.fork({ workspaceId, turnId: turn.id }, owner),
    ).rejects.toMatchObject({ code: 'conflict' });
    const { tabs, history } = await load(chat, true);
    expect(tabs).toHaveLength(8);
    expect(tabs).toEqual(stale.tabs);
    const sibling = tabs[7];
    const first = { ...auth, revision: history.ordinaryChildRevision };
    const second = { ...first, contextId: sibling.id };
    const other = { ...arg, contextId: sibling.id, prompt: '🧪'.repeat(256) };
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const sent = send(chat, arg, first);
    const target = { contextId: child.id };
    for (const result of await Promise.allSettled([
      send(chat, arg, first, 2),
      send(
        chat,
        other,
        { ...second, revision: stale.history.ordinaryChildRevision },
        3,
      ),
      send(chat, { ...arg, contextId: normal.id }, undefined, 4),
      chat.clear('chat:clear', workspace),
      chat.edit('chat:contexts:close', target),
      chat.edit('chat:contexts:rename', { ...target, label: 'Late' }),
    ]))
      expect(result.status).toBe('rejected');
    await complete(sent);
    const refreshed = await load(chat, true);
    expect(refreshed.tabs[2].label).toEqual('Independent');
    expect(refreshed.tabs[7]).toEqual(sibling);
    await expect(send(chat, other, second, 5)).rejects.toThrow();
    const fresh = await load(chat, true);
    const revision = fresh.history.ordinaryChildRevision;
    const third = tabs[6];
    const pair = Promise.allSettled([
      send(chat, other, { ...second, revision }, 6),
      send(
        chat,
        { ...arg, contextId: third.id },
        { ...first, contextId: third.id, revision },
        7,
      ),
    ]);
    await vi.advanceTimersByTimeAsync(500);
    expect(
      (await rows()).turns.slice(2).map((t) => [t.context_id, t.status]),
    ).toEqual([
      [sibling.id, 'streaming'],
      [third.id, 'streaming'],
    ]);
    await vi.advanceTimersByTimeAsync(10000);
    expect((await pair).map((r) => r.status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
    const saved = await load(chat, true);
    expect(saved.tabs).toHaveLength(8);
    expect(saved.history.turns.map((t) => t.sessionId)).toEqual([
      turn.sessionId,
      marker(child.id),
      marker(sibling.id),
      marker(third.id),
    ]);
    expect(saved.history.turns.slice(0, 2)).toEqual(refreshed.history.turns);
    expect(claim.mock.calls).toEqual([
      [child.id, workspaceId],
      [sibling.id, workspaceId],
      [third.id, workspaceId],
    ]);
  });
  it('interrupts, forces a Resume, completes a fresh Resume and continues after source loss with no sibling history', async () => {
    const { chat, arg, auth, child, source } = await pending();
    const claim = vi.spyOn(ChatContextsRepo.prototype, 'claimForkSeed');
    const stop = async (job: Promise<void>, n: number) => {
      await vi.advanceTimersByTimeAsync(500);
      chat.interrupt(
        'main',
        { workspaceId, contextId: child.id, streamId: streamId(n) },
        n === 2,
      );
      await complete(job);
      const { history } = await load(chat, true);
      const latest = history.turns.at(-1)!;
      expect(latest).toMatchObject({
        contextId: child.id,
        status: 'interrupted',
        sessionId: marker(child.id),
      });
      expect(latest.events).toHaveLength(2);
      return latest.id;
    };
    const resume = async (n: number, id: string, repeat = false) => {
      const { history } = await load(chat, true);
      const binding = {
        ...auth,
        intent: 'resume',
        expectedLatestTurnId: id,
        sourceTurnId: null,
        revision: history.ordinaryChildRevision,
      };
      const operation = send(chat, { ...arg, prompt }, binding, n, id);
      if (repeat) return stop(operation, n);
      await complete(operation);
      return undefined;
    };
    const first = await stop(send(chat, arg, auth), 1);
    await chat.edit('chat:contexts:close', { contextId: source.id });
    const next = await resume(2, first, true);
    expect(next).toBeTruthy();
    await expect(resume(3, first)).rejects.toThrow();
    await resume(4, next!);
    const { history } = await load(chat, true);
    const latest = history.turns.at(-1)!;
    await complete(
      send(
        chat,
        { ...arg, prompt: 'Continue.' },
        {
          ...auth,
          intent: 'send',
          expectedLatestTurnId: latest.id,
          sourceTurnId: null,
          revision: history.ordinaryChildRevision,
        },
        5,
      ),
    );
    const retained = await load(chat, true);
    expect(retained.history.turns.map((t) => t.status)).toEqual([
      'interrupted',
      'interrupted',
      'completed',
      'completed',
    ]);
    expect(retained.history.turns.map((t) => t.sessionId)).toEqual(
      Array(4).fill(marker(child.id)),
    );
    expect(retained.history.turns.map((t) => t.events[0].event)).toEqual(
      [arg.prompt, prompt, prompt, 'Continue.'].map((text) => ({
        kind: 'user_message',
        text,
      })),
    );
    expect(claim).toHaveBeenCalledOnce();
  });
});
