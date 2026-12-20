import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import type { Workspace } from '@shared/models';
import type { StoredProject } from '../db/repos/projects';
import {
  createReadModelRoutes,
  READ_MODEL_ROUTE_CHANNELS,
} from './readModelRoutes';

const PROJECTS: StoredProject[] = [
  {
    id: 'project-new',
    name: 'new',
    originUrl: 'https://example.test/new.git',
    defaultBranch: 'main',
    repoPath: '/private/new',
    createdAt: 2,
    directoryName: 'internal-new',
  },
  {
    id: 'project-old',
    name: 'old',
    originUrl: 'https://example.test/old.git',
    defaultBranch: 'trunk',
    repoPath: '/private/old',
    createdAt: 1,
    directoryName: 'internal-old',
  },
];

const ACTIVE_WORKSPACE: Workspace = {
  id: 'workspace-active',
  projectId: 'project-new',
  name: 'active',
  branch: 'agent/active',
  baseBranch: 'main',
  worktreePath: '/private/new/active',
  status: 'idle',
  sourceKind: null,
  sourceRef: null,
  harness: 'claude_code',
  port: null,
  createdAt: 2,
  archivedAt: null,
  prNumber: null,
};

const ARCHIVED_WORKSPACE: Workspace = {
  ...ACTIVE_WORKSPACE,
  id: 'workspace-archived',
  name: 'archived',
  status: 'archived',
  worktreePath: null,
  createdAt: 1,
  archivedAt: 3,
};

function createFixture() {
  const ping = vi.fn(() => 'ok' as const);
  const listProjects = vi.fn(async () => PROJECTS);
  const listWorkspaces = vi.fn(async () => [
    ACTIVE_WORKSPACE,
    ARCHIVED_WORKSPACE,
  ]);
  const getWorkspace = vi.fn(async (id: string) =>
    id === ACTIVE_WORKSPACE.id ? ACTIVE_WORKSPACE : null,
  );
  const routes = createReadModelRoutes({
    ping,
    projects: { list: listProjects },
    workspaces: {
      listByProject: listWorkspaces,
      getById: getWorkspace,
    },
  });
  return {
    getWorkspace,
    listProjects,
    listWorkspaces,
    ping,
    routes,
  };
}

function expectInvalidInput(promise: Promise<unknown>): Promise<void> {
  return expect(promise).rejects.toSatisfy(
    (error: unknown) =>
      error instanceof AppError &&
      error.code === 'invalid_input' &&
      error.message === 'invalid read-model request',
  );
}

