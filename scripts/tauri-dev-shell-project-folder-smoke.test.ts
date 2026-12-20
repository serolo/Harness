import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openDbAtPath, type AppDatabase } from '../src/main/db/openAtPath';
import { WorkspacesRepo } from '../src/main/db/repos/workspaces';
import { insertDevelopment } from '../src/main/tauri/devShellOrdinaryChatSeed';
import { removeTestDirectory } from '../src/main/test-utils';

const sqlite = resolve('node_modules/better-sqlite3');
const probe = resolve('scripts/tauri-dev-shell-project-folder-probe.cjs');
type State = 'idle' | 'archived' | 'absent';

describe.skipIf(process.platform === 'win32')(
  'independent project-folder SQLite evidence',
  () => {
    let temp: string, root: string, barrier: string, exit: string;
    beforeEach(() => {
      temp = mkdtempSync(join(tmpdir(), 'project-folder-proof-'));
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

    async function project(
      db: AppDatabase,
      state: State,
      name = 'Project sample',
    ) {
      if (state === 'absent') return;
      const workspaces = new WorkspacesRepo(db);
      const row = await workspaces.create({
        projectId: 'dev-project',
        name,
        location: 'project',
        branch: 'main',
        baseBranch: 'main',
        harness: 'codex',
        sourceKind: 'branch',
        worktreePath: join(root, 'repository'),
        status: 'idle',
        port: 3000,
      });
      if (state === 'archived')
        await workspaces.update(row.id, {
          archivedAt: row.createdAt + 1,
          status: 'archived',
        });
    }
    async function seed(db: AppDatabase) {
      await insertDevelopment(
        db,
        join(root, 'repository'),
        join(root, 'managed-worktrees/development'),
        'idle',
      );
    }
    async function fixture(
      state: State,
      tamper?: (db: AppDatabase) => Promise<unknown>,
    ) {
      const db = openDbAtPath(barrier);
      try {
        await seed(db);
        await project(db, state);
        await tamper?.(db);
      } finally {
        await db.destroy();
      }
      copyFileSync(barrier, exit);
    }
    function inspect(phase: string, when: 'barrier' | 'exit', status: 0 | 1) {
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
      expect(child.status).toBe(status);
      expect(readFileSync(file).equals(before)).toBe(true);
    }
    it.each([
      ['create-before', 'absent', 'create-after'],
      ['create-after', 'idle', 'create-before'],
      ['archive-before', 'idle', 'archive-after'],
      ['archive-after', 'archived', 'archive-before'],
      ['restore-before', 'archived', 'restore-after'],
      ['restore-after', 'idle', 'restore-before'],
    ] as const)(
      'requires the committed %s state at the barrier and exit',
      async (phase, state, opposite) => {
        await fixture(state);
        for (const when of ['barrier', 'exit'] as const) {
          inspect(phase, when, 0);
          inspect(opposite, when, 1);
        }
      },
    );
    it('permits a completed lifecycle only at exit and rejects unknown phases', async () => {
      await fixture('idle');
      inspect('lifecycle', 'exit', 0);
      inspect('lifecycle', 'barrier', 1);
      inspect('create-later', 'exit', 1);
    });
    it.each(['idle', 'absent'] as const)(
      'requires the exact %s state after faults and races',
      async (state) => {
        await fixture(state);
        for (const phase of [
          'duplicate',
          'missing',
          'dirty',
          'stale',
          'detached',
          'registration',
          'race',
          'restore-race',
        ])
          inspect(phase, 'exit', state === 'idle' ? 0 : 1);
        for (const phase of ['busy', 'hidden', 'reload', 'cancel'])
          inspect(phase, 'exit', state === 'absent' ? 0 : 1);
      },
    );
    it('reads committed WAL changes that are absent from the main file', async () => {
      const source = join(root, 'app.db');
      const db = openDbAtPath(source);
      try {
        await seed(db);
        await sql`pragma wal_checkpoint(TRUNCATE)`.execute(db);
        await project(db, 'idle');
        copyFileSync(source, barrier);
        copyFileSync(source + '-wal', barrier + '-wal');
        copyFileSync(source, exit);
        inspect('create-after', 'barrier', 0);
        inspect('lifecycle', 'exit', 1);
      } finally {
        await db.destroy();
      }
    });
    it('rejects a replacement workspace even if it would pass in isolation', async () => {
      await fixture('idle');
      const db = openDbAtPath(exit);
      try {
        await db
          .deleteFrom('workspaces')
          .where('location', '=', 'project')
          .execute();
        await project(db, 'idle');
      } finally {
        await db.destroy();
      }
      inspect('lifecycle', 'exit', 0);
      inspect('restore-after', 'exit', 1);
    });
    it.each(['path', 'duplicate', 'branch', 'location', 'source', 'timestamp'])(
      'rejects incorrect %s without leaking details',
      async (field) => {
        await fixture('idle', async (db) => {
          if (field === 'duplicate')
            return project(db, 'idle', 'Second checkout');
          const row = db
            .updateTable('workspaces')
            .where('location', '=', 'project');
          const canary = 'private-canary';
          if (field === 'path') {
            await db
              .updateTable('projects')
              .set({ repo_path: canary })
              .execute();
            return row.set({ worktree_path: canary }).execute();
          }
          if (field === 'branch') return row.set({ branch: canary }).execute();
          if (field === 'location')
            return row.set({ location: 'worktree' }).execute();
          if (field === 'source')
            return row.set({ source_ref: canary }).execute();
          return row.set({ archived_at: 123 }).execute();
        });
        inspect('lifecycle', 'exit', 1);
      },
    );
    it('rejects a linked database or WAL file', async () => {
      await fixture('idle');
      linkSync(barrier, join(root, 'other'));
      inspect('create-after', 'barrier', 1);
      symlinkSync(barrier, exit + '-wal');
      inspect('lifecycle', 'exit', 1);
    });
  },
);
