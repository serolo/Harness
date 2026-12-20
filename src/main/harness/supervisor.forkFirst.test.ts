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
  const ordinary = (await tabs.create({ workspaceId, label: 'ordinary' })).id;
  const child = (
    await tabs.create({
      workspaceId,
      label: 'child',
      forkSession: true,
      initialSessionId: 'parent',
      initialHarness: 'claude_code',
      initialModel: 'synthetic',
    })
  ).id;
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
    starts.push(opts);
    delivery.set(id, sink);
    return {
      sessionId: id === child ? 'child-session' : '',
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
        model: id === child ? 'synthetic' : undefined,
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
  async function initial(id: string, prompt: string) {
    if (id !== child) return start(id, prompt);
    await expect(
      tabs.claimForkSeed(id, 'another-workspace'),
    ).resolves.toBeNull();
    const winners = await Promise.all([
      tabs.claimForkSeed(id, workspaceId),
      tabs.claimForkSeed(id, workspaceId),
    ]);
    expect(winners.filter(Boolean)).toHaveLength(1);
    const seed = winners.find((s) => s !== null);
    expect(seed).toMatchObject({
      initialHarness: 'claude_code',
      initialSessionId: 'parent',
      initialModel: 'synthetic',
      forkSession: true,
    });
    return start(id, prompt, seed!.initialSessionId!, true);
  }
  return {
    workspaceId,
    supervisor,
    history,
    initial,
    tabs,
    ordinary,
    child,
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

// Replay T51's ten schedules after changing the initial provider input. Keep the Electron
// assertions below independent, then compare the persisted result as well.
const fixture = new URL(
  '../../../spikes/tauri-dev-shell/ordinary-mixed-rs/fixtures.mjs',
  import.meta.url,
);
const {
  schedules,
}: {
  schedules(): { first: string; mode: string; expected: unknown }[];
} = await import(fixture.href);
const {
  traces,
}: {
  traces(): { first: string; mode: string; expected: unknown }[];
} = await import(new URL('traces.mjs', fixture).href);

describe('Electron first Send alongside ordinary', () => {
  for (const first of ['ordinary', 'child'] as const) {
    it.each(['first', 'second', 'together', 'stop', 'force'] as const)(
      '%s settlement, ' + first + ' admitted first',
      async (mode) => {
        const db = openDb(':memory:');
        try {
          const h = await setup(db);
          const { ordinary, child, workspaceId, supervisor } = h;
          const a = first === 'child' ? child : ordinary;
          const b = first === 'child' ? ordinary : child;
          const session = (id: string) =>
            id === child ? 'child-session' : undefined;
          const one = await h.initial(a, 'first mixed');
          const two = await h.initial(b, 'second mixed');
          const turns = [one, two];
          const releases: string[][] = [];
          const settlements: string[][] = [];
          const release = async (...batch: (typeof one)[]) => {
            const offset = h.released.length;
            const done = batch.map((turn) => turn.end());
            releases.push(h.released.slice(offset));
            await Promise.all(done);
            const settled = h.settled.slice(offset);
            // In this fixture only the child persists a session handle.
            // A joint release therefore settles the ordinary turn first.
            const order =
              batch.length === 2 && batch[0].id === child
                ? [batch[1], batch[0]]
                : batch;
            expect(settled).toEqual(order.map((turn) => turn.row.id));
            settlements.push(settled);
          };
          expect(
            h.starts.map((o) => [o.contextId, o.sessionId, o.forkSession]),
          ).toEqual([
            [a, a === child ? 'parent' : undefined, a === child],
            [b, b === child ? 'parent' : undefined, b === child],
          ]);
          expect(
            (await h.history()).map((r) => [
              r.contextId,
              r.sessionId,
              r.status,
            ]),
          ).toEqual([
            [a, session(a) ?? null, 'streaming'],
            [b, session(b) ?? null, 'streaming'],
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
              expect(resumed.row.sessionId).toBe(session(a) ?? null);
              one.text('retired');
              resumed.text('resumed');
              await release(resumed);
              expect(h.writes.at(-1)).toBe('working');
            }
            await release(late);
          }
          const rows = await h.history();
          expect(rows.map((r) => r.idx)).toEqual(
            interrupted ? [0, 1, 2] : [0, 1],
          );
          expect(
            rows.map((r) => [
              r.contextId,
              r.sessionId,
              r.status,
              text(r.events.map((e) => e.event)),
            ]),
          ).toEqual([
            [
              a,
              session(a) ?? null,
              interrupted ? 'interrupted' : 'completed',
              'a1',
            ],
            [b, session(b) ?? null, 'completed', 'b2'],
            ...(interrupted
              ? [[a, session(a) ?? null, 'completed', 'resumed']]
              : []),
          ]);
          expect(one.errors.concat(two.errors)).toEqual([]);
          expect([text(one.output), text(two.output)]).toEqual(['a1', 'b2']);
          expect(h.writes.filter((s, i) => s !== h.writes[i - 1])).toEqual([
            'working',
            'needs_attention',
          ]);
          expect(h.notifications.turnDone).toHaveBeenCalledTimes(1);
          expect(await h.tabs.claimForkSeed(child, workspaceId)).toBeNull();
          const reference = schedules().filter(
            (item) => item.first === first && item.mode === mode,
          );
          expect(reference).toHaveLength(1);
          const role = (id: string | null | undefined) => {
            if (id === ordinary) return 'ordinary';
            if (id === child) return 'child';
            throw new Error('Unexpected mixed conversation owner');
          };
          const stops = h.stops.map((entry) => {
            const separator = entry.indexOf('-');
            return (
              entry.slice(0, separator + 1) + role(entry.slice(separator + 1))
            );
          });
          expect({
            rows: rows.map((r) => [
              role(r.contextId),
              r.sessionId,
              r.status,
              text(r.events.map((e) => e.event)),
            ]),
            stops,
            edges: h.writes.filter((s, i) => s !== h.writes[i - 1]),
          }).toStrictEqual(reference[0].expected);
          // SQLite coalesces text. Observe adapter delivery before coalescing
          // and correlate finalization by turn ID, even across a same-tab Resume.
          const delivery = traces().filter(
            (item) => item.first === first && item.mode === mode,
          );
          expect(delivery).toHaveLength(1);
          const owner = (id: string) =>
            role(turns.find((t) => t.row.id === id)?.id);
          expect(turns.flatMap((turn) => turn.errors)).toEqual([]);
          expect({
            events: turns.map((turn) => [
              role(turn.id),
              turn.output
                .filter((e) => e.kind !== 'session_activity')
                .map((e) => (e.kind === 'text' ? ['text', e.delta] : [e.kind])),
            ]),
            stops,
            releases: releases.map((batch) => batch.map(owner)),
            settlements: settlements.map((batch) => batch.map(owner)),
          }).toStrictEqual(delivery[0].expected);
        } finally {
          await db.destroy();
        }
      },
    );
  }
});
