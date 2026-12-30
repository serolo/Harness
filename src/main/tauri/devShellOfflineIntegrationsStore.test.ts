import { createHash } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import {
  chmod,
  link,
  mkdir,
  readFile,
  rename,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  integrationsRecord as record,
  offlineIntegrationsProfile,
} from '../../test/tauriOfflineIntegrations';
import { DevShellOfflineIntegrationsStore } from './devShellOfflineIntegrationsStore';

const empty = { revision: 0, status: 0 };
const first = { revision: 1, status: 4 };
const renewal = { revision: 2, status: 4 };
const logout = { revision: 3, status: 0 };
const denied = expect.objectContaining({
  code: 'conflict',
  message: 'Offline integrations are unavailable.',
});

async function fixture() {
  const profile = await offlineIntegrationsProfile();
  const open = () =>
    new DevShellOfflineIntegrationsStore(profile.root, profile.digest);
  const store = open();
  expect(store.read()).toStrictEqual(empty);
  return { ...profile, open, store };
}

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'Integrations launch slots',
  () => {
    it('keeps interrupted connections, renewals and logouts unpublished until a fresh commit', async () => {
      const { open, a, b, digest } = await fixture();
      for (const [prior, next, target] of [
        [empty, first, a],
        [first, renewal, b],
        [renewal, logout, a],
      ] as const) {
        const store = open();
        const proposed = { ...next };
        const expired = vi
          .fn<() => void>(() => {
            throw Error('private-owner-canary');
          })
          .mockImplementationOnce(() => undefined);
        expect(() => store.commit(store.read(), proposed, expired)).toThrow(
          denied,
        );
        expect(expired).toHaveBeenCalledTimes(2);
        const committed = record(digest, next);
        const staged = '?' + committed.slice(1);
        expect(await readFile(target, 'utf8')).toBe(staged);
        for (const cut of [1, 21, staged.length]) {
          await writeFile(target, staged.slice(0, cut));
          expect(store.read()).toStrictEqual(prior);
          expect(open().read()).toStrictEqual(prior);
        }
        const resumed = open();
        resumed.commit(resumed.read(), proposed, () => {
          proposed.status = 1;
        });
        expect(await readFile(target, 'utf8')).toBe(committed);
        expect(open().read()).toStrictEqual(next);
      }
      expect(await readFile(b, 'utf8')).toBe(record(digest, renewal));
    });

    it.each(['predecessor', 'stage', 'slot', 'marker'])(
      'revalidates the %s while both descriptors are open',
      async (fault) => {
        const { store, root, marker, a, b, digest } = await fixture();
        store.commit(empty, first, vi.fn());
        const displaced = join(root, 'displaced');
        const interfere = vi.fn(() => {
          if (fault === 'predecessor')
            writeFileSync(a, record(digest, { ...first, status: 2 }));
          if (fault === 'stage') writeFileSync(b, '?tampered');
          if (fault === 'marker') writeFileSync(marker, '{}');
          if (fault === 'slot') {
            renameSync(b, displaced);
            writeFileSync(b, '', { flag: 'wx', mode: 0o600 });
          }
        });
        expect(() => store.commit(first, renewal, interfere)).toThrow(denied);
        expect(interfere).toHaveBeenCalled();
        expect(
          await readFile(fault === 'slot' ? displaced : b, 'utf8'),
        ).toMatch(/^\?/);
        if (fault === 'slot') expect(await readFile(b, 'utf8')).toBe('');
      },
    );

    it.each([
      'foreign record',
      'marker',
      'oversize',
      'swapped',
      'hard link',
      'symbolic link',
      'mode',
      'profile mode',
      'ancestor link',
      'replaced slot',
      'replaced profile',
      'replaced control',
    ])('fails closed on %s during use and on restart', async (fault) => {
      const { store, open, root, profile, marker, a, b } = await fixture();
      store.commit(empty, first, vi.fn());
      const backup = join(root, 'backup');
      if (fault === 'foreign record') {
        const peer = await fixture();
        peer.store.commit(empty, first, vi.fn());
        await writeFile(a, await readFile(peer.a));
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
      if (fault === 'mode') await chmod(a, 0o644);
      if (fault === 'profile mode') await chmod(profile, 0o755);
      if (fault === 'ancestor link') {
        await rename(profile, backup);
        await symlink(backup, profile);
      }
      if (fault === 'replaced slot') {
        await rename(b, backup);
        await writeFile(b, '', { mode: 0o600, flag: 'wx' });
      }
      if (fault === 'replaced profile' || fault === 'replaced control') {
        const parent =
          fault === 'replaced profile' ? profile : join(root, 'control');
        await rename(parent, backup);
        await mkdir(parent, { mode: 0o700 });
        const names =
          fault === 'replaced profile'
            ? ['.tauri-integrations-a', '.tauri-integrations-b']
            : ['workspace-review.json'];
        for (const name of names)
          await rename(join(backup, name), join(parent, name));
      }
      expect(() => store.read()).toThrow(denied);
      expect(() => store.commit(first, renewal, vi.fn())).toThrow(denied);
      expect(() => open().read()).toThrow(denied);
    });

    it('requires the original digest, one common parent and six different slot identities', async () => {
      const { root, marker, digest } = await fixture();
      const bad = (digest.startsWith('a') ? 'b' : 'a') + digest.slice(1);
      const read = (binding: string) =>
        new DevShellOfflineIntegrationsStore(root, binding).read();
      expect(() => read(bad)).toThrow(denied);
      const original = JSON.parse(await readFile(marker, 'utf8'));
      const domains = [
        'offlineAgents',
        'offlineEnvironment',
        'offlineIntegrations',
      ];
      const slots = domains.flatMap((domain) =>
        ['a', 'b'].map((slot) => [domain, slot]),
      );
      const reject = async (data: object) => {
        const raw = JSON.stringify(data);
        await writeFile(marker, raw);
        const forged = createHash('sha256').update(raw).digest('hex');
        expect(() => read(forged)).toThrow(denied);
      };
      for (const name of domains) {
        await reject({ ...original, [name]: undefined });
        await reject({
          ...original,
          [name]: { ...original[name], profile: [1, 2] },
        });
      }
      for (const [i, [domain, slot]] of slots.entries()) {
        for (const [other, key] of slots.slice(i + 1)) {
          await reject({
            ...original,
            [domain]: { ...original[domain], [slot]: original[other][key] },
          });
        }
      }
    });

    it('rejects corruption, noncanonical bytes, gaps and impossible transitions even with recomputed checksums', async () => {
      const { open, digest, a, b } = await fixture();
      await writeFile(a, record(digest, first));
      const valid = record(digest, renewal);
      for (const bytes of [
        '!{',
        valid + ' ',
        valid.replace('"version":1', '"version":1,"version":1'),
        valid.replace('"status":4', '"status":0'),
        record(digest, { status: 4, revision: 2 }),
        record(digest, { ...renewal, pending: false }),
        record(digest, { ...renewal, site: 'invalid-canary' }),
        ...[0, 1, 3, 4, 1_000_002].map((revision) =>
          record(digest, { ...renewal, revision }),
        ),
        ...[1, 2, 3, 5, -1, 3.5, '4', null].map((status) =>
          record(digest, { ...renewal, status }),
        ),
      ]) {
        await writeFile(b, bytes);
        expect(() => open().read()).toThrow(denied);
      }
      await writeFile(b, '?'.repeat(1024));
      expect(open().read()).toStrictEqual(first);
      for (const [odd, even] of [
        ['', '?'],
        ['?', '?'],
        ['', valid],
        [record(digest, logout), ''],
        [record(digest, { revision: 1, status: 0 }), ''],
        [record(digest, { revision: 1, status: 1 }), valid],
        [
          record(digest, { revision: 1, status: 2 }),
          record(digest, { revision: 2, status: 2 }),
        ],
      ]) {
        await writeFile(a, odd);
        await writeFile(b, even);
        expect(() => open().read()).toThrow(denied);
      }
    });

    it('rejects rollback and substitution of acknowledged state without overwriting its predecessor', async () => {
      const { store, digest, a, b } = await fixture();
      store.commit(empty, first, vi.fn());
      store.commit(first, renewal, vi.fn());
      const returned = store.read();
      returned.status = 0;
      for (const replacement of ['', '?', record(digest, returned)]) {
        await writeFile(b, replacement);
        expect(() => store.read()).toThrow(denied);
        expect(() => store.commit(renewal, logout, vi.fn())).toThrow(denied);
        expect(await readFile(a, 'utf8')).toBe(record(digest, first));
      }
    });

    it('publishes the maximum 198-byte record and cannot wrap or exceed its revision', async () => {
      const { open, digest, a, b } = await fixture();
      const prior = { revision: 999999, status: 4 };
      const last = { revision: 1000000, status: 4 };
      await writeFile(a, record(digest, prior));
      await writeFile(b, record(digest, { revision: 999998, status: 4 }));
      const store = open();
      store.commit(store.read(), last, vi.fn());
      const bytes = await readFile(b);
      expect(bytes.byteLength).toBe(198);
      expect(bytes.toString()).toBe(record(digest, last));
      for (const revision of [0, 1, 1000001])
        expect(() =>
          store.commit(last, { revision, status: 0 }, vi.fn()),
        ).toThrow(denied);
      expect(open().read()).toStrictEqual(last);
    });
  },
);
