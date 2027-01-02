import { constants, promises as fs } from 'node:fs';
import { isAbsolute, join, dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '@shared/errors';
import type { AppContext } from '../context';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import { settingsFileGeneration } from '../settings/write';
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
// No filesystem timeout can cancel an in-flight stat. Only race read-only
// lookups, never a continuation that could later release a saved command.
async function bounded<T>(read: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new AppError('conflict', 'Checkout lookup timed out.')),
      3000,
    );
  });
  try {
    return await Promise.race([read, timeout]);
  } catch {
    return conflict();
  } finally {
    clearTimeout(timer);
  }
}
async function readScriptLayer(path: string) {
  const entry = await fs.lstat(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') conflict();
    return undefined;
  });
  if (!entry) return undefined;
  if (!entry.isFile() || entry.size > 1024 * 1024) conflict();
  // A replacement FIFO between lstat and open must not block a worker.
  const file = await fs.open(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.dev !== entry.dev ||
      info.ino !== entry.ino ||
      info.size !== entry.size
    )
      conflict();
    const data = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(
        data,
        offset,
        data.length - offset,
        offset,
      );
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size || (await file.stat()).ctimeMs !== info.ctimeMs)
      conflict();
    return data.toString('utf8', 0, offset);
  } finally {
    await file.close();
  }
}
async function directory(path: string) {
  if (!isAbsolute(path)) conflict();
  const info = await bounded(fs.lstat(path, { bigint: true }));
  if (!info.isDirectory()) conflict();
  const { dev, ino, birthtimeNs } = info;
  return { path: await bounded(fs.realpath(path)), dev, ino, birthtimeNs };
}
type Directory = Awaited<ReturnType<typeof directory>>;

// A slow unrelated mount must not block socket EOF or grant edits. Issue
// one stat at a time and fail closed on timeout or an unreadable path.
async function checkOtherCheckouts(
  ctx: AppContext,
  workspaceId: string,
  cwd: string,
  checkout: Directory,
  check: () => void,
) {
  const rows = await new WorkspacesRepo(ctx.db).activeCheckouts();
  if (!rows.some((r) => r.id === workspaceId && r.worktree_path === cwd))
    conflict();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new AppError('conflict', 'Checkout scan timed out.')),
      3000,
    );
  });
  try {
    for (const row of rows) {
      if (row.id === workspaceId || !row.worktree_path) continue;
      const other = await Promise.race([
        deadline,
        fs
          .stat(row.worktree_path, { bigint: true })
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') conflict();
            return undefined;
          }),
      ]);
      check();
      if (other?.ino === checkout.ino && other.dev === checkout.dev) conflict();
    }
  } finally {
    clearTimeout(timer);
  }
}

function uniqueActionId(id: string, name: string | undefined) {
  return !!name && id === 'custom:0:' + name;
}

async function localGit(cwd: string, ...args: string[]) {
  const controller = new AbortController();
  const maxBuffer = 1024 * 1024;
  try {
    // The deadline also covers EBADF fallback startup and capture reads.
    const result = await bounded(
      withLocalGit(() =>
        gitExeca(['-C', cwd, ...args], {
          cancelSignal: controller.signal,
          maxBuffer,
          stripFinalNewline: false,
        }),
      ),
    );
    if (
      Buffer.byteLength(result.stdout) > maxBuffer ||
      Buffer.byteLength(result.stderr) > maxBuffer
    )
      conflict();
    // Both transports now return raw text. Strip exactly one record ending
    // from rev-parse, never whitespace or the NUL-delimited worktree list.
    return args[0] === 'rev-parse'
      ? result.stdout.replace(/\r?\n$/, '')
      : result.stdout;
  } catch {
    controller.abort();
    return conflict();
  }
}

async function checkoutHead(cwd: string) {
  const text = await localGit(
    cwd,
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
    '--absolute-git-dir',
    'HEAD',
    '--abbrev-ref',
    'HEAD',
  );
  const [root, common, gitDir, head, branch, ...extra] = text.split('\n');
  if (extra.length || !root || !common || !gitDir || !head || !branch)
    conflict();
  return { root, common, gitDir, head, branch };
}

// A copied .git file resolves to its donor's admin directory. Require both
// registration and the reverse gitdir pointer, even for a registered path.
async function verifyOwner(root: string, admin: string, common: string) {
  const dotGit = join(root, '.git');
  const marker = await bounded(fs.lstat(dotGit));
  if (admin === common) {
    if (!marker.isDirectory() || admin !== dotGit) conflict();
    return;
  }
  if (!marker.isFile() || dirname(admin) !== join(common, 'worktrees'))
    conflict();
  const link = join(admin, 'gitdir');
  const info = await bounded(fs.lstat(link));
  if (!info.isFile() || info.size > 16384) conflict();
  const owner = (await bounded(fs.readFile(link, 'utf8'))).replace(
    /\r?\n$/,
    '',
  );
  if (!owner || (await bounded(fs.realpath(resolve(admin, owner)))) !== dotGit)
    conflict();
}

