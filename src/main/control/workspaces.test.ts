import { afterEach, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { execa } from 'execa';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { removeTestDirectory } from '../test-utils';
import type * as Register from '../ipc/register';
import type { AppContext } from '../context';
import { ProjectsRepo } from '../db/repos/projects';
import { AppError } from '@shared/errors';
import { preflightBatchCheckout, batchCheckoutWarnings } from './batchCheckout';
import { gitExeca, withLocalGit } from '../git';
import { controlWorkspaces } from './workspaces';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getName: () => 'test',
    getVersion: () => '0',
    getPath: () => '/tmp',
  },
  dialog: {},
  ipcMain: {},
  BrowserWindow: { getAllWindows: () => [] },
  clipboard: {},
  shell: {},
  nativeImage: {},
  Menu: {},
  MessageChannelMain: class {},
}));
const projectSettings = vi.hoisted(() =>
  vi.fn(() => ({
    scripts: {
      setup: 'private-command',
      run: [{ name: 'api', command: 'private-start' }],
    },
    env: { MARK: 'private-env' },
  })),
);
vi.mock('../settings/projectStore', () => ({
  previewProjectSettings: projectSettings,
}));
vi.mock('../ipc/register', async (importOriginal) => ({
  ...(await importOriginal<typeof Register>()),
  settingsForProject: async () => ({ scripts: { run: [] } }),
}));

