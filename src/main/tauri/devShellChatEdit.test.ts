import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatContextRecord } from '@shared/models';
import type { ChatHistory } from '@shared/ipc';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { removeTestDirectory } from '../test-utils';
import { DevShellChat } from './devShellChat';
import { seedChatProfile } from './devShellChatSeed';
import type { DevShellWorkspaceSession } from './devShellWorkspace';

const workspaceId = 'dev-workspace';
const empty = 'dev-empty';
const create = 'chat:contexts:create';
const rename = 'chat:contexts:rename';
const close = 'chat:contexts:close';

describe('editing disposable manual chat tabs', () => {
  let root: string;
  let file: string;
  let db: AppDatabase;
  let session: DevShellChat;
  let queue: Promise<void>;
  const emit = vi.fn();
  const verify = vi.fn(async () => {});
  const guard: Pick<DevShellWorkspaceSession, 'withFixtureWorkspace'> = {
    withFixtureWorkspace<T>(
      id: string,
      use: (path: string, verify: () => Promise<void>) => Promise<T>,
    ) {
      const result = queue.then(() => use(id, verify));
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  async function open() {
    db = openDbAtPath(file);
    session = await DevShellChat.open(db, guard, emit, { edit: true });
  }
  async function restart() {
    await db.destroy();
    await open();
  }
  function invoke(route: string, payload: unknown) {
    return session.invoke(route, payload, 'main');
  }
  function tabs(id = workspaceId) {
    return invoke('chat:contexts:list', { workspaceId: id }) as Promise<
      ChatContextRecord[]
    >;
  }
  function history() {
    return invoke('chat:history', { workspaceId }) as Promise<ChatHistory>;
  }
  const stored = async () => ({
    tabs: await db
      .selectFrom('chat_contexts')
      .selectAll()
      .orderBy('id')
      .execute(),
    turns: await db.selectFrom('turns').selectAll().orderBy('id').execute(),
    events: await db.selectFrom('events').selectAll().orderBy('id').execute(),
  });
  beforeEach(async () => {
    queue = Promise.resolve();
    emit.mockClear();
    verify.mockReset();
    root = mkdtempSync(join(tmpdir(), 'tab-edit-'));
    const dir = (name: string) => {
      const path = join(realpathSync(root), name);
      mkdirSync(path);
      return path;
    };
    const profile = dir('profile');
    await seedChatProfile(
      profile,
      dir('repo'),
      dir('development'),
      dir('empty'),
    );
    file = join(profile, 'app.db');
    await open();
  });
  afterEach(async () => {
    await db.destroy();
    removeTestDirectory(root);
  });
  it('persists trimmed duplicate labels and stable positions without inheriting history', async () => {
    const [first, second] = await tabs();
    const original = await history();
    const fresh = (await invoke(create, {
      workspaceId,
      label: '  Research ',
      initialSessionId: null,
    })) as ChatContextRecord;
    expect(fresh).toMatchObject({
      workspaceId,
      label: 'Research',
      position: 2,
      initialSessionId: null,
      initialModel: null,
      initialHarness: null,
      forkSession: false,
    });
    expect([first.id, second.id]).not.toContain(fresh.id);
    const exact = '🙂'.repeat(64);
    await invoke(rename, { contextId: fresh.id, label: exact });
    expect(await tabs()).toEqual([first, second, { ...fresh, label: exact }]);
    await restart();
    expect(await tabs()).toEqual([first, second, { ...fresh, label: exact }]);
    expect(await history()).toEqual(original);
    expect(emit).toHaveBeenCalledTimes(1);
  });
  it('serializes closing the final tab against a duplicate close and concurrent first reads', async () => {
    const [last] = await tabs(empty);
    const closing = invoke(close, { contextId: last.id });
    const duplicate = invoke(close, { contextId: last.id });
    const reads = Array.from({ length: 4 }, () => tabs(empty));
    await Promise.all([closing, duplicate]);
    const current = await tabs(empty);
    expect(current).toEqual([
      expect.objectContaining({ label: 'Untitled', position: 0 }),
    ]);
    expect(current[0].id).not.toBe(last.id);
    for (const records of await Promise.all(reads))
      expect(records).toEqual(current);
    await restart();
    expect(await tabs(empty)).toEqual(current);
    await expect(
      invoke(rename, { contextId: last.id, label: 'obsolete' }),
    ).rejects.toThrow();
  });
  it('enforces capacity inside the same serialized operation as insertion', async () => {
    const start = await tabs();
    const attempts = await Promise.allSettled(
      Array.from({ length: 10 }, () => invoke(create, { workspaceId })),
    );
    expect(
      attempts.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(6);
    const rows = await tabs();
    expect(rows.slice(0, 2)).toEqual(start);
    expect(rows.map((t) => t.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(new Set(rows.map((t) => t.id)).size).toBe(8);
    expect(rows.slice(2).every((t) => t.label === 'Untitled')).toBe(true);
    await invoke(close, { contextId: rows[2].id });
    const next = (await invoke(create, {
      workspaceId,
      label: '  ',
    })) as ChatContextRecord;
    expect(next).toMatchObject({ label: 'Untitled', position: 8 });
    await restart();
    expect((await tabs()).map((t) => t.position)).toEqual([
      0, 1, 3, 4, 5, 6, 7, 8,
    ]);
  });
  it('denies writes in the viewer and rejects foreign owners, malformed selectors, seeds and invalid raw labels', async () => {
    const [first] = await tabs();
    const before = await stored();
    const contextId = first.id;
    const viewer = await DevShellChat.open(db, guard, emit);
    for (const [route, req] of [
      [create, { workspaceId }],
      [rename, { contextId, label: 'X' }],
      [close, { contextId }],
    ] as const) {
      await expect(viewer.invoke(route, req, 'main')).rejects.toThrow();
      await expect(session.invoke(route, req, 'foreign')).rejects.toThrow();
      for (const invalid of [
        null,
        [],
        {},
        Object.create(req),
        { ...req, path: 'outside' },
        { ...req, [Symbol()]: true },
      ]) {
        await expect(invoke(route, invalid)).rejects.toThrow();
      }
    }
    for (const malformed of [
      { workspaceId: 'foreign' },
      { workspaceId, initialSessionId: 'seed' },
      { workspaceId, forkSession: true },
      { workspaceId, initialModel: 'seed' },
      { workspaceId, contextId },
    ]) {
      await expect(invoke(create, malformed)).rejects.toThrow();
    }
    for (const id of [
      'task:job',
      'unknown',
      '00000000-0000-7000-8000-000000000001',
    ]) {
      await expect(invoke(close, { contextId: id })).rejects.toThrow();
      await expect(
        invoke(rename, { contextId: id, label: 'X' }),
      ).rejects.toThrow();
    }
    for (const label of [
      null,
      1,
      '\ud800',
      '\udfff',
      'x\n',
      'x\r',
      '\u0000',
      'a\u0085',
      '\u2028',
      '\u2029',
      '🙂'.repeat(64) + 'x',
      ' ' + 'a'.repeat(256),
    ]) {
      await expect(invoke(create, { workspaceId, label })).rejects.toThrow();
      await expect(invoke(rename, { contextId, label })).rejects.toThrow();
    }
    for (const label of ['', '   '])
      await expect(invoke(rename, { contextId, label })).rejects.toThrow();
    expect(await stored()).toEqual(before);
    expect(emit).not.toHaveBeenCalled();
  });
  it('detaches only the closed tab and keeps exact sparse indexes, original turn data and all events after restart', async () => {
    const [first, second] = await tabs();
    const before = await stored();
    const visible = await history();
    await invoke(close, { contextId: second.id });
    await restart();
    expect(await tabs()).toEqual([first]);
    expect((await history()).turns).toEqual([
      visible.turns[0],
      visible.turns[2],
    ]);
    const after = await stored();
    expect(after.events).toEqual(before.events);
    expect(after.turns).toEqual(
      before.turns.map((t) =>
        t.context_id === second.id ? { ...t, context_id: null } : t,
      ),
    );
    const [done, stale] = await Promise.allSettled([
      invoke(close, { contextId: first.id }),
      invoke(rename, { contextId: first.id, label: 'Late' }),
    ]);
    expect(done.status).toBe('fulfilled');
    expect(stale.status).toBe('rejected');
    const replacement = await tabs();
    expect(replacement).toEqual([
      expect.objectContaining({ label: 'Untitled', position: 0 }),
    ]);
    expect([first.id, second.id]).not.toContain(replacement[0].id);
    await restart();
    expect(await tabs()).toEqual(replacement);
    expect(await history()).toEqual({ turns: [] });
    const final = await stored();
    expect(final.events).toEqual(before.events);
    expect(final.turns).toEqual(
      before.turns.map((t) => ({ ...t, context_id: null })),
    );
  });
  it('rejects a foreign workspace linked to a legitimate tab and leaves both intact', async () => {
    const [tab] = await tabs();
    await db
      .updateTable('turns')
      .set({ workspace_id: empty })
      .where('idx', '=', 0)
      .execute();
    const before = await stored();
    await expect(invoke(close, { contextId: tab.id })).rejects.toThrow();
    expect(await stored()).toEqual(before);
  });
  it('rolls back a mutation on checkout replacement before commit', async () => {
    const [tab] = await tabs();
    const before = await stored();
    verify
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('checkout replaced'));
    await expect(
      invoke(rename, { contextId: tab.id, label: 'forbidden' }),
    ).rejects.toThrow();
    expect(await stored()).toEqual(before);
  });
  it.each(['DELETE', 'INSERT'] as const)(
    'rolls back detached turns and tab changes when %s fails',
    async (operation) => {
      const [first, second] = await tabs();
      await invoke(close, { contextId: second.id });
      const before = await stored();
      if (operation === 'DELETE') {
        await sql`CREATE TEMP TRIGGER fault BEFORE DELETE ON chat_contexts BEGIN SELECT RAISE(ABORT,'private-trigger-error'); END`.execute(
          db,
        );
      } else {
        await sql`CREATE TEMP TRIGGER fault BEFORE INSERT ON chat_contexts BEGIN SELECT RAISE(ABORT,'private-trigger-error'); END`.execute(
          db,
        );
      }
      await expect(invoke(close, { contextId: first.id })).rejects.toThrow(
        /^((?!private-trigger-error).)*$/,
      );
      expect(await stored()).toEqual(before);
      await restart();
      expect(await tabs()).toEqual([first]);
      expect(await stored()).toEqual(before);
    },
  );
  it.each(['before', 'after'] as const)(
    'reopens authoritative labels after losing a response %s commit',
    async (phase) => {
      session = await DevShellChat.open(db, guard, emit, {
        edit: true,
        editBarrier: async (current) => {
          if (current === phase) throw new Error('interrupted');
        },
      });
      const [tab] = await tabs();
      const req = { contextId: tab.id, label: 'Crash proof' };
      await expect(invoke(rename, req)).rejects.toThrow();
      await restart();
      await expect(invoke(rename, req)).rejects.toThrow();
      expect((await tabs())[0]).toEqual({
        ...tab,
        label: phase === 'before' ? tab.label : req.label,
      });
    },
  );
  it('rejects a corrupt stored label on read and on restart', async () => {
    const [tab] = await tabs();
    await db
      .updateTable('chat_contexts')
      .set({ label: 'a'.repeat(257) })
      .where('id', '=', tab.id)
      .execute();
    await expect(tabs()).rejects.toThrow();
    await expect(restart()).rejects.toThrow();
  });
});
