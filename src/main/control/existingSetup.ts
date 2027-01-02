import { lstatSync, realpathSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import type { AppContext } from '../context';
import { ProjectsRepo } from '../db/repos/projects';
import { gitExeca, withLocalGit } from '../git';
import { withLoginPath } from '../process/withLoginPath';
import { previewProjectSettings } from '../settings/projectStore';
import { isAppManagedWorktreePath } from '../workspace';
import { checkSetupClaim, withSetupClaim } from '../workspace/setupClaim';
import { resolveSetupSteps, runSetupSteps } from '../workspace/setupSteps';
import type { setupSteps, setupStatus } from './monitor';

type Request = {
  projectId: string;
  workspaceId: string;
  setup?: string[];
  readyPort?: number;
};
type Steps = z.infer<typeof setupSteps>;
type Update = (status: z.infer<typeof setupStatus>, steps: Steps) => void;

function identity(path: string) {
  const stat = lstatSync(path);
  if (!stat.isDirectory()) throw new Error('conflict');
  return [realpathSync(path), stat.dev, stat.ino];
}

async function snapshot(ctx: AppContext, request: Request) {
  const { workspaceId, projectId } = request;
  const ws = await ctx.workspaces.get(workspaceId);
  if (
    !ws ||
    ws.projectId !== projectId ||
    ws.status === 'archived' ||
    !ws.worktreePath
  )
    throw new Error('not_found');
  const project = await new ProjectsRepo(ctx.db).getById(projectId);
  if (!project) throw new Error('not_found');
  const cwd = ws.worktreePath;
  const root = identity(cwd);
  const repo = identity(project.repoPath);
  if (
    ws.location === 'project'
      ? root[0] !== repo[0]
      : (ws.location ?? 'worktree') !== 'worktree' ||
        !isAppManagedWorktreePath(project, cwd) ||
        root[0] === repo[0]
  )
    throw new Error('conflict');
  const git = await withLocalGit(async () => {
    const entries = await ctx.git.worktreeList(project.repoPath);
    const entry = entries.find((e) => realpathSyncSafe(e.path) === root[0]);
    if (
      !entry ||
      !entry.branch ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(entry.head)
    )
      throw new Error('conflict');
    // A registered linked worktree has a .git pointer, not the common directory.
    const { stdout: projectCommon } = await gitExeca(
      [
        '-C',
        project.repoPath,
        'rev-parse',
        '--path-format=absolute',
        '--git-common-dir',
      ],
      { timeout: 5000, maxBuffer: 16384 },
    );
    const commonDir = realpathSync(projectCommon);
    const { stdout } = await gitExeca(
      [
        '-C',
        cwd,
        'rev-parse',
        '--show-toplevel',
        '--path-format=absolute',
        '--git-common-dir',
        'HEAD',
      ],
      { timeout: 5000, maxBuffer: 16384 },
    );
    const [top, common, sha, ...extra] = stdout.split('\n');
    if (
      !top ||
      !common ||
      extra.length ||
      realpathSync(top) !== root[0] ||
      realpathSync(common) !== commonDir ||
      sha !== entry.head
    )
      throw new Error('conflict');
    return { ...entry, commonDir };
  });
  const settings = await previewProjectSettings(ctx.db, project);
  return {
    root,
    repo,
    git,
    settings,
    cwd,
    name: ws.name,
    port: ws.port,
    location: ws.location,
    branch: ws.branch,
  };
}

function realpathSyncSafe(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

export function existingSetup(ctx: AppContext) {
  return async (
    request: Request,
    check: () => void,
    approve: (detail: string) => Promise<void>,
    admit: (steps: Steps) => Update,
  ) => {
    const { workspaceId, projectId, setup = [], readyPort } = request;
    const available = () => {
      checkSetupClaim(workspaceId, reviewed.cwd);
      if (
        ctx.process.listRunning(workspaceId).length ||
        ctx.process.registry
          .list(workspaceId)
          .some((p) => p.kind === 'run' || p.kind === 'setup')
      )
        throw new Error('conflict');
    };
    const reviewed = await snapshot(ctx, request);
    await ctx.workspaces.assertCheckoutAvailable(reviewed.cwd, workspaceId);
    available();
    const { settings, cwd, git } = reviewed;
    const command = settings.scripts.setup;
    if (
      setup.some(
        (name) =>
          settings.scripts.run.filter((s) => s.name === name).length > 1,
      )
    )
      throw new Error('conflict');
    const named = resolveSetupSteps(
      setup.map((scriptName, i) =>
        readyPort !== undefined && i === setup.length - 1
          ? { scriptName, waitFor: 'port', port: readyPort }
          : { scriptName, waitFor: 'exit' },
      ),
      settings.scripts.run,
    );
    const steps: Steps = [
      { status: command ? 'pending' : 'skipped' },
      ...named.map(() => ({ status: 'pending' as const })),
    ];
    const expires = Date.now() + 60000;
    check();
    await approve(
      [
        'Run Setup on this existing checkout?',
        'Project ' + JSON.stringify(projectId),
        'Workspace ' +
          JSON.stringify(reviewed.name) +
          ' (' +
          JSON.stringify(workspaceId) +
          ')',
        'Directory ' + JSON.stringify(cwd),
        'Branch ' + JSON.stringify(git.branch) + ' @ ' + git.head,
        'Project Setup ' + (command ? 'configured' : 'skipped'),
        ...named.map(
          (s) =>
            JSON.stringify(s.scriptName) +
            (s.port
              ? ' — wait for loopback port ' + s.port
              : ' — wait for exit'),
        ),
      ].join('\n'),
    );
    check();
    const env =
      command || named.length
        ? await withLoginPath(settings.env)
        : settings.env;
    const verify = async () => {
      if (
        !isDeepStrictEqual(reviewed, await snapshot(ctx, request)) ||
        !isDeepStrictEqual(reviewed.root, identity(cwd))
      )
        throw new Error('conflict');
      // Do this after asynchronous Git inspection. An archive can complete
      // while the checkout itself survives (especially a project checkout).
      const latest = await ctx.workspaces.get(workspaceId);
      if (
        !latest ||
        latest.status === 'archived' ||
        latest.projectId !== projectId ||
        latest.worktreePath !== cwd ||
        latest.name !== reviewed.name ||
        latest.port !== reviewed.port ||
        latest.location !== reviewed.location ||
        latest.branch !== reviewed.branch
      )
        throw new Error('conflict');
      await ctx.workspaces.assertCheckoutAvailable(cwd, workspaceId);
      await ctx.metaHarness.assertWorkspaceAvailable(workspaceId);
      check();
      return latest;
    };
    const workspace = await verify();
    available();
    if (Date.now() >= expires) throw new Error('conflict');
    // Admission saves the replay key synchronously before starting any child.
    const update = admit(steps);
    return {
      completion: withSetupClaim(workspaceId, cwd, async (owner) => {
        try {
          if (command) {
            steps[0] = { status: 'running' };
            update('running', steps);
            const { exitCode } = await ctx.workspaces.runExistingSetup(
              workspace,
              command,
              env,
            );
            steps[0] = {
              status: exitCode === 0 ? 'succeeded' : 'failed',
              exitCode,
            };
            if (exitCode !== 0) throw new Error('execution_failed');
          }
          if (named.length) {
            const controller = new AbortController();
            const id = 'workspace-startup:' + workspaceId;
            ctx.process.registry.register({
              id,
              workspaceId,
              kind: 'setup',
              stop: async () => controller.abort(),
            });
            try {
              await runSetupSteps(
                ctx.process,
                workspace,
                named,
                env,
                controller.signal,
                (chunk) => {
                  if (chunk.kind === 'step') {
                    steps[setup.indexOf(chunk.scriptName) + 1] = {
                      status: 'running',
                    };
                    update('running', steps);
                  } else if (chunk.kind === 'exit') {
                    const step = steps[setup.indexOf(chunk.scriptName) + 1];
                    if (step?.status === 'running') step.exitCode = chunk.code;
                  }
                },
                {
                  owner,
                  beforeStart: async () => {
                    await verify();
                  },
                  ready: (name) => {
                    const index = setup.indexOf(name) + 1;
                    const port = named[index - 1]?.port;
                    steps[index] = {
                      status: 'succeeded',
                      ...(port ? { portOpen: port } : { exitCode: 0 }),
                    };
                    update('running', steps);
                  },
                },
              );
            } finally {
              ctx.process.registry.unregister(id);
            }
          }
          update(command || named.length ? 'succeeded' : 'skipped', steps);
        } catch {
          for (const step of steps) {
            if (step.status === 'running') step.status = 'failed';
            if (step.status === 'pending') step.status = 'skipped';
          }
          update('failed', steps);
        }
      }),
    };
  };
}
