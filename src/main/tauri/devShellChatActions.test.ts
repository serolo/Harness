import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TurnsRepo } from '../db/repos/turns';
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

describe('disposable fork and clear', () => {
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
    session = await DevShellChat.open(db, guard, emit, {
      edit: true,
      actions: 'codex',
    });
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
    root = mkdtempSync(join(tmpdir(), 'chat-actions-'));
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
      'codex',
    );
    file = join(profile, 'app.db');
    await open();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db.destroy();
    removeTestDirectory(root);
  });

  const fork = 'chat:contexts:fork';
  const clear = 'chat:clear';
  const clearContext = 'chat:clearContext';

  it('forks only the persisted final answer into an empty tab and leaves turns unchanged', async () => {
    const rows = await tabs();
    const before = await history();
    const turnId = before.turns[1].id;
    const child = (await invoke(fork, {
      workspaceId,
      turnId,
    })) as ChatContextRecord;
    expect(child).toMatchObject({
      label: 'Forked chat',
      workspaceId,
      position: 2,
      forkSession: true,
      initialSessionId: 'fixture-only-codex',
      initialHarness: 'codex',
      initialModel: 'fixture-model',
    });
    expect(rows.map((t) => t.id)).not.toContain(child.id);
    await restart();
    expect(await tabs()).toEqual([...rows, child]);
    expect(await history()).toEqual(before);
  });
  async function refresh() {
    const rows = await tabs();
    const { turns } = await history();
    return { rows, turns };
  }

  it('preserves the pending seed, rows, checkpoints, sparse indices and earlier stamps when clearing each scope', async () => {
    const [other] = await tabs(empty);
    const { rows, turns } = await refresh();
    const turnId = turns[1].id;
    const contextId = rows[1].id;
    await db
      .insertInto('checkpoints')
      .values({
        id: 'fixture-checkpoint',
        workspace_id: workspaceId,
        turn_id: turnId,
        ref_name: 'refs/checkpoints/mock/1',
        sha: 'abc123',
        created_at: 3,
      })
      .execute();
    const child = await invoke(fork, { workspaceId, turnId });
    await refresh();
    const original = await stored();
    const repo = new TurnsRepo(db);
    expect(await repo.latestSessionId(workspaceId)).toBe('fixture-only-codex');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(5456);
    await expect(
      invoke(clearContext, { workspaceId, contextId }),
    ).resolves.toBeUndefined();
    const kept = [turns[0], turns[2]];
    expect(await refresh()).toEqual({ rows: [...rows, child], turns: kept });
    await expect(invoke(fork, { workspaceId, turnId })).rejects.toThrow();
    expect(await repo.latestSessionId(workspaceId)).toBeUndefined();
    expect(await stored()).toEqual({
      ...original,
      turns: original.turns.map((t) =>
        t.id === turnId ? { ...t, reverted_at: 5456 } : t,
      ),
    });
    clock.mockReturnValue(6600);
    await invoke(clearContext, { workspaceId, contextId });
    await refresh();
    await invoke(clear, { workspaceId });
    await refresh();
    clock.mockReturnValue(7800);
    await invoke(clear, { workspaceId });
    clock.mockRestore();
    await restart();
    expect(await refresh()).toEqual({ rows: [...rows, child], turns: [] });
    expect(await tabs(empty)).toEqual([other]);
    expect(await stored()).toEqual({
      ...original,
      turns: original.turns.map((t) => ({
        ...t,
        reverted_at: t.id === turnId ? 5456 : 6600,
      })),
    });
    expect(await new TurnsRepo(db).nextIdx(workspaceId)).toBe(3);
    expect(
      await db.selectFrom('checkpoints').select('turn_id').execute(),
    ).toEqual([{ turn_id: turnId }]);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('a workspace clear includes detached turns while clearing an empty fork does not touch its source', async () => {
    const { rows, turns } = await refresh();
    const contextId = rows[1].id;
    const turnId = turns[1].id;
    const child = (await invoke(fork, {
      workspaceId,
      turnId,
    })) as ChatContextRecord;
    await refresh();
    await invoke(clearContext, { workspaceId, contextId: child.id });
    expect((await refresh()).turns).toEqual(turns);
    await invoke(close, { contextId });
    await refresh();
    await expect(invoke(fork, { workspaceId, turnId })).rejects.toThrow();
    await expect(
      invoke(clearContext, { workspaceId, contextId }),
    ).rejects.toThrow();
    const detached = (await stored()).turns.find((t) => t.id === turnId);
    expect(detached).toMatchObject({ context_id: null, reverted_at: null });
    await invoke(rename, { contextId: child.id, label: 'survives' });
    await refresh();
    await invoke(clear, { workspaceId });
    await restart();
    expect(await refresh()).toEqual({
      rows: [rows[0], { ...child, label: 'survives' }],
      turns: [],
    });
    expect((await stored()).turns.every((t) => t.reverted_at !== null)).toBe(
      true,
    );
    await invoke(close, { contextId: child.id });
    expect((await refresh()).rows).toEqual([rows[0]]);
  });

  it('rejects partial grants, wrong provider and stale snapshots before dispatch', async () => {
    for (const options of [
      {},
      { edit: true },
      { actions: 'codex' },
      { edit: true, actions: 'claude_code' },
    ] as const)
      await expect(
        DevShellChat.open(db, guard, emit, options),
      ).rejects.toThrow();
    const before = await stored();
    await expect(invoke(clear, { workspaceId })).rejects.toThrow();
    const [, source] = await tabs();
    await expect(
      invoke(clearContext, { workspaceId, contextId: source.id }),
    ).rejects.toThrow();
    const { turns } = await history();
    await tabs(empty);
    await expect(
      invoke(fork, { workspaceId, turnId: turns[1].id }),
    ).rejects.toThrow();
    await invoke('chat:history', { workspaceId: empty });
    await expect(
      invoke(clearContext, { workspaceId: empty, contextId: source.id }),
    ).rejects.toThrow();
    expect((await stored()).turns).toEqual(before.turns);
  });

  it('rejects forged targets, metadata, and execution or scope overrides without invoking accessors', async () => {
    const { rows, turns } = await refresh();
    const before = await stored();
    const contextId = rows[1].id;
    const turnId = turns[1].id;
    const read = vi.fn(() => workspaceId);
    for (const [route, p] of [
      [fork, { workspaceId, turnId }],
      [clearContext, { workspaceId, contextId }],
      [clear, { workspaceId }],
    ] as const) {
      await expect(session.invoke(route, p, 'foreign')).rejects.toThrow();
      for (const invalid of [
        Object.create(p),
        {},
        null,
        [],
        { ...p, workspaceId: empty },
        { ...p, sessionId: 'other' },
        { ...p, initialModel: 'model' },
        { ...p, confirm: true },
        { ...p, scope: 'all' },
        { ...p, [Symbol()]: 1 },
        Object.defineProperty({ ...p }, 'workspaceId', { get: read }),
      ])
        await expect(invoke(route, invalid)).rejects.toThrow();
    }
    for (const id of [
      undefined,
      'task:orphan',
      contextId,
      turns[0].id,
      turns[2].id,
      turnId.toUpperCase(),
      '00000000-0000-7000-8000-000000000001',
    ])
      await expect(invoke(fork, { workspaceId, turnId: id })).rejects.toThrow();
    await expect(invoke(clearContext, { workspaceId })).rejects.toThrow();
    await expect(invoke(clear, { workspaceId, contextId })).rejects.toThrow();
    await expect(
      invoke(create, { workspaceId, initialSessionId: 'fixture-only-codex' }),
    ).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
  });

  it.each([close, clearContext])(
    'rejects a fork racing a committed %s even after readback',
    async (route) => {
      const { rows, turns } = await refresh();
      const target = { workspaceId, turnId: turns[1].id };
      const contextId = rows[1].id;
      const results = await Promise.allSettled([
        invoke(
          route,
          route === close ? { contextId } : { workspaceId, contextId },
        ),
        invoke(fork, target),
      ]);
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
      await refresh();
      await expect(invoke(fork, target)).rejects.toThrow();
      if (route === clearContext) {
        await invoke(close, { contextId });
        await restart();
        expect((await refresh()).rows).toEqual([rows[0]]);
      }
      expect((await stored()).tabs.every((t) => !t.fork_session)).toBe(true);
    },
  );

  it('grants exactly one remaining position under concurrent forks and refuses capacity overflow', async () => {
    const { turns } = await refresh();
    for (let i = 0; i < 5; i++) {
      const tab = await invoke(create, { workspaceId });
      expect(tab).toMatchObject({
        initialSessionId: null,
        initialHarness: null,
        forkSession: false,
      });
      await refresh();
    }
    const source = { workspaceId, turnId: turns[1].id };
    const attempts = await Promise.allSettled([
      invoke(fork, source),
      invoke(fork, source),
    ]);
    expect(attempts.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    const { rows } = await refresh();
    expect(rows).toHaveLength(8);
    await expect(invoke(fork, source)).rejects.toThrow();
    await invoke(close, { contextId: rows[2].id });
    await refresh();
    expect(await invoke(fork, source)).toMatchObject({ position: 8 });
  });

  it('does not commit when checkout ownership changes or SQLite ignores a target', async () => {
    const { turns } = await refresh();
    const before = await stored();
    verify
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('private path'));
    await expect(
      invoke(fork, { workspaceId, turnId: turns[1].id }),
    ).rejects.toThrow('Disposable chat is unavailable.');
    await refresh();
    await sql`CREATE TEMP TRIGGER skip_one BEFORE UPDATE OF reverted_at ON turns WHEN OLD.idx=1 BEGIN SELECT RAISE(IGNORE); END`.execute(
      db,
    );
    await expect(invoke(clear, { workspaceId })).rejects.toThrow();
    expect(await stored()).toEqual(before);
    await restart();
    expect(await stored()).toEqual(before);
  });

  it.each(['fork', 'context', 'workspace'])(
    'recovers %s only once when a reply fails before or after commit',
    async (kind) => {
      for (const phase of ['before', 'after']) {
        session = await DevShellChat.open(db, guard, emit, {
          edit: true,
          actions: 'codex',
          actionsBarrier: async (current) => {
            if (current === kind + '-' + phase)
              throw new Error('private marker');
          },
        });
        const { rows, turns } = await refresh();
        const before = await stored();
        const contextId = rows[1].id;
        const turnId = turns[1].id;
        const write =
          kind === 'fork'
            ? invoke(fork, { workspaceId, turnId })
            : kind === 'context'
              ? invoke(clearContext, { workspaceId, contextId })
              : invoke(clear, { workspaceId });
        await expect(write).rejects.toThrow('Disposable chat is unavailable.');
        await restart();
        const refreshed = await refresh();
        const after = await stored();
        if (phase === 'before') expect(after).toEqual(before);
        else {
          expect(after.events).toEqual(before.events);
          expect(refreshed.rows).toHaveLength(kind === 'fork' ? 3 : 2);
          expect(refreshed.turns.map((t) => t.idx)).toEqual(
            kind === 'fork' ? [0, 1, 2] : kind === 'context' ? [0, 2] : [],
          );
        }
      }
    },
  );

  it.each(['seed', 'event', 'streaming'])(
    'rejects hidden %s corruption on read and restart',
    async (field) => {
      const { turns } = await refresh();
      const id = turns[1].id;
      await invoke(clear, { workspaceId });
      if (field === 'event')
        await db
          .updateTable('events')
          .set({ payload_json: '{}' })
          .where('turn_id', '=', id)
          .execute();
      else
        await db
          .updateTable('turns')
          .set(
            field === 'seed'
              ? { session_id: 'foreign' }
              : { status: 'streaming' },
          )
          .where('id', '=', id)
          .execute();
      await expect(tabs()).rejects.toThrow();
      await expect(restart()).rejects.toThrow();
    },
  );

  it('retains a null model in the controlled alternate Claude fixture', async () => {
    const clone = (name: string) => {
      const dir = join(realpathSync(root), name);
      mkdirSync(dir);
      return dir;
    };
    const profile = clone('other-profile');
    await seedChatProfile(
      profile,
      clone('other-repo'),
      clone('other-active'),
      clone('other-empty'),
      'claude_code',
    );
    await db.destroy();
    db = openDbAtPath(join(profile, 'app.db'));
    session = await DevShellChat.open(db, guard, emit, {
      edit: true,
      actions: 'claude_code',
    });
    const { turns } = await refresh();
    expect(
      await invoke(fork, { workspaceId, turnId: turns[1].id }),
    ).toMatchObject({
      forkSession: true,
      initialModel: null,
      initialHarness: 'claude_code',
      initialSessionId: 'fixture-only-claude',
    });
  });
});
