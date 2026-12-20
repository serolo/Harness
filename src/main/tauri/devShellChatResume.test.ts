import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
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

describe('offline Resume storage', () => {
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
  function workspace() {
    return new WorkspacesRepo(db).getById(id);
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
      undefined,
      true,
    );
    file = join(profile, 'app.db');
    db = openDbAtPath(file);
    serial = Promise.resolve();
    emit.mockClear();
    verify.mockClear();
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await db.destroy();
    removeTestDirectory(temporary);
  });
  const streamId = (n: number) =>
    '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const prompt =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const sessionId = 'fixture-only-codex';
  async function setup() {
    const observeResume = vi.fn();
    const chat = await DevShellChat.open(db, guarded, emit, {
      stream: true,
      resume: true,
      observeResume,
    });
    const load = async (request = selected) => {
      const tabs = (await chat.invoke(
        list,
        request,
        'main',
      )) as ChatContextRecord[];
      const { turns } = (await chat.invoke(
        history,
        request,
        'main',
      )) as ChatHistory;
      return { tabs, turns };
    };
    const { tabs } = await load();
    const extra = await load(emptyRequest);
    const all = [...tabs, ...extra.tabs];
    const selector = (i: number) => ({
      workspaceId: all[i].workspaceId,
      contextId: all[i].id,
    });
    const request = (i: number) => ({
      ...selector(i),
      prompt,
      attachments: [],
      sessionId: i === 1 ? sessionId : null,
    });
    const start = (
      i: number,
      n = i,
      source?: string,
      p: unknown = request(i),
    ) => {
      const frames: TurnStreamChunk[] = [];
      const controller = new AbortController();
      const done = chat.stream!.start(
        'main',
        streamId(n),
        p,
        controller.signal,
        (v) => frames.push(v),
        source,
      );
      const stop = (force = false) =>
        chat.stream!.interrupt(
          'main',
          { ...selector(i), streamId: streamId(n) },
          force,
        );
      return { frames, done, stop, controller };
    };
    emit.mockClear();
    vi.useFakeTimers();
    return { start, load, request, observeResume };
  }
  it('retains one interrupted synthetic session alongside the recovered null-session interruption', async () => {
    const { load } = await setup();
    const { turns } = await load();
    expect(turns).toHaveLength(3);
    expect(turns[1]).toMatchObject({
      status: 'interrupted',
      sessionId: 'fixture-only-codex',
      harness: 'codex',
      model: 'fixture-model',
      mode: 'plan',
    });
    expect(turns[2]).toMatchObject({ status: 'interrupted', sessionId: null });
  });

  it('reconstructs only the selected transcript, commits one visible follow-up and preserves both sources', async () => {
    const { load, start, observeResume } = await setup();
    const before = (await load()).turns;
    const a = start(0, 1, before[2].id);
    const b = start(1, 2, before[1].id);
    await expect(start(0, 3, before[2].id).done).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(500);
    expect(observeResume).toHaveBeenCalledTimes(2);
    expect(observeResume.mock.calls[0][0]).toMatchObject({
      recovered: true,
      sessionId: null,
      prompt: [
        'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
        'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
        '',
        '<recovered_conversation_json>',
        '[{"role":"user","content":"Review the design."},{"role":"assistant","content":"The queue is ready."},{"role":"user","content":"Inspect the retry."},{"role":"assistant","content":"Waiting for a reply."}]',
        '</recovered_conversation_json>',
        '',
        'Current user message:',
        prompt,
      ].join('\n'),
    });
    expect(observeResume.mock.calls[1][0]).toMatchObject({
      prompt,
      recovered: false,
      sessionId,
    });
    expect(b.frames[0]).toMatchObject({
      kind: 'started',
      sessionId,
      mode: 'plan',
    });
    a.stop();
    await vi.advanceTimersByTimeAsync(100);
    await a.done;
    expect((await workspace())?.status).toBe('working');
    await vi.advanceTimersByTimeAsync(10000);
    await b.done;
    expect((await workspace())?.status).toBe('needs_attention');
    const { turns } = await load();
    expect(turns.slice(0, 3)).toStrictEqual(before);
    expect(turns).toHaveLength(5);
    expect(turns[3]).toMatchObject({ status: 'interrupted', sessionId: null });
    expect(turns[4]).toMatchObject({
      status: 'completed',
      sessionId,
      mode: 'plan',
      model: 'fixture-model',
      harness: 'codex',
    });
    for (const turn of turns.slice(3)) {
      expect(
        turn.events
          .filter((e) => e.kind === 'user_message')
          .map((e) => e.event),
      ).toEqual([{ kind: 'user_message', text: prompt }]);
      expect(JSON.stringify(turn)).not.toContain('recovered_conversation_json');
    }
    await expect(start(1, 4, turns[4].id).done).rejects.toThrow();
    await db.destroy();
    db = openDbAtPath(file);
    const restarted = await setup();
    expect((await restarted.load()).turns).toEqual(turns);
    expect(restarted.observeResume).not.toHaveBeenCalled();
  });

  it('requires a fresh click after each interruption even for an identical session and rejects stale Force', async () => {
    const { load, start } = await setup();
    let source = (await load()).turns[1].id;
    for (const n of [0, 1]) {
      const job = start(1, n, source);
      await vi.advanceTimersByTimeAsync(500);
      job.stop(n === 1);
      await vi.advanceTimersByTimeAsync(100);
      await job.done;
      const { turns } = await load();
      const latest = turns.at(-1)!;
      expect(latest).toMatchObject({
        status: 'interrupted',
        sessionId,
        mode: 'plan',
        model: 'fixture-model',
        harness: 'codex',
      });
      expect(latest.id).not.toEqual(source);
      await expect(start(1, 10 + n, source).done).rejects.toThrow();
      source = latest.id;
      if (n === 1) {
        const next = start(1, 3, source);
        job.stop(true);
        await vi.advanceTimersByTimeAsync(10000);
        await next.done;
      }
    }
    const { turns } = await load();
    expect(turns).toHaveLength(6);
    expect(turns.at(-1)).toMatchObject({ status: 'completed', sessionId });
  });

  it('rejects wrong source, session and caller overrides without a write', async () => {
    const { load, start, request, observeResume } = await setup();
    const { turns } = await load();
    let i = 0;
    for (const source of [
      turns[0].id,
      turns[1].id,
      '',
      'forged',
      null as unknown as string,
    ]) {
      await expect(start(0, ++i, source).done).rejects.toThrow();
    }
    for (const change of [
      { prompt: 'other' },
      { sessionId: null },
      { sessionId: undefined },
      { sessionId: 'foreign' },
      { mode: 'plan' },
      { model: 'fixture-model' },
      { harness: 'codex' },
      { displayPrompt: prompt },
      { attachments: [{}] },
      { forkSession: true },
      { workspaceId: empty },
    ]) {
      await expect(
        start(1, ++i, turns[1].id, { ...request(1), ...change }).done,
      ).rejects.toThrow();
    }
    expect((await load()).turns).toStrictEqual(turns);
    expect(observeResume).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
    const ordinary = start(0, ++i);
    await vi.advanceTimersByTimeAsync(10000);
    await ordinary.done;
    expect(observeResume).not.toHaveBeenCalled();
  });
  it('rolls back a failed prompt append without consuming the source', async () => {
    const { load, start } = await setup();
    const before = (await load()).turns;
    vi.spyOn(EventsRepo.prototype, 'append').mockRejectedValueOnce(
      new Error('failure'),
    );
    await expect(start(0, 1, before[2].id).done).rejects.toThrow();
    expect((await load()).turns).toStrictEqual(before);
    const retry = start(0, 2, before[2].id);
    await vi.advanceTimersByTimeAsync(10000);
    await retry.done;
    expect((await load()).turns).toHaveLength(4);
  });

  it.each([
    { idx: 1, patch: { session_id: 'forged' } },
    { idx: 1, patch: { harness: null } },
    { idx: 1, patch: { model: 'unexpected-model' } },
    { idx: 1, patch: { mode: 'default' as const } },
    {
      idx: 1,
      patch: { session_id: null, mode: null, model: null, harness: null },
    },
    { idx: 3, patch: { model: null } },
    { idx: 3, patch: { mode: 'default' as const } },
  ])(
    'rejects modified Delivery metadata at restart (row $idx, $patch)',
    async ({ idx, patch }) => {
      const { load, start } = await setup();
      const job = start(1, 1, (await load()).turns[1].id);
      await vi.advanceTimersByTimeAsync(500);
      job.stop();
      await vi.advanceTimersByTimeAsync(100);
      await job.done;
      await db
        .updateTable('turns')
        .set(patch)
        .where('idx', '=', idx)
        .executeTakeFirstOrThrow();
      await db.destroy();
      db = openDbAtPath(file);
      const rows = await new TurnsRepo(db).listByWorkspace(id);
      expect(rows).toHaveLength(4);
      await expect(setup()).rejects.toThrow();
      expect(await new TurnsRepo(db).listByWorkspace(id)).toStrictEqual(rows);
    },
  );
});
