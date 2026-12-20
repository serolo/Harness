import { describe, expect, it, vi } from 'vitest';
import type { StoredProject } from '../db/repos/projects';
import { createReadModelRoutes } from './readModelRoutes';

function fixture(projects: StoredProject[]) {
  const listByProject = vi.fn(async () => []);
  const getById = vi.fn(async () => null);
  return {
    listByProject,
    getById,
    routes: createReadModelRoutes({
      ping: () => 'ok',
      projects: { list: vi.fn(async () => projects) },
      workspaces: { listByProject, getById },
    }),
  };
}

describe('read-model route boundary regressions', () => {
  it('constructs the public Project DTO by exact allowlist, never by object spread', async () => {
    const stored = {
      id: 'project-one',
      name: 'one',
      originUrl: 'https://example.test/one.git',
      defaultBranch: 'main',
      repoPath: '/synthetic/one',
      createdAt: 1,
      directoryName: 'internal-directory',
      credentialCiphertext: 'must-not-cross-boundary',
    } as StoredProject & { credentialCiphertext: string };
    const { routes } = fixture([stored]);

    const response = await routes['project:list'](undefined);
    expect(response).toHaveLength(1);
    expect(Object.keys(response[0]!).sort()).toEqual(
      [
        'createdAt',
        'defaultBranch',
        'id',
        'name',
        'originUrl',
        'repoPath',
      ].sort(),
    );
    expect(response[0]).not.toHaveProperty('directoryName');
    expect(response[0]).not.toHaveProperty('credentialCiphertext');
  });

  it('rejects extra own fields and non-plain request prototypes before repository access', async () => {
    const { getById, listByProject, routes } = fixture([]);
    const inheritedRequest = Object.create({ projectId: 'project-one' }) as {
      projectId: string;
    };

    await expect(
      routes['workspace:list']({
        projectId: 'project-one',
        unexpected: undefined,
      }),
    ).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'invalid read-model request',
    });
    await expect(
      routes['workspace:list'](inheritedRequest),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      routes['workspace:get']({ id: 'workspace-one', path: '/synthetic' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    expect(listByProject).not.toHaveBeenCalled();
    expect(getById).not.toHaveBeenCalled();
  });
});
