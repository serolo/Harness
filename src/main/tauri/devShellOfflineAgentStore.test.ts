import {
  chmod,
  link,
  readFile,
  rename,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { offlineAgentProfile } from '../../test/tauriOfflineAgents';
import { DevShellOfflineAgentStore } from './devShellOfflineAgentStore';

async function fixture() {
  const profile = await offlineAgentProfile();
  const open = () =>
    new DevShellOfflineAgentStore(profile.root, profile.digest);
  const store = open();
  const initial = store.read();
  const next = { ...initial.claude_code, revision: 1, configured: true };
  return { ...profile, open, store, initial, next };
}

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'offline agent commit slots',
  () => {
    it('recovers only the last complete state across interrupted publication and restart', async () => {
      const { store, initial, next, open, b } = await fixture();
      const empty = {
        revision: 0,
        installed: true,
        cli: false,
        configured: false,
        error: false,
      };
      expect(initial).toEqual({
        sequence: 0,
        claude_code: empty,
        codex: empty,
      });
      const verify = vi.fn();
      store.commit(initial, 'claude_code', next, verify);
      expect(verify).toHaveBeenCalled();
      const committed = { ...initial, sequence: 1, claude_code: next };
      expect(open().read()).toEqual(committed);
      const codex = { ...initial.codex, revision: 1, cli: true };
      expect(() =>
        store.commit(committed, 'codex', codex, () => {
          throw Error('retired');
        }),
      ).toThrow();
      expect(open().read()).toEqual(committed);
      await writeFile(b, '?{"version":');
      expect(open().read()).toEqual(committed);
      const resumed = open();
      resumed.commit(resumed.read(), 'codex', codex, verify);
      expect(open().read()).toEqual({ ...committed, sequence: 2, codex });
      await writeFile(b, '!{"version":');
      expect(() => open().read()).toThrow();
    });

    it.each([
      'foreign',
      'digest',
      'marker',
      'oversize',
      'swapped',
      'hard link',
      'symbolic link',
      'mode',
      'profile mode',
      'parent',
    ])('denies %s across a live session and restart', async (fault) => {
      const {
        store,
        initial,
        next,
        open,
        profile,
        a,
        b,
        marker,
        root,
        digest,
      } = await fixture();
      store.commit(initial, 'claude_code', next, () => {});
      const backup = join(root, 'backup');
      if (fault === 'foreign') {
        const other = await fixture();
        other.store.commit(other.initial, 'claude_code', other.next, () => {});
        await writeFile(a, await readFile(other.a));
      }
      if (fault === 'digest') {
        expect(() =>
          new DevShellOfflineAgentStore(
            root,
            digest.split('').reverse().join(''),
          ).read(),
        ).toThrow();
        return;
      }
      if (fault === 'marker') await writeFile(marker, '{}');
      if (fault === 'oversize') await writeFile(a, '!'.repeat(65537));
      if (fault === 'swapped') {
        await rename(a, backup);
        await rename(b, a);
        await rename(backup, b);
      }
      if (fault === 'hard link') await link(a, backup);
      if (fault === 'symbolic link') {
        await rename(b, backup);
        await symlink(backup, b);
      }
      if (fault === 'mode') await chmod(b, 0o644);
      if (fault === 'profile mode') await chmod(profile, 0o755);
      if (fault === 'parent') {
        await rename(profile, backup);
        await symlink(backup, profile);
      }
      expect(() => store.read()).toThrow();
      expect(() => open().read()).toThrow();
    });
  },
);
