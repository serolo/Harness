import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { execa } from 'execa';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HarnessId } from '@shared/harness';
import type { WorkspaceArchiveEvent, WorkspaceCreateEvent } from '@shared/ipc';
import type { Project, Workspace } from '@shared/models';
import type { ProjectsRepo } from '../db/repos/projects';
import type {
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
  WorkspacesRepo,
} from '../db/repos/workspaces';
import {
  DevShellPtyRegistry,
  type DevShellNativePty,
  type DevShellNativePtyProcess,
  type DevShellPtySink,
} from './devShellPty';
import {
  DEV_SHELL_PROJECT_ID,
  DEV_SHELL_PROJECT_PATH_SENTINEL,
  DEV_SHELL_WORKSPACE_PATH_PREFIX,
  DevShellWorkspaceSession,
  projectDevShellProject,
  type DevShellWorkspaceDependencies,
} from './devShellWorkspace';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

interface Fixture {
  root: string;
  repositoryRoot: string;
  managedWorktreeRoot: string;
  lifecycleJournalRoot: string;
  initialPath: string;
  project: Project;
  workspaces: Workspace[];
  events: Array<{ event: string; payload: unknown }>;
  ptys: {
    registerWorkspace: ReturnType<typeof vi.fn>;
    unregisterWorkspace: ReturnType<typeof vi.fn>;
    closeWorkspace: ReturnType<typeof vi.fn>;
  };
  dependencies: DevShellWorkspaceDependencies;
  setUpdateImplementation(
    implementation: (
      id: string,
      patch: UpdateWorkspaceInput,
    ) => Promise<Workspace | null>,
  ): void;
}

function workspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'dev-workspace',
    projectId: DEV_SHELL_PROJECT_ID,
    name: 'development',
    branch: 'development',
    baseBranch: 'main',
    worktreePath: '/uninitialized',
    status: 'idle',
    sourceKind: 'branch',
    sourceRef: 'main',
    harness: 'codex',
    port: 12_000,
    createdAt: 1,
    archivedAt: null,
    prNumber: null,
    location: 'worktree',
    isUnread: false,
    isPinned: false,
    jiraIssue: null,
    ...overrides,
  };
}

async function git(cwd: string, args: readonly string[]): Promise<string> {
  return (
    await execa('/usr/bin/git', ['-C', cwd, ...args], {
      extendEnv: false,
      env: {
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        LANG: 'en_US.UTF-8',
        LC_ALL: 'en_US.UTF-8',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
      },
      stdin: 'ignore',
    })
  ).stdout;
}

async function fixture(options?: {
  archived?: boolean;
  now?: () => number;
}): Promise<Fixture> {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'harness-tauri-workspace-test-')),
  );
  roots.push(root);
  const repositoryRoot = join(root, 'repository');
  const runtimeProfileRoot = join(root, 'runtime-profile');
  const managedWorktreeRoot = join(root, 'managed-worktrees');
  const lifecycleJournalRoot = join(root, 'control', 'lifecycle-journal');
  const initialPath = join(managedWorktreeRoot, 'development');
  await Promise.all([
    mkdir(repositoryRoot, { recursive: true }),
    mkdir(runtimeProfileRoot, { recursive: true, mode: 0o700 }),
    mkdir(managedWorktreeRoot, { recursive: true }),
    mkdir(lifecycleJournalRoot, { recursive: true }),
  ]);
  await git(repositoryRoot, ['init', '-b', 'main']);
  await git(repositoryRoot, ['config', 'user.name', 'Fixture']);
  await git(repositoryRoot, [
    'config',
    'user.email',
    'fixture@example.invalid',
  ]);
  await writeFile(join(repositoryRoot, 'README.md'), 'fixture\n');
  await git(repositoryRoot, ['add', 'README.md']);
  await git(repositoryRoot, ['commit', '-m', 'fixture']);
  if (options?.archived) {
    await git(repositoryRoot, ['branch', 'development', 'main']);
  } else {
    await git(repositoryRoot, [
      'worktree',
      'add',
      '--no-track',
      '-b',
      'development',
      initialPath,
      'main',
    ]);
  }

  const project: Project = {
    id: DEV_SHELL_PROJECT_ID,
    name: 'Development',
    originUrl: '',
    defaultBranch: 'main',
    repoPath: repositoryRoot,
    createdAt: 1,
  };
  const workspaces = [
    workspace(
      options?.archived
        ? {
            worktreePath: null,
            status: 'archived',
            archivedAt: 2,
          }
        : { worktreePath: initialPath },
    ),
  ];
  const events: Array<{ event: string; payload: unknown }> = [];
  const closeWorkspace = vi.fn();
  const ptys = {
    registerWorkspace: vi.fn(),
    unregisterWorkspace: vi.fn((workspaceId: string) => {
      closeWorkspace(workspaceId);
    }),
    unregisterWorkspaceAndWait: vi.fn<(workspaceId: string) => Promise<void>>(),
    closeWorkspace,
  };
  ptys.unregisterWorkspaceAndWait.mockImplementation(async (workspaceId) => {
    ptys.unregisterWorkspace(workspaceId);
  });
  let updateImplementation = async (
    targetId: string,
    patch: UpdateWorkspaceInput,
  ): Promise<Workspace | null> => {
    const index = workspaces.findIndex(
      (candidate) => candidate.id === targetId,
    );
    if (index === -1) return null;
    workspaces[index] = { ...workspaces[index], ...patch };
    return workspaces[index];
  };
  const projects: Pick<ProjectsRepo, 'getById'> = {
    getById: vi.fn(async (targetId: string) =>
      targetId === project.id
        ? { ...project, directoryName: 'development' }
        : null,
    ),
  };
  const workspaceRepo: Pick<
    WorkspacesRepo,
    'create' | 'getById' | 'listByProject' | 'update'
  > = {
    create: vi.fn(async (input: CreateWorkspaceInput) => {
      const created = workspace({
        ...input,
        id: `created-${workspaces.length}`,
        createdAt: workspaces.length + 10,
        archivedAt: null,
        prNumber: input.prNumber ?? null,
        sourceKind: input.sourceKind ?? null,
        sourceRef: input.sourceRef ?? null,
        port: input.port ?? null,
        worktreePath: input.worktreePath ?? null,
        location: input.location ?? 'worktree',
        isUnread: input.isUnread ?? false,
        isPinned: input.isPinned ?? false,
        jiraIssue: input.jiraIssue ?? null,
      });
      workspaces.push(created);
      return created;
    }),
    getById: vi.fn(
      async (targetId: string) =>
        workspaces.find((candidate) => candidate.id === targetId) ?? null,
    ),
    listByProject: vi.fn(async (projectId: string) =>
      workspaces.filter((candidate) => candidate.projectId === projectId),
    ),
    update: vi.fn((targetId: string, patch: UpdateWorkspaceInput) =>
      updateImplementation(targetId, patch),
    ),
  };
  const emit: DevShellWorkspaceDependencies['emit'] = (event, payload) => {
    events.push({ event, payload });
  };
  return {
    root,
    repositoryRoot,
    managedWorktreeRoot,
    lifecycleJournalRoot,
    initialPath,
    project,
    workspaces,
    events,
    ptys,
    dependencies: {
      authority: {
        projectId: DEV_SHELL_PROJECT_ID,
        initialWorkspaceId: 'dev-workspace',
        runtimeProfileRoot,
        repositoryRoot,
        managedWorktreeRoot,
        lifecycleJournalRoot,
        gitExecutable: '/usr/bin/git',
      },
      projects,
      workspaces: workspaceRepo,
      ptys: ptys as unknown as DevShellPtyRegistry,
      emit,
      now: options?.now,
    },
    setUpdateImplementation(implementation): void {
      updateImplementation = implementation;
    },
  };
}

