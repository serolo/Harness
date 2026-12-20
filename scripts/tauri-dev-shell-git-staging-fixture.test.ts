import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  lstat,
  writeFile,
  appendFile,
  readdir,
  rename,
  symlink,
  link,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { removeTestDirectory } from '../src/main/test-utils';
import { seedDiffFixture } from './tauri-dev-shell-diff-fixture.mjs';
import {
  assertStagingCleanup,
  sealGitStagingFixture,
} from './tauri-dev-shell-git-staging-fixture.mjs';

describe.runIf(process.platform === 'darwin')(
  'independent Git staging seal',
  () => {
    let temporary: string;
    let paths: {
      repositoryRoot: string;
      worktreeRoot: string;
      runtimeProfileRoot: string;
      controlRoot: string;
    };
    beforeEach(async () => {
      temporary = await mkdtemp(join(tmpdir(), 'tauri-seed-staging-'));
      const root = await realpath(temporary);
      paths = {
        repositoryRoot: join(root, 'repository'),
        worktreeRoot: join(root, 'managed-worktrees', 'development'),
        runtimeProfileRoot: join(root, 'runtime-profile'),
        controlRoot: join(root, 'control'),
      };
      for (const path of [
        paths.repositoryRoot,
        paths.runtimeProfileRoot,
        paths.controlRoot,
        join(root, 'managed-worktrees'),
      ])
        await mkdir(path, { mode: 0o700 });
      await writeFile(join(paths.runtimeProfileRoot, 'app.db'), 'fixture', {
        mode: 0o600,
      });
      await seedDiffFixture(
        paths.repositoryRoot,
        paths.worktreeRoot,
        'feature/tauri-dev-shell',
      );
    }, 15000);
    afterEach(() => removeTestDirectory(temporary));
    const linkedIndex = () =>
      join(paths.repositoryRoot, '.git', 'worktrees', 'development', 'index');
    const marker = () => join(paths.controlRoot, '.fixture-git-staging');
    const slots = () => join(paths.controlRoot, 'git-staging');
    it.each(['a.lock', 'b.lock'])(
      'verifies cleanup ownership and preserves a foreign %s',
      async (name) => {
        const root = dirname(paths.controlRoot);
        const identity = await lstat(root, { bigint: true });
        await assertStagingCleanup(root, identity);
        const seal = await sealGitStagingFixture(paths);
        await assertStagingCleanup(root, identity, seal);
        const lock = join(slots(), name);
        await writeFile(lock, 'foreign', { mode: 0o600, flag: 'wx' });
        await expect(
          assertStagingCleanup(root, identity, seal),
        ).rejects.toThrow();
        expect(await readFile(lock, 'utf8')).toBe('foreign');
      },
    );
    it.each(['before', 'after'])(
      'refuses a substituted root %s sealing, without removing its contents',
      async (when) => {
        const root = dirname(paths.controlRoot);
        const identity = await lstat(root, { bigint: true });
        const seal =
          when === 'after' ? await sealGitStagingFixture(paths) : undefined;
        const original = root + '-saved';
        await rename(root, original);
        try {
          await mkdir(root, { mode: 0o700 });
          const sentinel = join(root, 'foreign');
          await writeFile(sentinel, 'keep', { mode: 0o600 });
          await expect(
            assertStagingCleanup(root, identity, seal),
          ).rejects.toThrow();
          expect(await readFile(sentinel, 'utf8')).toBe('keep');
        } finally {
          removeTestDirectory(temporary);
          await rename(original, root);
        }
        await assertStagingCleanup(root, identity, seal);
      },
    );
    it('seeds all working blobs without changing the linked index and authenticates a private copy', async () => {
      const linked = await readFile(linkedIndex());
      const injected = join(paths.controlRoot, 'outside');
      vi.stubEnv('GIT_INDEX_FILE', injected);
      vi.stubEnv('GIT_OBJECT_DIRECTORY', injected);
      const seal = await sealGitStagingFixture(paths).finally(() =>
        vi.unstubAllEnvs(),
      );
      const active = join(slots(), 'a');
      expect(await readdir(slots())).toEqual(['a']);
      expect((await lstat(slots())).mode & 0o777).toBe(0o700);
      expect((await lstat(marker())).mode & 0o777).toBe(0o600);
      const stat = await lstat(active, { bigint: true });
      expect(stat.mode & 0o777n).toBe(0o600n);
      expect(stat.nlink).toBe(1n);
      expect(stat.uid).toEqual(BigInt(process.getuid!()));
      expect(await readFile(linkedIndex())).toEqual(linked);
      expect(await readFile(active)).toEqual(linked);
      expect(seal.digest).toMatch(/^[0-9a-f]{64}$/u);
      const pin = {
        slot: 'a',
        revision: 0,
        sha256: createHash('sha256').update(linked).digest('hex'),
        dev: String(stat.dev),
        ino: String(stat.ino),
        ctimeNs: String(stat.ctimeNs),
        size: linked.length,
      };
      expect(seal.initial).toStrictEqual(pin);
      expect(await readFile(marker(), 'utf8')).toBe(
        'fixture-git-staging-v1\n' +
          seal.digest +
          '\n' +
          JSON.stringify(pin) +
          '\n',
      );
      for (const file of [
        'notes.txt',
        'empty.txt',
        'partial.txt',
        'story.txt',
        'sections.txt',
        'pause.txt',
        '東京.txt',
        'binary.dat',
        'large.txt',
        'committed file.txt',
      ]) {
        const bytes = await readFile(join(paths.worktreeRoot, file));
        const id = createHash('sha1')
          .update('blob ' + bytes.length + '\0')
          .update(bytes)
          .digest('hex');
        const object = execFileSync('/usr/bin/git', ['cat-file', 'blob', id], {
          cwd: paths.worktreeRoot,
          env: {
            PATH: '/usr/bin:/bin',
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_ALLOW_PROTOCOL: '',
            GIT_OPTIONAL_LOCKS: '0',
          },
        });
        expect(object.equals(bytes)).toBe(true);
      }
      await expect(sealGitStagingFixture(paths)).rejects.toThrow();
      expect(await seal.unchanged()).toBe(true);
      await expect(lstat(injected)).rejects.toMatchObject({ code: 'ENOENT' });
    });
    it.each(['linked index', 'marker', 'worktree', 'database', 'config'])(
      'detects byte-restored changes to the %s',
      async (kind) => {
        const seal = await sealGitStagingFixture(paths);
        const file = {
          'linked index': linkedIndex(),
          marker: marker(),
          worktree: join(paths.worktreeRoot, 'partial.txt'),
          database: join(paths.runtimeProfileRoot, 'app.db'),
          config: join(paths.repositoryRoot, '.git', 'config'),
        }[kind]!;
        const bytes = await readFile(file);
        expect(await seal.unchanged()).toBe(true);
        await appendFile(file, 'x');
        await writeFile(file, bytes);
        expect(await readFile(file)).toEqual(bytes);
        expect(await seal.unchanged()).toBe(false);
      },
    );
    it('refuses foreign grants before modifying the original Git store', async () => {
      const foreign = join(paths.controlRoot, '.fixture-git-workbench');
      await writeFile(foreign, 'foreign');
      const objects = join(paths.repositoryRoot, '.git', 'objects');
      const original = await readdir(objects, { recursive: true });
      await expect(sealGitStagingFixture(paths)).rejects.toThrow();
      expect(await readdir(objects, { recursive: true })).toEqual(original);
      expect(await readFile(foreign, 'utf8')).toBe('foreign');
    });
    it('rejects an aliased working file before pre-storing its contents', async () => {
      const file = join(paths.worktreeRoot, 'notes.txt');
      const outside = join(paths.controlRoot, 'outside');
      await rename(file, outside);
      await symlink(outside, file);
      await expect(sealGitStagingFixture(paths)).rejects.toThrow();
      await expect(lstat(marker())).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await readFile(outside, 'utf8')).toBe('Untracked note\n');
    });
    it('accepts only bounded compact JSON read without links from fixed proof names', async () => {
      const seal = await sealGitStagingFixture(paths);
      const name = 'smoke-result.json';
      const file = join(paths.controlRoot, name);
      const ledger = join(paths.controlRoot, 'pid-ledger.json');
      await writeFile(file, '{"ok":true}');
      expect(seal.readProof(name)).toEqual({ ok: true });
      expect(() => seal.readProof('../control/' + name)).toThrow();
      await symlink(file, ledger);
      expect(() => seal.readProof('pid-ledger.json')).toThrow();
      for (const bad of [
        '{"ok":false,"ok":true}',
        JSON.stringify('x'.repeat(16384)),
      ]) {
        await writeFile(file, bad);
        expect(() => seal.readProof(name)).toThrow();
      }
      await writeFile(file, '{"ok":true}');
      await link(file, join(paths.controlRoot, 'alias'));
      expect(() => seal.readProof(name)).toThrow();
    });
  },
);
