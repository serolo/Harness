// Real Electron manual-context supervision and SQLite. Only adapter delivery
// is scripted, so the test controls which durable owner ends first.
import { describe, expect, it, vi } from 'vitest';
import type { AgentEvent, StartTurnOpts } from '@shared/harness';
import type { StreamSink } from '@shared/ipc';
import type { WorkspaceStatus } from '@shared/models';
import { RESUME_PROMPT } from '@shared/sessionRecovery';
import { openDb, type AppDatabase } from '../db';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { EventsRepo } from '../db/repos/events';
import { ProjectsRepo } from '../db/repos/projects';
import { TurnsRepo } from '../db/repos/turns';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { MockHarness } from './mock';
import type { NotificationService } from './notifications';
import { HarnessSupervisor } from './supervisor';
import { TurnRecorder } from './turns';

async function setup(db: AppDatabase) {
  const workspaceDir = '/tmp/offline/fixture';
  const project = await new ProjectsRepo(db).create({
    name: 'offline',
    originUrl: 'https://invalid.example/offline',
    defaultBranch: 'main',
    repoPath: '/tmp/offline',
  });
  const workspace = await new WorkspacesRepo(db).create({
    projectId: project.id,
    name: 'Development',
    branch: 'fixture',
    baseBranch: 'main',
    harness: 'claude_code',
    status: 'idle',
    worktreePath: workspaceDir,
  });
  const workspaceId = workspace.id;
  const tabs = new ChatContextsRepo(db);
  const parent = (await tabs.create({ workspaceId, label: 'Source' })).id;
  const sessions = new Map([[parent, 'parent']]);
  const recorder = new TurnRecorder({
    turns: new TurnsRepo(db),
    events: new EventsRepo(db),
  });
  const writes: WorkspaceStatus[] = [];
  const notifications = { turnDone: vi.fn() };
  const finalized = new Map<string, () => void>();
  const released: string[] = [];
  const settled: string[] = [];
  const supervisor = new HarnessSupervisor({
    recorder,
    getWorkspace: async (id) => (id === workspaceId ? workspace : null),
    setStatus: async (_, status) => {
      writes.push(status);
    },
    onTurnEnd: (_, id) => {
      settled.push(id);
      finalized.get(id)?.();
    },
    emit: () => {},
    notifications: notifications as unknown as NotificationService,
  });
  const adapter = new MockHarness();
  const stops: string[] = [];
  const delivery = new Map<string, StreamSink<AgentEvent>>();
  const starts: StartTurnOpts[] = [];
  adapter.startTurn = async (opts, sink) => {
    const id = opts.contextId;
    if (!id) throw new Error('Missing manual turn owner');
    const sessionId = sessions.get(id);
    if (!sessionId) throw new Error('Unregistered owner');
    starts.push(opts);
    delivery.set(id, sink);
    return {
      sessionId,
      interrupt: async () => {
        stops.push('stop-' + id);
      },
      forceInterrupt: async () => {
        stops.push('force-' + id);
      },
    };
  };
  supervisor.register(adapter);
  const history = () => recorder.history(workspaceId);
  async function start(
    id: string,
    prompt: string,
    sessionId?: string,
    forkSession = false,
  ) {
    const output: AgentEvent[] = [];
    const errors: unknown[] = [];
    await supervisor.startContextTurn(
      workspaceId,
      id,
      {
        workspaceDir,
        prompt,
        attachments: [],
        mcpConfig: [],
        permissionPolicy: {},
        sessionId,
        forkSession,
        model: 'synthetic',
      },
      {
        push: (event) => output.push(event),
        end: () => {},
        error: (e) => errors.push(e),
      },
    );
    const sink = delivery.get(id);
    const row = (await history()).at(-1);
    if (!sink || row?.contextId !== id)
      throw new Error('Missing committed start');
    const done = new Promise<void>((resolve) => finalized.set(row.id, resolve));
    return {
      id,
      output,
      errors,
      row,
      text: (delta: string) => sink.push({ kind: 'text', delta }),
      end: () => {
        released.push(row.id);
        sink.push({ kind: 'turn_end' });
        sink.end();
        return done;
      },
    };
  }
  const source = await start(parent, 'source prompt');
  source.text('source reply');
  await source.end();
  const [origin] = await history();
  expect(origin.sessionId).toBe('parent');
  async function establish(role: string) {
    const { id } = await tabs.create({
      workspaceId,
      label: 'Forked chat',
      forkSession: true,
      initialSessionId: origin.sessionId,
      initialHarness: 'claude_code',
      initialModel: 'synthetic',
    });
    const seed = await tabs.claimForkSeed(id, workspaceId);
    expect(seed?.initialSessionId).toBe('parent');
    sessions.set(id, role + '-session');
    const first = await start(
      id,
      role + ' seed',
      seed?.initialSessionId ?? undefined,
      true,
    );
    first.text(role + ' seeded');
    await first.end();
    expect((await history()).at(-1)).toMatchObject({
      contextId: id,
      sessionId: role + '-session',
      status: 'completed',
    });
    expect(await tabs.claimForkSeed(id, workspaceId)).toBeNull();
    return id;
  }
  const left = await establish('left');

  const pending = await tabs.create({
    workspaceId,
    label: 'Forked chat',
    forkSession: true,
    initialSessionId: origin.sessionId,
    initialHarness: 'claude_code',
    initialModel: 'synthetic',
  });
  const right = pending.id;
  sessions.set(right, 'right-session');
  const original = await history();
  expect(original[0]).toEqual(origin);
  const session = (id: string) => sessions.get(id)!;
  async function begin(id: string, prompt: string) {
    if (id === left) return start(id, prompt, original[1].sessionId!);
    expect(await tabs.claimForkSeed(id, 'wrong-workspace')).toBeNull();
    const winners = await Promise.all([
      tabs.claimForkSeed(id, workspaceId),
      tabs.claimForkSeed(id, workspaceId),
    ]);
    expect(winners.filter(Boolean)).toEqual([pending]);
    return start(id, prompt, winners.find(Boolean)!.initialSessionId!, true);
  }
  expect(session(left)).not.toBe(session(right));
  writes.length = 0;
  released.length = 0;
  settled.length = 0;
  starts.length = 0;
  notifications.turnDone.mockClear();
  return {
    workspaceId,
    begin,
    supervisor,
    history,
    original,
    tabs,
    left,
    right,
    session,
    starts,
    released,
    settled,
    writes,
    start,
    stops,
    notifications,
  };
}

