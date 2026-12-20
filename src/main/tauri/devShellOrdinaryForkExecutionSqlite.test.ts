import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';

import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';
import { ordinarySnapshot } from './devShellChatStreamStore';
import { RESUME_PROMPT } from '@shared/sessionRecovery';
import { DevShellChatStream, type StreamOptions } from './devShellChatStream';

const workspaceId = 'dev-workspace';
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

describe('disposable SQLite child execution', () => {
  let temp: string;
  let cleanup: string;
  let db: AppDatabase;
  let file: string;
  let contextId: string;
  let chat: DevShellChatStream;
  const emit = vi.fn();
  const guard = {
    async withFixtureWorkspace<T>(
      id: string,
      action: (path: string, verify: () => Promise<void>) => Promise<T>,
    ) {
      expect(id).toBe(workspaceId);
      return action(temp, async () => {});
    },
  };
  async function load(chat: DevShellChatStream) {
    const tabs = (await chat.read(workspaceId, true)) as ChatContextRecord[];

    contextId = tabs[0].id;
    return ((await chat.read(workspaceId, false)) as ChatHistory).turns;
  }
  function start(chat: DevShellChatStream, n: number, text = 'ordinary') {
    return chat.start(
      'main',
      streamId(n),
      {
        workspaceId,
        contextId,
        prompt: text,
        attachments: [],
        sessionId: null,
      },
      new AbortController().signal,
      () => {},
    );
  }
  beforeEach(async () => {
    cleanup = mkdtempSync(join(tmpdir(), 'ordinary-fork-'));
    temp = realpathSync(cleanup);
    file = join(temp, 'app.db');
    writeFileSync(join(temp, '.tauri-dev-shell-owner'), 'synthetic', {
      mode: 0o600,
    });
    db = openDbAtPath(file);
    emit.mockClear();
    await sql`INSERT INTO projects (id,name,origin_url,default_branch,repo_path,created_at,directory_name)
      VALUES ('dev-project','Tauri Development','https://invalid.example/dev-shell.git','main',${join(temp, 'repository')},100,'tauri-development')`.execute(
      db,
    );
    await sql`INSERT INTO workspaces (id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,created_at,is_pinned)
      VALUES ('dev-workspace','dev-project','Development','feature/tauri-dev-shell','main',${join(temp, 'development')},'idle','branch','feature/tauri-dev-shell','codex',200,1)`.execute(
      db,
    );
    vi.useFakeTimers();
    chat = await openOrdinaryChat(db, guard, emit, 1, temp);
    await load(chat);
  });
  afterEach(async () => {
    vi.useRealTimers();
    await db.destroy();
    removeTestDirectory(cleanup);
  });
  const snapshot = async () => ({
    checkpoints: await db.selectFrom('checkpoints').selectAll().execute(),
    tabs: await db
      .selectFrom('chat_contexts')
      .selectAll()
      .orderBy('position')
      .execute(),
    turns: await db.selectFrom('turns').selectAll().orderBy('idx').execute(),
    events: await db.selectFrom('events').selectAll().orderBy('id').execute(),
  });
  const reopen = async () => {
    await db.destroy();
    db = openDbAtPath(file);
    return openOrdinaryChat(db, guard, emit, 2, temp);
  };
  const workspace = { workspaceId };
  async function checkpoint() {
    const turn = (await snapshot()).turns[0];
    await db
      .insertInto('checkpoints')
      .values({
        id: '01923456-aaaa-7abc-8bcd-0123456789ac',
        turn_id: turn.id,
        ref_name: 'refs/checkpoints/dev-workspace/0',
        workspace_id: workspaceId,
        sha: 'c'.repeat(40),
        created_at: 123,
      })
      .execute();
  }
  async function seed() {
    const source = await chat.example(workspace, 'main:1');
    const turns = (await load(chat)).filter(
      (turn) => turn.contextId === source.id,
    );
    expect(turns).toHaveLength(1);
    const [turn] = turns;
    return { source, target: { workspaceId, turnId: turn.id } };
  }
  async function broker(feed = 'main:1') {
    await chat.read(workspaceId, true, feed);
    return (await chat.read(workspaceId, false, feed, true)) as ChatHistory & {
      ordinaryChildRevision: number;
      ordinaryChildWitnesses: {
        id: string;
        digest: string;
        owner: string | null;
        clearedAt: number | null;
      }[];
    };
  }
  async function pending() {
    const { source, target } = await seed();
    const child = await chat.fork(target, 'main:1');
    await checkpoint();
    const arg = {
      workspaceId,
      contextId: child.id,
      prompt: 'First private text.',
      sessionId: null,
      attachments: [],
    };
    const first = {
      intent: 'first',
      sourceTurnId: target.turnId,
      contextId: child.id,
      expectedLatestTurnId: null,
      generation: 1,
      feed: 1,
    };
    return { source, child, arg, first };
  }
  async function inject(options: StreamOptions) {
    chat = new DevShellChatStream(
      db,
      guard,
      emit,
      { ordinary: true, stream: true, ...options },
      await ordinarySnapshot(db),
    );
  }
  function send(
    arg: unknown,
    binding: unknown,
    revision: number,
    n = 1,
    resume?: string,
  ) {
    return chat.start(
      'main',
      streamId(n),
      arg,
      new AbortController().signal,
      vi.fn(),
      resume,
      undefined,
      { ...(binding as object), revision },
    );
  }
  async function finish(p: Promise<void>) {
    await Promise.all([p, vi.advanceTimersByTimeAsync(10000)]);
  }
  const marker = (id: string) =>
    'child49-' +
    createHash('sha256')
      .update('harness/offline49/' + id)
      .digest('hex');
  const windows = [
    ['child-before-claim', 'pending'],
    ['child-during-claim', 'pending'],
    ['child-after-claim', 'empty'],
    ['before', 'empty'],
    ['child-admitted', 'missing'],
    ['child-during-capture', 'missing'],
    ['child-captured', 'captured'],
    ['delta', 'partial'],
    ['terminal', 'completed'],
  ];
  it.each(windows)(
    'retires the original feed at %s and rejects delivery and stale authorization on its replacement',
    async (window, state) => {
      const { arg, first, child } = await pending();
      const before = await snapshot();
      const observed = vi.fn();
      const sink = vi.fn();
      const retired = vi.fn();
      await inject({
        observeFork: observed,
        streamBarrier: async (phase) => {
          if (phase === window) {
            retired();
            chat.retire('main:1');
            sink.mockClear();
          }
        },
      });
      const { ordinaryChildRevision: revision } = await broker();
      const started = chat.start(
        'main',
        streamId(1),
        arg,
        new AbortController().signal,
        sink,
        undefined,
        undefined,
        { ...first, revision },
      );
      const rejected = await finish(started).then(
        () => false,
        () => true,
      );
      expect(retired).toHaveBeenCalledOnce();
      expect(chat.busy).toBe(false);
      const committed = await snapshot();
      await expect(broker('main:1')).rejects.toThrow();
      const fresh = await broker('main:2');
      // An old feed cannot borrow the replacement's read revision.
      await expect(
        send(arg, first, fresh.ordinaryChildRevision, 2),
      ).rejects.toThrow();
      await expect(
        send(arg, { ...first, feed: 2 }, revision, 3),
      ).rejects.toThrow();
      expect(await snapshot()).toEqual(committed);
      expect(committed.checkpoints).toEqual(before.checkpoints);
      expect(committed.turns[0]).toEqual(before.turns[0]);
      expect(committed.tabs.slice(0, -1)).toEqual(before.tabs.slice(0, -1));
      expect(committed.tabs.at(-1)?.fork_session).toBe(
        state === 'pending' ? 1 : 0,
      );
      if (state === 'pending' || state === 'empty') {
        expect(committed.events).toEqual(before.events);
        expect(committed.turns).toEqual(before.turns);
      } else {
        expect(committed.turns).toHaveLength(2);
        expect(committed.turns[1]).toMatchObject({
          context_id: child.id,
          status: state === 'completed' ? 'completed' : 'interrupted',
          session_id: state === 'missing' ? null : marker(child.id),
        });
        expect(committed.events.length - before.events.length).toBe(
          state === 'completed' ? 5 : state === 'partial' ? 2 : 1,
        );
      }
      expect(observed).toHaveBeenCalledTimes(
        [
          'child-during-capture',
          'child-captured',
          'delta',
          'terminal',
        ].includes(window)
          ? 1
          : 0,
      );
      expect(sink).not.toHaveBeenCalled();
      expect(rejected).toBe(true);
    },
  );
  it.each(windows)(
    'recovers after losing %s without replaying a seed',
    async (window, state) => {
      const { arg, first, child } = await pending();
      const before = await snapshot();
      const observed = vi.fn();
      const fault = vi.fn();
      await inject({
        observeFork: observed,
        streamBarrier: async (phase) => {
          if (phase === window) {
            fault();
            throw new Error('lost acknowledgement');
          }
        },
      });
      const { ordinaryChildRevision } = await broker();
      await expect(
        finish(send(arg, first, ordinaryChildRevision)),
      ).rejects.toThrow();
      expect(fault).toHaveBeenCalledOnce();
      expect(chat.busy).toBe(false);
      const committed = await snapshot();
      chat = await reopen();
      const fresh = await broker();
      expect(await snapshot()).toEqual(committed);
      expect(committed.turns[0]).toEqual(before.turns[0]);
      expect(committed.tabs.slice(0, -1)).toEqual(before.tabs.slice(0, -1));
      expect(committed.checkpoints).toEqual(before.checkpoints);
      expect(
        committed.events.filter((e) => e.turn_id === before.turns[0].id),
      ).toEqual(before.events);
      expect(observed).toHaveBeenCalledTimes(
        ['pending', 'empty', 'missing'].includes(state) &&
          window !== 'child-during-capture'
          ? 0
          : 1,
      );
      await expect(
        send(arg, first, fresh.ordinaryChildRevision, 2),
      ).rejects.toThrow();
      if (state === 'pending') {
        expect(committed).toEqual(before);
        return;
      }
      expect(committed.tabs.at(-1)).toEqual({
        ...before.tabs.at(-1),
        fork_session: 0,
        initial_session_id: null,
        initial_model: null,
        initial_harness: null,
      });
      if (state === 'empty') {
        expect(committed.turns).toEqual(before.turns);
        expect(committed.events).toEqual(before.events);
        await broker();
        contextId = child.id;
        await finish(start(chat, 3));
        expect((await snapshot()).turns[1]).toMatchObject({
          session_id: null,
          model: null,
          harness: null,
          status: 'completed',
        });
        return;
      }
      expect(committed.turns).toHaveLength(2);
      expect(committed.turns[1]).toMatchObject({
        context_id: child.id,
        idx: 1,
        status: state === 'completed' ? 'completed' : 'interrupted',
        session_id: state === 'missing' ? null : marker(child.id),
        model: 'offline-example-v1',
        harness: 'codex',
      });
      expect(committed.events.length - before.events.length).toBe(
        state === 'completed' ? 5 : state === 'partial' ? 2 : 1,
      );
      contextId = child.id;
      await expect(start(chat, 3)).rejects.toThrow();
    },
  );
  it('drains an admitted child on a lost working notification', async () => {
    const { arg, first, child } = await pending();
    const { ordinaryChildRevision } = await broker();
    emit.mockImplementationOnce(() => {
      throw new Error('lost status');
    });
    await expect(
      finish(send(arg, first, ordinaryChildRevision)),
    ).rejects.toThrow();
    expect(emit.mock.calls[0][1].status).toBe('working');
    expect(chat.busy).toBe(false);
    const committed = await snapshot();
    expect(committed.turns[1]).toMatchObject({
      context_id: child.id,
      session_id: null,
      status: 'interrupted',
    });
    expect(committed.tabs.at(-1)?.fork_session).toBe(0);
    expect(
      (
        await db
          .selectFrom('workspaces')
          .select('status')
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('needs_attention');
  });
  it.each(['claim', 'admit', 'capture'])(
    'rejects checkpoint trigger writes at %s',
    async (window) => {
      const { arg, first } = await pending();
      const trigger = {
        claim: 'AFTER UPDATE OF fork_session ON chat_contexts',
        admit: 'AFTER INSERT ON turns',
        capture: 'AFTER UPDATE OF session_id ON turns',
      }[window]!;
      const before = await snapshot();
      const { ordinaryChildRevision } = await broker();
      await sql`CREATE TEMP TRIGGER unauthorized ${sql.raw(trigger)} BEGIN UPDATE checkpoints SET created_at=created_at+1; END`.execute(
        db,
      );
      await expect(
        finish(send(arg, first, ordinaryChildRevision)),
      ).rejects.toThrow();
      const saved = await snapshot();
      expect(saved.checkpoints).toEqual(before.checkpoints);
      if (window === 'claim') expect(saved).toEqual(before);
      else {
        expect(saved.tabs.at(-1)?.fork_session).toBe(0);
        if (window === 'admit') expect(saved.turns).toEqual(before.turns);
        else
          expect(saved.turns[1]).toMatchObject({
            status: 'interrupted',
            session_id: null,
          });
      }
    },
  );
  const status = async () =>
    (
      await db
        .selectFrom('workspaces')
        .select('status')
        .executeTakeFirstOrThrow()
    ).status;
  it('rolls back checkpoint writes from the retirement status trigger after child finish rejects', async () => {
    const { arg, first, child } = await pending();
    const { ordinaryChildRevision } = await broker();
    const before = await snapshot();
    await sql`CREATE TEMP TRIGGER unexpected AFTER UPDATE OF status ON workspaces
      WHEN NEW.status='needs_attention' BEGIN UPDATE checkpoints SET created_at=created_at+1; END`.execute(
      db,
    );
    // Finish and its error-path drain both try to set needs_attention.
    await expect(
      finish(send(arg, first, ordinaryChildRevision)),
    ).rejects.toThrow();
    const rejected = await snapshot();
    expect(rejected.checkpoints).toEqual(before.checkpoints);
    expect(rejected.turns[1]).toMatchObject({
      status: 'streaming',
      context_id: child.id,
      session_id: marker(child.id),
    });
    expect(rejected.tabs.at(-1)?.fork_session).toBe(0);
    expect(await status()).toBe('working');
    expect(chat.busy).toBe(false);
    // A fresh owner can reconcile the abandoned row once the temporary trigger is gone.
    chat = await reopen();
    expect((await snapshot()).turns[1].status).toBe('interrupted');
    expect(await status()).toBe('needs_attention');
  });
  it('rolls back checkpoint writes from the boot reconciliation status trigger', async () => {
    const { arg, first } = await pending();
    const { ordinaryChildRevision } = await broker();
    // Retain a real abandoned stream by refusing both terminal writes.
    await sql`CREATE TEMP TRIGGER deny_terminal BEFORE UPDATE OF status ON workspaces
      WHEN NEW.status='needs_attention' BEGIN SELECT raise(ABORT,'blocked'); END`.execute(
      db,
    );
    await expect(
      finish(send(arg, first, ordinaryChildRevision)),
    ).rejects.toThrow();
    const abandoned = await snapshot();
    expect(abandoned.turns[1].status).toBe('streaming');
    expect(await status()).toBe('working');
    await sql`CREATE TRIGGER unexpected AFTER UPDATE OF status ON workspaces
      WHEN NEW.status='needs_attention' BEGIN UPDATE checkpoints SET created_at=created_at+1; END`.execute(
      db,
    );
    const rejected = await reopen().then(
      () => false,
      () => true,
    );
    expect(await snapshot()).toEqual(abandoned);
    expect(await status()).toBe('working');
    expect(rejected).toBe(true);
    await sql`DROP TRIGGER unexpected`.execute(db);
    chat = await reopen();
    expect((await snapshot()).turns[1].status).toBe('interrupted');
    expect(await status()).toBe('needs_attention');
  });
  it('rolls back checkpoint writes from the history acknowledgement status trigger', async () => {
    const { arg, first } = await pending();
    const { ordinaryChildRevision } = await broker();
    await finish(send(arg, first, ordinaryChildRevision));
    const before = await snapshot();
    expect(await status()).toBe('needs_attention');
    await sql`CREATE TEMP TRIGGER unexpected AFTER UPDATE OF status ON workspaces
      WHEN NEW.status='idle' BEGIN UPDATE checkpoints SET created_at=created_at+1; END`.execute(
      db,
    );
    const rejected = await broker().then(
      () => false,
      () => true,
    );
    expect(await snapshot()).toEqual(before);
    expect(await status()).toBe('needs_attention');
    expect(rejected).toBe(true);
    await sql`DROP TRIGGER unexpected`.execute(db);
    expect((await broker()).turns[1].status).toBe('completed');
    expect(await status()).toBe('idle');
  });
  it('rolls back checkpoint writes from a child detachment trigger on close', async () => {
    const { arg, first, child } = await pending();
    const { ordinaryChildRevision } = await broker();
    await finish(send(arg, first, ordinaryChildRevision));
    await broker();
    const before = await snapshot();
    await sql`CREATE TEMP TRIGGER unexpected AFTER UPDATE OF context_id ON turns
      WHEN NEW.context_id IS NULL BEGIN UPDATE checkpoints SET created_at=created_at+1; END`.execute(
      db,
    );
    const close = () =>
      chat.edit('chat:contexts:close', { contextId: child.id });
    const rejected = await close().then(
      () => false,
      () => true,
    );
    expect(await snapshot()).toEqual(before);
    expect(rejected).toBe(true);
    await sql`DROP TRIGGER unexpected`.execute(db);
    await broker();
    await close();
    const after = await snapshot();
    expect(after.turns[1]).toEqual({ ...before.turns[1], context_id: null });
    expect(after.checkpoints).toEqual(before.checkpoints);
    expect(after.events).toEqual(before.events);
  });
  it('rechecks the original lease before claiming', async () => {
    const { arg, first } = await pending();
    const { ordinaryChildRevision } = await broker();
    const before = await snapshot();
    const lease = join(temp, '.tauri-dev-shell-owner');
    renameSync(lease, lease + '.old');
    writeFileSync(lease, 'synthetic', { mode: 0o600 });
    await expect(
      finish(send(arg, first, ordinaryChildRevision)),
    ).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });
  it.each(['context', 'workspace', 'detach'])(
    'rejects orphaned seeds after %s and replacement',
    async (scope) => {
      const { arg, first, source } = await pending();
      await broker();
      if (scope === 'detach')
        await chat.edit('chat:contexts:close', { contextId: source.id });
      else if (scope === 'workspace') await chat.clear('chat:clear', workspace);
      else
        await chat.clear('chat:clearContext', {
          workspaceId,
          contextId: source.id,
        });
      chat = await reopen();
      const { ordinaryChildRevision } = await broker();
      const before = await snapshot();
      await expect(
        finish(send(arg, { ...first, generation: 2 }, ordinaryChildRevision)),
      ).rejects.toThrow();
      expect(await snapshot()).toEqual(before);
    },
  );
  it.each(['missing', 'echo'] as const)(
    'recovers only visible child text after %s handle for Send and Resume',
    async (forkFault) => {
      const { arg, first, child, source } = await pending();
      const observeFork = vi.fn();
      await inject({ forkFault, observeFork });
      const { ordinaryChildRevision } = await broker();
      await finish(send(arg, first, ordinaryChildRevision));
      const saved = await broker();
      expect(saved.turns[1].sessionId).toBeNull();
      expect(observeFork.mock.calls[0][0]).toEqual({
        prompt: arg.prompt,
        recovered: false,
        forkSession: true,
        harness: 'codex',
        model: 'offline-example-v1',
        sessionId: saved.turns[0].sessionId,
      });
      contextId = child.id;
      await expect(start(chat, 2)).rejects.toThrow();
      await broker();
      await chat.clear('chat:clearContext', {
        workspaceId,
        contextId: source.id,
      });
      const loaded = await broker();
      const continuation = {
        ...first,
        intent: 'send',
        sourceTurnId: null,
        expectedLatestTurnId: saved.turns[1].id,
      };
      const job = send(
        { ...arg, prompt: 'Second private text.' },
        continuation,
        loaded.ordinaryChildRevision,
        3,
      );
      await vi.advanceTimersByTimeAsync(500);
      chat.interrupt(
        'main',
        { workspaceId, contextId: child.id, streamId: streamId(3) },
        false,
      );
      await finish(job);
      const interrupted = await broker();
      const latest = interrupted.turns.at(-1)!.id;
      await finish(
        send(
          { ...arg, prompt: RESUME_PROMPT },
          { ...continuation, intent: 'resume', expectedLatestTurnId: latest },
          interrupted.ordinaryChildRevision,
          4,
          latest,
        ),
      );
      expect(observeFork).toHaveBeenCalledTimes(3);
      for (const [selection] of observeFork.mock.calls.slice(1)) {
        expect(selection).toMatchObject({
          recovered: true,
          sessionId: null,
          forkSession: false,
        });
        expect(selection.prompt).toContain(arg.prompt);
        expect(selection.prompt).not.toContain('Show an offline fork example.');
      }
      expect(observeFork.mock.calls[2][0].prompt).toContain(
        'Second private text.',
      );
      const after = await broker();
      expect(after.turns[2].events[0].event).toEqual({
        kind: 'user_message',
        text: RESUME_PROMPT,
      });
      expect(after.turns.map((t) => t.sessionId)).toEqual([null, null, null]);
    },
  );
  it('rejects a foreign result after consumption and cannot revive the seed', async () => {
    const { arg, first } = await pending();
    const observeFork = vi.fn();
    await inject({ observeFork, forkFault: 'foreign' });
    const read = await broker();
    await expect(
      finish(send(arg, first, read.ordinaryChildRevision)),
    ).rejects.toThrow();
    const saved = await snapshot();
    expect(saved.tabs.at(-1)?.fork_session).toEqual(0);
    expect(saved.turns[1]).toMatchObject({
      session_id: null,
      status: 'interrupted',
    });
    const fresh = await broker();
    await expect(
      send(arg, first, fresh.ordinaryChildRevision, 2),
    ).rejects.toThrow();
    expect(observeFork).toHaveBeenCalledOnce();
  });
  it('retains hidden identity, timestamps and event bytes through clear, ordinary reuse, close and restart', async () => {
    const { arg, first, child } = await pending();
    const read = await broker();
    await finish(send(arg, first, read.ordinaryChildRevision));
    const privateHistory = await broker();
    const witness = privateHistory.ordinaryChildWitnesses[0];
    const visible = await load(chat);
    expect(visible[1]).toEqual({
      ...privateHistory.turns[1],
      model: null,
      harness: null,
      sessionId: null,
    });
    const before = await snapshot();
    await chat.clear('chat:clearContext', { workspaceId, contextId: child.id });
    const cleared = await broker();
    expect(cleared.ordinaryChildWitnesses).toEqual([
      { ...witness, clearedAt: expect.any(Number) },
    ]);
    expect(cleared.turns).toEqual([privateHistory.turns[0]]);
    contextId = child.id;
    await finish(start(chat, 2));
    const fresh = await broker();
    expect(fresh.turns[1]).toMatchObject({
      idx: 2,
      contextId: child.id,
      sessionId: null,
      harness: null,
      model: null,
    });
    await chat.edit('chat:contexts:close', { contextId: child.id });
    chat = await reopen();
    const hidden = await broker();
    expect(hidden.ordinaryChildWitnesses).toEqual([
      { ...cleared.ordinaryChildWitnesses[0], owner: null },
    ]);
    expect(hidden.turns).toEqual(cleared.turns);
    const after = await snapshot();
    expect(after.turns[1]).toEqual({
      ...before.turns[1],
      context_id: null,
      reverted_at: cleared.ordinaryChildWitnesses[0].clearedAt,
    });
    expect(after.checkpoints).toEqual(before.checkpoints);
    expect(after.events.filter((e) => e.turn_id === witness.id)).toEqual(
      before.events.filter((e) => e.turn_id === witness.id),
    );
  });
  it.each(['parent', 'sibling', 'model', 'bytes', 'restore'])(
    'rejects hidden child %s substitution on restart',
    async (fault) => {
      const { arg, first, child } = await pending();
      const read = await broker();
      await finish(send(arg, first, read.ordinaryChildRevision));
      await broker();
      const sibling = await chat.fork(
        { workspaceId, turnId: first.sourceTurnId },
        'main:1',
      );
      await broker();
      await chat.clear('chat:clear', workspace);
      const parent = (await snapshot()).turns[0].session_id;
      const edits = {
        parent: sql`UPDATE turns SET session_id=${parent} WHERE idx=1`,
        sibling: sql`UPDATE turns SET session_id=${marker(sibling.id)} WHERE idx=1`,
        model: sql`UPDATE turns SET model=NULL WHERE idx=1`,
        bytes: sql`UPDATE events SET payload_json=payload_json||' ' WHERE turn_id=(SELECT id FROM turns WHERE idx=1)`,
        restore: sql`UPDATE chat_contexts SET fork_session=1,initial_harness='codex',initial_model='offline-example-v1',initial_session_id=${parent} WHERE id=${child.id}`,
      };
      await edits[fault as keyof typeof edits].execute(db);
      const tampered = await snapshot();
      await expect(reopen()).rejects.toThrow();
      expect(await snapshot()).toEqual(tampered);
    },
  );
  it.each(['events', 'turns', 'bytes'])(
    'reserves retained %s before A after sibling clear and close',
    async (budget) => {
      const { arg, first } = await pending();
      const text = budget === 'bytes' ? '"'.repeat(1024) : 'ordinary';
      for (let n = 1; n <= 31; n++) {
        await load(chat);
        const job = start(chat, n, text).then(
          () => true,
          () => false,
        );
        if (budget === 'turns') {
          await vi.advanceTimersByTimeAsync(500);
          chat.interrupt(
            'main',
            { workspaceId, contextId, streamId: streamId(n) },
            false,
          );
        }
        await vi.advanceTimersByTimeAsync(10000);
        if (!(await job)) break;
      }
      const { turns, events } = await snapshot();
      if (budget === 'turns') expect(turns).toHaveLength(32);
      if (budget === 'events') expect(events.length + 6).toBeGreaterThan(128);
      if (budget === 'bytes') {
        expect(events.length + 6).toBeLessThanOrEqual(128);
        expect(
          Buffer.byteLength(JSON.stringify({ turns: await load(chat) })) +
            2560 +
            128 +
            Buffer.byteLength(JSON.stringify(text)),
        ).toBeGreaterThan(65536);
      }
      await load(chat);
      await chat.clear('chat:clearContext', { workspaceId, contextId });
      await broker();
      await chat.edit('chat:contexts:close', { contextId });
      chat = await reopen();
      const read = await broker();
      const before = await snapshot();
      expect(read.turns).toHaveLength(1);
      expect(before.tabs.at(-1)?.fork_session).toBe(1);
      await expect(
        finish(
          send(
            { ...arg, prompt: text },
            { ...first, generation: 2 },
            read.ordinaryChildRevision,
            32,
          ),
        ),
      ).rejects.toThrow();
      expect(await snapshot()).toEqual(before);
    },
  );
});
