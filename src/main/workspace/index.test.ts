// Integration tests for WorkspaceManager — create → archive → restore cycle.
// Uses a real temp git repo, real temp SQLite DB, real GitService, and real
// naming/ports allocators. Runs in the default node environment.

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
  type Mock,
} from 'vitest';
import type { EventChannel, EventPayload } from '@shared/ipc';
import {
  mkdtempSync,
  existsSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  readFileSync,
  lstatSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTestDirectory } from '../test-utils';
import { execa } from 'execa';

import {
  batchCheckoutWarnings,
  preflightBatchCheckout,
} from '../control/batchCheckout';
import { openDb } from '../db/index';
import {
  MetaHarnessService,
  type MetaHarnessServiceDeps,
} from '../meta-harness';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { GitService } from '../git/index';
import { allocate as allocateName } from './naming';
import { allocate as allocatePort } from './ports';
import { checkSetupClaim, withSetupClaim } from './setupClaim';
import { existingSetup } from '../control/existingSetup';
import type { AppContext } from '../context';
import { ProcessRegistry, ProcessRunner } from '../process';
import { runSetup } from './setup';
import { WorkspaceManager } from './index';
import { setUserDataRoot, worktreesDir, workspaceReuseDir } from '../paths';
import type { SettingsService } from '../settings';
import type { WorkspaceManagerDeps } from './index';
import type { EffectiveSettings } from '../settings/schema';
import type { AppDatabase } from '../db/index';

// ---------------------------------------------------------------------------
// Helper: build a minimal git source repo with one commit
// ---------------------------------------------------------------------------

async function buildSourceRepo(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  await execa('git', ['init', '-b', 'main', dir]);
  writeFileSync(join(dir, 'README.md'), '# test');
  await execa(
    'git',
    ['-c', 'user.email=t@t.t', '-c', 'user.name=test', 'add', '.'],
    { cwd: dir },
  );
  await execa(
    'git',
    [
      '-c',
      'user.email=t@t.t',
      '-c',
      'user.name=test',
      'commit',
      '-m',
      'initial',
    ],
    { cwd: dir },
  );
}

// ---------------------------------------------------------------------------
// Test state — fresh for each test
// ---------------------------------------------------------------------------

let tmpRoot: string;
let userDataRoot: string;
let dbPath: string;
let db: AppDatabase;
let sourceRepoPath: string;
let projectId: string;
let projectsRepo: ProjectsRepo;
let workspacesRepo: WorkspacesRepo;

// Typed emit spy: captures every (event, payload) pair in `emitted`.
// `emitSpy` is a plain vi.fn() used to assert call counts/args.
type EmittedPayload = {
  workspaceId?: string;
  status?: string;
  [key: string]: unknown;
};

let emitSpy: Mock<(event: EventChannel, payload: EmittedPayload) => void>;
let emit: <K extends EventChannel>(event: K, payload: EventPayload<K>) => void;
// Process-stop hook spy (asserted by archive to prove it runs before force-removal).
let stopSpy: Mock<(id: string) => void>;

async function removeLooseObjectForTest(ref: string): Promise<string> {
  const { stdout: oid } = await execa('git', [
    '-C',
    sourceRepoPath,
    'rev-parse',
    ref,
  ]);
  renameSync(
    join(sourceRepoPath, '.git', 'objects', oid.slice(0, 2), oid.slice(2)),
    join(tmpRoot, `missing-${oid}`),
  );
  return oid;
}

function makeSettings(setupScript: string): EffectiveSettings {
  return {
    scripts: {
      setup: setupScript,
      run: [],
      run_mode: 'single',
    },
    env: {},
    agent: {
      defaultHarness: 'claude_code',
      mode: 'default',
      permissionPolicy: {},
      prompts: {},
      reviewPrompt: 'review',
      prPrompt: 'pr',
      harnessImpl: 'auto',
      idleWatchdogMinutes: 10,
      planTurnWatchdogMinutes: 60,
      claudeChromeEnabled: false,
      claudeAutoCompactWindow: 'inherit',
    },
    git: {
      branchPrefix: 'agent',
      mergeStrategy: 'squash',
      deleteWorktreeOnArchive: true,
    },
    mcp: [],
    notifications: {
      enabled: true,
      onTurnComplete: true,
      onError: true,
      onNeedsAttention: true,
      completionSound: 'glass',
    },
    appearance: {
      theme: 'dark',
    },
    knowledge: {
      enabled: false,
      storage: 'local',
      proposal_mode: 'review_required',
      inject_context: true,
      extract_after_turn: true,
      show_notifications: true,
      search: {
        enabled: true,
        provider: 'basic',
        max_results: 12,
        max_context_tokens: 12_000,
        index_sources: false,
        rerank: true,
      },
    },
    jira: {
      projectKeys: [],
      statusColors: [],
      customFields: [],
    },
    delegation: {
      bulkReader: {
        enabled: false,
        provider: 'gemini',
        minLines: 350,
      },
      codeWriter: {
        enabled: false,
        provider: 'kimi',
      },
    },
  };
}

function buildManager(
  setupScript: string,
  deleteWorktreeOnArchive = true,
  reuseFolders: NonNullable<
    EffectiveSettings['workspace']
  >['reuseFolders'] = [],
): WorkspaceManager {
  const settingsSnapshot = makeSettings(setupScript);
  settingsSnapshot.git.deleteWorktreeOnArchive = deleteWorktreeOnArchive;
  settingsSnapshot.workspace = { reuseFolders };

  const deps: WorkspaceManagerDeps = {
    repos: { projects: projectsRepo, workspaces: workspacesRepo },
    git: new GitService(),
    naming: { allocate: allocateName },
    ports: { allocate: allocatePort },
    settings: {
      get: () => structuredClone(settingsSnapshot),
      load: () => {},
    } as unknown as SettingsService,
    runSetup,
    stopWorkspaceProcesses: stopSpy,
    // Typed wrapper so tsc accepts the generic signature; delegates to spy for assertions.
    emit,
  };

  return new WorkspaceManager(deps);
}

beforeEach(async () => {
  // Unique temp root per test
  tmpRoot = mkdtempSync(join(tmpdir(), 'ws-mgr-test-'));
  userDataRoot = join(tmpRoot, 'userData');
  dbPath = join(tmpRoot, 'test.db');
  sourceRepoPath = join(tmpRoot, 'source');

  // Point the paths module at our temp dir (no Electron)
  setUserDataRoot(userDataRoot);

  // Build source git repo
  await buildSourceRepo(sourceRepoPath);

  // Open real DB
  db = openDb(dbPath);

  // Create repos
  projectsRepo = new ProjectsRepo(db);
  workspacesRepo = new WorkspacesRepo(db);

  // Insert a project
  const project = await projectsRepo.create({
    name: 'test-project',
    originUrl: '',
    defaultBranch: 'main',
    repoPath: sourceRepoPath,
  });
  projectId = project.id;

  // Fresh spy + typed wrapper (tsc requires the generic signature on WorkspaceManagerDeps).
  emitSpy = vi.fn<(event: EventChannel, payload: EmittedPayload) => void>();
  emit = <K extends EventChannel>(event: K, payload: EventPayload<K>): void => {
    emitSpy(event, payload as EmittedPayload);
  };
  stopSpy = vi.fn<(id: string) => void>();
});