function text(events: AgentEvent[]) {
  return events.map((e) => (e.kind === 'text' ? e.delta : '')).join('');
}

// Bind the replay oracle to both the real committed rows and the separately
// observed deliveries. Keep the independent expectations below as well.
const fixture = new URL(
  '../../../spikes/tauri-dev-shell/ordinary-fork-pair-rs/fixtures.mjs',
  import.meta.url,
);
type Schedule = { first: string; mode: string; expected: unknown };
const { schedules }: { schedules(): Schedule[] } = await import(fixture.href);
const { traces }: { traces(): Schedule[] } = await import(
  new URL('traces.mjs', fixture).href
);

describe('Electron established (left) and first (right) from one source', () => {
  for (const first of ['left', 'right'] as const) {
    it.each(['first', 'second', 'together', 'stop', 'force'] as const)(
      '%s settlement, ' + first + ' admitted first',
      async (mode) => {
        const db = openDb(':memory:');
        try {
          const h = await setup(db);
          const { left, right, workspaceId, supervisor, session } = h;
          const second = first === 'left' ? 'right' : 'left';
          const a = h[first],
            b = h[second];
          const one = await h.begin(a, 'first pair');
          const two = await h.begin(b, 'second pair');
          const turns = [one, two];
          const releases: string[][] = [];
          const settlements: string[][] = [];
          const release = async (...batch: (typeof one)[]) => {
            const offset = h.released.length;
            const done = batch.map((turn) => turn.end());
            releases.push(h.released.slice(offset));
            await Promise.all(done);
            const settled = h.settled.slice(offset);
            // Both owners persist a session during finalization.
            expect(settled).toEqual(batch.map((turn) => turn.row.id));
            settlements.push(settled);
          };
          expect(
            h.starts.map((o) => [o.contextId, o.sessionId, o.forkSession]),
          ).toEqual([
            [a, a === right ? 'parent' : session(a), a === right],
            [b, b === right ? 'parent' : session(b), b === right],
          ]);
          expect(
            (await h.history())
              .slice(2)
              .map((r) => [r.contextId, r.sessionId, r.status]),
          ).toEqual([
            [a, session(a), 'streaming'],
            [b, session(b), 'streaming'],
          ]);
          await expect(
            h.start(a, 'duplicate', session(a)),
          ).rejects.toMatchObject({ code: 'conflict' });
          one.text('a');
          two.text('b');
          one.text('1');
          two.text('2');
          const interrupted = mode === 'stop' || mode === 'force';
          if (interrupted) {
            for (let i = 0; i < 2; i++) {
              if (mode === 'stop')
                await supervisor.interruptContext(workspaceId, a);
              else await supervisor.forceInterruptContext(workspaceId, a);
            }
            expect(h.stops).toEqual([mode + '-' + a]);
          }
          if (mode === 'together') {
            await release(one, two);
          } else {
            const [early, late] = mode === 'second' ? [two, one] : [one, two];
            await release(early);
            expect(supervisor.isContextActive(workspaceId, late.id)).toBe(true);
            expect(h.writes).toEqual(['working', 'working', 'working']);
            if (interrupted) {
              const resumed = await h.start(a, RESUME_PROMPT, session(a));
              turns.push(resumed);
              expect(resumed.row.sessionId).toBe(session(a));
              one.text('retired');
              resumed.text('resumed');
              await release(resumed);
              expect(h.writes.at(-1)).toBe('working');
            }
            await release(late);
          }
          const rows = await h.history();
          expect(rows.slice(0, 2)).toEqual(h.original);
          expect(rows.slice(2).map((r) => r.idx)).toEqual(
            interrupted ? [2, 3, 4] : [2, 3],
          );
          expect(h.writes.filter((s) => s === 'needs_attention')).toHaveLength(
            1,
          );
          expect(h.starts.map((o) => o.forkSession)).toEqual(
            turns.map((turn, i) => i < 2 && turn.id === right),
          );
          expect(h.notifications.turnDone).toHaveBeenCalledTimes(1);
          for (const id of [left, right])
            expect(await h.tabs.claimForkSeed(id, workspaceId)).toBeNull();
          const role = (id: string | null | undefined) => {
            if (id === left) return 'left';
            if (id === right) return 'right';
            throw new Error('Unexpected child conversation owner');
          };
          const stops = h.stops.map((entry) => {
            const separator = entry.indexOf('-');
            return (
              entry.slice(0, separator + 1) + role(entry.slice(separator + 1))
            );
          });
          const actual = {
            rows: rows
              .slice(2)
              .map((r) => [
                role(r.contextId),
                r.sessionId,
                r.status,
                text(r.events.map((e) => e.event)),
              ]),
            stops,
            edges: h.writes.filter((s, i) => s !== h.writes[i - 1]),
          };
          const matching = (row: Schedule) =>
            row.first === first && row.mode === mode;
          const reference = schedules().filter(matching);
          expect(reference).toHaveLength(1);
          expect(actual).toStrictEqual(reference[0].expected);
          expect(actual).toStrictEqual({
            rows: [
              [
                first,
                first + '-session',
                interrupted ? 'interrupted' : 'completed',
                'a1',
              ],
              [second, second + '-session', 'completed', 'b2'],
              ...(interrupted
                ? [[first, first + '-session', 'completed', 'resumed']]
                : []),
            ],
            stops: interrupted ? [mode + '-' + first] : [],
            edges: ['working', 'needs_attention'],
          });
          // SQLite coalesces text. Check every delivered delta separately.
          const owner = (id: string) =>
            role(turns.find((t) => t.row.id === id)?.id);
          expect(turns.flatMap((turn) => turn.errors)).toEqual([]);
          const delivered = {
            events: turns.map((turn) => [
              role(turn.id),
              turn.output
                .filter((e) => e.kind !== 'session_activity')
                .map((e) => (e.kind === 'text' ? ['text', e.delta] : [e.kind])),
            ]),
            stops,
            releases: releases.map((batch) => batch.map(owner)),
            settlements: settlements.map((batch) => batch.map(owner)),
          };
          const batches =
            mode === 'together'
              ? [[first, second]]
              : mode === 'second'
                ? [[second], [first]]
                : interrupted
                  ? [[first], [first], [second]]
                  : [[first], [second]];
          const delivery = traces().filter(matching);
          expect(delivery).toHaveLength(1);
          expect(delivered).toStrictEqual(delivery[0].expected);
          expect(delivered).toStrictEqual({
            events: [
              [first, [['text', 'a'], ['text', '1'], ['turn_end']]],
              [second, [['text', 'b'], ['text', '2'], ['turn_end']]],
              ...(interrupted
                ? [[first, [['text', 'resumed'], ['turn_end']]]]
                : []),
            ],
            stops: interrupted ? [mode + '-' + first] : [],
            releases: batches,
            settlements: batches,
          });
        } finally {
          await db.destroy();
        }
      },
    );
  }
});
