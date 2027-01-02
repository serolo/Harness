import { lstat, realpath, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type {
  CreateWorkspaceReq,
  Workspace,
  WorkspaceSetupStep,
} from '@shared/models';
import { AppError } from '@shared/errors';
import type { WorkspaceJiraIssue } from '@shared/jira';
import type { AppContext } from '../context';
import { assertNoGitFilters, gitExeca, withLocalGit } from '../git';
import { previewProjectSettings } from '../settings/projectStore';
import { ProjectsRepo } from '../db/repos/projects';
import { resolveCliPullRequest } from '../ipc/register';
import { isAppManagedWorktreePath } from '../workspace';
import { resolveSetupSteps, runSetupSteps } from '../workspace/setupSteps';

function summary(ws: Workspace) {
  return {
    workspaceId: ws.id,
    projectId: ws.projectId,
    name: ws.name,
    status: ws.status,
  };
}

type Check = () => void;
type BeforeCheckout = (repoPath: string, ref: string) => Promise<string>;
type Progress = (message: string) => void;
type Checkpoint = (id: string, name: string) => void;

async function create(
  ctx: AppContext,
  params: Record<string, unknown>,
  check: Check,
  progress: Progress,
  allowSetup: boolean,
  approve: (detail: string) => Promise<void>,
  beginMutation: () => void,
  checkpoint?: Checkpoint,
  beforeCheckout?: BeforeCheckout,
) {
  const { projectId, name, base, branch, current, jira, pr, setup, readyPort } =
    params as {
      projectId: string;
      name?: string;
      base?: string;
      branch?: string;
      current?: true;
      jira?: string;
      pr?: number;
      setup?: string[];
      readyPort?: number;
    };
  if (
    [base, current, jira, pr].filter((v) => v !== undefined).length !== 1 ||
    (branch && !base) ||
    (base && !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(base)) ||
    base?.includes('..') ||
    (name !== undefined &&
      (name !== name.trim() || name.length > 128 || !/[a-z0-9]/i.test(name)))
  )
    throw new Error('invalid_input');
  const skipSetup = setup?.length === 0;
  if (!skipSetup && !allowSetup) throw new Error('denied');
  const project = await new ProjectsRepo(ctx.db).getById(projectId);
  if (!project) throw new Error('not_found');
  const req: CreateWorkspaceReq = {
    projectId,
    location: current ? 'project' : 'worktree',
    ...(name ? { name } : {}),
  };
  const setupSteps: WorkspaceSetupStep[] | undefined = setup?.map(
    (scriptName, index) =>
      readyPort !== undefined && index === setup.length - 1
        ? { scriptName, waitFor: 'port', port: readyPort }
        : { scriptName, waitFor: 'exit' },
  );
  const settings = skipSetup
    ? undefined
    : await previewProjectSettings(ctx.db, project);
  const steps = resolveSetupSteps(
    setupSteps ?? [],
    settings?.scripts.run ?? [],
  );
  if (setupSteps !== undefined) req.setupSteps = setupSteps;
  const setupPreview = [
    // Keep script bodies and environment values out of approval dialogs.
    skipSetup
      ? 'Setup: disabled'
      : `Default setup: ${settings?.scripts.setup !== undefined ? 'run configured project script' : 'none'}`,
    ...steps.map(
      (step) =>
        `Startup script: ${JSON.stringify(step.scriptName)} (wait for ${step.waitFor === 'port' ? 'port ' + step.port : 'exit'})`,
    ),
  ];
  if (pr === undefined && !skipSetup) {
    // Obtain consent before a Jira lookup as well as before Git or setup.
    check();
    await approve(
      [
        ...setupPreview,
        `Project: ${projectId} (${JSON.stringify(project.repoPath)})`,
        current
          ? 'Location: current project checkout'
          : 'Location: new worktree',
        ...(base ? [`Base: ${JSON.stringify(base)}`] : []),
        ...(branch ? [`Branch: ${JSON.stringify(branch)}`] : []),
        ...(jira ? [`Jira: ${JSON.stringify(jira)}`] : []),
        ...(name ? [`Workspace: ${JSON.stringify(name)}`] : []),
      ].join('\n'),
    );
    check();
  }
  let issue: WorkspaceJiraIssue | undefined;
  let expectedSha: string | undefined;
  if (jira) {
    progress('Resolving Jira issue');
    const resolved = await ctx.jira.getIssue(jira).catch((error: unknown) => {
      if (!(error instanceof AppError) || error.code !== 'integration')
        throw error;
      const details = error.details;
      const reason =
        details && typeof details === 'object' && 'reason' in details
          ? details.reason
          : undefined;
      throw new Error(
        reason === 'jira_cli_missing' || reason === 'jira_auth_required'
          ? reason
          : 'jira_lookup_failed',
      );
    });
    issue = ctx.jira.associationForCreate(resolved);
    req.sourceKind = 'jira_issue';
    req.sourceRef = resolved.key;
  } else if (pr !== undefined) {
    progress('Checking pull request');
    const head = await resolveCliPullRequest(ctx, project, pr);
    check();
    await approve(
      [
        `Create PR #${pr} from ${head.repository}?`,
        `Project: ${projectId} (${JSON.stringify(project.repoPath)})`,
        `Head SHA: ${head.sha}`,
        `Base: ${JSON.stringify(head.base)}`,
        `Workspace: ${JSON.stringify(name ?? 'PR ' + pr)}`,
        ...setupPreview,
      ].join('\n'),
    );
    check();
    // Re-resolve after the dialog. The Git fetch independently verifies
    // FETCH_HEAD against this exact approved commit before checkout.
    const currentProject = await new ProjectsRepo(ctx.db).getById(projectId);
    if (
      !currentProject ||
      currentProject.repoPath !== project.repoPath ||
      !isDeepStrictEqual(
        head,
        await resolveCliPullRequest(ctx, currentProject, pr),
      )
    )
      throw new Error('conflict');
    expectedSha = head.sha;
    req.sourceKind = 'pr';
    req.sourceRef = String(pr);
    req.baseBranch = head.base;
    req.branch = `pr-${pr}`;
    req.name ??= `PR ${pr}`;
  } else if (base) {
    req.baseBranch = base;
    req.sourceKind = 'branch';
    req.sourceRef = base;
    if (branch) req.branch = branch;
  }
  if (settings) {
    const latest = await new ProjectsRepo(ctx.db).getById(projectId);
    if (
      latest?.repoPath !== project.repoPath ||
      !isDeepStrictEqual(settings, await previewProjectSettings(ctx.db, latest))
    )
      throw new Error('conflict');
  }
  check();
  if (pr !== undefined || !skipSetup) beginMutation();
  progress('Preparing checkout');
  let saved: Workspace | undefined;
  try {
    const ws = await ctx.workspaces.create(
      req,
      undefined,
      (created) => {
        saved = created;
        checkpoint?.(created.id, created.name);
        progress('Workspace saved');
      },
      undefined,
      issue,
      () => progress('Recovering Git objects'),
      {
        check,
        skipSetup,
        expectedSha,
        ...(beforeCheckout ? { beforeCheckout } : {}),
        ...(settings ? { approvedSettings: settings } : {}),
      },
    );
    saved = ws;
    if (ws.status === 'needs_attention')
      return {
        ...summary(ws),
        remediation:
          'Review project setup and dependencies in Harness before retrying.',
      };
    if (steps.length && settings) {
      check();
      const registry = ctx.process.registry;
      const id = `workspace-startup:${ws.id}`;
      const controller = new AbortController();
      if (registry.list(ws.id).some((item) => item.id === id))
        throw new Error('conflict');
      registry.register({
        id,
        workspaceId: ws.id,
        kind: 'setup',
        stop: async () => controller.abort(),
      });
      try {
        await runSetupSteps(
          ctx.process,
          ws,
          steps,
          settings.env,
          controller.signal,
          (chunk) => {
            if (chunk.kind === 'step') {
              check();
              progress('Running saved startup script');
            }
          },
        );
      } finally {
        registry.unregister(id);
      }
    }
    progress('Workspace ready');
    return summary(ws);
  } catch (error) {
    // Once committed, return the durable identity even if setup cannot finish.
    if (!saved) throw error;
    const latest = await ctx.workspaces.get(saved.id);
    if (latest && latest.status !== 'archived')
      await ctx.workspaces.setStatus(saved.id, 'needs_attention');
    return {
      ...summary(saved),
      status: latest?.status === 'archived' ? 'archived' : 'needs_attention',
      remediation:
        'Inspect the existing workspace and check scripts, PATH and dependencies before retrying.',
    };
  }
}

function requireSafe(condition: unknown): asserts condition {
  if (!condition)
    throw new AppError('conflict', 'Cannot verify a clean, idle checkout.');
}

function requireIdle(ctx: AppContext, id: string) {
  const registry = ctx.process.registry;
  requireSafe(
    !ctx.harness.hasWorkspacePendingCompletion(id) &&
      !registry.list(id).length &&
      !registry.hasUnresolvedStop(id) &&
      !ctx.process.listRunning(id).length,
  );
}

async function archiveSnapshot(ctx: AppContext, ws: Workspace) {
  const path = ws.worktreePath;
  requireSafe(
    path &&
      isAbsolute(path) &&
      resolve(path) === path &&
      ws.status === 'idle' &&
      ws.archivedAt === null,
  );
  const project = await new ProjectsRepo(ctx.db).getById(ws.projectId);
  requireSafe(project && isAbsolute(project.repoPath));
  const linked = ws.location === 'worktree';
  requireSafe(
    linked
      ? isAppManagedWorktreePath(project, path)
      : ws.location === 'project' && path === project.repoPath,
  );
  await ctx.metaHarness.assertWorkspaceAvailable(ws.id);
  requireIdle(ctx, ws.id);
  const root = await lstat(path, { bigint: true });
  const pointer = await lstat(join(path, '.git'), { bigint: true });
  requireSafe(
    root.isDirectory() && (linked ? pointer.isFile() : pointer.isDirectory()),
  );
  const canonical = await realpath(path);
  const common = await realpath(join(project.repoPath, '.git'));
  requireSafe((await lstat(join(project.repoPath, '.git'))).isDirectory());
  const git = async (...args: string[]) => {
    const { stdout, stderr } = await gitExeca(
      [
        '-C',
        path,
        '--no-optional-locks',
        '-c',
        'core.untrackedCache=false',
        ...args,
      ],
      { maxBuffer: 1024 * 1024, timeout: 10000 },
    );
    requireSafe(!stderr && !stdout.includes('\uFFFD'));
    return stdout;
  };
  const gitDir = await realpath(await git('rev-parse', '--absolute-git-dir'));
  requireSafe(
    (linked
      ? dirname(gitDir) === join(common, 'worktrees')
      : gitDir === common) &&
      (await realpath(await git('rev-parse', '--show-toplevel'))) ===
        canonical &&
      (await realpath(
        resolve(path, await git('rev-parse', '--git-common-dir')),
      )) === common,
  );
  // Git can report a clean index while a merge or rebase is paused.
  const busy = new Set([
    'MERGE_HEAD',
    'REBASE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'BISECT_START',
    'rebase-apply',
    'rebase-merge',
    'sequencer',
    'index.lock',
    'HEAD.lock',
  ]);
  requireSafe(!(await readdir(gitDir)).some((name) => busy.has(name)));
  const owners = (await ctx.git.worktreeList(project.repoPath)).filter(
    (w) => w.path === canonical,
  );
  requireSafe(owners.length === 1 && owners[0]!.branch === ws.branch);
  const siblings = await ctx.workspaces.list(ws.projectId, true);
  for (const other of siblings) {
    if (other.id === ws.id || !other.worktreePath) continue;
    const otherPath = await realpath(other.worktreePath).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return other.worktreePath;
      },
    );
    if (otherPath === canonical) {
      requireSafe(!linked && other.status === 'archived');
      requireIdle(ctx, other.id);
    }
  }
  const settings = await previewProjectSettings(ctx.db, project, true);
  requireSafe(settings.scripts.archive === undefined);
  await assertNoGitFilters(path);
  // Reject opaque index entries, including skip-worktree, assume-unchanged and submodules.
  const index = await git('ls-files', '-v', '--stage', '-z');
  requireSafe(
    index
      .split('\0')
      .every(
        (record) =>
          !record || /^H (100644|100755|120000) [a-f0-9]+ 0\t/.test(record),
      ),
  );
  const status = await git(
    'status',
    '--porcelain=v2',
    '--branch',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    '--ignore-submodules=none',
  );
  const records = status.split('\0');
  requireSafe(
    records.includes('# branch.oid ' + owners[0]!.head) &&
      records.includes('# branch.head ' + ws.branch) &&
      records.every((record) => !record || record.startsWith('# branch.')),
  );
  const admin = await lstat(gitDir, { bigint: true });
  const finalProject = await new ProjectsRepo(ctx.db).getById(ws.projectId);
  requireSafe(isDeepStrictEqual(project, finalProject));
  const latest = await previewProjectSettings(ctx.db, project, true);
  requireSafe(
    latest.scripts.archive === undefined &&
      latest.git.deleteWorktreeOnArchive ===
        settings.git.deleteWorktreeOnArchive,
  );
  const finalRoot = await lstat(path, { bigint: true });
  requireSafe(
    root.dev === finalRoot.dev &&
      root.ino === finalRoot.ino &&
      (await realpath(path)) === canonical,
  );

  requireSafe(isDeepStrictEqual(ws, await ctx.workspaces.get(ws.id)));
  await ctx.metaHarness.assertWorkspaceAvailable(ws.id);
  requireIdle(ctx, ws.id);
  return {
    ws,
    project,
    canonical,
    gitDir,
    common,
    index,
    status,
    deletionSetting: settings.git.deleteWorktreeOnArchive,
    identity: [
      root.dev,
      root.ino,
      pointer.ino,
      pointer.ctimeNs,
      admin.dev,
      admin.ino,
    ],
  };
}

