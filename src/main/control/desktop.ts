import {
  confirmChoices,
  describeGrant,
  grantDialogs,
  validateChoices,
} from './grantDialogs';
import { app, type BrowserWindow } from 'electron';
import {
  access,
  readFile,
  writeFile,
  rename,
  mkdir,
  readlink,
  symlink,
  unlink,
} from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname } from 'node:path';
import type { Commands, ControlStatus, ControlGrant } from '@shared/ipc';
import { cliLocations } from '../paths';
import { AppError } from '../error';
import { createControlServer, grantEdit } from './server';

export function desktopControl(
  projects: Parameters<typeof createControlServer>[0]['projects'],
  getApprovalWindow: () => BrowserWindow | undefined,
  workspaceOptions: Pick<
    Parameters<typeof createControlServer>[0],
    | 'workspaces'
    | 'onStage'
    | 'scripts'
    | 'chats'
    | 'actions'
    | 'batches'
    | 'questions'
    | 'snapshot'
    | 'monitor'
  > = {},
) {
  async function names(ids: string[]): Promise<Record<string, string>> {
    if (!ids.length) return {};
    const result = await projects('project.list', {}, ids, () => {});
    return 'projects' in result
      ? Object.fromEntries(result.projects.map((p) => [p.projectId, p.name]))
      : {};
  }
  const prompts = grantDialogs(getApprovalWindow, names);
  const server = createControlServer({
    projects,
    ...workspaceOptions,
    approve: prompts.approve,
  });
  async function grants(): Promise<ControlGrant[]> {
    const labels = await names([
      ...new Set(server.grantDetails().flatMap((g) => g.projectIds)),
    ]);
    return server.grantDetails().map((g) => describeGrant(g, labels));
  }
  return {
    grants,
    resolvePair: prompts.resolvePair,
    async updateGrant(
      input: Commands['control:updateGrant']['req'],
    ): Promise<ControlGrant> {
      const result = grantEdit.safeParse(input);
      if (!result.success || !result.data.policy)
        throw new AppError('invalid_input', 'Invalid CLI permission edit.');
      const { clientId, expectedRevision, policy, lifetime } = result.data;
      const grant = (await grants()).find((g) => g.clientId === clientId);
      const stale = () =>
        new AppError(
          'conflict',
          'Key changed or expired. Refresh clients before editing.',
        );
      if (!grant || grant.revision !== expectedRevision) throw stale();
      const edit = validateChoices(grant, { policy, lifetime });
      const parent = prompts.show();
      if (!parent || !(await confirmChoices(parent, grant, edit)))
        throw new AppError('conflict', 'Permission change cancelled.');
      try {
        return describeGrant(
          server.updateGrant(result.data),
          grant.projectNames,
        );
      } catch (error) {
        if (
          error instanceof Error &&
          ['conflict', 'denied'].includes(error.message)
        )
          throw stale();
        throw new AppError('io', 'Could not save CLI permissions.');
      }
    },
    async start() {
      if (server.status().enabled) await server.enable();
    },
    close: () => {
      prompts.cancel();
      server.close();
    },
    async manage(
      req: Commands['control:manage']['req'],
    ): Promise<ControlStatus> {
      const { binary, link, receipt } = cliLocations();
      const target = await readlink(link).catch(() => null);
      const previous = await readFile(receipt, 'utf8').catch(() => null);
      const owned = target !== null && previous === target;

      switch (req.action) {
        case 'enable':
          await server.enable();
          break;
        case 'disable':
          prompts.cancel();
          server.disable();
          break;
        case 'revoke':
          if (
            typeof req.clientId !== 'string' ||
            !server.status().clients.some((c) => c.clientId === req.clientId)
          )
            throw new AppError('invalid_input', 'Unknown CLI client');
          server.revoke(req.clientId);
          break;
        case 'install':
          if (!app.isPackaged)
            throw new AppError(
              'invalid_input',
              'Install from a packaged Harness build.',
            );
          await access(binary, constants.X_OK);
          await mkdir(dirname(link), { recursive: true });
          if (owned && target !== binary && (await readlink(link)) === target)
            await unlink(link);
          if (!owned || target !== binary) {
            await symlink(binary, link).catch(() => {
              throw new AppError(
                'conflict',
                'Cannot install harness in ~/.local/bin. Check for an existing command.',
              );
            });
            try {
              await writeFile(receipt + '.new', binary, {
                flag: 'wx',
                mode: 0o600,
              });
              await rename(receipt + '.new', receipt);
            } catch (error) {
              if ((await readlink(link)) === binary) await unlink(link);
              throw error;
            }
          }
          break;
        case 'uninstall':
          if (owned && (await readlink(link)) === target) {
            await unlink(link);
            await unlink(receipt);
          }

          break;
        case 'status':
          break;
        default:
          throw new AppError('invalid_input', 'Invalid CLI action');
      }
      return {
        ...server.status(),
        installed:
          (await readlink(link).catch(() => null)) === binary &&
          (await readFile(receipt, 'utf8').catch(() => null)) === binary,
      };
    },
  };
}
