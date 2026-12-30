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
import type { DevShellChatStream } from './devShellChatStream';

const workspaceId = 'dev-workspace';
const message = 'Synthetic 🐙 request';
const prompt =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

describe('disposable SQLite tab commits', () => {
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
    cleanup = mkdtempSync(join(tmpdir(), 'ordinary-tabs-'));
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
  const close = 'chat:contexts:close';
  it('rolls back detachment if bootstrap of the final tab fails', async () => {
    const before = await snapshot();
    await sql`CREATE TEMP TRIGGER fail_replacement BEFORE INSERT ON chat_contexts BEGIN SELECT RAISE(ABORT,'synthetic fault'); END`.execute(
      db,
    );
    await expect(chat.edit(close, { contextId })).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
    const next = await reopen();
    expect(await load(next)).toHaveLength(1);
    expect(await snapshot()).toEqual(before);
  });
  it('bootstraps exactly one unseeded replacement and retains every orphan byte across restart', async () => {
    const before = await snapshot();
    const original = contextId;
    await chat.edit(close, { contextId });
    const next = await reopen();
    expect(await load(next)).toEqual([]);
    expect(contextId).not.toEqual(original);
    const after = await snapshot();
    expect(after.tabs).toMatchObject([
      {
        id: contextId,
        position: 0,
        label: 'Untitled',
        initial_session_id: null,
      },
    ]);
    expect(after.events).toEqual(before.events);
    expect(after.turns).toEqual([{ ...before.turns[0], context_id: null }]);
    await Promise.all([
      start(next, 2, undefined, 'new prompt'),
      vi.advanceTimersByTimeAsync(10000),
    ]);
    expect(await load(next)).toMatchObject([
      { contextId, idx: 1, sessionId: null, status: 'completed' },
    ]);
    expect((await snapshot()).turns[0]).toEqual(after.turns[0]);
  });
  it.each(['bytes', 'streaming', 'seed', 'position'])(
    'rejects %s tampering on restart even with hidden history',
    async (mode) => {
      await chat.edit(close, { contextId });
      if (mode === 'bytes')
        await sql`UPDATE events SET payload_json=payload_json||' '`.execute(db);
      if (mode === 'streaming')
        await sql`UPDATE turns SET status='streaming', ended_at=NULL`.execute(
          db,
        );
      if (mode === 'seed')
        await sql`UPDATE chat_contexts SET initial_session_id='forged'`.execute(
          db,
        );
      if (mode === 'position')
        await sql`UPDATE chat_contexts SET position=-1`.execute(db);
      const before = await snapshot();
      await expect(reopen()).rejects.toThrow();
      expect(await snapshot()).toEqual(before);
    },
  );
  it('rejects a replacement lease even when its bytes match', async () => {
    const before = await snapshot();
    const lease = join(temp, '.tauri-dev-shell-owner');
    renameSync(lease, lease + '.old');
    writeFileSync(lease, 'synthetic', { mode: 0o600 });
    await expect(chat.edit(close, { contextId })).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });
  it('does not reset the retained-turn budget by closing the last tab', async () => {
    for (let n = 2; n <= 32; n++) {
      const done = start(chat, n, undefined, 'test');
      await vi.advanceTimersByTimeAsync(500);
      chat.interrupt(
        'main',
        { workspaceId, contextId, streamId: streamId(n) },
        false,
      );
      await Promise.all([done, vi.advanceTimersByTimeAsync(200)]);
      await load(chat);
    }
    await chat.edit(close, { contextId });
    expect(await load(chat)).toEqual([]);
    const before = await snapshot();
    expect(before.turns).toHaveLength(32);
    await Promise.all([
      expect(start(chat, 33)).rejects.toThrow(),
      vi.advanceTimersByTimeAsync(10000),
    ]);
    expect(await snapshot()).toEqual(before);
  });
});
