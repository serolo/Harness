import { lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '@shared/errors';
import type { AppContext } from '../context';
import { terminalActionsForScripts } from '../ipc/terminalActions';
import { buildEnv } from '../process/env';
import type { settingsForProject } from '../ipc/register';
import type { createControlServer } from './server';
import { scriptAction, scriptGroup, scriptResponses } from './scriptProtocol';

type ScriptHandler = NonNullable<
  Parameters<typeof createControlServer>[0]['scripts']
>;
export function controlScripts(
  ctx: AppContext,
  settings: typeof settingsForProject,
): ScriptHandler {
  return async (method, params, _, approve, check, begin) => {
    const { projectId, workspaceId, actionId, executionId } = params as Record<
      string,
      string
    >;
    check(projectId);
    const runs = ctx.pty.scripts;
    const workspace = async () => {
      const ws = await ctx.workspaces.get(workspaceId);
      if (!ws || ws.projectId !== projectId || ws.id !== workspaceId)
        throw new Error('denied');
      if (!ws.worktreePath || ws.status === 'archived')
        throw new AppError('conflict', 'Inactive workspace.');
      check(projectId);
      return { cwd: ws.worktreePath, name: ws.name };
    };
    const target = await workspace();
    const list = () =>
      runs
        .list(projectId, workspaceId)
        .filter(
          ({ actionId, name }) =>
            scriptAction.safeParse({ actionId, name }).success,
        );
    if (method === 'script.executions') return { executions: list() };
    if (method === 'script.stop' || method === 'script.stopAll') {
      const selected = list().filter((r) =>
        method === 'script.stop'
          ? r.executionId === executionId
          : r.status === 'running',
      );
      if (method === 'script.stop' && !selected.length)
        throw new AppError('not_found', 'Unknown execution.');
      const executionIds = selected.map((r) => r.executionId);
      scriptResponses['script.stop'].parse({ executionIds });
      await approve(
        JSON.stringify({
          projectId,
          workspaceId,
          ...target,
          executions: selected.map((r) => ({
            name: r.name,
            executionId: r.executionId,
          })),
        }),
      );
      if (!isDeepStrictEqual(target, await workspace()))
        throw new AppError('conflict', 'Workspace changed.');
      begin();
      await Promise.all(executionIds.map((id) => runs.stop(workspaceId, id)));
      return { executionIds };
    }
    const checkout = async () => {
      if (method !== 'script.start') return;
      const info = isAbsolute(target.cwd)
        ? await lstat(target.cwd).catch(() => undefined)
        : undefined;
      if (!info?.isDirectory())
        throw new AppError('conflict', 'Workspace checkout unavailable.');
      return { dev: info.dev, ino: info.ino };
    };
    const preview = async () => {
      const config = await settings(ctx, projectId);
      const directory = await checkout();
      const configured = terminalActionsForScripts(config.scripts).filter(
        (a) => a.kind === 'custom',
      );
      const actions = configured.filter(
        (a) =>
          scriptAction.safeParse({ actionId: a.id, name: a.scriptName })
            .success,
      );
      const compatible = new Set(actions.map((a) => a.id));
      // Build membership before filtering so a group can never silently launch a subset of incompatible definitions.
      const groups = new Map<string, string[]>();
      for (const a of configured)
        for (const name of a.groups ?? []) {
          const members = groups.get(name) ?? [];
          members.push(a.id);
          groups.set(name, members);
        }
      const catalog = scriptResponses['script.list'].parse({
        actions: actions.map((a) => ({ actionId: a.id, name: a.scriptName })),
        groups: [...groups]
          .filter(
            ([, members]) =>
              members.length >= 2 && members.every((id) => compatible.has(id)),
          )
          .map(([name, members]) => ({
            name,
            actionId: 'group:' + name,
            members,
          }))
          .filter((group) => scriptGroup.safeParse(group).success),
      });
      const group = catalog.groups.find((g) => g.actionId === actionId);
      const busy = list().filter((r) => r.status === 'running');
      const startup = ctx.process.listRunning(workspaceId);
      const selected = actions.filter((a) =>
        group ? group.members.includes(a.id) : a.id === actionId,
      );
      const idle = selected.filter(
        (a) =>
          !busy.some((r) => r.actionId === a.id) &&
          !runs.startupBusy(workspaceId, a.scriptName!) &&
          !startup.some((r) => r.scriptName === a.scriptName),
      );
      return { directory, catalog, env: config.env, selected, idle };
    };
    const before = await preview();
    if (method === 'script.list') return before.catalog;
    if (method !== 'script.start' || !before.selected.length)
      throw new AppError('not_found', 'Unknown saved action.');
    if (!before.idle.length || before.idle.length > 100)
      throw new AppError('conflict', 'No available script selection.');
    await approve(
      JSON.stringify({
        projectId,
        workspaceId,
        ...target,
        actionId,
        scripts: before.idle.map((a) => a.scriptName),
      }),
    );
    await ctx.pty.prepareActions();
    const release = ctx.workspaces.reserveLaunch(workspaceId);
    try {
      if (
        !isDeepStrictEqual(target, await workspace()) ||
        !isDeepStrictEqual(before, await preview())
      )
        throw new AppError('conflict', 'Script preview changed.');
      const env = buildEnv({
        worktreePath: target.cwd,
        name: target.name,
        settingsEnv: before.env,
      });
      begin();
      const launched = await Promise.allSettled(
        before.idle.map((action) =>
          ctx.pty.spawn(
            {
              workspaceId,
              cwd: target.cwd,
              env,
              saved: { projectId, action, remote: true },
            },
            { push: () => {}, end: () => {}, error: () => {} },
          ),
        ),
      );
      const executionIds = launched.map((result) => {
        if (result.status === 'rejected') throw result.reason;
        return result.value;
      });
      return { executionIds };
    } finally {
      release();
    }
  };
}
