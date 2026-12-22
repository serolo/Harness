import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const capturedHandlers = new Map<string, unknown>();
vi.mock('electron', () => {
  const noop = (): void => {};
  return {
    app: {
      isPackaged: false,
      getName: () => 'test',
      getVersion: () => '0.0.0',
      getPath: () => '/tmp',
    },
    dialog: {},
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    ipcMain: {
      handle: (channel: string, handler: unknown) =>
        capturedHandlers.set(channel, handler),
      on: noop,
      removeHandler: noop,
      removeAllListeners: noop,
    },
    MessageChannelMain: class {},
    clipboard: { writeText: noop },
    nativeImage: {},
    shell: {},
    Menu: { sendActionToFirstResponder: noop },
  };
});

import { decodeAppErrorMessage } from '@shared/errors';
import type { CommandChannel, CommandReq, CommandRes } from '@shared/ipc';
import type { AppContext } from '../context';
import { openDb, type AppDatabase } from '../db';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { removeTestDirectory } from '../test-utils';
import { registerIpc } from './register';

type Handler = (event: IpcMainInvokeEvent, req: unknown) => Promise<unknown>;
const EVENT = { sender: {} } as unknown as IpcMainInvokeEvent;
let root: string;
let db: AppDatabase | undefined;

async function invoke<C extends CommandChannel>(
  channel: C,
  req: CommandReq<C>,
): Promise<CommandRes<C>> {
  const handler = capturedHandlers.get(channel) as Handler | undefined;
  if (!handler) throw new Error(`no handler for ${channel}`);
  return (await handler(EVENT, req)) as CommandRes<C>;
}

beforeEach(() => {
  capturedHandlers.clear();
  root = mkdtempSync(join(tmpdir(), 'harness-project-remove-'));
  db = openDb(join(root, 'app.db'));
});

afterEach(async () => {
  await db?.destroy();
  db = undefined;
  removeTestDirectory(root);
  vi.restoreAllMocks();
});

describe('project:remove', () => {
  it('requires all workspaces to be archived, then preserves history while hiding the project', async () => {
    const projects = new ProjectsRepo(db!);
    const workspaces = new WorkspacesRepo(db!);
    const project = await projects.create({
      name: 'demo',
      originUrl: '',
      defaultBranch: 'main',
      repoPath: '/tmp/demo',
    });
    const workspace = await workspaces.create({
      projectId: project.id,
      name: 'paris',
      branch: 'agent/paris',
      baseBranch: 'main',
      harness: 'claude_code',
      status: 'idle',
    });
    registerIpc({ db } as unknown as AppContext);

    await expect(
      invoke('project:remove', { projectId: project.id }),
    ).rejects.toSatisfy((error: unknown) => {
      const decoded =
        error instanceof Error ? decodeAppErrorMessage(error.message) : null;
      return decoded?.code === 'conflict';
    });

    await workspaces.update(workspace.id, {
      status: 'archived',
      archivedAt: Date.now(),
    });
    await expect(
      invoke('project:remove', { projectId: project.id }),
    ).resolves.toBeUndefined();

    expect(await projects.list()).toEqual([]);
    expect(await workspaces.getById(workspace.id)).not.toBeNull();
  });
});

it('suggests a fresh worktree when the prior PR used a custom display name and branch', async () => {
  const project = await new ProjectsRepo(db!).create({
    name: 'demo',
    originUrl: '',
    defaultBranch: 'main',
    repoPath: join(root, 'demo'),
  });
  registerIpc({ db } as unknown as AppContext);
  const req = { projectId: project.id };
  const first = await invoke('workspace:suggestNames', req);
  await new WorkspacesRepo(db!).create({
    ...req,
    name: 'PR #27 | Improve search',
    worktreePath: join(root, first.worktreeName),
    branch: 'review/pr-27-improve-search',
    baseBranch: 'main',
    harness: 'claude_code',
    status: 'idle',
  });
  const next = await invoke('workspace:suggestNames', req);
  expect(next.worktreeName).not.toBe(first.worktreeName);
});
