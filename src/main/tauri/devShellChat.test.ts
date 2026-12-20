import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import type { ChatHistory } from '@shared/ipc';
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

describe('chat fixture under a single disposable database owner', () => {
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
  function open() {
    return DevShellChat.open(db, guarded, emit);
  }
  function workspace() {
    return new WorkspacesRepo(db).getById(id);
  }
  async function restart() {
    await db.destroy();
    db = openDbAtPath(file);
    return open();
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
    vi.restoreAllMocks();
    await db.destroy();
    removeTestDirectory(temporary);
  });

  it('recovers once per boot before reads and acknowledges viewing only once, after commit', async () => {
    const recover = vi.spyOn(TurnsRepo.prototype, 'reconcileInterruptedChats');
    const session = await open();
    expect(recover).toHaveBeenCalledTimes(1);
    expect(await workspace()).toMatchObject({ status: 'needs_attention' });
    expect(emit).not.toHaveBeenCalled();
    const tabs = (await session.invoke(
      list,
      selected,
      'main',
    )) as ChatContextRecord[];
    expect(tabs.map((t) => t.label)).toEqual(['Research', 'Delivery']);
    expect(await workspace()).toMatchObject({ status: 'needs_attention' });
    const [first, second] = await Promise.all([
      session.invoke(history, selected, 'main'),
      session.invoke(history, selected, 'main'),
    ]);
    expect(first).toEqual(second);
    const { turns } = first as ChatHistory;
    expect(
      turns.map((turn) => [turn.idx, turn.status, turn.contextId]),
    ).toEqual([
      [0, 'completed', tabs[0].id],
      [1, 'completed', tabs[1].id],
      [2, 'interrupted', tabs[0].id],
    ]);
    expect(turns[2].endedAt).toBe(turns[2].events.at(-1)?.ts);
    expect(turns[0].events.map((e) => e.event)).toEqual([
      { kind: 'user_message', text: 'Review the design.' },
      { kind: 'text', delta: 'The queue ' },
      { kind: 'text', delta: 'is ready.' },
    ]);
    expect(emit.mock.calls).toEqual([
      ['workspace:status', { workspaceId: id, status: 'idle' }],
    ]);
    expect(await workspace()).toMatchObject({ status: 'idle' });
    expect(recover).toHaveBeenCalledTimes(1);
    const reopened = await restart();
    expect(recover).toHaveBeenCalledTimes(2);
    expect(await reopened.invoke(history, selected, 'main')).toEqual(first);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalled();
  });

  it('rolls back reconciliation on status failure instead of committing an interruption with no attention marker', async () => {
    const repo = new TurnsRepo(db);
    const original = await repo.listByWorkspace(id);
    vi.spyOn(WorkspacesRepo.prototype, 'setStatus').mockRejectedValueOnce(
      new Error('synthetic busy'),
    );
    await expect(open()).rejects.toThrow();
    expect(await repo.listByWorkspace(id)).toEqual(original);
    expect(await workspace()).toMatchObject({ status: 'working' });
    expect(emit).not.toHaveBeenCalled();
  });

  it('serializes concurrent first mounts and preserves a single empty workspace tab after restart', async () => {
    const session = await open();
    const first = await Promise.all(
      Array.from({ length: 8 }, () =>
        session.invoke(list, emptyRequest, 'main'),
      ),
    );
    expect(first[0]).toEqual([
      expect.objectContaining({
        workspaceId: empty,
        position: 0,
        label: 'Untitled',
        initialSessionId: null,
      }),
    ]);
    for (const result of first) expect(result).toEqual(first[0]);
    expect(await session.invoke(history, emptyRequest, 'main')).toEqual({
      turns: [],
    });
    const reopened = await restart();
    expect(await reopened.invoke(list, emptyRequest, 'main')).toEqual(first[0]);
    const rows = await db
      .selectFrom('chat_contexts')
      .select('id')
      .where('workspace_id', '=', empty)
      .execute();
    expect(rows).toHaveLength(1);
    expect(await workspace()).toMatchObject({ status: 'needs_attention' });
  });

  it('never grants forged owners, selectors, or writes even with an otherwise valid checkout', async () => {
    const session = await open();
    for (const req of [
      null,
      [],
      {},
      { workspaceId: 'other' },
      { workspaceId: id + ' ' },
      { workspaceId: empty, contextId: 'anything' },
      { workspaceId: empty, path: '../' },
    ]) {
      await expect(session.invoke(list, req, 'main')).rejects.toMatchObject({
        code: 'invalid_input',
      });
    }
    await expect(
      session.invoke(history, selected, 'foreign'),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    for (const route of [
      'chat:clear',
      'chat:contexts:create',
      'chat:contexts:close',
      'turn:start',
    ]) {
      await expect(
        session.invoke(route, emptyRequest, 'main'),
      ).rejects.toMatchObject({ code: 'conflict' });
    }
    expect(
      await db
        .selectFrom('chat_contexts')
        .select('id')
        .where('workspace_id', '=', empty)
        .execute(),
    ).toEqual([]);
    expect(await workspace()).toMatchObject({ status: 'needs_attention' });
    expect(emit).not.toHaveBeenCalled();
  });

  it('leaves task and reverted streams untouched and excludes them from manual history', async () => {
    const repo = new TurnsRepo(db);
    const [manual] = await repo.listByWorkspace(id);
    const task = await repo.create({
      workspaceId: id,
      idx: 3,
      status: 'streaming',
    });
    const reverted = await repo.create({
      workspaceId: id,
      idx: 4,
      contextId: manual.contextId,
      status: 'streaming',
    });
    await repo.markRevertedAfter(id, 3);
    const session = await open();
    expect((await repo.getById(task.id))?.status).toBe('streaming');
    expect((await repo.getById(reverted.id))?.status).toBe('streaming');
    const result = (await session.invoke(
      history,
      selected,
      'main',
    )) as ChatHistory;
    expect(result.turns.map((t) => t.idx)).toEqual([0, 1, 2]);
  });

  it('fails closed on replaced workspace identity', async () => {
    const session = await open();
    verify.mockRejectedValueOnce(new Error('replaced checkout'));
    await expect(session.invoke(history, selected, 'main')).rejects.toThrow();
    expect(emit).not.toHaveBeenCalled();
  });

  it('rejects malformed persisted JSON before parsing it on the warning path', async () => {
    const session = await open();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await db
      .updateTable('events')
      .set({ payload_json: 'DO_NOT_ECHO' })
      .where('kind', '=', 'text')
      .execute();
    await expect(
      session.invoke(history, selected, 'main'),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('enforces UTF-8 event limits by bytes and refuses over-limit content instead of truncating', async () => {
    const session = await open();
    const [manual] = await new TurnsRepo(db).listByWorkspace(id);
    const max = '🙂'.repeat(1024);
    const event = await new EventsRepo(db).append({
      turnId: manual.id,
      event: { kind: 'text', delta: max },
      ts: 1001,
    });
    const result = (await session.invoke(
      history,
      selected,
      'main',
    )) as ChatHistory;
    expect(result.turns[0].events.at(-1)).toEqual(event);
    await db
      .updateTable('events')
      .set({ payload_json: JSON.stringify({ kind: 'text', delta: max + 'a' }) })
      .where('id', '=', event.id)
      .execute();
    await expect(
      session.invoke(history, selected, 'main'),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('returns an exact 64 KiB transcript and rejects the first extra byte', async () => {
    const session = await open();
    const [manual] = await new TurnsRepo(db).listByWorkspace(id);
    const events = new EventsRepo(db);
    const ids: string[] = [];
    for (let i = 0; i < 16; i++) {
      const row = await events.append({
        turnId: manual.id,
        event: { kind: 'text', delta: 'x' },
        ts: 1001,
      });
      ids.push(row.id);
    }
    const sample = await session.invoke(history, selected, 'main');
    const room = 65536 - Buffer.byteLength(JSON.stringify(sample));
    const chunk = 1 + Math.floor(room / ids.length);
    const tail = chunk + (room % ids.length);
    expect(tail).toBeLessThan(4096);
    const update = async (id: string, size: number) =>
      db
        .updateTable('events')
        .set({
          payload_json: JSON.stringify({
            kind: 'text',
            delta: 'x'.repeat(size),
          }),
        })
        .where('id', '=', id)
        .execute();
    for (const id of ids) await update(id, chunk);
    await update(ids[0], tail);
    const limit = await session.invoke(history, selected, 'main');
    expect(Buffer.byteLength(JSON.stringify(limit))).toBe(65536);
    await update(ids[0], tail + 1);
    await expect(
      session.invoke(history, selected, 'main'),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it.each(['session', 'tool', 'crossed'])(
    'rejects %s data before returning content or acknowledging a view',
    async (kind) => {
      const session = await open();
      if (kind === 'session') {
        await db
          .updateTable('turns')
          .set({ session_id: 'CANARY' })
          .where('workspace_id', '=', id)
          .execute();
      } else if (kind === 'tool') {
        await db
          .updateTable('events')
          .set({
            payload_json: JSON.stringify({
              kind: 'text',
              delta: 'answer',
              path: 'CANARY',
            }),
          })
          .where('kind', '=', 'text')
          .execute();
      } else {
        const [other] = (await session.invoke(
          list,
          emptyRequest,
          'main',
        )) as ChatContextRecord[];
        await db
          .updateTable('turns')
          .set({ context_id: other.id })
          .where('workspace_id', '=', id)
          .execute();
      }
      await expect(
        session.invoke(history, selected, 'main'),
      ).rejects.toMatchObject({
        code: 'conflict',
        message: expect.not.stringContaining('CANARY'),
      });
      expect(await workspace()).toMatchObject({ status: 'needs_attention' });
      expect(emit).not.toHaveBeenCalled();
    },
  );

  it('rejects a missing required table before the session becomes ready', async () => {
    await sql`DROP TABLE events`.execute(db);
    await expect(open()).rejects.toThrow();
    expect(emit).not.toHaveBeenCalled();
  });
});