afterEach(async () => {
  setUserDataRoot(undefined);
  await db.destroy();
  removeTestDirectory(tmpRoot);
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// create
// ---------------------------------------------------------------------------

describe('WorkspaceManager.create', () => {
  it.runIf(process.platform === 'darwin')(
    'finds login-only Node and Yarn for dependency probes and setup with a GUI PATH',
    async () => {
      const bin = join(tmpRoot, 'login tools');
      mkdirSync(bin);
      writeFileSync(
        join(tmpRoot, '.zprofile'),
        'export LOGIN_BIN="$ZDOTDIR/login tools"\n',
      );
      writeFileSync(
        join(tmpRoot, '.zshrc'),
        'echo startup-noise\nexport PATH="$LOGIN_BIN:/usr/bin:/bin"\n',
      );
      writeFileSync(
        join(bin, 'node'),
        '#!/bin/sh\necho probed > "$ZDOTDIR/node-probe"\necho fixture-node\n',
        { mode: 0o755 },
      );
      writeFileSync(join(bin, 'yarn'), '#!/bin/sh\necho yarn-ran\n', {
        mode: 0o755,
      });
      writeFileSync(
        join(sourceRepoPath, 'package.json'),
        '{"name":"example","packageManager":"yarn@4.9.2"}',
      );
      writeFileSync(
        join(sourceRepoPath, 'yarn.lock'),
        '__metadata:\n  version: 8\n',
      );
      await execa('git', ['-C', sourceRepoPath, 'add', '.']);
      await execa('git', [
        '-C',
        sourceRepoPath,
        '-c',
        'user.email=t@t.t',
        '-c',
        'user.name=test',
        'commit',
        '-m',
        'Yarn fixture',
      ]);
      vi.stubEnv('ZDOTDIR', tmpRoot);
      vi.stubEnv('SHELL', '/bin/zsh');
      vi.stubEnv('PATH', '/usr/bin:/bin:/usr/sbin:/sbin');
      try {
        const output: string[] = [];
        const manager = buildManager('test -z "$LOGIN_BIN" && yarn', true, [
          { path: 'node_modules', mode: 'clone' },
        ]);
        const ws = await manager.create({ projectId }, (chunk) =>
          output.push(chunk),
        );
        expect(output.join('')).toContain('yarn-ran');
        expect(output.join('')).not.toContain('startup-noise');
        expect(readFileSync(join(tmpRoot, 'node-probe'), 'utf8')).toBe(
          'probed\n',
        );
        expect(ws.status).toBe('idle');
        expect(process.env.PATH).toBe('/usr/bin:/bin:/usr/sbin:/sbin');
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it('never publishes dependency snapshots after a failed install', async () => {
    writeFileSync(join(sourceRepoPath, 'package.json'), '{"name":"example"}');
    writeFileSync(
      join(sourceRepoPath, 'package-lock.json'),
      '{"lockfileVersion":3,"packages":{"":{"name":"example"}}}',
    );
    await execa('git', ['-C', sourceRepoPath, 'add', '.']);
    await execa('git', [
      '-C',
      sourceRepoPath,
      '-c',
      'user.email=test@example.com',
      '-c',
      'user.name=test',
      'commit',
      '-m',
      'npm fixture',
    ]);
    const manager = buildManager(
      'mkdir node_modules && echo incomplete > node_modules/partial && exit 1',
      true,
      [{ path: 'node_modules', mode: 'clone' }],
    );
    const workspace = await manager.create({ projectId });
    expect(workspace.status).toBe('needs_attention');
    const project = (await projectsRepo.getById(projectId))!;
    expect(
      existsSync(join(workspaceReuseDir(project.directoryName), 'current')),
    ).toBe(false);
  });

  it('reuses a folder before setup and restores it without deleting the shared source on archive', async () => {
    mkdirSync(join(sourceRepoPath, 'assets'));
    writeFileSync(join(sourceRepoPath, 'assets/data.txt'), 'persistent');
    const manager = buildManager(
      'test -f assets/data.txt && echo ready > setup-ready',
      true,
      [{ path: 'assets', mode: 'symlink' }],
    );
    const workspace = await manager.create({ projectId });
    expect(workspace.status).toBe('idle');
    expect(
      lstatSync(join(workspace.worktreePath!, 'assets')).isSymbolicLink(),
    ).toBe(true);
    expect(
      readFileSync(join(workspace.worktreePath!, 'setup-ready'), 'utf8'),
    ).toContain('ready');
    await manager.archive(workspace.id);
    expect(readFileSync(join(sourceRepoPath, 'assets/data.txt'), 'utf8')).toBe(
      'persistent',
    );
    const restored = await manager.restore(workspace.id);
    expect(restored.status).toBe('idle');
    expect(
      lstatSync(join(restored.worktreePath!, 'assets')).isSymbolicLink(),
    ).toBe(true);
    expect(
      readFileSync(join(restored.worktreePath!, 'setup-ready'), 'utf8'),
    ).toContain('ready');
  });

  it('marks a recreated workspace for attention when opt-in setup fails', async () => {
    const manager = buildManager('exit 1', true, [
      { path: 'assets', mode: 'symlink' },
    ]);
    const workspace = await manager.create({ projectId });
    await manager.archive(workspace.id);
    expect((await manager.restore(workspace.id)).status).toBe(
      'needs_attention',
    );
  });

  it('recovers a missing checkout tree and blob before adding the worktree', async () => {
    const origin = join(tmpRoot, 'repair-origin');
    await execa('git', ['clone', '--bare', sourceRepoPath, origin]);
    await execa('git', [
      '-C',
      sourceRepoPath,
      'remote',
      'add',
      'origin',
      origin,
    ]);
    const tree = await removeLooseObjectForTest('HEAD^{tree}');
    // Resolve the blob from the intact origin because the local tree is absent.
    const { stdout: blob } = await execa('git', [
      '-C',
      origin,
      'rev-parse',
      'HEAD:README.md',
    ]);
    await removeLooseObjectForTest(blob);
    const onRepair = vi.fn();
    const workspace = await buildManager('echo setup-ran').create(
      { projectId, branch: 'recover-tree', baseBranch: 'main' },
      undefined,
      undefined,
      undefined,
      undefined,
      onRepair,
    );
    expect(onRepair).toHaveBeenCalledOnce();
    expect(workspace.branch).toBe('recover-tree');
    expect(existsSync(join(workspace.worktreePath!, 'README.md'))).toBe(true);
    expect(
      (await execa('git', ['-C', sourceRepoPath, 'cat-file', '-t', tree]))
        .stdout,
    ).toBe('tree');
    expect(existsSync(join(sourceRepoPath, '.git', 'FETCH_HEAD'))).toBe(false);
  });

  it('reports unavailable recovery without creating a branch or worktree', async () => {
    await removeLooseObjectForTest('HEAD^{tree}');
    const args = {
      projectId,
      name: 'unrecoverable',
      branch: 'unrecoverable',
      baseBranch: 'main',
    };
    await expect(buildManager('echo setup-ran').create(args)).rejects.toThrow(
      'Could not repair missing Git objects from origin for the workspace',
    );
    await expect(
      execa('git', [
        '-C',
        sourceRepoPath,
        'show-ref',
        '--verify',
        'refs/heads/unrecoverable',
      ]),
    ).rejects.toThrow();
    expect(await workspacesRepo.listByProject(projectId)).toEqual([]);
  });

  it('repairs the missing tip of an existing workspace branch', async () => {
    const origin = join(tmpRoot, 'commit-repair-origin');
    const oid = (
      await execa('git', ['-C', sourceRepoPath, 'rev-parse', 'HEAD'])
    ).stdout;
    await execa('git', ['-C', sourceRepoPath, 'branch', 'recover-tip', oid]);
    await execa('git', ['clone', '--bare', sourceRepoPath, origin]);
    await execa('git', [
      '-C',
      sourceRepoPath,
      'remote',
      'add',
      'origin',
      origin,
    ]);
    await removeLooseObjectForTest(oid);

    const workspace = await buildManager('echo setup-ran').create({
      projectId,
      branch: 'recover-tip',
    });

    expect(workspace.branch).toBe('recover-tip');
    expect(
      await execa('git', ['-C', workspace.worktreePath!, 'rev-parse', 'HEAD']),
    ).toMatchObject({ stdout: oid });
  });

  it('runs PR setup exactly once in the creation stream after checking out the PR', async () => {
    const originPath = join(tmpRoot, 'origin');
    await buildSourceRepo(originPath);
    await execa('git', [
      '-C',
      originPath,
      'update-ref',
      'refs/pull/27/head',
      'HEAD',
    ]);
    await execa('git', [
      '-C',
      sourceRepoPath,
      'remote',
      'add',
      'origin',
      originPath,
    ]);
    await db
      .updateTable('projects')
      .set({ origin_url: originPath })
      .where('id', '=', projectId)
      .execute();
    const broadFetch = vi.spyOn(GitService.prototype, 'fetch');
    const manager = buildManager(
      'echo "setup-ran $HARNESS_REUSED_FOLDERS" >> setup.log && cat setup.log',
    );

    const onSetupLog = vi.fn();
    const workspace = await manager.create(
      {
        projectId,
        sourceKind: 'pr',
        sourceRef: '27',
        setupSteps: [],
      },
      onSetupLog,
    );

    expect(broadFetch).not.toHaveBeenCalled();
    expect(onSetupLog.mock.calls.map(([chunk]) => chunk).join('')).toBe(
      'setup-ran []\n',
    );
    expect(
      readFileSync(join(workspace.worktreePath!, 'setup.log'), 'utf8'),
    ).toBe('setup-ran []\n');
    expect(workspace.status).toBe('idle');
    expect(workspace.prNumber).toBe(27);
    const expected = await execa('git', [
      '-C',
      originPath,
      'rev-parse',
      'HEAD',
    ]);
    const checkout = await execa('git', [
      '-C',
      workspace.worktreePath!,
      'rev-parse',
      'HEAD',
    ]);
    expect(checkout.stdout).toBe(expected.stdout);
  });

  it('keeps CLI checkouts isolated, skips configured setup when requested and rejects existing branches', async () => {
    const manager = buildManager('echo unexpected > setup-ran');
    const create = (branch: string) =>
      manager.create(
        { projectId, baseBranch: 'main', branch },
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { check: () => {}, skipSetup: true },
      );
    await execa('git', ['-C', sourceRepoPath, 'branch', 'reserved']);
    await expect(create('reserved')).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(await workspacesRepo.listByProject(projectId)).toEqual([]);
    // Git installations without hook templates do not create this directory.
    mkdirSync(join(sourceRepoPath, '.git', 'hooks'), { recursive: true });
    const hook = join(sourceRepoPath, '.git', 'hooks', 'post-checkout');
    writeFileSync(hook, '#!/bin/sh\ntouch hook-ran\n', { mode: 0o755 });
    await execa('git', [
      '-C',
      sourceRepoPath,
      'config',
      'core.hooksPath',
      join(sourceRepoPath, '.git', 'hooks'),
    ]);
    const created = await create('new-topic');
    expect(existsSync(join(created.worktreePath!, 'hook-ran'))).toBe(false);
    expect(created.status).toBe('idle');
    expect(created.worktreePath).not.toBe(sourceRepoPath);
    expect(existsSync(join(created.worktreePath!, 'README.md'))).toBe(true);
    expect(existsSync(join(created.worktreePath!, 'setup-ran'))).toBe(false);
  });

  it('returns a workspace with status idle and non-null port', async () => {
    const manager = buildManager('echo setup-ran');
    const ws = await manager.create({ projectId });
    expect(ws.status).toBe('idle');
    expect(ws.port).not.toBeNull();
    expect(typeof ws.port).toBe('number');
  });

  it('persists a Jira association without replacing Git creation provenance', async () => {
    const manager = buildManager('echo setup-ran');
    const jiraIssue = {
      site: 'https://example.atlassian.net',
      key: 'TEAM-123',
      title: 'Fix workspace integration',
      status: 'In Progress',
      url: 'https://example.atlassian.net/browse/TEAM-123',
      attachedAt: 100,
      refreshedAt: 100,
    };
    const ws = await manager.create(
      {
        projectId,
        sourceKind: 'github_issue',
        sourceRef: '7',
      },
      undefined,
      undefined,
      undefined,
      jiraIssue,
    );

    expect(ws).toMatchObject({
      sourceKind: 'github_issue',
      sourceRef: '7',
      jiraIssue,
    });
  });

  it('worktreePath exists on disk', async () => {
    const manager = buildManager('echo setup-ran');
    const ws = await manager.create({ projectId });
    expect(ws.worktreePath).not.toBeNull();
    expect(existsSync(ws.worktreePath!)).toBe(true);
  });

  it('uses the workspace name directly as the branch name', async () => {
    const manager = buildManager('echo setup-ran');
    const ws = await manager.create({ projectId });
    expect(ws.branch).toBe(ws.name);
  });

  it('emits workspace:created after DB row is committed', async () => {
    const manager = buildManager('echo setup-ran');
    await manager.create({ projectId });
    const createdCalls = emitSpy.mock.calls.filter(
      ([event]) => event === 'workspace:created',
    );
    expect(createdCalls.length).toBe(1);
    expect(createdCalls[0][1]).toMatchObject({
      workspace: expect.objectContaining({ projectId }),
    });
  });

  it('notifies the create stream before setup output begins', async () => {
    const manager = buildManager('echo setup-ran');
    const frames: string[] = [];

    await manager.create(
      { projectId },
      () => frames.push('setupLog'),
      () => frames.push('created'),
    );

    expect(frames[0]).toBe('created');
    expect(frames).toContain('setupLog');
  });

  it('onSetupLog callback receives at least one chunk from the setup script', async () => {
    const manager = buildManager('echo setup-ran');
    const chunks: string[] = [];
    await manager.create({ projectId }, (chunk) => chunks.push(chunk));
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    const joined = chunks.join('');
    expect(joined).toContain('setup-ran');
  });

  it('non-zero setup exit → status becomes needs_attention', async () => {
    const manager = buildManager('exit 3');
    const ws = await manager.create({ projectId });
    // Re-fetch to ensure we see the updated status
    const refetched = await manager.get(ws.id);
    expect(refetched?.status).toBe('needs_attention');
  });

  it('two workspaces get distinct city names and distinct ports', async () => {
    const manager = buildManager('echo ok');
    const ws1 = await manager.create({ projectId });
    const ws2 = await manager.create({ projectId });
    expect(ws1.name).not.toBe(ws2.name);
    expect(ws1.port).not.toBe(ws2.port);
  });

  it('uses the project checkout without creating a managed worktree', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId, location: 'project' });

    expect(ws.location).toBe('project');
    expect(ws.worktreePath).toBe(sourceRepoPath);
    expect(ws.branch).toBe('main');
    expect(ws.name).toBe('current');
  });

  it('uses an explicit safe workspace name and rejects worktree traversal names', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId, name: 'feature-search' });
    expect(ws.name).toBe('feature-search');
    expect(ws.branch).toBe('feature-search');

    await expect(
      manager.create({
        projectId,
        name: 'Outside',
        worktreeName: '../outside',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('reuses a workspace display name after the previous workspace is archived', async () => {
    const manager = buildManager('echo ok');
    const archived = await manager.create({
      projectId,
      name: 'PR 7544',
      worktreeName: 'pr-7544',
      branch: 'pr-7544',
    });
    await manager.archive(archived.id);

    const replacement = await manager.create({
      projectId,
      name: 'PR 7544',
      worktreeName: 'pr-7544',
      branch: 'pr-7544',
    });

    expect(replacement).toMatchObject({
      projectId,
      name: 'PR 7544',
      status: 'idle',
    });
    expect(replacement.id).not.toBe(archived.id);
    await expect(manager.get(archived.id)).resolves.toMatchObject({
      name: 'PR 7544',
      status: 'archived',
    });
  });

  it('does not adopt a retained worktree owned by an archived workspace', async () => {
    const manager = buildManager('echo ok', false);
    const archived = await manager.create({
      projectId,
      name: 'PR 7544',
      worktreeName: 'pr-7544',
      branch: 'pr-7544',
    });
    const retainedPath = archived.worktreePath!;
    await manager.archive(archived.id);

    await expect(
      manager.create({
        projectId,
        name: 'PR 7544',
        worktreeName: 'pr-7544',
        branch: 'pr-7544',
      }),
    ).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringContaining(
        'worktree path is already owned by archived workspace "PR 7544"',
      ),
    });

    expect(existsSync(retainedPath)).toBe(true);
    await expect(manager.get(archived.id)).resolves.toMatchObject({
      status: 'archived',
      worktreePath: retainedPath,
    });
  });

  it('still rejects a duplicate name while the existing workspace is live', async () => {
    const manager = buildManager('echo ok');
    await manager.create({ projectId, name: 'PR 7544' });

    await expect(
      manager.create({ projectId, name: 'PR 7544' }),
    ).rejects.toMatchObject({
      code: 'conflict',
      message: 'workspace name is already in use: PR 7544',
    });
  });

  it('uses an explicit branch name and rejects invalid Git branch names', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({
      projectId,
      name: 'search-workspace',
      branch: 'feature/search',
    });
    expect(ws.branch).toBe('feature/search');

    await expect(
      manager.create({
        projectId,
        name: 'invalid-branch-workspace',
        branch: '../outside',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('uses a worktree directory name independently from workspace and branch names', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({
      projectId,
      name: 'search-workspace',
      worktreeName: 'search-checkout',
      branch: 'feature/search',
    });

    expect(ws.name).toBe('search-workspace');
    expect(ws.branch).toBe('feature/search');
    expect(ws.worktreePath).toBe(
      join(
        userDataRoot,
        'harness',
        'projects',
        'test-project',
        'worktrees',
        'search-checkout',
      ),
    );
  });

  it('allows a human-readable workspace name when path and branch names are separate', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({
      projectId,
      name: 'Search workspace — July',
      worktreeName: 'search-july',
      branch: 'feature/search-july',
    });

    expect(ws.name).toBe('Search workspace — July');
    expect(ws.branch).toBe('feature/search-july');
  });

  it('allows long formatted text as a workspace display name', async () => {
    const manager = buildManager('echo ok');
    const displayName = `✨ Design / QA Iteration ${'x'.repeat(100)}`;
    const ws = await manager.create({
      projectId,
      name: displayName,
      worktreeName: 'design-qa',
      branch: 'feature/design-qa',
    });

    expect(ws.name).toBe(displayName);
  });

  it('adopts an exact worktree orphan left by a failed DB insert', async () => {
    const git = new GitService();
    const orphanPath = join(worktreesDir('test-project'), 'orphan');
    await git.addWorktree(sourceRepoPath, orphanPath, 'orphan', 'main', true);

    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId, name: 'orphan' });

    expect(ws).toMatchObject({
      name: 'orphan',
      branch: 'orphan',
      worktreePath: orphanPath,
    });
    expect(
      (await git.worktreeList(sourceRepoPath)).filter(
        (entry) => entry.branch === 'orphan',
      ),
    ).toHaveLength(1);
  });

  it('reports an unmanaged non-empty worktree folder before invoking git', async () => {
    const worktreePath = join(worktreesDir('test-project'), 'occupied');
    mkdirSync(worktreePath, { recursive: true });
    mkdirSync(join(worktreePath, '.idea'));
    const addWorktree = vi.spyOn(GitService.prototype, 'addWorktree');

    await expect(
      buildManager('echo ok').create({
        projectId,
        name: 'Occupied workspace',
        worktreeName: 'occupied',
        branch: 'feature/occupied',
      }),
    ).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringContaining(
        'Choose a different worktree name or move the existing folder.',
      ),
      details: { worktreePath },
    });

    expect(addWorktree).not.toHaveBeenCalled();
    expect(existsSync(join(worktreePath, '.idea'))).toBe(true);
  });

  it('removes a newly-created worktree when persistence fails', async () => {
    const createSpy = vi
      .spyOn(workspacesRepo, 'create')
      .mockRejectedValueOnce(new Error('insert failed'));
    const manager = buildManager('echo ok');

    await expect(
      manager.create({ projectId, name: 'failed-insert' }),
    ).rejects.toThrow('insert failed');

    expect(createSpy).toHaveBeenCalledOnce();
    expect(
      (await new GitService().worktreeList(sourceRepoPath)).some(
        (entry) => entry.branch === 'failed-insert',
      ),
    ).toBe(false);
  });

  it('rejects restore after another workspace acquired the retained project checkout', async () => {
    const manager = buildManager('echo ok');
    const old = await manager.create({
      projectId,
      name: 'old',
      location: 'project',
    });
    await manager.archive(old.id);
    const current = await manager.create({
      projectId,
      name: 'current',
      location: 'project',
    });
    await expect(manager.restore(old.id)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect((await manager.get(old.id))?.status).toBe('archived');
    expect((await manager.get(current.id))?.status).toBe('idle');
    await manager.archive(current.id);
    expect((await manager.restore(old.id)).status).toBe('idle');
  });

  async function setupFixture(id: string, command = 'echo ran > setup-marker') {
    const manager = buildManager('true');
    const metaHarness = new MetaHarnessService({
      harness: { isActive: () => false },
    } as unknown as MetaHarnessServiceDeps);
    const run = existingSetup({
      db,
      workspaces: manager,
      git: new GitService(),
      process: new ProcessRunner(new ProcessRegistry(), async () => {}),
      metaHarness,
    } as unknown as AppContext);
    await new ProjectSettingsRepo(db).save(id, {
      scripts: { setup: command, run: [] },
      env: { PATH: '/usr/bin:/bin' },
    });
    const approve = vi.fn(async () => {});
    const update = vi.fn();
    const start = (workspaceId: string) =>
      run(
        { projectId: id, workspaceId },
        () => {},
        approve,
        () => update,
      );
    return { manager, metaHarness, start, approve, update };
  }

  it('rejects a missing live destination before Git can populate it for another branch', async () => {
    const manager = buildManager('true');
    const git = new GitService();
    const worktreeName = 'reserved';
    const original = await manager.create({
      projectId,
      name: 'original',
      worktreeName,
    });
    await git.removeWorktree(sourceRepoPath, original.worktreePath!, true);
    await expect(
      manager.create({
        projectId,
        name: 'replacement',
        branch: 'other',
        worktreeName,
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(existsSync(original.worktreePath!)).toBe(false);
    expect(await git.branchExists(sourceRepoPath, 'other')).toBe(false);
    expect(await manager.get(original.id)).toEqual(original);
  });

  it('reserves the destination before Git population', async () => {
    const manager = buildManager('true');
    const add = GitService.prototype.addWorktree;
    const spy = vi
      .spyOn(GitService.prototype, 'addWorktree')
      .mockImplementationOnce(async function (this: GitService, ...args) {
        expect(() => checkSetupClaim(null, args[1])).toThrow();
        return add.apply(this, args);
      });
    try {
      const ws = await manager.create({ projectId, name: 'reserved' });
      expect(spy).toHaveBeenCalledOnce();
      expect(() => checkSetupClaim(null, ws.worktreePath)).not.toThrow();
    } finally {
      spy.mockRestore();
    }
  });

  it('cleans up newly populated worktrees on final ownership failure', async () => {
    const manager = buildManager('true');
    const check = vi
      .spyOn(manager, 'assertCheckoutAvailable')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('late conflict'));
    await expect(manager.create({ projectId, name: 'late' })).rejects.toThrow(
      'late conflict',
    );
    const path = check.mock.calls[1]![0];
    expect(existsSync(path)).toBe(false);
    expect(
      (await new GitService().worktreeList(sourceRepoPath)).some(
        (w) => w.branch === 'late',
      ),
    ).toBe(false);
    expect(() => checkSetupClaim(null, path)).not.toThrow();
  });

  it.runIf(process.platform !== 'win32')(
    'records signal termination on creation and fails existing Setup without inventing an exit code',
    async () => {
      const command = 'kill -TERM $$';
      const manager = buildManager(command);
      const ws = await manager.create({ projectId, name: 'terminated' });
      expect(ws.status).toBe('needs_attention');
      expect((await manager.get(ws.id))?.status).toBe('needs_attention');
      const { start, update } = await setupFixture(projectId, command);
      await (
        await start(ws.id)
      ).completion;
      expect(update).toHaveBeenLastCalledWith('failed', [
        { status: 'failed', exitCode: null },
      ]);
    },
  );

  it('runs Setup in a managed checkout of a registered linked project', async () => {
    const repoPath = join(tmpRoot, 'linked');
    await execa('git', [
      '-C',
      sourceRepoPath,
      'worktree',
      'add',
      '-b',
      'linked',
      repoPath,
    ]);
    const info = await new GitService().open(repoPath, { localOnly: true });
    const project = await projectsRepo.create({
      name: 'linked',
      repoPath,
      originUrl: info.originUrl,
      defaultBranch: info.defaultBranch,
    });
    const { manager, start } = await setupFixture(project.id);
    const ws = await manager.create({ projectId: project.id, name: 'managed' });
    await (
      await start(ws.id)
    ).completion;
    expect(readFileSync(join(ws.worktreePath!, 'setup-marker'), 'utf8')).toBe(
      'ran\n',
    );
    expect(existsSync(join(repoPath, 'setup-marker'))).toBe(false);
  });

  it('excludes a batch retry during default Setup by ID and checkout', async () => {
    const { manager, metaHarness, start } = await setupFixture(projectId);
    const ws = await manager.create({ projectId, name: 'retry' });
    const other = await manager.create({ projectId, name: 'other' });
    const alias = join(tmpRoot, 'alias');
    symlinkSync(ws.worktreePath!, alias, 'junction');
    const { completion } = await start(ws.id);
    try {
      expect(() =>
        metaHarness.claimBatchChild(ws.id, 'retry', ws.worktreePath!),
      ).toThrow();
      expect(() =>
        metaHarness.claimBatchChild('alias', 'retry', alias),
      ).toThrow();
      metaHarness.claimBatchChild(other.id, 'disjoint', other.worktreePath!)();
    } finally {
      await completion;
    }
    metaHarness.claimBatchChild(ws.id, 'retry', ws.worktreePath!)();
  });

  it('blocks Setup on a batch checkout at preview and after approval', async () => {
    const { manager, metaHarness, start, approve } =
      await setupFixture(projectId);
    const ws = await manager.create({ projectId, name: 'retry' });
    const other = await manager.create({ projectId, name: 'other' });
    const claim = () =>
      metaHarness.claimBatchChild('alias', 'retry', ws.worktreePath!);
    let release = claim();
    try {
      await expect(start(ws.id)).rejects.toMatchObject({ code: 'conflict' });
      expect(approve).not.toHaveBeenCalled();
      await (
        await start(other.id)
      ).completion;
      release();
      approve.mockImplementationOnce(async () => {
        release = claim();
      });
      await expect(start(ws.id)).rejects.toMatchObject({ code: 'conflict' });
      expect(existsSync(join(ws.worktreePath!, 'setup-marker'))).toBe(false);
    } finally {
      release();
    }
    await (
      await start(ws.id)
    ).completion;
  });

  it('rejects ambiguous physical checkout ownership before approval and again before admission', async () => {
    const manager = buildManager('echo ok');
    const old = await manager.create({
      projectId,
      name: 'old',
      location: 'project',
    });
    await manager.archive(old.id);
    const current = await manager.create({
      projectId,
      name: 'current',
      location: 'project',
    });
    const distinct = await manager.create({ projectId, name: 'distinct' });
    const run = existingSetup({
      db,
      workspaces: manager,
      git: new GitService(),
      process: new ProcessRunner(new ProcessRegistry(), async () => {}),
      metaHarness: { assertWorkspaceAvailable: async () => {} },
    } as unknown as AppContext);
    // Simulate a retained row reactivated by an earlier Desktop version.
    const approve = vi.fn(async () => {
      await workspacesRepo.update(old.id, { archivedAt: null, status: 'idle' });
    });
    const admit = vi.fn(() => vi.fn());
    const start = (workspaceId: string) =>
      run({ projectId, workspaceId }, () => {}, approve, admit);
    await expect(start(current.id)).rejects.toMatchObject({ code: 'conflict' });
    await expect(start(old.id)).rejects.toMatchObject({ code: 'conflict' });
    expect(approve).toHaveBeenCalledOnce();
    expect(admit).not.toHaveBeenCalled();
    await (
      await start(distinct.id)
    ).completion;
    expect(admit).toHaveBeenCalledOnce();
  });

  it('excludes scripts and lifecycle operations across checkout aliases while allowing distinct worktrees', async () => {
    const manager = buildManager('echo ok');
    const current = await manager.create({ projectId, location: 'project' });
    const distinct = await manager.create({ projectId, name: 'distinct' });
    const runner = new ProcessRunner(new ProcessRegistry(), async () => {});
    const start = (cwd: string) =>
      runner.start(
        {
          workspaceId: 'another-row',
          name: 'example',
          command: 'true',
          cwd,
          mode: 'concurrent',
          env: {},
        },
        { onLog: vi.fn(), onExit: vi.fn() },
      );
    const alias = join(tmpRoot, 'checkout-alias');
    symlinkSync(sourceRepoPath, alias, 'junction');
    await withSetupClaim('other-owner', alias, async () => {
      await expect(start(current.worktreePath!)).rejects.toMatchObject({
        code: 'conflict',
      });
      await expect(manager.archive(current.id)).rejects.toMatchObject({
        code: 'conflict',
      });
      await expect(start(distinct.worktreePath!)).resolves.toBeTruthy();
    });
    await runner.registry.killAll();
  });

  it('allows only one live workspace on the project checkout', async () => {
    const manager = buildManager('echo ok');
    await manager.create({ projectId, location: 'project' });
    await expect(
      manager.create({ projectId, location: 'project' }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('WorkspaceManager.setBaseBranch', () => {
  it('updates the Git upstream and persisted base without moving HEAD', async () => {
    const manager = buildManager('echo ok');
    const workspace = await manager.create({
      projectId,
      name: 'review-target',
      branch: 'agent/review-target',
    });
    const headBefore = await execa('git', ['rev-parse', 'HEAD'], {
      cwd: workspace.worktreePath!,
    });
    await execa('git', ['remote', 'add', 'origin', sourceRepoPath], {
      cwd: sourceRepoPath,
    });
    await execa('git', ['update-ref', 'refs/remotes/origin/qa/150', 'main'], {
      cwd: sourceRepoPath,
    });

    const updated = await manager.setBaseBranch(workspace.id, 'origin/qa/150');

    expect(updated.baseBranch).toBe('origin/qa/150');
    await expect(
      execa(
        'git',
        ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
        { cwd: workspace.worktreePath! },
      ).then((result) => result.stdout.trim()),
    ).resolves.toBe('origin/qa/150');
    await expect(
      execa('git', ['rev-parse', 'HEAD'], {
        cwd: workspace.worktreePath!,
      }).then((result) => result.stdout.trim()),
    ).resolves.toBe(headBefore.stdout.trim());
    expect(emitSpy).toHaveBeenCalledWith('workspace:updated', {
      workspace: expect.objectContaining({
        id: workspace.id,
        baseBranch: 'origin/qa/150',
      }),
    });
  });

  it('rejects a target outside Git branch refs without changing persistence', async () => {
    const manager = buildManager('echo ok');
    const workspace = await manager.create({ projectId });

    await expect(
      manager.setBaseBranch(workspace.id, '--upload-pack=unsafe'),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(manager.get(workspace.id)).resolves.toMatchObject({
      baseBranch: workspace.baseBranch,
    });
  });
});

// ---------------------------------------------------------------------------
// archive
// ---------------------------------------------------------------------------

describe('WorkspaceManager.archive', () => {
  it('removes the worktree from disk', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    const worktreePath = ws.worktreePath!;
    expect(existsSync(worktreePath)).toBe(true);

    await manager.archive(ws.id);
    expect(existsSync(worktreePath)).toBe(false);
  });

  it('keeps the DB row with status archived and worktreePath null', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    await manager.archive(ws.id);
    const row = await manager.get(ws.id);
    expect(row).not.toBeNull();
    expect(row?.status).toBe('archived');
    expect(row?.worktreePath).toBeNull();
  });

  it('emits workspace:archived event', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    emitSpy.mockClear();
    await manager.archive(ws.id);
    const archivedCalls = emitSpy.mock.calls.filter(
      ([event]) => event === 'workspace:archived',
    );
    expect(archivedCalls.length).toBe(1);
    expect(archivedCalls[0][1]).toMatchObject({ workspaceId: ws.id });
  });

  it('invokes the process-stop hook with the workspace id', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    await manager.archive(ws.id);
    expect(stopSpy).toHaveBeenCalledWith(ws.id);
  });

  it('throws when the workspace does not exist', async () => {
    const manager = buildManager('echo ok');
    await expect(manager.archive('nonexistent-id')).rejects.toThrow();
  });

  it('never removes the project checkout when archiving it', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId, location: 'project' });

    await manager.archive(ws.id);

    expect(existsSync(sourceRepoPath)).toBe(true);
    expect(await manager.get(ws.id)).toMatchObject({
      status: 'archived',
      worktreePath: sourceRepoPath,
      location: 'project',
    });
  });

  it('reports dirty files before deleting a managed worktree', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    writeFileSync(join(ws.worktreePath!, 'dirty.txt'), 'uncommitted');

    await expect(manager.archivePreview(ws.id)).resolves.toEqual({
      hasUncommittedChanges: true,
      changedFileCount: 1,
      willDeleteWorktree: true,
    });
  });

  it('previews a stale workspace whose worktree directory is already missing', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    rmSync(ws.worktreePath!, { recursive: true, force: true });

    await expect(manager.archivePreview(ws.id)).resolves.toEqual({
      hasUncommittedChanges: false,
      changedFileCount: 0,
      willDeleteWorktree: true,
    });
  });

  it('archives a stale workspace whose worktree directory is already missing', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    rmSync(ws.worktreePath!, { recursive: true, force: true });

    await manager.archive(ws.id);

    expect(await manager.get(ws.id)).toMatchObject({
      status: 'archived',
      worktreePath: null,
    });
    expect(stopSpy).toHaveBeenCalledWith(ws.id);
  });

  it('previews and archives leftover files from an externally removed worktree', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    const worktreePath = ws.worktreePath!;
    const git = new GitService();
    await git.removeWorktree(sourceRepoPath, worktreePath, true);
    mkdirSync(worktreePath, { recursive: true });
    writeFileSync(join(worktreePath, 'leftover.log'), 'generated output');

    await expect(manager.archivePreview(ws.id)).resolves.toEqual({
      hasUncommittedChanges: true,
      changedFileCount: 1,
      willDeleteWorktree: true,
    });

    await manager.archive(ws.id);

    expect(existsSync(worktreePath)).toBe(false);
    expect(await manager.get(ws.id)).toMatchObject({
      status: 'archived',
      worktreePath: null,
    });
  });

  it('repairs a registered worktree whose git pointer file is missing', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    const worktreePath = ws.worktreePath!;
    rmSync(join(worktreePath, '.git'), { force: true });

    await expect(manager.archivePreview(ws.id)).resolves.toEqual({
      hasUncommittedChanges: false,
      changedFileCount: 0,
      willDeleteWorktree: true,
    });
    expect(existsSync(join(worktreePath, '.git'))).toBe(true);
    rmSync(join(worktreePath, '.git'), { force: true });

    await manager.archive(ws.id);

    expect(existsSync(worktreePath)).toBe(false);
  });

  it('refuses to delete an unregistered checkout outside managed storage', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    const git = new GitService();
    await git.removeWorktree(sourceRepoPath, ws.worktreePath!, true);
    const outsidePath = join(tmpRoot, 'outside-checkout');
    mkdirSync(outsidePath);
    writeFileSync(join(outsidePath, 'keep.txt'), 'keep me');
    await workspacesRepo.update(ws.id, { worktreePath: outsidePath });

    await expect(manager.archivePreview(ws.id)).rejects.toMatchObject({
      code: 'conflict',
      details: { worktreePath: outsidePath },
    });
    await expect(manager.archive(ws.id)).rejects.toMatchObject({
      code: 'conflict',
      details: { worktreePath: outsidePath },
    });

    expect(existsSync(join(outsidePath, 'keep.txt'))).toBe(true);
  });

  it('preserves and reuses a managed worktree when deletion is disabled', async () => {
    const manager = buildManager('echo ok', false);
    const ws = await manager.create({ projectId });
    const worktreePath = ws.worktreePath!;

    await expect(manager.archivePreview(ws.id)).resolves.toMatchObject({
      willDeleteWorktree: false,
    });
    await manager.archive(ws.id);
    expect(existsSync(worktreePath)).toBe(true);
    expect(await manager.get(ws.id)).toMatchObject({
      status: 'archived',
      worktreePath,
    });

    const restored = await manager.restore(ws.id);
    expect(restored).toMatchObject({ status: 'idle', worktreePath });
  });
});

