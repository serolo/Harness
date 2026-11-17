import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentEvent, StartTurnOpts } from '@shared/harness';
import type { StreamSink } from '@shared/ipc';
import { openDb, type AppDatabase } from '../db';
import { EventsRepo } from '../db/repos/events';
import { ProjectsRepo } from '../db/repos/projects';
import { TurnsRepo } from '../db/repos/turns';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { HarnessSupervisor } from '../harness/supervisor';
import { MockHarness } from '../harness/mock';
import { TurnRecorder } from '../harness/turns';
import type { NotificationService } from '../harness/notifications';
import { removeTestDirectory } from '../test-utils';
import { ObservabilityService } from '.';
import { TurnInstrumentation } from './turnInstrumentation';

let root: string;
let db: AppDatabase;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'harness-observability-integration-'));
  db = openDb(join(root, 'test.db'));
});

afterEach(async () => {
  await db.destroy();
  removeTestDirectory(root);
  vi.unstubAllGlobals();
});

function sinkDone(): { sink: StreamSink<AgentEvent>; done: Promise<void> } {
  let resolve!: () => void;
  const done = new Promise<void>((value) => {
    resolve = value;
  });
  return {
    done,
    sink: {
      push: () => undefined,
      end: resolve,
      error: resolve,
    },
  };
}

async function waitForTurns(
  recorder: TurnRecorder,
  workspaceId: string,
  count: number,
): Promise<void> {
  const deadline = Date.now() + 1_000;
  for (;;) {
    const turns = await recorder.history(workspaceId);
    if (
      turns.length === count &&
      turns.every((turn) => turn.status !== 'streaming')
    ) {
      return;
    }
    if (Date.now() > deadline) throw new Error('turns did not finalize');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('local observability behaviour', () => {
  it('shows successful and failed turns, clears spans, and preserves chat and billing without network telemetry', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const project = await new ProjectsRepo(db).create({
      name: 'Private project name',
      originUrl: 'git@example.invalid:private/repo.git',
      defaultBranch: 'main',
      repoPath: root,
    });
    const workspace = await new WorkspacesRepo(db).create({
      projectId: project.id,
      name: 'Private workspace name',
      branch: 'private/branch',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'idle',
    });
    const recorder = new TurnRecorder({
      turns: new TurnsRepo(db),
      events: new EventsRepo(db),
    });
    const observability = await ObservabilityService.create({
      db,
      serviceVersion: 'test',
      environment: 'test',
    });
    const supervisor = new HarnessSupervisor({
      recorder,
      getWorkspace: async (id) => (id === workspace.id ? workspace : null),
      setStatus: async () => undefined,
      emit: () => undefined,
      notifications: {
        turnDone: vi.fn(),
      } as unknown as NotificationService,
      instrumentation: new TurnInstrumentation(observability.tracer),
    });
    supervisor.register(
      new MockHarness({
        defaultDelayMs: 0,
        script: (opts) =>
          opts.prompt === 'fail privately'
            ? [
                { event: { kind: 'text', delta: 'private response' } },
                {
                  event: {
                    kind: 'error',
                    message: '/private/path provider token=secret failed',
                  },
                },
              ]
            : [
                { event: { kind: 'text', delta: 'private response' } },
                {
                  event: {
                    kind: 'tool_use',
                    name: 'ReadFile',
                    input: { path: '/private/path' },
                  },
                },
                {
                  event: {
                    kind: 'turn_end',
                    usage: { inputTokens: 100, outputTokens: 20 },
                  },
                },
              ],
      }),
    );
    const base: Omit<StartTurnOpts, 'prompt'> = {
      workspaceDir: root,
      attachments: [],
      mcpConfig: [],
      permissionPolicy: {},
      model: 'claude-sonnet-4.6',
    };

    const success = sinkDone();
    await supervisor.startTurn(
      workspace.id,
      { ...base, prompt: 'succeed privately' },
      success.sink,
    );
    await success.done;
    await waitForTurns(recorder, workspace.id, 1);
    const failure = sinkDone();
    await supervisor.startTurn(
      workspace.id,
      { ...base, prompt: 'fail privately' },
      failure.sink,
    );
    await failure.done;
    await waitForTurns(recorder, workspace.id, 2);
    await observability.forceFlush();

    const now = Date.now();
    const summary = await observability.repo.summary({
      startAt: now - 60_000,
      endAt: now + 60_000,
      projectId: project.id,
    });
    expect(summary).toMatchObject({
      coverage: { eligibleTurns: 2, instrumentedTurns: 2, percentage: 100 },
      overview: { turns: 2, completed: 1, error: 1 },
      interaction: { toolUses: 1 },
    });
    const detail = await observability.repo.traceDetail(
      summary.recentTraces[0]!.traceId,
    );
    expect(detail?.spans[0]?.name).toBe('harness.agent.turn');
    const serialized = JSON.stringify({ summary, detail });
    expect(serialized).not.toContain('Private project');
    expect(serialized).not.toContain('Private workspace');
    expect(serialized).not.toContain('/private/path');
    expect(serialized).not.toContain('secret');
    expect(fetch).not.toHaveBeenCalled();

    await observability.forceFlush();
    await expect(observability.repo.clear()).resolves.toBe(2);
    const history = await recorder.history(workspace.id);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      status: 'completed',
      inputTokens: 100,
      outputTokens: 20,
      costMicros: expect.any(Number),
    });
    expect(
      history[0]?.events.some((event) => event.event.kind === 'user_message'),
    ).toBe(true);
    const afterClear = await observability.repo.summary({
      startAt: now - 60_000,
      endAt: now + 60_000,
      projectId: project.id,
    });
    expect(afterClear).toMatchObject({
      coverage: { eligibleTurns: 2, instrumentedTurns: 0, percentage: 0 },
      overview: { turns: 2, completed: 1, error: 1 },
    });
    await observability.shutdown();
  });
});
