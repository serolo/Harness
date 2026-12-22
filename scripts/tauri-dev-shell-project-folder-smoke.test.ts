import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { readFile, writeFile } from 'node:fs/promises';
import { DevShellWorkspaceReview } from '../src/main/tauri/devShellWorkspaceReview';
import { combinedDiffReadme } from '../src/test/tauriCombinedDiff';
import { workspaceGitEnvironment } from './tauri-dev-shell-workspace-review.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  writeFileSync,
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

// Exercise the exact scratch edits to the launcher and coordinator without
// staging Node, building a native app or importing the private sidecar.
async function scratchReview(dir: string) {
  const scripts = join(dir, 'scripts');
  mkdirSync(join(scripts, 'tauri-workflow'), { recursive: true, mode: 0o700 });
  for (const name of [
    'tauri-dev-shell-workspace-review.mjs',
    'tauri-dev-shell-combined-diff.mjs',
    'tauri-workflow/fixtures.mjs',
    'tauri-workflow/tauri.mjs',
  ]) {
    copyFileSync(join('scripts', name), join(scripts, name));
  }
  const source = readFileSync(
    'scripts/tauri-dev-shell-project-folder-smoke.mjs',
    'utf8',
  );
  const checks = source.slice(
    source.indexOf('const check ='),
    source.indexOf('// Called in the private coordinator'),
  );
  const body = source.slice(
    source.indexOf('async function instrument(dir)'),
    source.indexOf("  await edit(join(files, 'resources/dev-shell/main.js')"),
  );
  await runInNewContext(checks + body + '}\ninstrument(dir)', {
    dir,
    join,
    readFile,
    writeFile,
  });
  const coordinator = readFileSync(
    join(scripts, 'tauri-workflow/tauri.mjs'),
    'utf8',
  );
  const prepare = coordinator.slice(
    coordinator.indexOf('async function prepare(sessionRoot'),
    coordinator.indexOf(
      '  const grant = await prepareWorkspaceReview(sessionRoot);',
    ),
  );
  expect(prepare.match(/dirtyPrimary\(/g)).toHaveLength(1);
  expect(prepare).toContain(
    "if (phase==='dirty') await (await import('../tauri-dev-shell-workspace-review.mjs')).dirtyPrimary(sessionRoot);",
  );
  const entry = join(scripts, 'capture.mjs');
  writeFileSync(
    entry,
    `
    import { copyFileSync,renameSync } from 'node:fs';
    import { join } from 'node:path';
    import { prepareWorkspaceReview,dirtyPrimary } from './tauri-dev-shell-workspace-review.mjs';
    const [, , root, phase] = process.argv;
    if(phase==='dirty')await dirtyPrimary(root);
    if(phase==='stale')await dirtyPrimary(root,'stale');
    if(phase==='replacement'){
      await dirtyPrimary(root);
      const path=join(root,'repository','README.md');
      const copy=join(root,'replacement');
      copyFileSync(path,copy);
      renameSync(copy,path);
    }
    try {
      process.stdout.write(await prepareWorkspaceReview(root));
    } catch (error) {
      if(error.message!=='workspace-review-unavailable') throw error;
      process.exitCode=2;
    }
  `,
  );
  return entry;
}

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'project-folder prelaunch marker',
  () => {
    let temp: string;
    beforeEach(() => {
      temp = mkdtempSync(join(tmpdir(), 'folder-capture-'));
    });
    afterEach(() => removeTestDirectory(temp));
    async function capture(phase: string, changed = false) {
      const dir = realpathSync(temp);
      const entry = await scratchReview(dir);
      const root = join(dir, 'session');
      const control = join(root, 'control');
      const repo = join(root, 'repository');
      const tree = join(root, 'managed-worktrees', 'development');
      const marker = join(control, 'workspace-review.json');
      const profile = join(root, 'runtime-profile');
      for (const path of [
        root,
        control,
        repo,
        profile,
        join(root, 'managed-worktrees'),
      ])
        mkdirSync(path, { mode: 0o700 });
      for (const name of ['agents', 'environment', 'integrations'])
        for (const slot of ['a', 'b'])
          writeFileSync(join(profile, '.tauri-' + name + '-' + slot), '', {
            mode: 0o600,
          });
      const git = (...args: string[]) =>
        execFileSync('/usr/bin/git', args, {
          env: workspaceGitEnvironment(control),
          cwd: repo,
          stdio: 'pipe',
        });
      git('init', '-b', 'main');
      git('config', 'user.email', 'tauri-dev-shell@example.invalid');
      git('config', 'user.name', 'Harness Tauri Development');
      writeFileSync(join(repo, 'README.md'), combinedDiffReadme, {
        mode: 0o600,
      });
      git('add', 'README.md');
      git('commit', '-m', 'Seed disposable Tauri workspace');
      git('worktree', 'add', '-b', 'feature/tauri-dev-shell', tree);
      if (changed)
        writeFileSync(
          join(tree, 'README.md'),
          combinedDiffReadme + '\nTracked comparison edit.\n',
        );
      const result = spawnSync(process.execPath, [entry, root, phase], {
        env: { ELECTRON_RUN_AS_NODE: '1', HOME: dir, TMPDIR: tmpdir() },
        encoding: 'utf8',
        timeout: 10000,
        maxBuffer: 4096,
      });
      expect(result.error).toBeUndefined();
      return { repo, tree, marker, root, result };
    }
    const workspaceId = 'dev-workspace';
    const request = {
      feed: 1,
      ticket: 1,
      arg: { workspaceId, scope: { kind: 'uncommitted' }, targetRef: 'main' },
    };
    it.each([
      ['dirty', false],
      ['lifecycle', false],
      ['lifecycle', true],
    ] as const)(
      'binds the correct read authority for %s, changed Development = %s',
      async (phase, changed) => {
        const { repo, tree, marker, root, result } = await capture(
          phase,
          changed,
        );
        expect(result.status).toBe(0);
        const bytes = readFileSync(marker);
        const digest = createHash('sha256').update(bytes).digest('hex');
        expect(result.stdout).toBe(digest);
        const data = JSON.parse(bytes.toString());
        const review = new DevShellWorkspaceReview(root, digest, {
          withReviewWorkspace: async (id, use) => {
            expect(id).toBe(workspaceId);
            return use(tree, async () => {});
          },
        });
        expect(review.revoked).toBe(false);
        const list = () => review.request('diff:query', request);
        if (phase === 'dirty') {
          expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe(
            combinedDiffReadme + '\nTracked primary edit.\n',
          );
          expect(data).not.toHaveProperty('combined');
          expect(data).toMatchObject({
            status: '## feature/tauri-dev-shell\n',
            patch: '',
            names: '',
            stats: '',
            index: combinedDiffReadme,
          });
          await expect(list()).rejects.toThrow();
          await expect(
            review.request('diff:fileQuery', {
              ...request,
              ticket: 2,
              list: 1,
              arg: { ...request.arg, path: 'README.md' },
            }),
          ).rejects.toThrow();
          await expect(
            review.request('workspace:listDirectory', {
              feed: 1,
              ticket: 1,
              arg: { workspaceId, path: '' },
            }),
          ).resolves.toMatchObject([{ path: 'README.md' }]);
        } else {
          expect(data.combined).toMatchObject({
            kind: 'ordinary',
            recipe: changed ? 'changed' : 'clean',
          });
          await expect(list()).resolves.toStrictEqual(
            data.combined.expected.list,
          );
        }
        expect(readFileSync(marker)).toEqual(bytes);
      },
      15000,
    );
    it.each([
      ['dirty', true],
      ['stale', false],
      ['replacement', false],
    ] as const)(
      'refuses %s outside its exact seed before creating a marker',
      async (phase, changed) => {
        const { marker, result } = await capture(phase, changed);
        expect(result.status).toBe(2);
        expect(result.stdout).toBe('');
        expect(result.stderr).toBe('');
        expect(existsSync(marker)).toBe(false);
      },
      15000,
    );
  },
);
