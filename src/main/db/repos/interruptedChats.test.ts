import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openDb, type AppDatabase } from '../index';
import { ProjectsRepo } from './projects';
import { WorkspacesRepo } from './workspaces';
import { TurnsRepo } from './turns';
import { EventsRepo } from './events';
import { ChatContextsRepo } from './chatContexts';

describe('recovering interrupted manual chats on startup', () => {
  let root: string;
  let db: AppDatabase;
  let turns: TurnsRepo;
  let workspaceId: string;
  let contextId: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'harness-recovery-'));
    db = openDb(join(root, 'test.db'));
    turns = new TurnsRepo(db);
    const workspaces = new WorkspacesRepo(db);
    const project = await new ProjectsRepo(db).create({
      name: 'demo',
      originUrl: 'git@github.com:acme/demo.git',
      defaultBranch: 'main',
      repoPath: root,
    });
    const workspace = await workspaces.create({
      projectId: project.id,
      name: 'paris',
      branch: 'agent/paris',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'working',
    });
    workspaceId = workspace.id;
    contextId = (
      await new ChatContextsRepo(db).create({ workspaceId, label: 'Manual' })
    ).id;
  });

  afterEach(async () => {
    await db.destroy();
    rmSync(root, { recursive: true, force: true });
  });

  it('ends a stale stream at its last saved event and keeps the session intact across launches', async () => {
    const turn = await turns.create({
      workspaceId,
      contextId,
      idx: 0,
      status: 'streaming',
      startedAt: 100,
      sessionId: 'session',
      harness: 'claude_code',
      mode: 'plan',
      model: 'sonnet',
    });
    const events = new EventsRepo(db);
    const saved = await events.append({
      turnId: turn.id,
      event: { kind: 'text', delta: 'progress' },
      ts: 150,
    });
    expect(await turns.reconcileInterruptedChats()).toEqual([workspaceId]);
    const recovered = { ...turn, status: 'interrupted', endedAt: 150 };
    expect(await turns.getById(turn.id)).toEqual(recovered);
    expect(await turns.reconcileInterruptedChats()).toEqual([]);
    expect(await turns.getById(turn.id)).toEqual(recovered);
    expect(await events.listByTurn(turn.id)).toEqual([saved]);
  });

  it('releases parallel chats even before the first event and reports each workspace once', async () => {
    const other = await new ChatContextsRepo(db).create({
      workspaceId,
      label: 'Other',
    });
    const first = await turns.create({
      workspaceId,
      contextId,
      idx: 0,
      status: 'streaming',
      startedAt: 100,
    });
    const second = await turns.create({
      workspaceId,
      contextId: other.id,
      idx: 1,
      status: 'streaming',
      startedAt: 200,
    });
    await new EventsRepo(db).append({
      turnId: second.id,
      event: { kind: 'text', delta: 'progress' },
      ts: 190,
    });

    expect(await turns.reconcileInterruptedChats()).toEqual([workspaceId]);
    expect(await turns.listByWorkspace(workspaceId)).toEqual([
      { ...first, status: 'interrupted', endedAt: 100 },
      { ...second, status: 'interrupted', endedAt: 200 },
    ]);
  });

  it('leaves task streams, terminal turns and reverted history alone', async () => {
    const task = await turns.create({
      workspaceId,
      idx: 0,
      status: 'streaming',
    });
    const done = await turns.create({
      workspaceId,
      contextId,
      idx: 1,
      status: 'completed',
    });
    const reverted = await turns.create({
      workspaceId,
      contextId,
      idx: 2,
      status: 'streaming',
    });
    await turns.markRevertedAfter(workspaceId, 1);

    expect(await turns.reconcileInterruptedChats()).toEqual([]);
    expect(await turns.listByWorkspace(workspaceId)).toEqual([task, done]);
    expect(await turns.getById(reverted.id)).toEqual(reverted);
  });
});
