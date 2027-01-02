import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type {
  CreateWorkspaceReq,
  Workspace,
  WorkspaceSetupStep,
} from '@shared/models';
import { AppError } from '@shared/errors';
import type { WorkspaceJiraIssue } from '@shared/jira';
import type { AppContext } from '../context';
import { assertNoGitFilters, gitExeca, withRestrictedGit } from '../git';
import { previewProjectSettings } from '../settings/projectStore';
import { ProjectsRepo } from '../db/repos/projects';
import { resolveCliPullRequest, settingsForProject } from '../ipc/register';
import { resolveSetupSteps, runSetupSteps } from '../workspace/setupSteps';
import { optedOut, unconfirmed, type SetupOutcome } from './monitor';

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
type Progress = (message: string, outcome?: SetupOutcome) => void;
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
  const configured = settings?.scripts.setup !== undefined;
  const initial: SetupOutcome = skipSetup
    ? optedOut
    : configured || steps.length
      ? { status: 'pending' }
      : { status: 'not_configured' };
  progress('Preparing checkout', initial);
  // Workspace status can change independently. Require the actual runner result.
  const lifecycle: { state?: 'running' | 'succeeded' | 'failed' } = {};
  let startup = false;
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
        onSetup: (state) => {
          lifecycle.state = state;
          if (state === 'running')
            progress('Running project Setup', { status: 'running' });
        },
        expectedSha,
        ...(beforeCheckout ? { beforeCheckout } : {}),
        ...(settings ? { approvedSettings: settings } : {}),
      },
    );
    saved = ws;
    if (configured && lifecycle.state !== 'succeeded')
      throw new Error('setup_incomplete');
    if (ws.status === 'needs_attention' || ws.status === 'archived')
      return {
        ...summary(ws),
        setupOutcome: steps.length
          ? unconfirmed
          : configured
            ? { status: 'succeeded' }
            : initial,
        remediation:
          'Review project setup and dependencies in Harness before retrying.',
      };
    if (steps.length && settings) {
      check();
      startup = true;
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
              progress('Running saved startup script', { status: 'running' });
            }
          },
        );
      } finally {
        registry.unregister(id);
      }
    }
    const outcome: SetupOutcome =
      configured || steps.length ? { status: 'succeeded' } : initial;
    progress(
      skipSetup ? 'Workspace created without Setup' : 'Workspace ready',
      outcome,
    );
    return { ...summary(ws), setupOutcome: outcome };
  } catch (error) {
    // Once committed, return the durable identity even if setup cannot finish.
    if (!saved) throw error;
    const latest = await ctx.workspaces.get(saved.id);
    if (
      latest &&
      latest.status !== 'archived' &&
      latest.status !== 'needs_attention'
    )
      await ctx.workspaces.setStatus(saved.id, 'needs_attention');
    return {
      ...summary(saved),
      setupOutcome: startup
        ? { status: 'failed', reason: 'startup' }
        : lifecycle.state === 'failed'
          ? { status: 'failed', reason: 'project_setup' }
          : initial.status === 'pending'
            ? unconfirmed
            : initial,
      status: latest?.status === 'archived' ? 'archived' : 'needs_attention',
      remediation: startup
        ? 'Check the saved startup scripts and any requested readiness port in Harness before retrying.'
        : 'Inspect the existing workspace, project Setup, PATH and dependencies in Harness before retrying.',
    };
  }
}