// ---------------------------------------------------------------------------
// restore
// ---------------------------------------------------------------------------

describe('WorkspaceManager.restore', () => {
  it('re-creates the worktree on disk', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    await manager.archive(ws.id);
    await manager.restore(ws.id);
    const row = await manager.get(ws.id);
    expect(row?.worktreePath).not.toBeNull();
    expect(existsSync(row!.worktreePath!)).toBe(true);
  });

  it('status is idle after restore', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    await manager.archive(ws.id);
    await manager.restore(ws.id);
    const row = await manager.get(ws.id);
    expect(row?.status).toBe('idle');
  });

  it('emits workspace:status with idle after restore', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    await manager.archive(ws.id);
    emitSpy.mockClear();
    await manager.restore(ws.id);
    const statusCalls = emitSpy.mock.calls.filter(
      ([event]) => event === 'workspace:status',
    );
    expect(statusCalls.length).toBeGreaterThanOrEqual(1);
    const idleCall = statusCalls.find(
      ([, payload]) => payload.status === 'idle',
    );
    expect(idleCall).toBeDefined();
    expect(idleCall?.[1]).toMatchObject({ workspaceId: ws.id, status: 'idle' });
  });

  it('rejects restoring an archived duplicate name before touching git or the filesystem', async () => {
    const manager = buildManager('echo ok');
    const archived = await manager.create({
      projectId,
      name: 'PR 7544',
      worktreeName: 'pr-7544',
      branch: 'pr-7544',
    });
    await manager.archive(archived.id);
    const replacement = await manager.create({
      projectId,
      name: 'PR 7544',
      worktreeName: 'pr-7544',
      branch: 'pr-7544',
    });
    const replacementPath = replacement.worktreePath!;
    const branchExists = vi.spyOn(GitService.prototype, 'branchExists');
    const addWorktree = vi.spyOn(GitService.prototype, 'addWorktree');

    await expect(manager.restore(archived.id)).rejects.toMatchObject({
      code: 'conflict',
      message: 'workspace name is already in use: PR 7544',
    });

    expect(branchExists).not.toHaveBeenCalled();
    expect(addWorktree).not.toHaveBeenCalled();
    expect(existsSync(replacementPath)).toBe(true);
    await expect(manager.get(archived.id)).resolves.toMatchObject({
      status: 'archived',
      worktreePath: null,
    });
    await expect(manager.get(replacement.id)).resolves.toMatchObject({
      status: 'idle',
      worktreePath: replacementPath,
    });
  });

  it('degrades gracefully with an AppError when the branch is gone (Phase-4 checkpoint absent)', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    await manager.archive(ws.id);
    // Simulate the branch having been deleted while archived — restore cannot recreate
    // it until the Phase-4 checkpoint path exists, so it must surface a clear AppError.
    await execa('git', ['-C', sourceRepoPath, 'branch', '-D', ws.branch]);
    await expect(manager.restore(ws.id)).rejects.toMatchObject({
      code: 'git',
    });
    // The row must remain archived (no partial restore).
    const row = await manager.get(ws.id);
    expect(row?.status).toBe('archived');
  });

  it('throws when the workspace does not exist', async () => {
    const manager = buildManager('echo ok');
    await expect(manager.restore('nonexistent-id')).rejects.toThrow();
  });

  it('restores a project-checkout workspace without adding a worktree', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId, location: 'project' });
    await manager.archive(ws.id);

    const restored = await manager.restore(ws.id);

    expect(restored).toMatchObject({
      status: 'idle',
      worktreePath: sourceRepoPath,
      location: 'project',
      branch: 'main',
    });
  });
});

