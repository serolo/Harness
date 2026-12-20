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
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { removeTestDirectory } from '../src/main/test-utils';
import { seedDiffFixture } from './tauri-dev-shell-diff-fixture.mjs';
import { sealGitWorkbenchFixture } from './tauri-dev-shell-git-workbench-fixture.mjs';

describe.runIf(process.platform === 'darwin')(
  'independent Git workbench seal',
  () => {
    let temporary: string;
    let paths: {
      repositoryRoot: string;
      worktreeRoot: string;
      runtimeProfileRoot: string;
      controlRoot: string;
    };
    beforeEach(async () => {
      temporary = await mkdtemp(join(tmpdir(), 'tauri-seed-workbench-'));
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
    it('creates a private, exclusive marker and detects a restored linked index', async () => {
      const seal = await sealGitWorkbenchFixture(paths);
      const marker = join(paths.controlRoot, '.fixture-git-workbench');
      expect(await readdir(paths.controlRoot)).toEqual([
        '.fixture-git-workbench',
      ]);
      expect((await lstat(marker)).mode & 0o777).toBe(0o600);
      expect(seal.digest).toMatch(/^[0-9a-f]{64}$/u);
      expect(await readFile(marker, 'utf8')).toBe(
        'fixture-git-workbench-v1\n' + seal.digest + '\n',
      );
      await expect(sealGitWorkbenchFixture(paths)).rejects.toThrow();
      expect(await seal.unchanged()).toBe(true);
      const index = join(
        paths.repositoryRoot,
        '.git',
        'worktrees',
        'development',
        'index',
      );
      const bytes = await readFile(index);
      await appendFile(index, 'x');
      await writeFile(index, bytes);
      expect(await seal.unchanged()).toBe(false);
    });
    it('invalidates the original seal after marker edits even when its contents are restored', async () => {
      const seal = await sealGitWorkbenchFixture(paths);
      const marker = join(paths.controlRoot, '.fixture-git-workbench');
      const original = await readFile(marker);
      expect(await seal.unchanged()).toBe(true);
      await appendFile(marker, 'changed');
      await writeFile(marker, original);
      expect(await readFile(marker)).toEqual(original);
      expect(await seal.unchanged()).toBe(false);
    });
    it('refuses oversized, duplicate-key and redirected proof files after child exit', async () => {
      const seal = await sealGitWorkbenchFixture(paths);
      const name = 'smoke-result.json';
      const file = join(paths.controlRoot, name);
      await writeFile(file, '{"ok":true}');
      expect(seal.readProof(name)).toEqual({ ok: true });
      await symlink(file, join(paths.controlRoot, 'pid-ledger.json'));
      expect(() => seal.readProof('pid-ledger.json')).toThrow(
        'Invalid workbench proof',
      );
      for (const bad of [
        '{"ok":false,"ok":true}',
        JSON.stringify('x'.repeat(16384)),
      ]) {
        await writeFile(file, bad);
        expect(() => seal.readProof(name)).toThrow('Invalid workbench proof');
      }
    });
    it('detects a changed profile, a redirected working file and unexpected Git configuration', async () => {
      const seal = await sealGitWorkbenchFixture(paths);
      await appendFile(join(paths.runtimeProfileRoot, 'app.db'), 'changed');
      expect(await seal.unchanged()).toBe(false);
      const file = join(paths.worktreeRoot, 'partial.txt');
      const outside = join(paths.controlRoot, 'detached');
      await rename(file, outside);
      await symlink(outside, file);
      await expect(seal.unchanged()).rejects.toThrow();
      await rename(outside, file);
      await appendFile(
        join(paths.repositoryRoot, '.git', 'config'),
        '[filter "unexpected"]\n\tclean = false\n',
      );
      await expect(seal.unchanged()).rejects.toThrow();
    });
  },
);