async function archiveSnapshot(
  ctx: AppContext,
  ws: Workspace,
  allowSetup: boolean,
) {
  await ctx.metaHarness.assertWorkspaceAvailable(ws.id);
  const { scripts } = await settingsForProject(ctx, ws.projectId);
  if (scripts.archive !== undefined && !allowSetup) throw new Error('denied');
  if (ws.worktreePath) await assertNoGitFilters(ws.worktreePath);
  const preview = await ctx.workspaces.archivePreview(ws.id);
  const processes = ctx.process.registry
    .list(ws.id)
    .map(({ id, kind }) => ({ id, kind }));
  const files = [];
  let identity: string | undefined;
  if (
    ws.worktreePath &&
    (preview.willDeleteWorktree || preview.hasUncommittedChanges)
  ) {
    const root = await lstat(ws.worktreePath);
    if (!root.isDirectory()) throw new Error('conflict');
    // Porcelain v2 includes HEAD, branch, staged blob ids and unquoted paths.
    // Expand untracked directories and disable rename pairing to make every
    // affected pathname independently verifiable.
    const { stdout } = await gitExeca(
      [
        '-C',
        ws.worktreePath,
        'status',
        '--porcelain=v2',
        '--branch',
        '-z',
        '--no-renames',
        '--untracked-files=all',
      ],
      { maxBuffer: 1024 * 1024 },
    );
    if (stdout.includes('\uFFFD')) throw new Error('conflict');
    identity = JSON.stringify([root.dev, root.ino, stdout]);
    for (const record of stdout.split('\0')) {
      if (!record || record.startsWith('# ')) continue;
      const path = record.startsWith('? ')
        ? record.slice(2)
        : /^1 (?:[^ ]+ ){7}([\s\S]+)$/.exec(record)?.[1];
      if (
        !path ||
        files.length >= 1000 ||
        path.startsWith('/') ||
        path.split('/').includes('..')
      )
        throw new Error('conflict');
      const info = await lstat(join(ws.worktreePath, path), {
        bigint: true,
      }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT' || record.startsWith('? ')) throw error;
        return null;
      });
      if (info?.isDirectory()) throw new Error('conflict');
      files.push({
        path,
        ino: info?.ino.toString(),
        ctime: info?.ctimeNs.toString(),
        size: info?.size.toString(),
      });
    }
    if (Boolean(files.length) !== preview.hasUncommittedChanges)
      throw new Error('conflict');
  }
  return {
    identity,
    workspace: summary(ws),
    path: ws.worktreePath,
    location: ws.location,
    branch: ws.branch,
    preview,
    files,
    processes,
    archiveScript: scripts.archive,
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
    return withRestrictedGit(async () => {
      const snapshot = await archiveSnapshot(ctx, ws, allowSetup);
      const { preview, files, processes } = snapshot;
      check();
      const expires = Date.now() + 60_000;
      await approve(
        [
          `Archive ${JSON.stringify(ws.name)} (${id})?`,
          `Checkout: ${ws.location ?? 'worktree'} — ${preview.willDeleteWorktree ? 'DELETE' : 'keep'}`,
          `Changed files: ${preview.changedFileCount}`,
          ...files
            .slice(0, 12)
            .map((f) => JSON.stringify(f.path).slice(0, 120)),
          `Processes to stop: ${processes.length}`,
          `Run archive script: ${snapshot.archiveScript !== undefined ? 'yes' : 'no'}`,
        ].join('\n'),
        { archiveScript: snapshot.archiveScript !== undefined },
      );
      check();
      const current = await ctx.workspaces.get(id);
      if (
        !current ||
        current.projectId !== projectId ||
        JSON.stringify(snapshot) !==
          JSON.stringify(await archiveSnapshot(ctx, current, allowSetup)) ||
        Date.now() >= expires
      )
        throw new Error('conflict');
      check();
      beginMutation();
      progress('Archiving workspace');
      await ctx.workspaces.archive(id, undefined, {
        check,
        archiveScript: snapshot.archiveScript,
        deleteWorktree: preview.willDeleteWorktree,
        // The archive script and process shutdown may change the checkout.
        // Recheck file identity and ownership before destructive removal.
        beforeDelete: async () => {
          const final = await ctx.workspaces.get(id);
          if (
            !final ||
            final.projectId !== projectId ||
            final.status === 'archived' ||
            Date.now() >= expires
          )
            throw new Error('conflict');
          const next = await archiveSnapshot(ctx, final, allowSetup);
          if (
            next.processes.length ||
            next.identity !== snapshot.identity ||
            next.path !== snapshot.path ||
            next.location !== snapshot.location ||
            next.branch !== snapshot.branch ||
            JSON.stringify(next.preview) !== JSON.stringify(preview) ||
            JSON.stringify(next.files) !== JSON.stringify(files)
          )
            throw new Error('conflict');
          check();
        },
      });
      ctx.notifications.acknowledge(id);
      return { ...summary(ws), status: 'archived' };
    });
  };
}