// ---------------------------------------------------------------------------
// list / get
// ---------------------------------------------------------------------------

describe('WorkspaceManager.list / get', () => {
  it('list returns only live workspaces by default', async () => {
    const manager = buildManager('echo ok');
    const ws1 = await manager.create({ projectId });
    const ws2 = await manager.create({ projectId });
    await manager.archive(ws1.id);

    const live = await manager.list(projectId);
    expect(live.some((w) => w.id === ws1.id)).toBe(false);
    expect(live.some((w) => w.id === ws2.id)).toBe(true);
  });

  it('list with includeArchived returns all workspaces', async () => {
    const manager = buildManager('echo ok');
    const ws1 = await manager.create({ projectId });
    await manager.archive(ws1.id);

    const all = await manager.list(projectId, true);
    expect(all.some((w) => w.id === ws1.id)).toBe(true);
  });

  it('get returns null for an unknown id', async () => {
    const manager = buildManager('echo ok');
    const result = await manager.get('no-such-id');
    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// user-controlled context-menu metadata
// ---------------------------------------------------------------------------

describe('WorkspaceManager.update', () => {
  it('renames, pins, marks unread, and updates the visible status', async () => {
    const manager = buildManager('echo ok');
    const workspace = await manager.create({ projectId, name: 'original' });
    emitSpy.mockClear();

    const updated = await manager.update(workspace.id, {
      name: 'Fix context menu',
      isPinned: true,
      isUnread: true,
      status: 'needs_attention',
    });

    expect(updated).toMatchObject({
      name: 'Fix context menu',
      isPinned: true,
      isUnread: true,
      status: 'needs_attention',
    });
    expect(emitSpy).toHaveBeenCalledWith('workspace:status', {
      workspaceId: workspace.id,
      status: 'needs_attention',
    });
  });

  it('renames the git branch on request without changing the worktree path', async () => {
    const manager = buildManager('echo ok');
    const workspace = await manager.create({ projectId, name: 'original' });
    const worktreePath = workspace.worktreePath;

    const updated = await manager.update(workspace.id, {
      name: 'Fix context menu',
      renameBranch: true,
    });

    expect(updated).toMatchObject({
      name: 'Fix context menu',
      branch: 'fix-context-menu',
      worktreePath,
    });
    await expect(
      execa('git', [
        '-C',
        sourceRepoPath,
        'show-ref',
        '--verify',
        '--quiet',
        'refs/heads/fix-context-menu',
      ]),
    ).resolves.toBeTruthy();
  });

  it('allows special characters in the display name and sanitizes them for branch rename', async () => {
    const manager = buildManager('echo ok');
    const workspace = await manager.create({ projectId, name: 'original' });

    const updated = await manager.update(workspace.id, {
      name: 'W2BT-21830/prev-stay-room (#42)',
      renameBranch: true,
    });

    expect(updated).toMatchObject({
      name: 'W2BT-21830/prev-stay-room (#42)',
      branch: 'w2bt-21830-prev-stay-room-42',
      worktreePath: workspace.worktreePath,
    });
  });

  it('does not rename the branch for a metadata-only workspace rename', async () => {
    const manager = buildManager('echo ok');
    const workspace = await manager.create({ projectId, name: 'original' });

    const updated = await manager.update(workspace.id, {
      name: 'W2BT-21830/prev-stay-room (#42)',
    });

    expect(updated).toMatchObject({
      name: 'W2BT-21830/prev-stay-room (#42)',
      branch: 'original',
      worktreePath: workspace.worktreePath,
    });
  });

  it('rejects branch rename when the derived branch already exists', async () => {
    const manager = buildManager('echo ok');
    const workspace = await manager.create({ projectId, name: 'original' });
    await execa('git', ['-C', sourceRepoPath, 'branch', 'conflict']);

    await expect(
      manager.update(workspace.id, {
        name: 'Conflict',
        renameBranch: true,
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('rejects empty/control-character, duplicate, and archived status updates', async () => {
    const manager = buildManager('echo ok');
    const first = await manager.create({ projectId, name: 'first' });
    const second = await manager.create({ projectId, name: 'second' });

    await expect(
      manager.update(first.id, { name: '   ' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      manager.update(first.id, { name: 'bad\u0000name' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      manager.update(first.id, { name: second.name }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      manager.update(first.id, { status: 'archived' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

// ---------------------------------------------------------------------------
// setStatus
// ---------------------------------------------------------------------------

describe('WorkspaceManager.setStatus', () => {
  it('updates the status in DB and emits workspace:status', async () => {
    const manager = buildManager('echo ok');
    const ws = await manager.create({ projectId });
    emitSpy.mockClear();
    await manager.setStatus(ws.id, 'working');
    const row = await manager.get(ws.id);
    expect(row?.status).toBe('working');
    const statusCalls = emitSpy.mock.calls.filter(
      ([event]) => event === 'workspace:status',
    );
    expect(statusCalls.length).toBe(1);
    expect(statusCalls[0][1]).toMatchObject({
      workspaceId: ws.id,
      status: 'working',
    });
  });
});

describe('batch checkout preflight', () => {
  const options = {
    check: () => {},
    skipSetup: true,
    beforeCheckout: preflightBatchCheckout,
  };
  const git = async (...args: string[]) =>
    (await execa('git', ['-C', sourceRepoPath, ...args])).stdout;
  async function addConfig() {
    mkdirSync(join(sourceRepoPath, '.codex'));
    writeFileSync(
      join(sourceRepoPath, '.codex', 'config.toml'),
      '# private configuration',
    );
    await git('add', '-f', '.codex/config.toml');
    await git(
      '-c',
      'user.email=t@t.t',
      '-c',
      'user.name=test',
      'commit',
      '-m',
      'Add project config',
    );
  }
  it('checks the Jira default, explicit source ref and unavailable refs without modifying the repository', async () => {
    await git('branch', 'compatible');
    await addConfig();
    const item = {
      id: 'inspect',
      projectId,
      provider: 'codex',
      instructions: 'Review',
      access: 'read-only',
    } as const;
    const before = await git('worktree', 'list', '--porcelain');
    const warnings = await batchCheckoutWarnings(
      {
        db,
        jira: {
          status: async () => ({ available: false, authenticated: false }),
        },
      },
      [
        { ...item, dependsOn: [], source: { jira: 'DEMO-1' } },
        {
          ...item,
          id: 'clean',
          dependsOn: [],
          source: { base: 'compatible', branch: 'review' },
        },
        {
          ...item,
          id: 'missing',
          dependsOn: [],
          source: { base: 'unknown', branch: 'check' },
        },
      ],
    );
    expect(warnings).toEqual([
      expect.stringContaining('inspect:'),
      expect.stringContaining('missing:'),
    ]);
    expect(warnings[0]).toContain('.codex/config.toml');
    expect(warnings[0]).toContain('Install Atlassian CLI');
    expect(warnings.join('')).not.toContain('private configuration');
    expect(await git('worktree', 'list', '--porcelain')).toBe(before);
    expect(await git('status', '--porcelain')).toBe('');
    await expect(
      preflightBatchCheckout(sourceRepoPath, '--help'),
    ).rejects.toThrow('checkout_unverified');
    const manager = buildManager('');
    await expect(
      manager.create(
        { projectId, sourceKind: 'jira_issue', sourceRef: 'DEMO-1' },
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        options,
      ),
    ).rejects.toThrow('codex_project_config');
    expect(await git('worktree', 'list', '--porcelain')).toBe(before);
    expect(await workspacesRepo.listByProject(projectId)).toHaveLength(0);
    const ws = await manager.create(
      { projectId, baseBranch: 'compatible', branch: 'review' },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      options,
    );
    expect(ws.baseBranch).toBe('compatible');
    expect(existsSync(join(ws.worktreePath!, '.codex', 'config.toml'))).toBe(
      false,
    );
  });

  it('rejects a tracked .codex symlink on another branch before allocating a workspace', async () => {
    // Write the link directly to the index so no OS symlink privilege is needed.
    const { stdout: blob } = await execa(
      'git',
      ['-C', sourceRepoPath, 'hash-object', '-w', '--stdin'],
      { input: 'settings' },
    );
    await git(
      'update-index',
      '--add',
      '--cacheinfo',
      '120000,' + blob + ',.codex',
    );
    await git(
      '-c',
      'user.email=t@t.t',
      '-c',
      'user.name=test',
      'commit',
      '-m',
      'Track config link',
    );
    await git('branch', 'linked');
    await git('reset', '--hard', 'HEAD^');
    mkdirSync(join(sourceRepoPath, '.codex'));
    writeFileSync(join(sourceRepoPath, '.codex', 'notes.md'), 'safe');
    await git('add', '-f', '.codex/notes.md');
    await git(
      '-c',
      'user.email=t@t.t',
      '-c',
      'user.name=test',
      'commit',
      '-m',
      'Ordinary config directory',
    );
    await expect(preflightBatchCheckout(sourceRepoPath, 'main')).resolves.toBe(
      await git('rev-parse', 'HEAD'),
    );
    const before = await git('worktree', 'list', '--porcelain');
    const warnings = await batchCheckoutWarnings(
      {
        db,
        jira: {
          status: async () => ({ available: false, authenticated: false }),
        },
      },
      [
        {
          id: 'linked',
          projectId,
          provider: 'codex',
          instructions: 'Review',
          access: 'read-only',
          dependsOn: [],
          source: { base: 'linked', branch: 'review' },
        },
      ],
    );
    expect(warnings).toEqual([expect.stringContaining('.codex symlink')]);
    await expect(
      buildManager('').create(
        { projectId, baseBranch: 'linked', branch: 'review' },
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        options,
      ),
    ).rejects.toThrow('codex_project_config');
    expect(await git('worktree', 'list', '--porcelain')).toBe(before);
    expect(await workspacesRepo.listByProject(projectId)).toHaveLength(0);
  });

  it('inspects the verified PR head instead of the clean base', async () => {
    await git('switch', '-c', 'fixture');
    await addConfig();
    const expectedSha = await git('rev-parse', 'HEAD');
    await git('switch', 'main');
    vi.spyOn(GitService.prototype, 'fetchPullRequestHead').mockImplementation(
      async () => {
        writeFileSync(
          join(sourceRepoPath, '.git', 'FETCH_HEAD'),
          expectedSha + '\n',
        );
      },
    );
    await expect(
      buildManager('').create(
        { projectId, sourceKind: 'pr', sourceRef: '27' },
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { ...options, expectedSha },
      ),
    ).rejects.toThrow('codex_project_config');
    expect(await workspacesRepo.listByProject(projectId)).toHaveLength(0);
  });
});