async function verifyCheckout(cwd: string, repo: string, checkout: Directory) {
  const target = await checkoutHead(cwd);
  const project = await localGit(
    repo,
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
    '--absolute-git-dir',
  );
  const [root, common, admin, ...extra] = project.split('\n');
  if (
    extra.length ||
    !admin ||
    !common ||
    root !== (await bounded(fs.realpath(repo))) ||
    target.root !== checkout.path
  )
    conflict();
  const commonDir = await bounded(fs.realpath(common));
  if (commonDir !== (await bounded(fs.realpath(target.common)))) conflict();
  const registered = (
    await localGit(repo, 'worktree', 'list', '--porcelain', '-z')
  ).split('\0\0');
  for (const path of new Set([root, target.root])) {
    const matches = registered.filter((record) =>
      record.startsWith('worktree ' + path + '\0'),
    );
    if (matches.length !== 1 || matches[0].includes('\0prunable')) conflict();
  }
  const targetAdmin = await bounded(fs.realpath(target.gitDir));
  await verifyOwner(target.root, targetAdmin, commonDir);
  const projectAdmin = await bounded(fs.realpath(admin));
  if (root !== target.root) await verifyOwner(root, projectAdmin, commonDir);
  return { target, commonDir, targetAdmin, projectAdmin };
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
          !uniqueActionId(run.actionId, run.name) ||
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

    check(projectId);
    const settingsRepo = new ProjectSettingsRepo(ctx.db);
    const settingsVersion = settingsRepo.generation(projectId);
    const filesVersion = settingsFileGeneration();
    const checkSettings = () => {
      if (
        method === 'script.start' &&
        (settingsVersion === undefined ||
          settingsRepo.generation(projectId) !== settingsVersion ||
          settingsFileGeneration() !== filesVersion)
      )
        conflict();
    };
    const preview = async () => {
      checkSettings();
      const generation =
        method === 'script.start' ? ctx.workspaces.scriptGeneration() : 0;
      const actionsStarted = ctx.process.registry.actionGeneration;
      const target = await workspace();
      const project = await new ProjectsRepo(ctx.db).getById(projectId);
      if (!project) conflict();
      const checkout =
        method === 'script.start' ? await directory(target.cwd) : undefined;
      if (checkout) {
        await checkOtherCheckouts(ctx, workspaceId, target.cwd, checkout, () =>
          check(projectId),
        );
        check(projectId);
      }
      const git = checkout
        ? await verifyCheckout(target.cwd, project.repoPath, checkout)
        : undefined;
      check(projectId);
      const { scripts, env } = await bounded(
        previewProjectSettings(ctx.db, project, readScriptLayer),
      );
      check(projectId);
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
        if (
          item.success &&
          !a.command.includes('\0') &&
          uniqueActionId(a.id, a.scriptName)
        )
          actions.push(item.data);
        for (const group of a.groups ?? []) {
          const ids = members.get(group) ?? [];
          ids.push(a.id);
          members.set(group, ids);
        }
      }
      const eligible = new Set(actions.map((a) => a.actionId));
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
          ids.every((id) => eligible.has(id))
        )
          groups.push(group.data);
      }
      const catalog = { actions, groups };
      if (!checkout || !git) return { catalog };
      const group = groups.find((g) => g.actionId === actionId);
      const ids = new Set(
        group?.members ?? (eligible.has(actionId) ? [actionId] : []),
      );
      if (!ids.size) throw new AppError('not_found', 'Unknown saved action.');
      const selected = configured.filter((a) => ids.has(a.id));
      if (!isDeepStrictEqual(checkout, await directory(target.cwd))) conflict();
      check(projectId);
      // Last asynchronous observation. Keep all remaining checks synchronous.
      const latest = await checkoutHead(target.cwd);
      checkSettings();
      check(projectId);
      if (
        !isDeepStrictEqual(git.target, latest) ||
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
        const key = savedCommandKey(a.command);
        let busy = false;
        for (const r of live) {
          // Local Desktop actions may predate the remote argument check.
          if (r.commandKey?.includes('\0')) conflict();
          const sameName = r.name === a.scriptName;
          const sameCommand = r.commandKey === key;
          // Only an exact match can count as an already-running member.
          if (r.workspaceId !== workspaceId || sameName !== sameCommand)
            conflict();
          if (sameName) busy = true;
        }
        return !busy;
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
      checkout: before.git.target.branch,
      commit: before.git.target.head,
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
      checkSettings();
      check(projectId);
    };
    await revalidate();
    const release = begin();
    try {
      await revalidate();
      check(projectId);
      checkSettings();
      if (
        before.generation !== ctx.workspaces.scriptGeneration() ||
        before.actionsStarted !== ctx.process.registry.actionGeneration
      )
        conflict();
    } catch (error) {
      release();
      throw error;
    }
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
