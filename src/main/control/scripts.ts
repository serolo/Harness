import { lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '@shared/errors';
import type { AppContext } from '../context';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { gitExeca, withLocalGit } from '../git';
import { terminalActionsForScripts } from '../ipc/terminalActions';
import { savedCommandKey } from '../process/savedCommand';
import { buildEnv } from '../process/env';
import { previewProjectSettings } from '../settings/projectStore';
import type { createControlServer } from './server';
import { scriptAction, scriptGroup } from './scriptProtocol';

function conflict(): never {
  throw new AppError('conflict', 'Saved action unavailable.');
}
function directory(path: string) {
  if (
    !isAbsolute(path) ||
    !lstatSync(path, { throwIfNoEntry: false })?.isDirectory()
  )
    conflict();
  const { dev, ino, birthtimeNs } = statSync(path, { bigint: true });
  return { path: realpathSync(path), dev, ino, birthtimeNs };
}

// Directory identity alone misses a branch switch or a redirected .git file.
async function checkoutHead(cwd: string, repo: string) {
  const { stdout } = await withLocalGit(() =>
    gitExeca(
      [
        '-C',
        cwd,
        'rev-parse',
        '--path-format=absolute',
        '--show-toplevel',
        '--git-common-dir',
        '--absolute-git-dir',
        'HEAD',
        '--abbrev-ref',
        'HEAD',
      ],
      { timeout: 3000, maxBuffer: 16384 },
    ),
  ).catch(conflict);
  const [root, common, gitDir, head, branch, ...extra] = stdout.split('\n');
  if (
    extra.length ||
    !branch ||
    !head ||
    root !== realpathSync(cwd) ||
    common !== realpathSync(join(repo, '.git'))
  )
    conflict();
  return { gitDir, head, branch };
}

type Handler = NonNullable<
  Parameters<typeof createControlServer>[0]['scripts']
>;
export function controlScripts(ctx: AppContext): Handler {
  return async (method, params, _, approve, check, begin) => {
    const { projectId, workspaceId, actionId } = params as Record<
      string,
      string
    >;
    const workspace = async () => {
      check(projectId);
      const ws = await ctx.workspaces.get(workspaceId);
      if (!ws || ws.projectId !== projectId || ws.id !== workspaceId)
        throw new Error('denied');
      if (!ws.worktreePath || ws.status === 'archived') conflict();
      return { cwd: ws.worktreePath, name: ws.name, branch: ws.branch };
    };
    if (method === 'script.executions') {
      const { cwd } = await workspace();
      const executions = [];
      for (const [executionId, run] of ctx.process.registry.saved) {
        if (
          !run.name ||
          !run.actionId.startsWith('custom:') ||
          run.workspaceId !== workspaceId ||
          run.cwd !== cwd
        )
          continue;
        const action = scriptAction.safeParse({
          actionId: run.actionId,
          name: run.name,
        });
        if (action.success)
          executions.push({
            ...action.data,
            executionId,
            status: run.status,
            exitCode: run.exitCode,
          });
      }
      return { executions };
    }

    const preview = async () => {
      const generation =
        method === 'script.start' ? ctx.workspaces.scriptGeneration() : 0;
      const actionsStarted = ctx.process.registry.actionGeneration;
      const target = await workspace();
      const project = await new ProjectsRepo(ctx.db).getById(projectId);
      if (!project) conflict();
      const checkout =
        method === 'script.start' ? directory(target.cwd) : undefined;
      const git = checkout
        ? await checkoutHead(target.cwd, project.repoPath)
        : undefined;
      const { scripts, env } = await previewProjectSettings(ctx.db, project);
      const configured = terminalActionsForScripts(scripts).filter(
        (a) => a.kind === 'custom',
      );
      const members = new Map<string, string[]>();
      const actions: { actionId: string; name: string }[] = [];
      for (const a of configured) {
        const item = scriptAction.safeParse({
          actionId: a.id,
          name: a.scriptName,
        });
        if (item.success && a.id === 'custom:0:' + a.scriptName)
          actions.push(item.data);
        for (const group of a.groups ?? []) {
          const ids = members.get(group) ?? [];
          ids.push(a.id);
          members.set(group, ids);
        }
      }
      const groups = [];
      for (const [name, ids] of members) {
        const group = scriptGroup.safeParse({
          name,
          actionId: 'group:' + name,
          members: ids,
        });
        if (
          group.success &&
          ids.length >= 2 &&
          ids.every((id) => actions.some((a) => a.actionId === id))
        )
          groups.push(group.data);
      }
      const catalog = { actions, groups };
      if (!checkout || !git) return { catalog };
      const group = groups.find((g) => g.actionId === actionId);
      const ids =
        group?.members ??
        actions.filter((a) => a.actionId === actionId).map((a) => a.actionId);
      if (!ids.length) throw new AppError('not_found', 'Unknown saved action.');
      const selected = configured.filter((a) => ids.includes(a.id));
      const checkouts = await new WorkspacesRepo(ctx.db).activeCheckouts();
      if (
        !isDeepStrictEqual(checkout, directory(target.cwd)) ||
        !checkouts.some(
          (r) => r.id === workspaceId && r.worktree_path === target.cwd,
        )
      )
        conflict();
      for (const row of checkouts) {
        if (row.id === workspaceId || !row.worktree_path) continue;
        const other = statSync(row.worktree_path, {
          bigint: true,
          throwIfNoEntry: false,
        });
        if (other?.ino === checkout.ino && other.dev === checkout.dev)
          conflict();
      }
      if (
        generation !== ctx.workspaces.scriptGeneration() ||
        actionsStarted !== ctx.process.registry.actionGeneration ||
        ctx.process.registry
          .list(workspaceId)
          .some((h) => h.kind === 'setup' || h.kind === 'run') ||
        ctx.process.listRunning(workspaceId).length
      )
        conflict();
      const live = [...ctx.process.registry.saved.values()].filter(
        (r) =>
          r.status === 'running' &&
          (r.workspaceId === workspaceId || r.cwd === target.cwd),
      );
      const idle = selected.filter((a) => {
        for (const r of live) {
          if (
            r.workspaceId !== workspaceId ||
            (r.commandKey === savedCommandKey(a.command) &&
              r.name !== a.scriptName)
          )
            conflict();
        }
        return !live.some((r) => r.name === a.scriptName);
      });
      if (
        !idle.length ||
        idle.length > 100 ||
        new Set(idle.map((a) => savedCommandKey(a.command))).size !==
          idle.length
      )
        conflict();
      return {
        catalog,
        generation,
        actionsStarted,
        git,
        target,
        checkout,
        env,
        selected,
        idle,
        repo: project.repoPath,
      };
    };
    const before = await preview();
    if (!before.idle) return before.catalog;
    const { target, idle } = before;
    const detail = JSON.stringify({
      projectId,
      workspaceId,
      ...target,
      checkout: before.git.branch,
      commit: before.git.head,
      actionId,
      scripts: idle.map((a) => a.scriptName),
    });
    if (detail.length > 4096) conflict();
    await approve(
      'Run saved project code in a background terminal?\n' + detail,
    );
    const spawn = await ctx.pty.prepareActions();
    // Cross a poll phase after both the dialog and synchronous durable
    // reservation. Reject queued EOF before releasing any commands.
    const revalidate = async () => {
      await new Promise<void>((resolve) =>
        setImmediate(() => setImmediate(resolve)),
      );
      check(projectId);
      if (!isDeepStrictEqual(before, await preview())) conflict();
      check(projectId);
    };
    await revalidate();
    await begin(revalidate);
    const env = buildEnv({
      worktreePath: target.cwd,
      name: target.name,
      settingsEnv: before.env,
    });
    try {
      return {
        executionIds: idle.map((a) =>
          spawn({
            workspaceId,
            cwd: target.cwd,
            env,
            actionName: a.scriptName,
            actionId: a.id,
            actionCommand: a.command,
            remote: true,
          }),
        ),
      };
    } catch {
      // A native error can occur after an earlier group member launched.
      // Keep the reservation and never try to undo or replay the group.
      throw new Error('outcome_unknown');
    }
  };
}
