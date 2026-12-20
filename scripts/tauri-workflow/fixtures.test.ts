import { existsSync } from 'node:fs';
import {
  appendFile,
  readFile,
  rename,
  mkdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join, sep } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { createElectronFixture, electronEnv } from './fixtures.mjs';

describe('disposable Electron reference fixture', () => {
  it('denies inherited credentials and tooling before setup', () => {
    const root = '/tmp/workflow-unit';
    try {
      for (const key of [
        'HOME',
        'PATH',
        'TMPDIR',
        'NODE_OPTIONS',
        'DYLD_INSERT_LIBRARIES',
        'ELECTRON_RENDERER_URL',
        'GH_TOKEN',
        'ANTHROPIC_API_KEY',
        'OPENAI_API_KEY',
        'SSH_AUTH_SOCK',
        'SSH_ASKPASS',
        'GIT_SSH_COMMAND',
        'GIT_DIR',
        'GIT_INDEX_FILE',
        'GIT_CONFIG_GLOBAL',
        'HTTP_PROXY',
        'ENV',
        'BASH_ENV',
        'CLAUDE_CONFIG_DIR',
        'AWS_PROFILE',
        'HARNESS_TAURI_DEV_SHELL_ROOT',
      ]) {
        vi.stubEnv(key, '/private/poison-value');
      }
      const env = electronEnv(root);
      expect(JSON.stringify(env)).not.toContain('poison-value');
      expect(env).toMatchObject({
        AGENTAPP_E2E: '1',
        HARNESS_TELEMETRY_DISABLED: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_NOSYSTEM: '1',
      });
      for (const path of [env.HOME, env.TMPDIR, env.AGENTAPP_USER_DATA])
        expect(path.startsWith(root + '/')).toBe(true);
      expect(env.PATH.split(':')[0].startsWith(root + '/')).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.runIf(process.platform === 'darwin')(
    'seals matched seeds, catches an extra edit and refuses a replacement root',
    async () => {
      const first = await createElectronFixture('clean');
      try {
        const second = await createElectronFixture('changed');
        try {
          for (const f of [first, second]) {
            expect(f.worktree.startsWith(f.root + sep)).toBe(true);
            expect(f.profile.startsWith(f.root + sep)).toBe(true);
            expect((await stat(f.root)).mode & 0o077).toBe(0);
            await f.verify();
          }
          expect(first.root).not.toBe(second.root);
          const clean = join(first.worktree, 'README.md');
          const changed = join(second.worktree, 'README.md');
          const original = await readFile(changed);
          expect(original.equals(await readFile(clean))).toBe(false);
          await appendFile(changed, 'an extra edit in an already dirty file');
          try {
            await expect(second.verify()).rejects.toThrow();
          } finally {
            await writeFile(changed, original);
          }
          await second.verify();
          const extra = join(first.worktree, 'foreign.txt');
          await writeFile(extra, 'isolated', { flag: 'wx' });
          try {
            await expect(first.verify()).rejects.toThrow();
          } finally {
            await rm(extra);
          }
          const saved = first.root + '-saved';
          await rename(first.root, saved);
          try {
            await mkdir(first.root, { mode: 0o700 });
            const sentinel = join(first.root, 'not-ours');
            await writeFile(sentinel, 'private');
            await expect(first.dispose()).rejects.toThrow();
            expect(await readFile(sentinel, 'utf8')).toBe('private');
          } finally {
            await rm(first.root, { recursive: true, force: true });
            await rename(saved, first.root);
          }
        } finally {
          await second.dispose();
        }
        expect(existsSync(second.root)).toBe(false);
      } finally {
        await first.dispose();
      }
      expect(existsSync(first.root)).toBe(false);
    },
    20000,
  );
});
