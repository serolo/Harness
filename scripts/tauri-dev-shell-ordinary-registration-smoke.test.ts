import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDbAtPath } from '../src/main/db/openAtPath';
import { insertDevelopment } from '../src/main/tauri/devShellOrdinaryChatSeed';
import { removeTestDirectory } from '../src/main/test-utils';

const probe = resolve(
  'scripts/tauri-dev-shell-ordinary-registration-probe.cjs',
);
const sqlite = resolve('node_modules/better-sqlite3');

describe.skipIf(process.platform === 'win32')(
  'read-only registration crash evidence',
  () => {
    let temp: string, root: string, barrier: string, exit: string;
    beforeEach(() => {
      temp = mkdtempSync(join(tmpdir(), 'registration-proof-'));
      root = realpathSync(temp);
      for (const stage of ['barrier', 'exit'])
        mkdirSync(join(root, 'control', stage), {
          recursive: true,
          mode: 0o700,
        });
      barrier = join(root, 'control/barrier/app.db');
      exit = join(root, 'control/exit/app.db');
    });
    afterEach(() => removeTestDirectory(temp));

    async function seed(states: readonly boolean[]) {
      const db = openDbAtPath(barrier);
      try {
        await insertDevelopment(
          db,
          join(root, 'repository'),
          join(root, 'managed-worktrees', 'development'),
          'idle',
        );
        for (const [i, archived] of states.entries()) {
          await db
            .insertInto('projects')
            .values({
              id: '01923456-aaaa-7abc-8bcd-0123456789a' + i,
              directory_name:
                'onboarding-repository-01923456-aaaa-4abc-8bcd-0123456789a' + i,
              name: 'Onboarding Repository',
              origin_url: '',
              default_branch: 'main',
              created_at: 300 + i * 100,
              archived_at: archived ? 350 + i * 100 : null,
              repo_path: join(root, 'control', 'onboarding-repository'),
            })
            .execute();
        }
      } finally {
        await db.destroy();
      }
      copyFileSync(barrier, exit);
    }
    function verify(phase: string, when: 'barrier' | 'exit', expected: number) {
      const file = when === 'barrier' ? barrier : exit;
      const before = readFileSync(file);
      const child = spawnSync(
        process.execPath,
        [probe, sqlite, file, phase, when],
        {
          env: { ELECTRON_RUN_AS_NODE: '1', HOME: root, TMPDIR: tmpdir() },
          encoding: 'utf8',
          timeout: 4000,
          maxBuffer: 4096,
        },
      );
      expect(child.error).toBeUndefined();
      expect(child.stdout).toBe('');
      expect(child.stderr).toBe('');
      expect(child.status).toBe(expected);
      expect(readFileSync(file).equals(before)).toBe(true);
    }
    it.each([
      ['add-before', [], 'add-after'],
      ['add-after', [false], 'add-before'],
      ['remove-before', [false], 'remove-after'],
      ['remove-after', [true], 'remove-before'],
      ['readd-before', [true], 'readd-after'],
      ['readd-after', [true, false], 'readd-before'],
    ] as const)(
      'requires the exact committed %s state at writer death and after restart',
      async (phase, states, opposite) => {
        await seed(states);
        for (const when of ['barrier', 'exit'] as const) {
          verify(phase, when, 0);
          verify(opposite, when, 1);
        }
      },
    );
    it('rejects an otherwise valid identity substituted after the barrier', async () => {
      await seed([false]);
      const db = openDbAtPath(exit);
      try {
        await db
          .updateTable('projects')
          .set({ id: '01923456-aaaa-7abc-8bcd-0123456789af' })
          .where('id', '!=', 'dev-project')
          .execute();
      } finally {
        await db.destroy();
      }
      verify('add-after', 'exit', 1);
    });
    it('refuses a duplicate active row', async () => {
      await seed([false, false]);
      verify('readd-after', 'exit', 1);
    });
    it('refuses an unknown phase and linked copy', async () => {
      await seed([true, false]);
      verify('private-canary', 'barrier', 1);
      linkSync(exit, join(root, 'unexpected-link'));
      verify('readd-after', 'exit', 1);
    });
  },
);
