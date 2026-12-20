import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import {
  chmod,
  link,
  readFile,
  rename,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { offlineEnvironmentProfile } from '../../test/tauriOfflineEnvironment';
import {
  DevShellOfflineEnvironmentStore,
  type EnvironmentSnapshot,
} from './devShellOfflineEnvironmentStore';

const empty: EnvironmentSnapshot = { revision: 0, env: [], mcp: [] };
const first: EnvironmentSnapshot = { revision: 1, env: [[2, 3]], mcp: [] };
const second: EnvironmentSnapshot = {
  revision: 2,
  env: first.env,
  mcp: [{ server: 2, args: [1, 0], env: [[3, 1]] }],
};
const reset: EnvironmentSnapshot = { ...empty, revision: 3 };

// Intentionally independent from the store. Recompute checksums to ensure
// a bad record isn't rejected solely because its digest no longer matches.
function record(launch: string, state: unknown) {
  const body = Object.assign({ version: 1, launch }, state);
  const checksum = createHash('sha256')
    .update(JSON.stringify(body))
    .digest('hex');
  return '!' + JSON.stringify({ ...body, checksum });
}
async function fixture() {
  const seed = await offlineEnvironmentProfile();
  const open = () =>
    new DevShellOfflineEnvironmentStore(seed.root, seed.digest);
  const store = open();
  expect(store.read()).toStrictEqual(empty);
  return { ...seed, open, store };
}

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'Environment launch slots',
  () => {
    it('recovers a staged first save, replacement and reset without publishing any retired proposal', async () => {
      const { open, a, b, digest } = await fixture();
      for (const [prior, next, path] of [
        [empty, first, a],
        [first, second, b],
        [second, reset, a],
      ] as const) {
        const interrupted = open();
        expect(interrupted.read()).toStrictEqual(prior);
        const fence = vi.fn(() => {
          throw Error('retired');
        });
        expect(() => interrupted.commit(prior, next, fence)).toThrow();
        expect(fence).toHaveBeenCalled();
        const staged = '?' + record(digest, next).slice(1);
        expect(await readFile(path, 'utf8')).toBe(staged);
        for (const cut of [1, 15, staged.length]) {
          await writeFile(path, staged.slice(0, cut));
          expect(open().read()).toStrictEqual(prior);
        }
        const active = open();
        active.commit(active.read(), next, vi.fn());
        expect(await readFile(path, 'utf8')).toBe(record(digest, next));
        expect(open().read()).toStrictEqual(next);
      }
      expect(await readFile(b, 'utf8')).toBe(record(digest, second));
    });

    it('keeps the proposal staged when ownership expires at the last publication check', async () => {
      const { store, open, a, b, digest } = await fixture();
      store.commit(empty, first, vi.fn());
      const verifyOwner = vi
        .fn<() => void>(() => {
          throw Error('expired');
        })
        .mockImplementationOnce(() => undefined);
      expect(() => store.commit(first, second, verifyOwner)).toThrow(
        expect.objectContaining({ code: 'conflict' }),
      );
      expect(verifyOwner).toHaveBeenCalledTimes(2);
      expect(await readFile(a, 'utf8')).toBe(record(digest, first));
      expect(await readFile(b, 'utf8')).toBe(
        '?' + record(digest, second).slice(1),
      );
      expect(store.read()).toStrictEqual(first);
      expect(open().read()).toStrictEqual(first);
    });

    it('rechecks staged bytes at the publication fence even if the inode is unchanged', async () => {
      const { store, open, b } = await fixture();
      store.commit(empty, first, vi.fn());
      expect(() =>
        store.commit(first, second, () => writeFileSync(b, '?changed')),
      ).toThrow();
      expect(await readFile(b, 'utf8')).toBe('?changed');
      expect(open().read()).toStrictEqual(first);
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
      'parent mode',
      'ancestor link',
      'same path replacement',
      'overlapping agents pin',
    ])('fails closed after %s on a live store and on reopen', async (fault) => {
      const { store, open, profile, root, marker, a, b, digest } =
        await fixture();
      store.commit(empty, first, vi.fn());
      const backup = join(root, 'original');
      if (fault === 'foreign') {
        const other = await fixture();
        other.store.commit(empty, first, vi.fn());
        await writeFile(a, await readFile(other.a));
      }
      if (fault === 'digest') {
        const wrong = (digest.startsWith('0') ? '1' : '0') + digest.slice(1);
        expect(() =>
          new DevShellOfflineEnvironmentStore(root, wrong).read(),
        ).toThrow();
        return;
      }
      if (fault === 'overlapping agents pin') {
        const data = JSON.parse(await readFile(marker, 'utf8'));
        data.offlineAgents.a = data.offlineEnvironment.b;
        const raw = JSON.stringify(data);
        await writeFile(marker, raw);
        const forged = createHash('sha256').update(raw).digest('hex');
        expect(() =>
          new DevShellOfflineEnvironmentStore(root, forged).read(),
        ).toThrow();
      }
      if (fault === 'marker') await writeFile(marker, '{}');
      if (fault === 'oversize') await writeFile(b, '?'.repeat(1025));
      if (fault === 'swapped') {
        await rename(a, backup);
        await rename(b, a);
        await rename(backup, b);
      }
      if (fault === 'hard link') await link(b, backup);
      if (fault === 'symbolic link') {
        await rename(a, backup);
        await symlink(backup, a);
      }
      if (fault === 'mode') await chmod(b, 0o644);
      if (fault === 'parent mode') await chmod(profile, 0o755);
      if (fault === 'ancestor link') {
        await rename(profile, backup);
        await symlink(backup, profile);
      }
      if (fault === 'same path replacement') {
        await rename(b, backup);
        await writeFile(b, '', { mode: 0o600, flag: 'wx' });
      }
      expect(() => store.read()).toThrow();
      expect(() => store.commit(first, second, vi.fn())).toThrow();
      expect(() => open().read()).toThrow();
    });

    it('rejects corrupt, noncanonical, gapped and impossible commits even with a valid prior record', async () => {
      const { open, digest, a, b } = await fixture();
      await writeFile(a, record(digest, first));
      const valid = record(digest, second);
      for (const bytes of [
        '!{',
        valid + ' ',
        valid.replace('"version":1', '"version":1,"version":1'),
        valid.replace('"args":[1,0]', '"args":[0,1]'),
        record(digest, { ...second, extra: true }),
        record(digest, { ...second, revision: 3 }),
        record(digest, { ...second, revision: 4 }),
        record(digest, { ...second, env: [[1, 1]] }),
        record(digest, { ...first, revision: 2 }),
        record(digest, {
          ...second,
          mcp: [
            {
              server: 1,
              args: [],
              env: [
                [1, 2],
                [1, 1],
              ],
            },
          ],
        }),
        record(digest, {
          ...second,
          mcp: [{ server: 1, args: [], env: [], command: 'inert' }],
        }),
        record(digest, { ...second, revision: 1000002 }),
      ]) {
        await writeFile(b, bytes);
        expect(() => open().read()).toThrow();
      }
      await writeFile(b, '?'.repeat(1024));
      expect(open().read()).toStrictEqual(first);
    });

    it('does not roll back or accept a replacement of an acknowledged snapshot', async () => {
      const { a, b, digest, store } = await fixture();
      store.commit(empty, first, vi.fn());
      store.commit(first, second, vi.fn());
      await writeFile(b, '?');
      expect(() => store.read()).toThrow();
      await writeFile(
        b,
        record(digest, { ...second, mcp: [{ server: 1, args: [], env: [] }] }),
      );
      expect(() => store.read()).toThrow();
      expect(() => store.commit(second, reset, vi.fn())).toThrow();
      expect(await readFile(a, 'utf8')).toBe(record(digest, first));
    });

    it('reads the maximum revision but never wraps it back into a writable slot', async () => {
      const { open, digest, a, b } = await fixture();
      await writeFile(a, record(digest, { ...first, revision: 999999 }));
      await writeFile(b, record(digest, { ...second, revision: 1000000 }));
      const store = open();
      const last = store.read();
      expect(last.revision).toBe(1000000);
      expect(() =>
        store.commit(last, { ...reset, revision: 1000001 }, vi.fn()),
      ).toThrow();
      expect(store.read()).toStrictEqual(last);
    });
  },
);
