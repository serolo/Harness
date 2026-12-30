import { app, type BrowserWindow, dialog } from 'electron';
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
import type { Commands, ControlStatus } from '@shared/ipc';
import { cliLocations } from '../paths';
import { AppError } from '../error';
import { createControlServer } from './server';

export function desktopControl(
  projects: Parameters<typeof createControlServer>[0]['projects'],
  getApprovalWindow: () => BrowserWindow | undefined,
  workspaceOptions: Pick<
    Parameters<typeof createControlServer>[0],
    | 'workspaces'
    | 'onStage'
    | 'chats'
    | 'actions'
    | 'batches'
    | 'questions'
    | 'snapshot'
    | 'monitor'
  > = {},
) {
  const server = createControlServer({
    projects,
    ...workspaceOptions,
    approve: async (detail) => {
      // An unparented macOS dialog blocks the main loop, including MCP discovery.
      const parent = getApprovalWindow();
      if (!parent || parent.isDestroyed()) return false;
      if (parent.isMinimized()) parent.restore();
      parent.show();
      const result = await dialog.showMessageBox(parent, {
        type: 'warning',
        buttons: ['Deny', 'Allow'],
        defaultId: 0,
        cancelId: 0,
        message: 'Harness CLI access request',
        detail,
      });
      return result.response === 1 && !parent.isDestroyed();
    },
  });
  return {
    async start() {
      if (server.status().enabled) await server.enable();
    },
    close: () => server.close(),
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