describe('read-model routes', () => {
  it('keeps a closed, ordered four-route manifest', () => {
    expect(READ_MODEL_ROUTE_CHANNELS).toEqual([
      'app:ping',
      'project:list',
      'workspace:list',
      'workspace:get',
    ]);
  });

  it('runs the injected ping behavior and rejects a supplied request', async () => {
    const { ping, routes } = createFixture();

    await expect(routes['app:ping'](undefined)).resolves.toBe('ok');
    expect(ping).toHaveBeenCalledOnce();
    await expectInvalidInput(routes['app:ping'](null));
    await expectInvalidInput(routes['app:ping']({}));
  });

  it('preserves project ordering while stripping internal fields', async () => {
    const { listProjects, routes } = createFixture();

    await expect(routes['project:list'](undefined)).resolves.toEqual([
      {
        id: 'project-new',
        name: 'new',
        originUrl: 'https://example.test/new.git',
        defaultBranch: 'main',
        repoPath: '/private/new',
        createdAt: 2,
      },
      {
        id: 'project-old',
        name: 'old',
        originUrl: 'https://example.test/old.git',
        defaultBranch: 'trunk',
        repoPath: '/private/old',
        createdAt: 1,
      },
    ]);
    expect(listProjects).toHaveBeenCalledOnce();
    await expectInvalidInput(routes['project:list']({ unexpected: true }));
  });

  it('preserves repository order and filters archived workspaces by default', async () => {
    const { listWorkspaces, routes } = createFixture();

    await expect(
      routes['workspace:list']({ projectId: 'project-new' }),
    ).resolves.toEqual([ACTIVE_WORKSPACE]);
    await expect(
      routes['workspace:list']({
        projectId: 'project-new',
        includeArchived: true,
      }),
    ).resolves.toEqual([ACTIVE_WORKSPACE, ARCHIVED_WORKSPACE]);
    expect(listWorkspaces).toHaveBeenNthCalledWith(1, 'project-new');
    expect(listWorkspaces).toHaveBeenNthCalledWith(2, 'project-new');
  });

  it('returns a workspace or null with unchanged repository semantics', async () => {
    const { getWorkspace, routes } = createFixture();

    await expect(
      routes['workspace:get']({ id: ACTIVE_WORKSPACE.id }),
    ).resolves.toBe(ACTIVE_WORKSPACE);
    await expect(
      routes['workspace:get']({ id: 'workspace-missing' }),
    ).resolves.toBeNull();
    expect(getWorkspace).toHaveBeenNthCalledWith(1, ACTIVE_WORKSPACE.id);
    expect(getWorkspace).toHaveBeenNthCalledWith(2, 'workspace-missing');
  });

  it('applies injected path projectors without changing the Electron default', async () => {
    const routes = createReadModelRoutes({
      ping: () => 'ok',
      projects: { list: async () => PROJECTS },
      workspaces: {
        listByProject: async () => [ACTIVE_WORKSPACE],
        getById: async () => ACTIVE_WORKSPACE,
      },
      project: (project) => ({ ...project, repoPath: 'synthetic://project' }),
      workspace: (workspace) => ({
        ...workspace,
        worktreePath: 'synthetic://workspace',
      }),
    });

    await expect(routes['project:list'](undefined)).resolves.toEqual(
      PROJECTS.map(({ directoryName: _directoryName, ...project }) => ({
        ...project,
        repoPath: 'synthetic://project',
      })),
    );
    await expect(
      routes['workspace:list']({ projectId: 'project-new' }),
    ).resolves.toEqual([
      { ...ACTIVE_WORKSPACE, worktreePath: 'synthetic://workspace' },
    ]);
    await expect(
      routes['workspace:get']({ id: ACTIVE_WORKSPACE.id }),
    ).resolves.toEqual({
      ...ACTIVE_WORKSPACE,
      worktreePath: 'synthetic://workspace',
    });
  });

  it.each([
    null,
    [],
    {},
    { projectId: '' },
    { projectId: ' project-new' },
    { projectId: 'project-new\n' },
    { projectId: 'x'.repeat(129) },
    { projectId: 'project-new', includeArchived: 'true' },
    { projectId: 'project-new', includeArchived: null },
    { projectId: 'project-new', unexpected: true },
  ])('rejects malformed workspace:list request %#', async (request) => {
    const { listWorkspaces, routes } = createFixture();

    await expectInvalidInput(routes['workspace:list'](request));
    expect(listWorkspaces).not.toHaveBeenCalled();
  });

  it.each([
    null,
    [],
    {},
    { id: '' },
    { id: 7 },
    { id: ' workspace-active' },
    { id: 'workspace\u0000active' },
    { id: 'x'.repeat(129) },
    { id: 'workspace-active', unexpected: true },
  ])('rejects malformed workspace:get request %#', async (request) => {
    const { getWorkspace, routes } = createFixture();

    await expectInvalidInput(routes['workspace:get'](request));
    expect(getWorkspace).not.toHaveBeenCalled();
  });

  it('accepts identifiers at the declared bound', async () => {
    const { getWorkspace, listWorkspaces, routes } = createFixture();
    const id = 'x'.repeat(128);

    await routes['workspace:list']({ projectId: id });
    await routes['workspace:get']({ id });
    expect(listWorkspaces).toHaveBeenCalledWith(id);
    expect(getWorkspace).toHaveBeenCalledWith(id);
  });
});
