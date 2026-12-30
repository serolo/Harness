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
import { desktopControl } from './desktop';
const locations = vi.hoisted(() => ({ binary: '', link: '', receipt: '' }));
vi.mock('electron', () => ({ app: { isPackaged: true } }));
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
    const control = desktopControl(async () => ({ projects: [] }));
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
