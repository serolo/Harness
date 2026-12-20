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
import { DevShellChatStream } from './devShellChatStream';

const workspaceId = 'dev-workspace';
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

describe('disposable SQLite example and fork commits', () => {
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
  for (const op of ['example', 'fork'] as const) {
    const prepare = async () =>
      op === 'example' ? workspace : (await seed()).target;
    it.each(['before', 'during', 'after'])(
      'recovers only complete commits for ' + op + '-%s',
      async (window) => {
        const request = await prepare();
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
              if (phase === op + '-' + window) {
                hit();
                throw new Error('fault');
              }
            },
          },
          await ordinarySnapshot(db),
        );
        await load(fault);
        await expect(fault[op](request, 'main:1')).rejects.toThrow();
        expect(hit).toHaveBeenCalledOnce();
        await expect(fault[op](request, 'main:1')).rejects.toThrow();
        const restarted = await reopen();
        await expect(restarted[op](request, 'main:1')).rejects.toThrow();
        await load(restarted);
        const after = await snapshot();
        if (window !== 'after') expect(after).toEqual(before);
        else {
          expect(after.tabs).toHaveLength(before.tabs.length + 1);
          expect(after.tabs.slice(0, -1)).toEqual(before.tabs);
          expect(after.turns).toHaveLength(1);
          expect(after.events).toHaveLength(5);
          if (op === 'fork') {
            expect(after.turns).toEqual(before.turns);
            expect(after.events).toEqual(before.events);
            expect(after.tabs.at(-1)?.initial_session_id).toBe(
              before.turns[0].session_id,
            );
          }
        }
        expect(emit).not.toHaveBeenCalled();
      },
    );
    it('refuses ' + op + ' after lease replacement', async () => {
      const request = await prepare();
      const before = await snapshot();
      const lease = join(temp, '.tauri-dev-shell-owner');
      renameSync(lease, lease + '.old');
      writeFileSync(lease, 'synthetic', { mode: 0o600 });
      await expect(chat[op](request, 'main:1')).rejects.toThrow();
      expect(await snapshot()).toEqual(before);
    });
    it(
      'rolls back ' +
        op +
        ' when an insert trigger rewrites an unrelated checkpoint',
      async () => {
        await Promise.all([start(chat, 1), vi.advanceTimersByTimeAsync(10000)]);
        await load(chat);
        await checkpoint();
        const request = await prepare();
        const before = await snapshot();
        await sql`CREATE TEMP TRIGGER tamper AFTER INSERT ON chat_contexts BEGIN UPDATE checkpoints SET created_at=created_at+1; END`.execute(
          db,
        );
        await expect(chat[op](request, 'main:1')).rejects.toThrow();
        expect(await snapshot()).toEqual(before);
        await sql`DROP TRIGGER tamper`.execute(db);
        await load(chat);
        const added = await chat[op](request, 'main:1');
        const committed = await snapshot();
        expect(committed.tabs).toHaveLength(before.tabs.length + 1);
        expect(committed.tabs.at(-1)?.id).toBe(added.id);
        expect(committed.checkpoints).toEqual(before.checkpoints);
      },
    );
  }
  it('changes the private witness when a cleared example moves to an empty sibling on restart', async () => {
    const { source, target } = await seed();
    const sibling = contextId;
    expect(sibling).not.toBe(source.id);
    await chat.clear('chat:clearContext', {
      workspaceId,
      contextId: source.id,
    });
    const witness = async () => {
      await chat.read(workspaceId, true, 'main:1');
      const history = (await chat.read(
        workspaceId,
        false,
        'main:1',
        true,
      )) as ChatHistory & {
        ordinaryExampleWitness: {
          digest: string;
          owner: string | null;
          detached: boolean;
          cleared: boolean;
        };
      };
      expect(history.turns).toEqual([]);
      return history.ordinaryExampleWitness;
    };
    const original = await witness();
    await sql`UPDATE turns SET context_id=${sibling} WHERE id=${target.turnId}`.execute(
      db,
    );
    chat = await reopen();
    const moved = await witness();
    expect(moved).not.toEqual(original);
    const owner = (id: string) => createHash('sha256').update(id).digest('hex');
    expect(original).toMatchObject({
      owner: owner(source.id),
      cleared: true,
      detached: false,
    });
    expect(moved).toEqual({ ...original, owner: owner(sibling) });
    await chat.edit('chat:contexts:close', { contextId: sibling });
    expect(await witness()).toEqual({
      ...original,
      owner: null,
      detached: true,
    });
  });
  it.each(['context', 'workspace', 'detach'])(
    'retains an inert seed across %s source loss and restart',
    async (scope) => {
      const { source, target } = await seed();
      const child = await chat.fork(target, 'main:1');
      await load(chat);
      await checkpoint();
      const before = await snapshot();
      if (scope === 'detach')
        await chat.edit('chat:contexts:close', { contextId: source.id });
      else if (scope === 'context')
        await chat.clear('chat:clearContext', {
          workspaceId,
          contextId: source.id,
        });
      else await chat.clear('chat:clear', workspace);
      chat = await reopen();
      expect(await load(chat)).toEqual([]);
      await expect(chat.fork(target, 'main:1')).rejects.toThrow();
      await load(chat);
      await expect(chat.example(workspace, 'main:1')).rejects.toThrow();
      await load(chat);
      contextId = child.id;
      await expect(start(chat, 1)).rejects.toThrow();
      const after = await snapshot();
      expect(after.checkpoints).toEqual(before.checkpoints);
      expect(after.events).toEqual(before.events);
      expect(after.tabs.at(-1)).toEqual(before.tabs.at(-1));
      expect(after.turns).toEqual([
        {
          ...before.turns[0],
          ...(scope === 'detach'
            ? { context_id: null }
            : { reverted_at: expect.any(Number) }),
        },
      ]);
      if (scope !== 'detach') {
        await load(chat);
        contextId = source.id;
        await Promise.all([start(chat, 2), vi.advanceTimersByTimeAsync(10000)]);
        expect(await load(chat)).toMatchObject([
          { idx: 1, sessionId: null, harness: null, model: null },
        ]);
      }
    },
  );
  it.each(['marker', 'model', 'bytes', 'seed', 'claim', 'moved'])(
    'rejects %s tampering with hidden history on restart',
    async (kind) => {
      const { target } = await seed();
      const child = await chat.fork(target, 'main:1');
      await load(chat);
      await chat.clear('chat:clear', workspace);
      const edits = {
        marker: sql`UPDATE turns SET session_id='offline48-'||lower(hex(zeroblob(32)))`,
        model: sql`UPDATE turns SET model='other'`,
        bytes: sql`UPDATE events SET payload_json=payload_json||' '`,
        seed: sql`UPDATE chat_contexts SET initial_model=NULL WHERE fork_session=1`,
        claim: sql`UPDATE chat_contexts SET fork_session=0 WHERE fork_session=1`,
        moved: sql`UPDATE turns SET context_id=${child.id}`,
      };
      await edits[kind as keyof typeof edits].execute(db);
      const before = await snapshot();
      await expect(reopen()).rejects.toThrow();
      expect(await snapshot()).toEqual(before);
    },
  );
  it('charges cleared events against example capacity after restart', async () => {
    for (let i = 1; i <= 25; i++) {
      await Promise.all([start(chat, i), vi.advanceTimersByTimeAsync(10000)]);
      await load(chat);
    }
    await chat.clear('chat:clear', workspace);
    chat = await reopen();
    expect(await load(chat)).toEqual([]);
    const before = await snapshot();
    expect(before.events).toHaveLength(125);
    await expect(chat.example(workspace, 'main:1')).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });
});