export function controlWorkspaces(ctx: AppContext, open: (id: string) => void) {
  return async (
    method: string,
    params: Record<string, unknown>,
    check: Check,
    approve: (
      detail: string,
      effects?: { archiveScript: boolean },
    ) => Promise<void>,
    progress: Progress,
    allowSetup = false,
    checkpoint?: Checkpoint,
    beginMutation: () => void = check,
    beforeCheckout?: BeforeCheckout,
  ) => {
    check();
    const projectId = params.projectId as string;
    const id = params.workspaceId as string;
    if (method === 'workspace.list') {
      const list = await ctx.workspaces.list(projectId);
      return {
        workspaces: list
          .filter((item) => item.projectId === projectId)
          .map(summary),
      };
    }
    if (method === 'workspace.create')
      return create(
        ctx,
        params,
        check,
        progress,
        allowSetup,
        approve,
        beginMutation,
        checkpoint,
        beforeCheckout,
      );
    const ws = await ctx.workspaces.get(id);
    if (!ws || ws.projectId !== projectId || ws.status === 'archived')
      throw new Error('not_found');
    check();
    if (method === 'workspace.get') return summary(ws);
    if (method === 'workspace.open') {
      open(ws.id);
      return summary(ws);
    }
    if (method !== 'workspace.archive') throw new Error('invalid_input');
    const inspect = (target: Workspace) =>
      withLocalGit(() => archiveSnapshot(ctx, target)).catch(() => {
        throw new AppError(
          'conflict',
          'Cannot verify a clean, idle checkout. Inspect in Desktop.',
        );
      });
    const snapshot = await inspect(ws);
    check();
    const expires = Date.now() + 60_000;
    const checkCommit = () => {
      check();
      requireSafe(Date.now() < expires);
      requireIdle(ctx, id);
    };
    await approve(
      [
        'Archive ' + JSON.stringify(ws.name) + ' (' + id + ')?',
        'Project: ' + projectId,
        'Checkout: KEEP ' + JSON.stringify(snapshot.canonical),
        'Branch: ' + JSON.stringify(ws.branch),
        'Changed files: 0 (including untracked)',
        'Archive script: none',
        'Observed running processes: 0. No processes will be stopped. Detached processes are not tracked.',
      ].join('\n'),
      { archiveScript: false },
    );
    checkCommit();
    await ctx.workspaces.archive(id, undefined, {
      revalidate: async (current) => {
        requireSafe(isDeepStrictEqual(ws, current));
        requireSafe(isDeepStrictEqual(snapshot, await inspect(current)));
      },
      commit: () => {
        checkCommit();
        beginMutation();
        checkCommit();
      },
    });
    ctx.notifications.acknowledge(id);
    return { ...summary(ws), status: 'archived' };
  };
}
