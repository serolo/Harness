import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { TurnsRepo } from '../db/repos/turns';
import { removeTestDirectory } from '../test-utils';
import { openOrdinaryChat } from './devShellOrdinaryChat';
import { DevShellChatStream } from './devShellChatStream';
import { ordinarySnapshot } from './devShellChatStreamStore';

const workspaceId = 'dev-workspace';
const message = 'Synthetic 🐙 request';
const prompt =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const streamId = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

describe('committed ordinary Resume crash windows', () => {
  let temp: string;
  let cleanup: string;
  let db: AppDatabase;
  let file: string;
  let contextId: string;
  let source: string;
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
    cleanup = mkdtempSync(join(tmpdir(), 'ordinary-resume-'));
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
    const chat = await openOrdinaryChat(db, guard, emit, 1, temp);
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
    source = turns[0].id;
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await db.destroy();
    removeTestDirectory(cleanup);
  });

  it.each([
    ['before', 0, 'interrupted'],
    ['started', 1, 'interrupted'],
    ['delta', 2, 'interrupted'],
    ['terminal', 5, 'completed'],
  ] as const)(
    'recovers only the commit visible at %s',
    async (phase, count, status) => {
      // Copy at a quiescent barrier, including the WAL. The generation-two
      // reader cannot see later writes or shutdown cleanup by the first writer.
      const copy = join(temp, 'snapshot.db');
      const observeResume = vi.fn();
      const first = new DevShellChatStream(
        db,
        guard,
        emit,
        {
          stream: true,
          ordinary: true,
          observeResume,
          streamBarrier: async (where) => {
            if (where !== phase) return;
            copyFileSync(file, copy);
            if (existsSync(file + '-wal'))
              copyFileSync(file + '-wal', copy + '-wal');
          },
        },
        await ordinarySnapshot(db),
      );
      const original = await load(first);
      await Promise.all([
        start(first, 2, source),
        vi.advanceTimersByTimeAsync(10000),
      ]);
      expect(observeResume).toHaveBeenCalledExactlyOnceWith({
        sessionId: null,
        recovered: true,
        prompt: [
          'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
          'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
          '',
          '<recovered_conversation_json>',
          JSON.stringify([
            { role: 'user', content: message },
            { role: 'assistant', content: 'Development ' },
          ]),
          '</recovered_conversation_json>',
          '',
          'Current user message:',
          prompt,
        ].join('\n'),
      });
      expect(existsSync(copy)).toBe(true);
      await db.destroy();
      db = openDbAtPath(copy);
      const commits = () =>
        db
          .selectFrom('events')
          .selectAll()
          .orderBy('ts')
          .orderBy('id')
          .execute();
      const raw = await commits();
      expect(raw).toHaveLength(2 + count);
      const states = () =>
        db
          .selectFrom('turns')
          .select(['id', 'status'])
          .orderBy('idx')
          .execute();
      const before = await states();
      expect(before.at(-1)?.status).toBe(
        phase === 'started' || phase === 'delta' ? 'streaming' : status,
      );
      const reconcile = vi.spyOn(
        TurnsRepo.prototype,
        'reconcileInterruptedChats',
      );
      const next = await openOrdinaryChat(db, guard, emit, 2);
      expect(reconcile).toHaveBeenCalledOnce();
      const expectedWorkspaceStatus =
        phase === 'before' ? 'idle' : 'needs_attention';
      expect(
        (
          await db
            .selectFrom('workspaces')
            .select('status')
            .executeTakeFirstOrThrow()
        ).status,
      ).toBe(expectedWorkspaceStatus);
      const turns = await load(next);
      await vi.advanceTimersByTimeAsync(30000);
      expect(await commits()).toEqual(raw);
      expect(turns[0]).toEqual(original[0]);
      expect(turns).toHaveLength(count ? 2 : 1);
      expect(turns.at(-1)?.status).toBe(status);
      expect(turns.map((t) => t.id)).toEqual(before.map((t) => t.id));
      if (count) {
        expect(turns[1].events.map((e) => e.event)).toEqual(
          [
            { kind: 'user_message', text: prompt },
            ...['Development ', 'offline ', 'reply ', 'ready.'].map(
              (delta) => ({ kind: 'text', delta }),
            ),
          ].slice(0, count),
        );
        await expect(start(next, 3, source)).rejects.toThrow();
        await load(next);
      }
      const latest = turns.at(-1)!.id;
      if (status === 'completed')
        await expect(start(next, 4, latest)).rejects.toThrow();
      else {
        await Promise.all([
          start(next, 4, latest),
          vi.advanceTimersByTimeAsync(10000),
        ]);
        const final = await load(next);
        expect(final).toHaveLength(turns.length + 1);
        expect(final.at(-1)?.status).toBe('completed');
      }
    },
  );

  it('treats literal Resume text as ordinary Send with no source', async () => {
    const observeResume = vi.fn();
    const chat = new DevShellChatStream(
      db,
      guard,
      emit,
      { stream: true, ordinary: true, observeResume },
      await ordinarySnapshot(db),
    );
    await load(chat);
    await Promise.all([start(chat, 2), vi.advanceTimersByTimeAsync(10000)]);
    expect((await load(chat))[1].status).toBe('completed');
    expect(observeResume).not.toHaveBeenCalled();
  });
  it('refuses a replaced lease between the eligible read and the start', async () => {
    const chat = await openOrdinaryChat(db, guard, emit, 2, temp);
    await load(chat);
    const lease = join(temp, '.tauri-dev-shell-owner');
    renameSync(lease, lease + '.old');
    writeFileSync(lease, 'synthetic', { mode: 0o600 });
    await expect(start(chat, 2, source)).rejects.toThrow();
    expect(await db.selectFrom('turns').selectAll().execute()).toHaveLength(1);
  });
});