describe('external workspace operations', () => {
  const projectId = 'p1';
  const ids = { projectId, workspaceId: 'w1' };
  const workspace = {
    projectId,
    id: 'w1',
    name: 'Topic',
    branch: 'topic',
    location: 'worktree',
    status: 'idle',
    worktreePath: null as string | null,
  };
  const sha = 'a'.repeat(40);
  function host() {
    vi.spyOn(ProjectsRepo.prototype, 'getById').mockResolvedValue({
      id: projectId,
      name: 'demo',
      originUrl: 'https://github.com/team/demo.git',
      directoryName: 'demo',
      defaultBranch: 'main',
      repoPath: '/demo',
      createdAt: 1,
    });
    const issue = { key: 'EX-3', summary: 'trusted' };
    const jira = {
      getIssue: vi.fn(async () => issue),
      associationForCreate: vi.fn(() => issue),
    };
    const pull = {
      state: 'open',
      head: { sha, repo: { id: 1 } },
      base: { ref: 'main', repo: { id: 1, full_name: 'team/demo' } },
    };
    const request = vi.fn(async () => ({ data: pull }));
    const git = {
      open: vi.fn(async () => ({
        originUrl: 'https://github.com/team/demo.git',
      })),
      status: vi.fn(async () => ({ files: [{ path: 'dirty.txt' }] })),
    };
    const workspaces = {
      create: vi.fn(
        async (
          _req: unknown,
          _chunk: unknown,
          saved: (ws: typeof workspace) => void,
          ..._extra: unknown[]
        ) => {
          saved(workspace);
          return workspace;
        },
      ),
      get: vi.fn(async () => workspace),
      archive: vi.fn(),
      setStatus: vi.fn(),
      archivePreview: vi.fn(async () => ({
        hasUncommittedChanges: true,
        changedFileCount: 1,
        willDeleteWorktree: true,
      })),
    };
    const ctx = {
      workspaces,
      git,
      integrations: { github: async () => ({ request }) },
      jira,
      notifications: { acknowledge: vi.fn() },
      process: {
        registry: { list: () => [{ id: 'term1', kind: 'terminal' }] },
      },
      metaHarness: { assertWorkspaceAvailable: vi.fn() },
    };
    const open = vi.fn();
    const operations = controlWorkspaces(ctx as unknown as AppContext, open);
    const approve = vi.fn(async (_detail: string) => {});
    const progress = vi.fn();
    function run(
      method: string,
      params: Record<string, unknown>,
      setup = true,
    ) {
      return operations(
        'workspace.' + method,
        params,
        () => {},
        approve,
        progress,
        setup,
      );
    }
    return {
      run,
      workspaces,
      jira,
      git,
      request,
      pull,
      open,
      approve,
      progress,
    };
  }
  afterEach(() => vi.restoreAllMocks());
  it.each([{ base: 'main' }, { jira: 'EX-3' }, { current: true }])(
    'previews and pins project Setup for %j',
    async (source) => {
      const { run, approve, workspaces } = host();
      await run('create', { projectId, ...source });
      expect(approve).toHaveBeenCalledOnce();
      const detail = approve.mock.calls[0]![0];
      expect(detail).toContain('Default setup: run');
      expect(detail).toContain('/demo');
      expect(detail).not.toContain('private-');
      expect(workspaces.create.mock.calls[0]![6]).toMatchObject({
        approvedSettings: projectSettings(),
      });
    },
  );
  it('does not contact Jira if the setup preview is denied', async () => {
    const { run, approve, jira, workspaces } = host();
    approve.mockRejectedValueOnce(new Error('denied'));
    await expect(run('create', { projectId, jira: 'EX-3' })).rejects.toThrow(
      'denied',
    );
    expect(jira.getIssue).not.toHaveBeenCalled();
    expect(workspaces.create).not.toHaveBeenCalled();
  });
  it('discloses named startup and rejects a changed saved command before checkout', async () => {
    const { run, approve, workspaces } = host();
    approve.mockImplementationOnce(async (detail) => {
      expect(detail).toContain('Default setup: run');
      expect(detail).toContain('Startup script: "api" (wait for port 8080)');
      expect(detail).not.toContain('private-');
      const changed = projectSettings();
      changed.scripts.run[0]!.command = 'changed';
      projectSettings.mockReturnValueOnce(changed);
    });
    await expect(
      run('create', {
        projectId,
        base: 'main',
        setup: ['api'],
        readyPort: 8080,
      }),
    ).rejects.toThrow('conflict');
    expect(approve).toHaveBeenCalledOnce();
    expect(workspaces.create).not.toHaveBeenCalled();
  });
  it('forwards manual checkout intent and makes skipping setup explicit', async () => {
    const { run, workspaces } = host();
    await run(
      'create',
      { projectId, base: 'main', branch: 'topic', setup: [] },
      false,
    );
    const args = workspaces.create.mock.calls[0]!;
    expect(args[0]).toMatchObject({
      location: 'worktree',
      baseBranch: 'main',
      branch: 'topic',
    });
    expect(args[6]).toMatchObject({ skipSetup: true });
    await expect(
      run('create', { projectId, base: 'main' }, false),
    ).rejects.toThrow();
    expect(workspaces.create).toHaveBeenCalledTimes(1);
  });
  it('propagates branch collisions and never silently changes branch', async () => {
    const { run, workspaces } = host();
    workspaces.create.mockRejectedValueOnce(new Error('conflict'));
    await expect(
      run('create', { projectId, base: 'main', branch: 'taken' }),
    ).rejects.toThrow('conflict');
    expect(workspaces.create).toHaveBeenCalledTimes(1);
  });
  it.each(['jira_cli_missing', 'jira_auth_required', 'jira_lookup_failed'])(
    'returns only safe Jira failure %s',
    async (reason) => {
      const { run, jira, workspaces } = host();
      jira.getIssue.mockRejectedValueOnce(
        new AppError('integration', 'private ACLI output', { reason }),
      );
      await expect(
        run('create', { projectId, jira: 'EX-3' }),
      ).rejects.toMatchObject({ message: reason });
      expect(workspaces.create).not.toHaveBeenCalled();
    },
  );

  it('warns once per Jira item, probing ACLI only once and keeping the 16-item limit', async () => {
    host();
    const status = vi.fn(async () => ({
      available: false,
      authenticated: false,
    }));
    const warnings = await batchCheckoutWarnings(
      { jira: { status } } as unknown as AppContext,
      Array.from({ length: 16 }, (_, i) => ({
        id: 'job' + i,
        projectId,
        source: { jira: 'EX-' + (i + 1) },
        provider: 'codex',
        access: 'read-only',
        instructions: 'test',
        dependsOn: [],
      })),
    );
    expect(status).toHaveBeenCalledOnce();
    expect(warnings).toHaveLength(16);
    expect(warnings.every((w) => w.includes('Install Atlassian CLI'))).toBe(
      true,
    );
  });

  it('uses server-resolved Jira provenance and stops before checkout on expired credentials', async () => {
    const { run, jira, workspaces } = host();
    jira.getIssue.mockRejectedValueOnce(new Error('expired'));
    await expect(run('create', { projectId, jira: 'EX-3' })).rejects.toThrow(
      'expired',
    );
    expect(workspaces.create).not.toHaveBeenCalled();
    await run('create', {
      projectId,
      jira: 'https://example.atlassian.net/browse/EX-3',
    });
    const args = workspaces.create.mock.calls[0]!;
    expect(args[0]).toMatchObject({
      sourceKind: 'jira_issue',
      sourceRef: 'EX-3',
    });
    expect(args[4]).toMatchObject({ key: 'EX-3', summary: 'trusted' });
  });
  it('shows the resolved PR repository, SHA and setup before creation', async () => {
    const { run, approve, workspaces } = host();
    await run('create', { projectId, pr: 22, setup: [] });
    expect(approve).toHaveBeenCalledTimes(1);
    const [detail] = approve.mock.calls[0]!;
    expect(detail).toContain('team/demo');
    expect(detail).toContain(sha);
    expect(detail).toMatch(/setup/i);
    expect(approve.mock.invocationCallOrder[0]).toBeLessThan(
      workspaces.create.mock.invocationCallOrder[0]!,
    );
    expect(workspaces.create.mock.calls[0]![6]).toMatchObject({
      expectedSha: sha,
    });
  });
  it('rejects a PR push during approval before setup or checkout', async () => {
    const { run, approve, workspaces, pull } = host();
    approve.mockImplementationOnce(async () => {
      pull.head.sha = 'b'.repeat(40);
    });
    await expect(run('create', { projectId, pr: 22 })).rejects.toThrow();
    expect(approve).toHaveBeenCalledTimes(1);
    expect(workspaces.create).not.toHaveBeenCalled();
  });
  it('pins a same-repo pull request and declines forks', async () => {
    const { run, workspaces, pull } = host();
    await run('create', { projectId, pr: 22 });
    const args = workspaces.create.mock.calls[0]!;
    expect(args[0]).toMatchObject({ sourceKind: 'pr', sourceRef: '22' });
    expect(args[6]).toMatchObject({ expectedSha: sha });
    pull.head.repo.id = 2;
    await expect(run('create', { projectId, pr: 23 })).rejects.toThrow();
    expect(workspaces.create).toHaveBeenCalledTimes(1);
  });
  it('returns the persisted identity when setup fails and keeps stderr private', async () => {
    const { run, workspaces, progress } = host();
    workspaces.create.mockImplementationOnce(async (_req, _chunk, saved) => {
      saved(workspace);
      throw new Error('yarn missing secret-text');
    });
    const result = await run('create', { projectId, base: 'main' });
    expect(result).toMatchObject({
      workspaceId: 'w1',
      status: 'needs_attention',
      setupOutcome: { status: 'unknown', reason: 'unconfirmed' },
      remediation: expect.any(String),
    });
    expect(JSON.stringify([result, progress.mock.calls])).not.toContain(
      'secret-text',
    );
    expect(workspaces.create).toHaveBeenCalledTimes(1);
  });
  it('only navigates to explicitly opened workspaces in the granted project', async () => {
    const { run, open } = host();
    await run('get', ids);
    await expect(
      run('open', { ...ids, projectId: 'foreign' }),
    ).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
    await run('open', ids);
    expect(open).toHaveBeenCalledWith('w1');
  });
  it('refuses worktree-local filters before probing status or displaying archive approval', async () => {
    const { run, workspaces, approve } = host();
    const root = mkdtempSync(join(tmpdir(), 'harness-cli-filter-'));
    try {
      await execa('git', ['init', '-b', 'main', root]);
      await execa('git', [
        '-C',
        root,
        'config',
        'extensions.worktreeConfig',
        'true',
      ]);
      await execa('git', [
        '-C',
        root,
        'config',
        '--worktree',
        'filter.example.clean',
        'cat',
      ]);
      workspaces.get.mockResolvedValue({ ...workspace, worktreePath: root });
      await expect(run('archive', ids, false)).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(workspaces.archivePreview).not.toHaveBeenCalled();
      expect(approve).not.toHaveBeenCalled();
    } finally {
      removeTestDirectory(root);
    }
  });
  it('binds approval to dirty checkout state even if file count stays unchanged', async () => {
    const { run, workspaces, approve } = host();
    const root = mkdtempSync(join(tmpdir(), 'harness-cli-dirty-'));
    try {
      workspaces.get.mockResolvedValue({ ...workspace, worktreePath: root });
      await execa('git', ['init', '-b', 'main', root]);
      mkdirSync(join(root, 'nested'));
      const path = join(root, 'nested', 'dirty.txt');
      writeFileSync(path, 'dirty');
      approve.mockImplementationOnce(async () => {
        writeFileSync(path, 'different');
      });
      await expect(run('archive', ids)).rejects.toThrow('conflict');
      expect(approve).toHaveBeenCalledWith(
        expect.stringContaining('dirty.txt'),
        { archiveScript: false },
      );
      expect(workspaces.archive).not.toHaveBeenCalled();
      approve.mockImplementationOnce(async () => {
        await execa('git', [
          '-C',
          root,
          'symbolic-ref',
          'HEAD',
          'refs/heads/changed',
        ]);
      });
      await expect(run('archive', ids)).rejects.toThrow('conflict');
      await run('archive', ids);
      expect(workspaces.archive).toHaveBeenCalledTimes(1);
    } finally {
      removeTestDirectory(root);
    }
  });
});

it('pins a local commit on older Git, denies fetch transports and still rejects Codex configuration', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-offline-'));
  const git = (...args: string[]) => execa('git', ['-C', root, ...args]);
  try {
    await git('init', '-b', 'main');
    const commit = () =>
      git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--allow-empty',
        '-m',
        'test',
      );
    await commit();
    const sha = (await git('rev-parse', 'HEAD')).stdout;
    await expect(preflightBatchCheckout(root, 'main')).resolves.toBe(sha);
    await expect(preflightBatchCheckout(root, 'missing')).rejects.toThrow(
      'checkout_unverified',
    );
    await expect(
      withLocalGit(() => gitExeca(['ls-remote', root])),
    ).rejects.toThrow(/not allowed/);
    mkdirSync(join(root, '.codex'));
    writeFileSync(join(root, '.codex', 'config.toml'), '');
    await git('add', '-f', '.codex/config.toml');
    await commit();
    await expect(preflightBatchCheckout(root, 'main')).rejects.toThrow(
      'codex_project_config',
    );
    await expect(preflightBatchCheckout(root, sha)).resolves.toBe(sha);
  } finally {
    removeTestDirectory(root);
  }
});
