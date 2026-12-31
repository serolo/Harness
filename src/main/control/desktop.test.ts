import { EventEmitter } from 'node:events';
import { grantDialogs } from './grantDialogs';
import { it, expect, vi } from 'vitest';
import {
  mkdir,
  mkdtemp,
  readlink,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { removeTestDirectory } from '../test-utils';
import { dialog, type BrowserWindow } from 'electron';
import * as server from './server';
import { desktopControl } from './desktop';
const locations = vi.hoisted(() => ({ binary: '', link: '', receipt: '' }));
vi.mock('electron', () => ({
  app: { isPackaged: true },
  dialog: { showMessageBox: vi.fn() },
}));
vi.mock('../paths', () => ({
  cliLocations: () => locations,
  cliControlDir: () => join(locations.link, 'unused'),
}));
it('repairs moved CLI links and preserves unrelated commands', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'harness-cli-install-'));
  try {
    locations.receipt = join(dir, 'receipt');
    locations.link = join(dir, 'bin', 'harness');
    await mkdir(join(dir, 'bin'));
    locations.binary = join(dir, 'old');
    await writeFile(locations.binary, '', { mode: 0o700 });
    const control = desktopControl(
      async () => ({ projects: [] }),
      () => undefined,
    );
    expect((await control.manage({ action: 'install' })).installed).toBe(true);
    locations.binary = join(dir, 'moved');
    await writeFile(locations.binary, '', { mode: 0o700 });
    await control.manage({ action: 'install' });
    expect(await readlink(locations.link)).toBe(locations.binary);
    await unlink(locations.link);
    await symlink('unrelated', locations.link);
    await expect(control.manage({ action: 'install' })).rejects.toThrow();
    await control.manage({ action: 'uninstall' });
    expect(await readlink(locations.link)).toBe('unrelated');
  } finally {
    removeTestDirectory(dir);
  }
});

it('uses a window sheet for CLI approvals and fails closed if its owner disappears', async () => {
  const owner = {
    isDestroyed: vi.fn(() => false),
    isMinimized: () => true,
    restore: vi.fn(),
    show: vi.fn(),
  };
  const windowForPrompt = vi.fn<() => BrowserWindow | undefined>(
    () => owner as unknown as BrowserWindow,
  );
  const create = vi.spyOn(server, 'createControlServer');
  desktopControl(async () => ({ projects: [] }), windowForPrompt);
  const { approve } = create.mock.calls[0]![0];
  create.mockRestore();
  vi.mocked(dialog.showMessageBox).mockResolvedValue({
    response: 1,
    checkboxChecked: false,
  });
  await expect(approve('Pair')).resolves.toBe(true);
  expect(dialog.showMessageBox).toHaveBeenCalledWith(
    owner,
    expect.objectContaining({
      detail: 'Pair',
      buttons: ['Deny', 'Allow'],
      defaultId: 0,
      cancelId: 0,
    }),
  );
  expect(owner.restore).toHaveBeenCalled();
  const pending = approve('Register');
  owner.isDestroyed.mockReturnValue(true);
  await expect(pending).resolves.toBe(false);
  windowForPrompt.mockReturnValue(undefined);
  await expect(approve('Pair again')).resolves.toBe(false);
  expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
});

function prompts() {
  const send = vi.fn();
  const webContents = Object.assign(new EventEmitter(), {
    send,
    isDestroyed: () => false,
  });
  const owner = {
    webContents,
    isDestroyed: () => false,
    isMinimized: () => false,
    show: vi.fn(),
  } as unknown as BrowserWindow;
  const dialogs = grantDialogs(
    () => owner,
    async () => ({ p: 'Demo', other: 'Private' }),
  );
  const grant = {
    clientId: 'test',
    label: 'Agent',
    scopes: ['submit' as const, 'register' as const],
    projectIds: ['p'],
    policy: { version: 1 as const, mode: 'ask' as const, actions: [] },
    expiresAt: Date.now() + 60000,
    revision: 1,
    lifetime: 'finite' as const,
  };
  vi.mocked(dialog.showMessageBox).mockReset();
  return { ...dialogs, owner, send, grant };
}

it('offers persistence only for eligible actions and declines composite requests while opening the editor', async () => {
  const { approve, owner, send, grant } = prompts();
  vi.mocked(dialog.showMessageBox).mockResolvedValue({
    response: 2,
    checkboxChecked: false,
  });
  await expect(
    approve('Send', {
      kind: 'operation',
      method: 'chat.send',
      grant,
      canRemember: true,
    }),
  ).resolves.toBe('always');
  expect(dialog.showMessageBox).toHaveBeenCalledWith(
    owner,
    expect.objectContaining({
      buttons: ['Deny', 'Allow once', 'Always allow this action for this key'],
      defaultId: 0,
      cancelId: 0,
    }),
  );
  expect(send).not.toHaveBeenCalled();
  await expect(
    approve('Register', {
      kind: 'operation',
      method: 'project.add',
      grant,
      canRemember: false,
    }),
  ).resolves.toBe(false);
  expect(dialog.showMessageBox).toHaveBeenLastCalledWith(
    owner,
    expect.objectContaining({
      buttons: ['Deny', 'Allow once', 'Manage permissions…'],
    }),
  );
  expect(send).toHaveBeenCalledWith(
    'control:grantPrompt',
    expect.objectContaining({
      grant: expect.objectContaining({
        clientId: 'test',
        projectNames: { p: 'Demo' },
      }),
    }),
  );
});

it.each(['deny', 'allow', 'cancel'])(
  'binds pairing to the requesting window and checks native confirmation (%s)',
  async (result) => {
    const { approve, resolvePair, owner, send, grant } = prompts();
    const pending = approve('Pair', {
      ...grant,
      kind: 'pair',
      code: '123456',
      active: () => true,
    });
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        'control:grantPrompt',
        expect.objectContaining({ code: '123456' }),
      ),
    );
    const { requestId } = send.mock.calls[0]![1];
    const choices = {
      policy: {
        version: 1 as const,
        mode: 'custom' as const,
        actions: ['chat.send'],
      },
      lifetime: 90 as const,
    };
    await expect(
      resolvePair({ requestId, choices }, {
        ...owner.webContents,
      } as typeof owner.webContents),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      resolvePair(
        {
          requestId,
          choices: {
            policy: { ...choices.policy, actions: ['workspace.archive'] },
          },
        },
        owner.webContents,
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    vi.mocked(dialog.showMessageBox).mockResolvedValue({
      response: result === 'allow' ? 1 : 0,
      checkboxChecked: false,
    });
    await resolvePair(
      { requestId, choices: result === 'cancel' ? null : choices },
      owner.webContents,
    );
    await expect(pending).resolves.toEqual(
      result === 'allow' ? choices : false,
    );
    if (result === 'cancel')
      expect(dialog.showMessageBox).not.toHaveBeenCalled();
    else
      expect(dialog.showMessageBox).toHaveBeenCalledWith(
        owner,
        expect.objectContaining({
          buttons: ['Deny', 'Allow'],
          defaultId: 0,
          cancelId: 0,
          message: expect.stringContaining('123456'),
          detail: expect.stringContaining('90 days'),
        }),
      );
    expect(send).toHaveBeenCalledWith('control:grantClosed', { requestId });
    await expect(
      resolvePair({ requestId, choices }, owner.webContents),
    ).rejects.toMatchObject({ code: 'conflict' });
  },
);