function streamSink(
  chunks: Array<WorkspaceCreateEvent | WorkspaceArchiveEvent>,
  onChunk?: (chunk: WorkspaceCreateEvent | WorkspaceArchiveEvent) => void,
): {
  chunk: (chunk: WorkspaceCreateEvent | WorkspaceArchiveEvent) => void;
  isCancelled: () => boolean;
} {
  return {
    chunk: (chunk) => {
      chunks.push(chunk);
      onChunk?.(chunk);
    },
    isCancelled: () => false,
  };
}

function createRequest(): Record<string, unknown> {
  return {
    projectId: DEV_SHELL_PROJECT_ID,
    name: 'feature',
    worktreeName: 'feature',
    branch: 'feature',
    baseBranch: 'main',
    harness: 'codex',
    sourceKind: 'branch',
    location: 'worktree',
  };
}

describe('Tauri synthetic workspace lifecycle boundary', () => {
  it('reads only the fixed project and returns non-authoritative path sentinels', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);

    await expect(
      session.invoke(
        'project:listBranches',
        { projectId: DEV_SHELL_PROJECT_ID },
        'owner',
      ),
    ).resolves.toEqual({
      defaultBranch: 'main',
      branches: ['development', 'main'],
    });
    await expect(
      session.invoke(
        'project:getCurrentBranch',
        { projectId: DEV_SHELL_PROJECT_ID },
        'owner',
      ),
    ).resolves.toEqual({ branch: 'main' });
    await expect(
      session.invoke(
        'workspace:suggestNames',
        { projectId: DEV_SHELL_PROJECT_ID },
        'owner',
      ),
    ).resolves.toEqual({
      workspaceName: 'paris',
      worktreeName: 'paris',
      branchName: 'paris',
    });
    await expect(
      session.invoke('project:listBranches', { projectId: 'other' }, 'owner'),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      session.invoke(
        'project:listBranches',
        { projectId: DEV_SHELL_PROJECT_ID, repoPath: value.repositoryRoot },
        'owner',
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    expect(projectDevShellProject(value.project).repoPath).toBe(
      DEV_SHELL_PROJECT_PATH_SENTINEL,
    );
    await session.close();
  });

  it('uses the current branch prefix for suggestions while preserving explicit branch worktrees', async () => {
    const value = await fixture();
    const getBranchPrefix = vi
      .fn<() => Promise<string>>()
      .mockResolvedValue('dev_15');
    const session = await DevShellWorkspaceSession.open({
      ...value.dependencies,
      getBranchPrefix,
    });
    try {
      const project = { projectId: DEV_SHELL_PROJECT_ID };
      await expect(
        session.invoke('workspace:suggestNames', project, 'main'),
      ).resolves.toEqual({
        workspaceName: 'paris',
        worktreeName: 'paris',
        branchName: 'dev_15/paris',
      });
      getBranchPrefix.mockResolvedValue('release-15');
      await expect(
        session.invoke('workspace:suggestNames', project, 'main'),
      ).resolves.toMatchObject({
        branchName: 'release-15/paris',
      });
      await session.runStream(
        'workspace:create',
        createRequest(),
        'main',
        new AbortController().signal,
        streamSink([]),
      );
      expect(value.workspaces.some(({ branch }) => branch === 'feature')).toBe(
        true,
      );
      expect(
        value.workspaces.every(
          ({ branch }) => !branch.startsWith('release-15/'),
        ),
      ).toBe(true);
    } finally {
      await session.close();
    }
  });

  it('suggests a usable unprefixed branch when the prefix is already a root branch', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open({
      ...value.dependencies,
      getBranchPrefix: async () => value.project.defaultBranch,
    });
    try {
      const suggestion = {
        workspaceName: 'paris',
        worktreeName: 'paris',
        branchName: 'paris',
      };
      await expect(
        session.invoke(
          'workspace:suggestNames',
          { projectId: DEV_SHELL_PROJECT_ID },
          'main',
        ),
      ).resolves.toEqual(suggestion);
      await session.runStream(
        'workspace:create',
        {
          ...createRequest(),
          name: suggestion.workspaceName,
          worktreeName: suggestion.worktreeName,
          branch: suggestion.branchName,
        },
        'main',
        new AbortController().signal,
        streamSink([]),
      );
      expect(value.workspaces).toEqual(
        expect.arrayContaining([expect.objectContaining({ branch: 'paris' })]),
      );
      await expect(
        session.invoke(
          'project:getCurrentBranch',
          { projectId: DEV_SHELL_PROJECT_ID },
          'main',
        ),
      ).resolves.toEqual({ branch: 'main' });
    } finally {
      await session.close();
    }
  });

  it('uses the saved default harness for a new worktree and honors an explicit harness', async () => {
    const value = await fixture();
    const getDefaultHarness = vi
      .fn<() => Promise<HarnessId>>()
      .mockResolvedValue('cursor');
    const session = await DevShellWorkspaceSession.open({
      ...value.dependencies,
      getDefaultHarness,
    });
    try {
      const implicit = createRequest();
      delete implicit.harness;
      await session.runStream(
        'workspace:create',
        implicit,
        'main',
        new AbortController().signal,
        streamSink([]),
      );
      await session.runStream(
        'workspace:create',
        {
          ...createRequest(),
          name: 'explicit',
          worktreeName: 'explicit',
          branch: 'explicit',
          harness: 'codex',
        },
        'main',
        new AbortController().signal,
        streamSink([]),
      );
      expect(value.workspaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ branch: 'feature', harness: 'cursor' }),
          expect.objectContaining({ branch: 'explicit', harness: 'codex' }),
        ]),
      );
      expect(getDefaultHarness).toHaveBeenCalledOnce();
    } finally {
      await session.close();
    }
  });

  it('creates only an explicit branch worktree and orders phases, event, and terminal DTO', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const chunks: Array<WorkspaceCreateEvent | WorkspaceArchiveEvent> = [];

    await session.runStream(
      'workspace:create',
      createRequest(),
      'owner',
      new AbortController().signal,
      streamSink(chunks),
    );

    expect(
      chunks.map((chunk) =>
        'kind' in chunk && chunk.kind === 'phase' ? chunk.phase : chunk.kind,
      ),
    ).toEqual(['fetching', 'worktree', 'port', 'created']);
    expect(value.events.map(({ event }) => event)).toEqual([
      'workspace:created',
    ]);
    const created = value.workspaces.at(-1)!;
    expect(created.worktreePath).toBe(
      join(value.managedWorktreeRoot, 'feature'),
    );
    expect(
      (chunks.at(-1) as Extract<WorkspaceCreateEvent, { kind: 'created' }>)
        .workspace.worktreePath,
    ).toBe(`${DEV_SHELL_WORKSPACE_PATH_PREFIX}${created.id}`);
    expect(value.ptys.registerWorkspace).toHaveBeenCalledWith(
      created.id,
      created.worktreePath,
    );
    expect(
      await git(value.repositoryRoot, ['branch', '--list', 'feature']),
    ).toContain('feature');
    await session.close();
  });

  it('checks out an existing unoccupied local branch without recreating or deleting it', async () => {
    const value = await fixture();
    await git(value.repositoryRoot, ['branch', 'release', 'main']);
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const request = {
      ...createRequest(),
      name: 'release',
      worktreeName: 'release',
      branch: 'release',
      baseBranch: 'release',
    };

    await session.runStream(
      'workspace:create',
      request,
      'owner',
      new AbortController().signal,
      streamSink([]),
    );

    const created = value.workspaces.at(-1)!;
    expect(created.branch).toBe('release');
    expect(
      await git(value.repositoryRoot, ['branch', '--list', 'release']),
    ).toContain('release');
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).toContain(join(value.managedWorktreeRoot, 'release'));
    await session.close();
  });

  it.each([
    ['omitted source kind', { sourceKind: undefined }],
    ['PR source', { sourceKind: 'pr', sourceRef: '12' }],
    ['project checkout', { location: 'project' }],
    ['source/base mismatch', { sourceRef: 'development' }],
    ['unknown path authority', { worktreePath: '/tmp/escape' }],
  ])('rejects %s before creating a branch', async (_label, patch) => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const request: Record<string, unknown> = { ...createRequest(), ...patch };
    if (
      Object.hasOwn(patch, 'sourceKind') &&
      (patch as { sourceKind?: unknown }).sourceKind === undefined
    )
      delete request.sourceKind;

    await expect(
      session.runStream(
        'workspace:create',
        request,
        'owner',
        new AbortController().signal,
        streamSink([]),
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(
      await git(value.repositoryRoot, ['branch', '--list', 'feature']),
    ).toBe('');
    await session.close();
  });

  it('aborts creation before Git commit and leaves no branch, worktree, or event', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const controller = new AbortController();
    const chunks: Array<WorkspaceCreateEvent | WorkspaceArchiveEvent> = [];

    await expect(
      session.runStream(
        'workspace:create',
        createRequest(),
        'owner',
        controller.signal,
        streamSink(chunks, (chunk) => {
          if (chunk.kind === 'phase' && chunk.phase === 'worktree')
            controller.abort();
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    expect(
      await git(value.repositoryRoot, ['branch', '--list', 'feature']),
    ).toBe('');
    expect(value.workspaces).toHaveLength(1);
    expect(value.events).toEqual([]);
    await expect(
      git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).resolves.not.toContain(join(value.managedWorktreeRoot, 'feature'));
    expect(await readdir(value.lifecycleJournalRoot)).not.toContain(
      'operation.json',
    );
    await session.close();
  });

  it.each(['feature', 'feature/alpha'])(
    'compensates cancellation after Git add but before database commit for %s',
    async (branch) => {
      const value = await fixture();
      const session = await DevShellWorkspaceSession.open(value.dependencies);
      const controller = new AbortController();

      await expect(
        session.runStream(
          'workspace:create',
          { ...createRequest(), branch },
          'owner',
          controller.signal,
          streamSink([], (chunk) => {
            if (chunk.kind === 'phase' && chunk.phase === 'port') {
              controller.abort();
            }
          }),
        ),
      ).rejects.toMatchObject({ code: 'conflict' });

      expect(value.workspaces).toHaveLength(1);
      expect(value.events).toEqual([]);
      expect(
        await git(value.repositoryRoot, ['branch', '--list', branch]),
      ).toBe('');
      expect(
        await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
      ).not.toContain(join(value.managedWorktreeRoot, 'feature'));
      expect(await readdir(value.lifecycleJournalRoot)).not.toContain(
        'operation.json',
      );
      await session.close();
    },
  );

  it('preserves an existing branch when its create is cancelled after Git add', async () => {
    const value = await fixture();
    await git(value.repositoryRoot, ['branch', 'release', 'main']);
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const controller = new AbortController();

    await expect(
      session.runStream(
        'workspace:create',
        {
          ...createRequest(),
          name: 'release',
          worktreeName: 'release',
          branch: 'release',
          baseBranch: 'release',
        },
        'owner',
        controller.signal,
        streamSink([], (chunk) => {
          if (chunk.kind === 'phase' && chunk.phase === 'port') {
            controller.abort();
          }
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    expect(
      await git(value.repositoryRoot, ['branch', '--list', 'release']),
    ).toContain('release');
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).not.toContain(join(value.managedWorktreeRoot, 'release'));
    expect(await readdir(value.lifecycleJournalRoot)).not.toContain(
      'operation.json',
    );
    await session.close();
  });

  it('preserves a committed create when cancellation races after its terminal result', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const controller = new AbortController();
    const chunks: Array<WorkspaceCreateEvent | WorkspaceArchiveEvent> = [];

    await session.runStream(
      'workspace:create',
      createRequest(),
      'owner',
      controller.signal,
      streamSink(chunks, (chunk) => {
        if (chunk.kind === 'created') controller.abort();
      }),
    );

    expect(value.workspaces).toHaveLength(2);
    expect(value.events.map(({ event }) => event)).toEqual([
      'workspace:created',
    ]);
    expect(
      await git(value.repositoryRoot, ['branch', '--list', 'feature']),
    ).toContain('feature');
    await session.close();
  });

  it('binds archive preview to owner and unchanged dirty-state fingerprint', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    await writeFile(join(value.initialPath, 'dirty.txt'), 'one\n');

    await expect(
      session.invoke(
        'workspace:archivePreview',
        { id: 'dev-workspace' },
        'owner-a',
      ),
    ).resolves.toMatchObject({
      hasUncommittedChanges: true,
      changedFileCount: 1,
    });
    await expect(
      session.invoke('workspace:archive', { id: 'dev-workspace' }, 'owner-b'),
    ).rejects.toMatchObject({ code: 'conflict' });

    await session.invoke(
      'workspace:archivePreview',
      { id: 'dev-workspace' },
      'owner-a',
    );
    await writeFile(join(value.initialPath, 'dirty.txt'), 'two\n');
    await expect(
      session.invoke('workspace:archive', { id: 'dev-workspace' }, 'owner-a'),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(value.workspaces[0].status).toBe('idle');
    expect(value.initialPath).toBe(value.workspaces[0].worktreePath);
    await session.close();
  });

  it('invalidates an archive preview when clean HEAD changes', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    await session.invoke(
      'workspace:archivePreview',
      { id: 'dev-workspace' },
      'owner',
    );

    await writeFile(join(value.initialPath, 'committed.txt'), 'committed\n');
    await git(value.initialPath, ['add', 'committed.txt']);
    await git(value.initialPath, ['commit', '-m', 'advance head']);

    await expect(
      session.invoke('workspace:archive', { id: 'dev-workspace' }, 'owner'),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(value.ptys.closeWorkspace).not.toHaveBeenCalled();
    await session.close();
  });

  it('invalidates an archive preview when the workspace branch is renamed', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    await session.invoke(
      'workspace:archivePreview',
      { id: 'dev-workspace' },
      'owner',
    );

    await session.invoke(
      'workspace:update',
      { id: 'dev-workspace', name: 'renamed', renameBranch: true },
      'owner',
    );

    await expect(
      session.invoke('workspace:archive', { id: 'dev-workspace' }, 'owner'),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(value.ptys.closeWorkspace).not.toHaveBeenCalled();
    await session.close();
  });

  it('expires archive preview leases before destructive work begins', async () => {
    let now = 1_000;
    const value = await fixture({ now: () => now });
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    await session.invoke(
      'workspace:archivePreview',
      { id: 'dev-workspace' },
      'owner',
    );

    now += 30_001;
    await expect(
      session.invoke('workspace:archive', { id: 'dev-workspace' }, 'owner'),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).toContain(value.initialPath);
    expect(value.ptys.closeWorkspace).not.toHaveBeenCalled();
    await session.close();
  });

  it('archives after a fresh preview with stopping/worktree/complete ordering', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const chunks: Array<WorkspaceCreateEvent | WorkspaceArchiveEvent> = [];
    await session.invoke(
      'workspace:archivePreview',
      { id: 'dev-workspace' },
      'owner',
    );

    await session.runStream(
      'workspace:archiveStream',
      { id: 'dev-workspace' },
      'owner',
      new AbortController().signal,
      streamSink(chunks),
    );

    expect(
      chunks.map((chunk) =>
        chunk.kind === 'phase' ? chunk.phase : chunk.kind,
      ),
    ).toEqual(['stopping', 'worktree', 'complete']);
    expect(value.ptys.closeWorkspace).toHaveBeenCalledWith('dev-workspace');
    expect(value.ptys.unregisterWorkspace).toHaveBeenCalledWith(
      'dev-workspace',
    );
    expect(value.workspaces[0]).toMatchObject({
      status: 'archived',
      worktreePath: null,
    });
    expect(value.events).toEqual([
      {
        event: 'workspace:archived',
        payload: { workspaceId: 'dev-workspace', worktreePath: null },
      },
    ]);
    await session.close();
  });

  it('keeps dirty bytes and checkout identity across a retained archive, restart, and restore', async () => {
    const value = await fixture();
    const getArchivePolicy = async () => ({
      willDeleteWorktree: false,
      revision: 1,
    });
    const dependencies = { ...value.dependencies, getArchivePolicy };
    const request = { id: 'dev-workspace' };
    const sentinel = `${DEV_SHELL_WORKSPACE_PATH_PREFIX}${request.id}`;
    const readme = join(value.initialPath, 'README.md');
    const untracked = join(value.initialPath, 'untracked.txt');
    const identity = await stat(value.initialPath, { bigint: true });
    const first = await DevShellWorkspaceSession.open(dependencies);
    try {
      await writeFile(readme, 'modified fixture\n');
      await writeFile(untracked, 'untracked fixture\n');
      const status = await git(value.initialPath, ['status', '--porcelain']);
      await expect(
        first.invoke('workspace:archivePreview', request, 'owner'),
      ).resolves.toEqual({
        hasUncommittedChanges: true,
        changedFileCount: 2,
        willDeleteWorktree: false,
      });
      const chunks: Array<WorkspaceCreateEvent | WorkspaceArchiveEvent> = [];
      await first.runStream(
        'workspace:archiveStream',
        request,
        'owner',
        new AbortController().signal,
        streamSink(chunks),
      );
      expect(
        chunks.map((chunk) =>
          chunk.kind === 'phase' ? chunk.phase : chunk.kind,
        ),
      ).toEqual(['stopping', 'complete']);
      expect(value.ptys.unregisterWorkspace).toHaveBeenCalledWith(request.id);
      expect(value.workspaces[0]).toMatchObject({
        status: 'archived',
        worktreePath: value.initialPath,
        archivedAt: expect.any(Number),
      });
      expect(value.events).toEqual([
        {
          event: 'workspace:archived',
          payload: { workspaceId: request.id, worktreePath: sentinel },
        },
      ]);
      expect(await git(value.initialPath, ['status', '--porcelain'])).toBe(
        status,
      );
    } finally {
      await first.close();
    }

    value.ptys.registerWorkspace.mockClear();
    const second = await DevShellWorkspaceSession.open(dependencies);
    try {
      expect(value.ptys.registerWorkspace).not.toHaveBeenCalled();
      expect(value.events).toHaveLength(1);
      await expect(
        second.invoke(
          'workspace:update',
          { ...request, status: 'idle' },
          'owner',
        ),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(value.ptys.registerWorkspace).not.toHaveBeenCalled();
      await expect(
        second.invoke('workspace:restore', request, 'owner'),
      ).resolves.toMatchObject({
        status: 'idle',
        worktreePath: sentinel,
        archivedAt: null,
      });
      expect(value.ptys.registerWorkspace).toHaveBeenCalledOnce();
      expect(value.ptys.registerWorkspace).toHaveBeenCalledWith(
        request.id,
        value.initialPath,
      );
      expect(await stat(value.initialPath, { bigint: true })).toMatchObject({
        dev: identity.dev,
        ino: identity.ino,
      });
      expect(await readFile(readme, 'utf8')).toBe('modified fixture\n');
      expect(await readFile(untracked, 'utf8')).toBe('untracked fixture\n');
      expect(await git(value.initialPath, ['branch', '--show-current'])).toBe(
        'development',
      );
    } finally {
      await second.close();
    }
  });

  it.each([
    [true, false],
    [false, true],
    [false, false],
  ])(
    'requires a new archive preview for a changed committed policy, from %s to %s',
    async (previewDecision, nextDecision) => {
      const value = await fixture();
      let policy = { willDeleteWorktree: previewDecision, revision: 1 };
      const request = { id: 'dev-workspace' };
      const session = await DevShellWorkspaceSession.open({
        ...value.dependencies,
        getArchivePolicy: async () => policy,
      });
      try {
        await writeFile(
          join(value.initialPath, 'dirty.txt'),
          'preserve on stale decision\n',
        );
        await expect(
          session.invoke('workspace:archivePreview', request, 'owner'),
        ).resolves.toMatchObject({ willDeleteWorktree: previewDecision });
        // When values match, the newer revision represents a change away and back.
        policy = { willDeleteWorktree: nextDecision, revision: 3 };
        await expect(
          session.invoke('workspace:archive', request, 'owner'),
        ).rejects.toMatchObject({ code: 'conflict' });
        expect(value.workspaces[0]).toMatchObject({
          status: 'idle',
          worktreePath: value.initialPath,
        });
        expect(
          await readFile(join(value.initialPath, 'dirty.txt'), 'utf8'),
        ).toBe('preserve on stale decision\n');
        expect(value.events).toEqual([]);
      } finally {
        await session.close();
      }
    },
  );

  it('rechecks the committed policy after PTYs stop before allowing deletion', async () => {
    const value = await fixture();
    let policy = { willDeleteWorktree: true, revision: 1 };
    const request = { id: 'dev-workspace' };
    const drain = vi
      .spyOn(value.dependencies.ptys, 'unregisterWorkspaceAndWait')
      .mockImplementationOnce(async () => {
        policy = { willDeleteWorktree: false, revision: 2 };
      });
    const session = await DevShellWorkspaceSession.open({
      ...value.dependencies,
      getArchivePolicy: async () => policy,
    });
    try {
      await session.invoke('workspace:archivePreview', request, 'owner');
      value.ptys.registerWorkspace.mockClear();
      await expect(
        session.invoke('workspace:archive', request, 'owner'),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(drain).toHaveBeenCalledOnce();
      expect(value.workspaces[0]).toMatchObject({
        status: 'idle',
        worktreePath: value.initialPath,
      });
      expect(value.ptys.registerWorkspace).toHaveBeenCalledOnce();
      expect(value.ptys.registerWorkspace).toHaveBeenCalledWith(
        request.id,
        value.initialPath,
      );
      expect(
        await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
      ).toContain(value.initialPath);
      expect(value.events).toEqual([]);
    } finally {
      await session.close();
    }
  });

  it('keeps a live checkout across restart when the retained archive database commit fails', async () => {
    const value = await fixture();
    const request = { id: 'dev-workspace' };
    const dependencies = {
      ...value.dependencies,
      getArchivePolicy: async () => ({
        willDeleteWorktree: false,
        revision: 1,
      }),
    };
    const session = await DevShellWorkspaceSession.open(dependencies);
    const dirty = join(value.initialPath, 'dirty.txt');
    const identity = await stat(value.initialPath, { bigint: true });
    try {
      await writeFile(dirty, 'uncommitted checkout bytes\n');
      await session.invoke('workspace:archivePreview', request, 'owner');
      value.ptys.registerWorkspace.mockClear();
      value.setUpdateImplementation(async () => null);
      await expect(
        session.invoke('workspace:archive', request, 'owner'),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(value.ptys.registerWorkspace).toHaveBeenCalledWith(
        request.id,
        value.initialPath,
      );
    } finally {
      await session.close();
    }

    value.ptys.registerWorkspace.mockClear();
    const restarted = await DevShellWorkspaceSession.open(dependencies);
    try {
      expect(value.workspaces[0]).toMatchObject({
        status: 'idle',
        worktreePath: value.initialPath,
      });
      expect(value.ptys.registerWorkspace).toHaveBeenCalledWith(
        request.id,
        value.initialPath,
      );
      expect(await readFile(dirty, 'utf8')).toBe(
        'uncommitted checkout bytes\n',
      );
      expect(await stat(value.initialPath, { bigint: true })).toMatchObject({
        dev: identity.dev,
        ino: identity.ino,
      });
      expect(value.events).toEqual([]);
    } finally {
      await restarted.close();
    }
  });

  it('cancels retention during PTY drain and restores its live checkout authority', async () => {
    const value = await fixture();
    const controller = new AbortController();
    const request = { id: 'dev-workspace' };
    const session = await DevShellWorkspaceSession.open({
      ...value.dependencies,
      getArchivePolicy: async () => ({
        willDeleteWorktree: false,
        revision: 1,
      }),
    });
    try {
      const dirty = join(value.initialPath, 'dirty.txt');
      await writeFile(dirty, 'kept on cancelled archive\n');
      await session.invoke('workspace:archivePreview', request, 'owner');
      value.ptys.registerWorkspace.mockClear();
      vi.spyOn(
        value.dependencies.ptys,
        'unregisterWorkspaceAndWait',
      ).mockImplementationOnce(async (workspaceId) => {
        value.ptys.unregisterWorkspace(workspaceId);
        controller.abort();
      });
      const chunks: WorkspaceArchiveEvent[] = [];
      await expect(
        session.runStream(
          'workspace:archiveStream',
          request,
          'owner',
          controller.signal,
          streamSink(chunks),
        ),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(chunks).toEqual([
        expect.objectContaining({ kind: 'phase', phase: 'stopping' }),
      ]);
      expect(value.ptys.closeWorkspace).toHaveBeenCalledWith(request.id);
      expect(value.ptys.registerWorkspace).toHaveBeenCalledWith(
        request.id,
        value.initialPath,
      );
      expect(value.workspaces[0]).toMatchObject({
        status: 'idle',
        worktreePath: value.initialPath,
      });
      expect(await readFile(dirty, 'utf8')).toBe('kept on cancelled archive\n');
      expect(value.events).toEqual([]);
    } finally {
      await session.close();
    }
  });

  it.each(['symbolic link', 'changed Git branch'])(
    'rejects a %s at retained restore and preserves its original dirty bytes',
    async (change) => {
      const value = await fixture();
      const request = { id: 'dev-workspace' };
      const session = await DevShellWorkspaceSession.open({
        ...value.dependencies,
        getArchivePolicy: async () => ({
          willDeleteWorktree: false,
          revision: 1,
        }),
      });
      try {
        await writeFile(
          join(value.initialPath, 'dirty.txt'),
          'original files\n',
        );
        await session.invoke('workspace:archivePreview', request, 'owner');
        await session.invoke('workspace:archive', request, 'owner');
        value.ptys.registerWorkspace.mockClear();
        let original = value.initialPath;
        if (change === 'symbolic link') {
          original = join(value.managedWorktreeRoot, 'renamed-checkout');
          await rename(value.initialPath, original);
          await symlink(original, value.initialPath);
        } else {
          await git(value.initialPath, [
            'switch',
            '-c',
            'changed-retained-branch',
          ]);
        }
        await expect(
          session.invoke('workspace:restore', request, 'owner'),
        ).rejects.toMatchObject({ code: 'conflict' });
        expect(value.workspaces[0]).toMatchObject({
          status: 'archived',
          worktreePath: value.initialPath,
        });
        expect(value.ptys.registerWorkspace).not.toHaveBeenCalled();
        expect(await readFile(join(original, 'dirty.txt'), 'utf8')).toBe(
          'original files\n',
        );
      } finally {
        await session.close();
      }
    },
  );

  it.each(['restore', 'create'])(
    'refuses destructive legacy %s recovery that targets a retained checkout',
    async (operation) => {
      const value = await fixture();
      const dependencies = {
        ...value.dependencies,
        getArchivePolicy: async () => ({
          willDeleteWorktree: false,
          revision: 1,
        }),
      };
      const request = { id: 'dev-workspace' };
      const session = await DevShellWorkspaceSession.open(dependencies);
      try {
        await writeFile(
          join(value.initialPath, 'dirty.txt'),
          'keep this checkout\n',
        );
        await session.invoke('workspace:archivePreview', request, 'owner');
        await session.invoke('workspace:archive', request, 'owner');
      } finally {
        await session.close();
      }
      await writeFile(
        join(value.lifecycleJournalRoot, 'operation.json'),
        JSON.stringify({
          version: 1,
          operation,
          workspaceId: operation === 'create' ? 'pending' : request.id,
          relativeName: 'development',
          branch: 'development',
          stage: 'intent',
          ...(operation === 'create' ? { createBranch: true } : {}),
        }),
        { mode: 0o600 },
      );
      await expect(
        DevShellWorkspaceSession.open(dependencies),
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(await readFile(join(value.initialPath, 'dirty.txt'), 'utf8')).toBe(
        'keep this checkout\n',
      );
      expect(
        await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
      ).toContain(value.initialPath);
    },
  );

  it('awaits an already-closing PTY before the final archive-state check', async () => {
    const value = await fixture();
    const exitListeners = new Set<
      (event: { exitCode: number; signal?: number }) => void
    >();
    const process = {
      pid: 4321,
      onData: vi.fn(() => ({ dispose: vi.fn() })),
      onExit: vi.fn(
        (listener: (event: { exitCode: number; signal?: number }) => void) => {
          exitListeners.add(listener);
          return { dispose: () => exitListeners.delete(listener) };
        },
      ),
      write: vi.fn(),
      resize: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      kill: vi.fn(),
    } satisfies DevShellNativePtyProcess;
    const spawn = vi.fn(() => process);
    const registry = new DevShellPtyRegistry(
      new Map([['dev-workspace', value.initialPath]]),
      { spawn } as DevShellNativePty,
    );
    const sink: DevShellPtySink = {
      started: vi.fn(),
      data: vi.fn(),
      end: vi.fn(),
      error: vi.fn(),
    };
    value.dependencies.ptys = registry;
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const ptyId = registry.open(
      'existing-owner',
      { workspaceId: 'dev-workspace' },
      sink,
    );
    await session.invoke(
      'workspace:archivePreview',
      { id: 'dev-workspace' },
      'owner',
    );
    expect(registry.close('existing-owner', { ptyId })).toBe(true);
    const unregister = vi.spyOn(registry, 'unregisterWorkspaceAndWait');

    const archive = session.invoke(
      'workspace:archive',
      { id: 'dev-workspace' },
      'owner',
    );
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledOnce());
    expect(process.kill).toHaveBeenCalledWith('SIGHUP');
    expect(() =>
      registry.open('racing-owner', { workspaceId: 'dev-workspace' }, sink),
    ).toThrow(expect.objectContaining({ code: 'not_found' }));
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).toContain(value.initialPath);

    for (const listener of exitListeners) listener({ exitCode: 0 });
    await expect(archive).resolves.toBeUndefined();
    expect(spawn).toHaveBeenCalledOnce();
    expect(value.workspaces[0].status).toBe('archived');
    await session.close();
  });

  it('compensates archive cancellation before destructive Git removal', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    const controller = new AbortController();
    await session.invoke(
      'workspace:archivePreview',
      { id: 'dev-workspace' },
      'owner',
    );

    await expect(
      session.runStream(
        'workspace:archiveStream',
        { id: 'dev-workspace' },
        'owner',
        controller.signal,
        streamSink([], (chunk) => {
          if (chunk.kind === 'phase' && chunk.phase === 'worktree') {
            controller.abort();
          }
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });

    expect(value.workspaces[0]).toMatchObject({
      status: 'idle',
      worktreePath: value.initialPath,
    });
    expect(value.events).toEqual([]);
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).toContain(value.initialPath);
    expect(await readdir(value.lifecycleJournalRoot)).not.toContain(
      'operation.json',
    );
    await session.close();
  });

  it('compensates a restore when persistence fails', async () => {
    const value = await fixture({ archived: true });
    value.setUpdateImplementation(async () => null);
    const session = await DevShellWorkspaceSession.open(value.dependencies);

    await expect(
      session.invoke('workspace:restore', { id: 'dev-workspace' }, 'owner'),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).not.toContain(value.initialPath);
    expect(value.events).toEqual([]);
    await session.close();
  });

  it('renames the branch back when the database update fails', async () => {
    const value = await fixture();
    value.setUpdateImplementation(async () => null);
    const session = await DevShellWorkspaceSession.open(value.dependencies);

    await expect(
      session.invoke(
        'workspace:update',
        { id: 'dev-workspace', name: 'renamed', renameBranch: true },
        'owner',
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await git(value.initialPath, ['branch', '--show-current'])).toBe(
      'development',
    );
    expect(value.events).toEqual([]);
    await session.close();
  });

  it('uses the verified canonical path for rename rollback when persisted path data changes', async () => {
    const value = await fixture();
    const outside = join(value.root, 'outside');
    const hostileLink = join(value.managedWorktreeRoot, 'hostile-link');
    await mkdir(outside);
    await symlink(outside, hostileLink);
    value.setUpdateImplementation(async () => {
      value.workspaces[0].worktreePath = hostileLink;
      return null;
    });
    const session = await DevShellWorkspaceSession.open(value.dependencies);

    await expect(
      session.invoke(
        'workspace:update',
        { id: 'dev-workspace', name: 'renamed', renameBranch: true },
        'owner',
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await git(value.initialPath, ['branch', '--show-current'])).toBe(
      'development',
    );
    expect(await readdir(value.lifecycleJournalRoot)).not.toContain(
      'operation.json',
    );
    expect(value.events).toEqual([]);
    await session.close();
  });

  it('retains the journal when rename compensation cannot restore Git state', async () => {
    const value = await fixture();
    value.setUpdateImplementation(async () => {
      await git(value.repositoryRoot, [
        'worktree',
        'remove',
        '--force',
        value.initialPath,
      ]);
      return null;
    });
    const session = await DevShellWorkspaceSession.open(value.dependencies);

    await expect(
      session.invoke(
        'workspace:update',
        { id: 'dev-workspace', name: 'renamed', renameBranch: true },
        'owner',
      ),
    ).rejects.toMatchObject({
      code: 'conflict',
      message: 'workspace branch rollback failed',
    });
    expect(await readdir(value.lifecycleJournalRoot)).toContain(
      'operation.json',
    );
    expect(value.workspaces[0]).toMatchObject({ branch: 'development' });
    expect(value.events).toEqual([]);
    await session.close();
  });

  it('does not leave a live row pointing at a removed worktree when archive persistence fails', async () => {
    const value = await fixture();
    value.setUpdateImplementation(async () => null);
    const session = await DevShellWorkspaceSession.open(value.dependencies);
    await session.invoke(
      'workspace:archivePreview',
      { id: 'dev-workspace' },
      'owner',
    );

    await expect(
      session.invoke('workspace:archive', { id: 'dev-workspace' }, 'owner'),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).toContain(value.initialPath);
    expect(value.workspaces[0]).toMatchObject({
      status: 'idle',
      worktreePath: value.initialPath,
    });
    expect(value.events).toEqual([]);
    await session.close();
  });

  it('recovers an uncommitted created worktree from the private journal', async () => {
    const value = await fixture();
    const orphanPath = join(value.managedWorktreeRoot, 'orphan');
    await git(value.repositoryRoot, [
      'worktree',
      'add',
      '--no-track',
      '-b',
      'orphan',
      orphanPath,
      'main',
    ]);
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'create',
        workspaceId: 'pending',
        relativeName: 'orphan',
        branch: 'orphan',
        createBranch: true,
        stage: 'git-added',
      })}\n`,
      { mode: 0o600 },
    );

    const session = await DevShellWorkspaceSession.open(value.dependencies);

    expect(
      await git(value.repositoryRoot, ['branch', '--list', 'orphan']),
    ).toBe('');
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).not.toContain(orphanPath);
    await session.close();
  });

  it('observes Git when create crashes before recording the git-added stage', async () => {
    const value = await fixture();
    const orphanPath = join(value.managedWorktreeRoot, 'intent-orphan');
    await git(value.repositoryRoot, [
      'worktree',
      'add',
      '--no-track',
      '-b',
      'intent-orphan',
      orphanPath,
      'main',
    ]);
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'create',
        workspaceId: 'pending',
        relativeName: 'intent-orphan',
        branch: 'intent-orphan',
        createBranch: true,
        stage: 'intent',
      })}\n`,
      { mode: 0o600 },
    );

    const session = await DevShellWorkspaceSession.open(value.dependencies);

    expect(
      await git(value.repositoryRoot, ['branch', '--list', 'intent-orphan']),
    ).toBe('');
    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).not.toContain(orphanPath);
    await session.close();
  });

  it('removes intent-stage filesystem residue without following a hostile symlink', async () => {
    const value = await fixture();
    const outside = join(value.root, 'outside');
    const marker = join(outside, 'marker.txt');
    const hostilePath = join(value.managedWorktreeRoot, 'hostile');
    await mkdir(outside);
    await writeFile(marker, 'preserve\n');
    await symlink(outside, hostilePath);
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'create',
        workspaceId: 'pending',
        relativeName: 'hostile',
        branch: 'hostile',
        createBranch: true,
        stage: 'intent',
      })}\n`,
      { mode: 0o600 },
    );

    const session = await DevShellWorkspaceSession.open(value.dependencies);

    expect(await readdir(outside)).toEqual(['marker.txt']);
    expect(await readdir(value.managedWorktreeRoot)).not.toContain('hostile');
    expect(await readdir(value.lifecycleJournalRoot)).not.toContain(
      'operation.json',
    );
    await session.close();
  });

  it('retains the journal when observed Git state cannot be safely compensated', async () => {
    const value = await fixture();
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'create',
        workspaceId: 'pending',
        relativeName: 'development',
        branch: 'unexpected',
        createBranch: true,
        stage: 'intent',
      })}\n`,
      { mode: 0o600 },
    );

    await expect(
      DevShellWorkspaceSession.open(value.dependencies),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await readdir(value.lifecycleJournalRoot)).toContain(
      'operation.json',
    );
    expect(await git(value.initialPath, ['branch', '--show-current'])).toBe(
      'development',
    );
  });

  it('recovers an uncommitted restored worktree from the private journal', async () => {
    const value = await fixture({ archived: true });
    await git(value.repositoryRoot, [
      'worktree',
      'add',
      value.initialPath,
      'development',
    ]);
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'restore',
        workspaceId: 'dev-workspace',
        relativeName: 'development',
        branch: 'development',
        stage: 'git-added',
      })}\n`,
      { mode: 0o600 },
    );

    const session = await DevShellWorkspaceSession.open(value.dependencies);

    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).not.toContain(value.initialPath);
    expect(value.workspaces[0]).toMatchObject({ status: 'archived' });
    await session.close();
  });

  it('observes Git when restore crashes before recording the git-added stage', async () => {
    const value = await fixture({ archived: true });
    await git(value.repositoryRoot, [
      'worktree',
      'add',
      value.initialPath,
      'development',
    ]);
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'restore',
        workspaceId: 'dev-workspace',
        relativeName: 'development',
        branch: 'development',
        stage: 'intent',
      })}\n`,
      { mode: 0o600 },
    );

    const session = await DevShellWorkspaceSession.open(value.dependencies);

    expect(
      await git(value.repositoryRoot, ['worktree', 'list', '--porcelain']),
    ).not.toContain(value.initialPath);
    expect(value.workspaces[0]).toMatchObject({ status: 'archived' });
    await session.close();
  });

  it('finishes archive when Git removal commits before the journal stage', async () => {
    const value = await fixture();
    await git(value.repositoryRoot, [
      'worktree',
      'remove',
      '--force',
      value.initialPath,
    ]);
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'archive',
        workspaceId: 'dev-workspace',
        relativeName: 'development',
        branch: 'development',
        stage: 'intent',
      })}\n`,
      { mode: 0o600 },
    );

    const session = await DevShellWorkspaceSession.open(value.dependencies);

    expect(value.workspaces[0]).toMatchObject({
      status: 'archived',
      worktreePath: null,
    });
    expect(value.ptys.unregisterWorkspace).toHaveBeenCalledWith(
      'dev-workspace',
    );
    await session.close();
  });

  it('rolls back an uncommitted branch rename from the private journal', async () => {
    const value = await fixture();
    await git(value.initialPath, ['branch', '-m', 'development', 'renamed']);
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'update',
        workspaceId: 'dev-workspace',
        relativeName: 'development',
        branch: 'renamed',
        previousBranch: 'development',
        stage: 'git-renamed',
      })}\n`,
      { mode: 0o600 },
    );

    const session = await DevShellWorkspaceSession.open(value.dependencies);

    expect(await git(value.initialPath, ['branch', '--show-current'])).toBe(
      'development',
    );
    expect(value.workspaces[0]).toMatchObject({ branch: 'development' });
    await session.close();
  });

  it('observes Git when rename crashes before recording the git-renamed stage', async () => {
    const value = await fixture();
    await git(value.initialPath, ['branch', '-m', 'development', 'renamed']);
    await writeFile(
      join(value.lifecycleJournalRoot, 'operation.json'),
      `${JSON.stringify({
        version: 1,
        operation: 'update',
        workspaceId: 'dev-workspace',
        relativeName: 'development',
        branch: 'renamed',
        previousBranch: 'development',
        stage: 'intent',
      })}\n`,
      { mode: 0o600 },
    );

    const session = await DevShellWorkspaceSession.open(value.dependencies);

    expect(await git(value.initialPath, ['branch', '--show-current'])).toBe(
      'development',
    );
    expect(value.workspaces[0]).toMatchObject({ branch: 'development' });
    await session.close();
  });

  it('emits status before updated and rejects work after deterministic close', async () => {
    const value = await fixture();
    const session = await DevShellWorkspaceSession.open(value.dependencies);

    const result = (await session.invoke(
      'workspace:update',
      { id: 'dev-workspace', status: 'working', isPinned: true },
      'owner',
    )) as Workspace;
    expect(value.events.map(({ event }) => event)).toEqual([
      'workspace:status',
      'workspace:updated',
    ]);
    expect(result).toMatchObject({
      status: 'working',
      isPinned: true,
      worktreePath: `${DEV_SHELL_WORKSPACE_PATH_PREFIX}dev-workspace`,
    });

    await session.close();
    await expect(readdir(value.lifecycleJournalRoot)).resolves.toEqual([]);
    await expect(
      session.invoke(
        'workspace:suggestNames',
        { projectId: DEV_SHELL_PROJECT_ID },
        'owner',
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

it('matches the Rust rename fixture without changing the primary branch or checkout path', async () => {
  const value = await fixture();
  const seed = 'feature/tauri-dev-shell';
  await git(value.initialPath, ['branch', '-m', 'development', seed]);
  value.workspaces[0]!.branch = seed;
  const session = await DevShellWorkspaceSession.open(value.dependencies);
  try {
    const cases = JSON.parse(
      await readFile('scripts/runtime-parity/rename.json', 'utf8'),
    ) as { name: string; branch: string }[];
    expect(cases).toHaveLength(5);
    for (const { name, branch } of cases) {
      const result = await session.invoke(
        'workspace:update',
        { id: 'dev-workspace', name, renameBranch: true },
        'owner',
      );
      expect(result).toMatchObject({ name, branch, sourceRef: 'main' });
      expect(value.workspaces[0]?.worktreePath).toBe(value.initialPath);
      expect(await git(value.initialPath, ['branch', '--show-current'])).toBe(
        branch,
      );
      expect(
        await git(value.repositoryRoot, ['branch', '--show-current']),
      ).toBe('main');
    }
  } finally {
    await session.close();
  }
});
