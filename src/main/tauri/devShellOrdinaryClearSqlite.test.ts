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
import { DevShellChatStream } from './devShellChatStream';

const workspaceId = 'dev-workspace';
const message = 'Synthetic 🐙 request';
const prompt =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

describe('disposable SQLite history clear commits', () => {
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
    expect(tabs).toHaveLength(1);
    contextId = tabs[0].id;
    return ((await chat.read(workspaceId, false)) as ChatHistory).turns;
  }
  function start(
    chat: DevShellChatStream,
    n: number,
    sourceId?: string,
    text = prompt,
  ) {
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
      sourceId,
    );
  }
  beforeEach(async () => {
    cleanup = mkdtempSync(join(tmpdir(), 'ordinary-clear-'));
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
    const sent = start(chat, 1, undefined, message);
    await vi.advanceTimersByTimeAsync(500);
    chat.interrupt(
      'main',
      { workspaceId, contextId, streamId: streamId(1) },
      false,
    );
    await Promise.all([sent, vi.advanceTimersByTimeAsync(100)]);
    const turns = await load(chat);
    expect(turns[0].status).toBe('interrupted');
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
  const scopeCases = ['chat:clearContext', 'chat:clear'] as const;
  const target = (scope: string) =>
    scope === 'chat:clearContext' ? { workspaceId, contextId } : workspace;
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
  it('keeps checkpoint, earlier stamp and events byte-identical when closing a cleared tab then clearing attached and detached turns together', async () => {
    await checkpoint();
    const before = await snapshot();
    await chat.clear('chat:clearContext', { workspaceId, contextId });
    const after = await snapshot();
    const old = after.turns[0].reverted_at;
    expect(old).toBeGreaterThan(0);
    expect(after).toEqual({
      ...before,
      turns: [{ ...before.turns[0], reverted_at: old }],
    });
    expect(await load(chat)).toEqual([]);
    await Promise.all([
      start(chat, 2, undefined, 'detached'),
      vi.advanceTimersByTimeAsync(10000),
    ]);
    await load(chat);
    await chat.edit('chat:contexts:close', { contextId });
    expect(await load(chat)).toEqual([]);
    await Promise.all([
      start(chat, 3, undefined, 'live'),
      vi.advanceTimersByTimeAsync(10000),
    ]);
    expect(await load(chat)).toMatchObject([{ idx: 2 }]);
    const mixed = await snapshot();
    expect(mixed.turns.map((row) => row.context_id)).toEqual([
      null,
      null,
      contextId,
    ]);
    expect(mixed.turns.map((row) => row.reverted_at)).toEqual([
      old,
      null,
      null,
    ]);
    await chat.clear('chat:clear', workspace);
    const committed = await snapshot();
    const stamp = committed.turns[1].reverted_at;
    expect(stamp).toBeGreaterThan(old!);
    expect(committed).toEqual({
      ...mixed,
      turns: mixed.turns.map((t) => ({
        ...t,
        reverted_at: t.reverted_at ?? stamp,
      })),
    });
    const restarted = await reopen();
    expect(await load(restarted)).toEqual([]);
    await expect(restarted.clear('chat:clear', workspace)).rejects.toThrow();
    expect(await snapshot()).toEqual(committed);
  });
  for (const scope of scopeCases) {
    it.each(['clear-before', 'clear-during', 'clear-after'])(
      'reconciles ' + scope + ' only from disk after %s',
      async (barrier) => {
        await checkpoint();
        await Promise.all([
          start(chat, 2, undefined, 'additional'),
          vi.advanceTimersByTimeAsync(10000),
        ]);
        await load(chat);
        const before = await snapshot();
        const hit = vi.fn();
        const fault = new DevShellChatStream(
          db,
          guard,
          emit,
          {
            stream: true,
            ordinary: true,
            streamBarrier: async (phase) => {
              if (phase === barrier) {
                hit();
                throw new Error('fault');
              }
            },
          },
          await ordinarySnapshot(db),
        );
        await load(fault);
        await expect(fault.clear(scope, target(scope))).rejects.toThrow();
        expect(hit).toHaveBeenCalledOnce();
        await expect(fault.clear(scope, target(scope))).rejects.toThrow();
        const restarted = await reopen();
        const committed = barrier === 'clear-after';
        expect(await load(restarted)).toHaveLength(committed ? 0 : 2);
        const restored = await snapshot();
        const stamp = restored.turns[0].reverted_at;
        if (committed) expect(stamp).toBeGreaterThan(0);
        expect(restored).toEqual(
          committed
            ? {
                ...before,
                turns: before.turns.map((t) => ({ ...t, reverted_at: stamp })),
              }
            : before,
        );
        expect(hit).toHaveBeenCalledOnce();
      },
    );
    it('refuses ' + scope + ' after lease replacement', async () => {
      const before = await snapshot();
      const lease = join(temp, '.tauri-dev-shell-owner');
      renameSync(lease, lease + '.old');
      writeFileSync(lease, 'synthetic', { mode: 0o600 });
      await expect(chat.clear(scope, target(scope))).rejects.toThrow();
      expect(await snapshot()).toEqual(before);
    });
  }
  it('does not commit a trigger-induced change to another event or an earlier stamp', async () => {
    await chat.clear('chat:clear', workspace);
    await load(chat);
    await Promise.all([
      start(chat, 2, undefined, 'again'),
      vi.advanceTimersByTimeAsync(10000),
    ]);
    await load(chat);
    const before = await snapshot();
    await sql`CREATE TEMP TRIGGER tamper AFTER UPDATE OF reverted_at ON turns WHEN NEW.idx=1 BEGIN UPDATE turns SET reverted_at=1 WHERE idx=0; END`.execute(
      db,
    );
    await expect(chat.clear('chat:clear', workspace)).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
    await sql`DROP TRIGGER tamper`.execute(db);
    await load(chat);
    await sql`CREATE TEMP TRIGGER tamper AFTER UPDATE OF reverted_at ON turns BEGIN UPDATE events SET payload_json='{}'; END`.execute(
      db,
    );
    await expect(chat.clear('chat:clear', workspace)).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });
  it.each([
    'zero',
    'negative',
    'fractional',
    'unsafe',
    'bytes',
    'json',
    'session',
    'streaming',
    'orphan',
    'index',
    'owner',
  ])('rejects %s corruption of cleared history on restart', async (mode) => {
    await chat.clear('chat:clear', workspace);
    const changes = {
      zero: sql`UPDATE turns SET reverted_at=0`,
      negative: sql`UPDATE turns SET reverted_at=-1`,
      fractional: sql`UPDATE turns SET reverted_at=1.5`,
      unsafe: sql`UPDATE turns SET reverted_at=9007199254740992`,
      bytes: sql`UPDATE events SET payload_json=payload_json||' '`,
      json: sql`UPDATE events SET payload_json='invalid'`,
      session: sql`UPDATE turns SET session_id='bad'`,
      streaming: sql`UPDATE turns SET status='streaming', ended_at=NULL`,
      orphan: sql`UPDATE events SET turn_id='01923456-aaaa-7abc-8bcd-0123456789ac'`,
      index: sql`UPDATE turns SET idx=2`,
      owner: sql`UPDATE turns SET context_id='01923456-aaaa-7abc-8bcd-0123456789ac'`,
    };
    if (mode === 'orphan' || mode === 'owner')
      await sql`PRAGMA foreign_keys=OFF`.execute(db);
    await changes[mode as keyof typeof changes].execute(db);
    const before = await snapshot();
    await expect(reopen()).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });
  it.each(['turns', 'events', 'bytes', 'byte edge'])(
    'enforces the retained %s budget across clear, close and restart',
    async (budget) => {
      const text = budget.startsWith('byte')
        ? '"'.repeat(budget === 'byte edge' ? 971 : 1024)
        : 'test';
      for (let n = 2; n <= 32; n++) {
        const done = start(chat, n, undefined, text).then(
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
        if (!(await done)) break;
        await load(chat);
      }
      await load(chat);
      const { turns, events } = await snapshot();
      const bytes = Buffer.byteLength(
        JSON.stringify({ turns: await load(chat) }),
      );
      if (budget === 'turns') expect(turns).toHaveLength(32);
      if (budget === 'events') expect(events.length + 6).toBeGreaterThan(128);
      if (budget.startsWith('byte')) {
        // A UUID occupies 34 more bytes than JSON null. This request would fit
        // only if closing the cleared tab refunded the context IDs.
        if (budget === 'byte edge')
          expect(
            bytes +
              Buffer.byteLength(JSON.stringify(text)) +
              2560 +
              128 -
              34 * turns.length,
          ).toBeLessThanOrEqual(65536);
        expect(
          bytes + Buffer.byteLength(JSON.stringify(text)) + 2560 + 128,
        ).toBeGreaterThan(65536);
        expect(events.length + 6).toBeLessThanOrEqual(128);
      }
      await chat.clear('chat:clear', workspace);
      expect(await load(chat)).toEqual([]);
      await chat.edit('chat:contexts:close', { contextId });
      const restarted = await reopen();
      expect(await load(restarted)).toEqual([]);
      const before = await snapshot();
      expect(before.turns).toHaveLength(turns.length);
      expect(before.events).toEqual(events);
      await Promise.all([
        expect(start(restarted, 33, undefined, text)).rejects.toThrow(),
        vi.advanceTimersByTimeAsync(10000),
      ]);
      expect(await snapshot()).toEqual(before);
    },
  );
});
