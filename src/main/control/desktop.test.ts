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
