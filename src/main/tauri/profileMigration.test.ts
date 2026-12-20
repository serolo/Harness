import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import BetterSqlite3, { type Database } from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { openCurrentSchemaReadOnly, openDbAtPath } from '../db/openAtPath';
import { LATEST_SCHEMA_VERSION } from '../db/migrations';
import { migration0001Core } from '../db/migrations/0001_core';
import { removeTestDirectory } from '../test-utils';
import { openImportedProfileReadSession } from './importedProfileRead';
import {
  IMPORTED_PROFILE_DIRECTORY,
  IMPORTED_PROFILE_OWNER_MARKER,
  IMPORTED_PROFILE_POINTER,
  resolveImportedProfileRoot,
  resolveMacProfileMigrationLocations,
  runProfileMigration,
} from './profileMigration';

let testRoot: string | undefined;
let cleanupRoot: string | undefined;
let writer: Database | undefined;

afterEach(() => {
  writer?.close();
  writer = undefined;
  if (cleanupRoot !== undefined) removeTestDirectory(cleanupRoot);
  testRoot = undefined;
  cleanupRoot = undefined;
});

async function seedProfile(options?: {
  integration?: boolean;
  settings?: string;
  sourceVersion?: number;
}): Promise<{ source: string; destination: string }> {
  cleanupRoot = mkdtempSync(join(tmpdir(), 'harness-tauri-profile-migration-'));
  testRoot = realpathSync(cleanupRoot);
  const source = join(testRoot, 'electron-profile');
  const destination = join(testRoot, 'tauri-profile');
  mkdirSync(source, { mode: 0o700 });
  writeFileSync(
    join(source, 'settings.toml'),
    options?.settings ??
      '[mcp.secret_fixture]\ncommand = "safe"\n[mcp.secret_fixture.env]\nTOKEN = "settings-secret-sentinel"\n',
    { mode: 0o600 },
  );
  writeFileSync(
    join(source, 'root-directory.json'),
    `${JSON.stringify({ path: '/private/inert-root-sentinel' })}\n`,
    { mode: 0o600 },
  );
  mkdirSync(join(source, 'secrets'), { mode: 0o700 });
  writeFileSync(
    join(source, 'secrets', 'legacy-secret-sentinel.enc'),
    'ciphertext-secret-sentinel',
    { mode: 0o600 },
  );
  mkdirSync(join(source, 'logs'), { mode: 0o700 });
  writeFileSync(join(source, 'logs', 'private.log'), 'private-log-sentinel');

  const migrated = openDbAtPath(join(source, 'app.db'));
  await migrated.destroy();
  writer = new BetterSqlite3(join(source, 'app.db'));
  writer.pragma('journal_mode = WAL');
  writer.pragma('wal_autocheckpoint = 0');
  writer.pragma('wal_checkpoint(TRUNCATE)');
  writer
    .prepare(
      `INSERT INTO projects
       (id, name, origin_url, default_branch, repo_path, created_at, directory_name, archived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'dynamic-project-id',
      'private-project-name',
      'git@private.invalid:owner/repository.git',
      'main',
      '/private/repository-sentinel',
      1,
      'private-project-directory',
      null,
    );
  insertWorkspace('dynamic-workspace-id', 'private-workspace-name', 2);
  if (options?.integration === true) {
    writer
      .prepare(
        `INSERT INTO integrations
         (id, kind, account_label, token_ref, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        'private-integration-id',
        'github',
        'private-account-label',
        'legacy-secret-sentinel.enc',
        3,
      );
  }
  if (options?.sourceVersion !== undefined) {
    writer.pragma(`user_version = ${options.sourceVersion}`);
  }
  expect(existsSync(join(source, 'app.db-wal'))).toBe(true);
  return { source, destination };
}

async function seedWalWithoutShmProfile(): Promise<{
  source: string;
  destination: string;
}> {
  const seeded = await seedProfile({ integration: true });
  const source = join(testRoot!, 'electron-profile-wal-without-shm');
  const destination = join(testRoot!, 'tauri-profile-wal-without-shm');
  mkdirSync(source, { mode: 0o700 });
  for (const artifact of [
    'app.db',
    'app.db-wal',
    'settings.toml',
    'root-directory.json',
  ]) {
    copyFileSync(join(seeded.source, artifact), join(source, artifact));
  }
  writer!.close();
  writer = undefined;
  expect(existsSync(join(source, 'app.db-wal'))).toBe(true);
  expect(existsSync(join(source, 'app.db-shm'))).toBe(false);
  return { source, destination };
}

function insertWorkspace(id: string, name: string, createdAt: number): void {
  writer!
    .prepare(
      `INSERT INTO workspaces
       (id, project_id, name, branch, base_branch, worktree_path, status,
        source_kind, source_ref, harness, port, created_at, archived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      'dynamic-project-id',
      name,
      'private-branch-name',
      'main',
      `/private/worktree-${createdAt}`,
      'idle',
      null,
      null,
      'codex',
      null,
      createdAt,
      null,
    );
}

function activeProfile(destination: string): Promise<string> {
  return resolveImportedProfileRoot(destination);
}

async function waitForCondition(
  condition: () => boolean,
  label: string,
): Promise<void> {
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function candidateRoot(destination: string): string | undefined {
  if (!existsSync(destination)) return undefined;
  const name = readdirSync(destination).find((entry) =>
    entry.startsWith('.profile-v1.candidate-'),
  );
  return name === undefined ? undefined : join(destination, name);
}

describe('Tauri durable profile migration', () => {
  it
    .skipIf(process.platform !== 'darwin')
    .each([
      'lease',
      'after-backup',
      'after-config',
      'after-validation',
      'before-publish',
      'after-generation-publish',
      'after-pointer-commit',
    ] as const)('recovers after an abrupt process exit at %s', async (hook) => {
    const { source, destination } = await seedProfile();
    const processScratch = join(testRoot!, 'process-scratch');
    mkdirSync(processScratch, { mode: 0o700 });
    const script = join(testRoot!, 'interrupted-import.mts');
    const modulePath = fileURLToPath(
      new URL('./profileMigration.ts', import.meta.url),
    );
    writeFileSync(
      script,
      `
        import { runProfileMigration } from ${JSON.stringify(modulePath)};
        await runProfileMigration({
          mode: 'apply',
          sourceProfileRoot: ${JSON.stringify(source)},
          destinationParent: ${JSON.stringify(destination)},
          ${hook === 'lease' ? 'afterLeaseAcquired() { process.kill(process.pid, "SIGKILL"); }' : `faultAt: ${JSON.stringify(hook)}, beforeInjectedFault() { process.kill(process.pid, 'SIGKILL'); }`},
        });
      `,
      { mode: 0o600 },
    );
    const child = spawnSync(process.execPath, ['--import', 'tsx', script], {
      env: {
        ...process.env,
        TMPDIR: processScratch,
        TSX_TSCONFIG_PATH: join(process.cwd(), 'tsconfig.main.json'),
      },
      timeout: 5000,
    });
    expect(child.error).toBeUndefined();
    expect(child.stderr.toString('utf8')).toBe('');
    expect(child.signal).toBe('SIGKILL');
    expect(existsSync(join(destination, IMPORTED_PROFILE_OWNER_MARKER))).toBe(
      true,
    );
    const options = {
      sourceProfileRoot: source,
      destinationParent: destination,
    };
    await expect(
      runProfileMigration({ ...options, mode: 'apply' }),
    ).rejects.toMatchObject({ details: { category: 'migration-owned' } });
    await expect(
      runProfileMigration({ ...options, mode: 'recover' }),
    ).resolves.toMatchObject({ status: 'recovered' });
    expect(existsSync(join(destination, IMPORTED_PROFILE_OWNER_MARKER))).toBe(
      false,
    );
    await expect(
      runProfileMigration({ ...options, mode: 'apply' }),
    ).resolves.toMatchObject({
      status: hook === 'after-pointer-commit' ? 'unchanged' : 'applied',
    });
  });
  it.each(['\u0001invalid', 'x'.repeat(513)])(
    'refuses a stored project name the broker cannot render',
    async (name) => {
      const { source, destination } = await seedProfile();
      writer!.prepare('UPDATE projects SET name = ?').run(name);
      for (const mode of ['dry-run', 'apply'] as const) {
        await expect(
          runProfileMigration({
            mode,
            sourceProfileRoot: source,
            destinationParent: destination,
          }),
        ).rejects.toMatchObject({
          details: { category: 'profile-read-shape' },
        });
        expect(existsSync(destination)).toBe(false);
      }
    },
  );
  it('derives fixed macOS roots and rejects unsupported platforms', () => {
    expect(
      resolveMacProfileMigrationLocations('darwin', '/Users/fixture'),
    ).toEqual({
      sourceProfileRoot: '/Users/fixture/Library/Application Support/Harness',
      destinationParent:
        '/Users/fixture/Library/Application Support/Harness Tauri Migration Rehearsal',
    });
    expect(() =>
      resolveMacProfileMigrationLocations('linux', '/home/fixture'),
    ).toThrow(
      expect.objectContaining({
        details: { category: 'unsupported-platform' },
      }),
    );
  });

  it('keeps dry-run side-effect free and returns only content-free counts', async () => {
    const { source, destination } = await seedProfile({ integration: true });
    const databaseBefore = readFileSync(join(source, 'app.db'));
    const walBefore = readFileSync(join(source, 'app.db-wal'));
    const settingsBefore = readFileSync(join(source, 'settings.toml'));
    const secretBefore = readFileSync(
      join(source, 'secrets', 'legacy-secret-sentinel.enc'),
    );

    const result = await runProfileMigration({
      sourceProfileRoot: source,
      destinationParent: destination,
    });

    expect(result).toEqual({
      status: 'ready',
      schemaVersion: LATEST_SCHEMA_VERSION,
      sourceSchemaVersion: LATEST_SCHEMA_VERSION,
      projectCount: 1,
      workspaceCount: 1,
      integrationCount: 1,
      preservedSettings: true,
      preservedRootPreference: true,
      credentials: 'reauthentication_required',
    });
    expect(JSON.stringify(result)).not.toMatch(
      /private|sentinel|token|repository|workspace-name/u,
    );
    expect(existsSync(destination)).toBe(false);
    expect(readFileSync(join(source, 'app.db'))).toEqual(databaseBefore);
    expect(readFileSync(join(source, 'app.db-wal'))).toEqual(walBefore);
    expect(readFileSync(join(source, 'settings.toml'))).toEqual(settingsBefore);
    expect(
      readFileSync(join(source, 'secrets', 'legacy-secret-sentinel.enc')),
    ).toEqual(secretBefore);
  });

  it('reads committed WAL rows without an SHM file and never mutates the source', async () => {
    const { source, destination } = await seedWalWithoutShmProfile();
    const sourceFilesBefore = readdirSync(source).sort();
    const databaseBefore = readFileSync(join(source, 'app.db'));
    const walBefore = readFileSync(join(source, 'app.db-wal'));
    const observedSourceArtifacts: string[] = [];
    const sourceWatcher = watch(source, (_event, filename) => {
      if (filename !== null) observedSourceArtifacts.push(filename);
    });
    chmodSync(source, 0o500);
    try {
      await expect(
        runProfileMigration({
          sourceProfileRoot: source,
          destinationParent: destination,
        }),
      ).resolves.toMatchObject({
        status: 'ready',
        projectCount: 1,
        workspaceCount: 1,
        integrationCount: 1,
      });
      expect(existsSync(destination)).toBe(false);
      expect(existsSync(join(source, 'app.db-shm'))).toBe(false);
      expect(readdirSync(source).sort()).toEqual(sourceFilesBefore);

      await expect(
        runProfileMigration({
          mode: 'apply',
          sourceProfileRoot: source,
          destinationParent: destination,
          ownerId: 'wal-without-shm-owner',
        }),
      ).resolves.toMatchObject({
        status: 'applied',
        projectCount: 1,
        workspaceCount: 1,
        integrationCount: 1,
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(existsSync(join(source, 'app.db-shm'))).toBe(false);
      expect(readdirSync(source).sort()).toEqual(sourceFilesBefore);
      expect(readFileSync(join(source, 'app.db'))).toEqual(databaseBefore);
      expect(readFileSync(join(source, 'app.db-wal'))).toEqual(walBefore);

      const copied = openCurrentSchemaReadOnly(
        join(await activeProfile(destination), 'app.db'),
      );
      try {
        await expect(
          copied.selectFrom('projects').select('id').execute(),
        ).resolves.toEqual([{ id: 'dynamic-project-id' }]);
        await expect(
          copied.selectFrom('workspaces').select('id').execute(),
        ).resolves.toEqual([{ id: 'dynamic-workspace-id' }]);
      } finally {
        await copied.destroy();
      }
    } finally {
      chmodSync(source, 0o700);
      sourceWatcher.close();
    }
    expect(observedSourceArtifacts).not.toContain('app.db-shm');
  });

  it('fails closed at the frozen profile capacity without publishing a destination', async () => {
    const { source, destination } = await seedProfile();
    const insertMany = writer!.transaction(() => {
      for (let index = 1; index <= 2_048; index += 1) {
        insertWorkspace(
          `private-capacity-workspace-${index}`,
          `private-capacity-name-${index}`,
          10 + index,
        );
      }
    });
    insertMany();

    let thrown: unknown;
    try {
      await runProfileMigration({
        sourceProfileRoot: source,
        destinationParent: destination,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      code: 'conflict',
      details: { category: 'profile-capacity' },
    });
    expect(String(thrown)).not.toContain('private-capacity');
    expect(existsSync(destination)).toBe(false);
  });

  it('backs up committed WAL rows while preserving only inactive approved configuration', async () => {
    const { source, destination } = await seedProfile({ integration: true });
    const sourceDatabaseBefore = readFileSync(join(source, 'app.db'));
    const sourceWalBefore = readFileSync(join(source, 'app.db-wal'));
    const sourceSettings = readFileSync(join(source, 'settings.toml'));
    const sourceRootPreference = readFileSync(
      join(source, 'root-directory.json'),
    );

    await expect(
      runProfileMigration({
        mode: 'apply',
        sourceProfileRoot: source,
        destinationParent: destination,
        ownerId: 'test-owner',
      }),
    ).resolves.toMatchObject({
      status: 'applied',
      projectCount: 1,
      workspaceCount: 1,
      credentials: 'reauthentication_required',
    });

    const active = await activeProfile(destination);
    const copied = openCurrentSchemaReadOnly(join(active, 'app.db'));
    try {
      await expect(
        copied.selectFrom('projects').select('id').execute(),
      ).resolves.toEqual([{ id: 'dynamic-project-id' }]);
      await expect(
        copied.selectFrom('workspaces').select('id').execute(),
      ).resolves.toEqual([{ id: 'dynamic-workspace-id' }]);
    } finally {
      await copied.destroy();
    }
    expect(
      readFileSync(join(active, 'preserved-electron', 'settings.toml')),
    ).toEqual(sourceSettings);
    expect(
      readFileSync(join(active, 'preserved-electron', 'root-directory.json')),
    ).toEqual(sourceRootPreference);
    for (const excluded of [
      'secrets',
      'logs',
      'privacy.json',
      'onboarding.json',
      'pricing-catalog.json',
      'tools',
      'meta-runs',
    ]) {
      expect(existsSync(join(active, excluded))).toBe(false);
    }
    expect(statSync(active).mode & 0o077).toBe(0);
    expect(statSync(join(active, 'app.db')).mode & 0o077).toBe(0);
    expect(readFileSync(join(source, 'app.db'))).toEqual(sourceDatabaseBefore);
    expect(readFileSync(join(source, 'app.db-wal'))).toEqual(sourceWalBefore);
  });

  it('keeps fingerprints and source/config digests out of every durable control file', async () => {
    const { source, destination } = await seedProfile({ integration: true });
    await runProfileMigration({
      mode: 'apply',
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'metadata-owner',
    });
    const active = await activeProfile(destination);
    const imported = await openImportedProfileReadSession({
      profileRoot: active,
      ownershipRoot: destination,
      generation: 17,
    });
    const metadata = [
      readFileSync(join(active, 'migration-manifest.json'), 'utf8'),
      readFileSync(join(destination, IMPORTED_PROFILE_POINTER), 'utf8'),
      readFileSync(join(destination, IMPORTED_PROFILE_OWNER_MARKER), 'utf8'),
    ];
    await imported.close();
    await runProfileMigration({
      mode: 'rollback',
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'metadata-rollback',
    });
    metadata.push(readFileSync(join(destination, 'rollback.json'), 'utf8'));

    for (const value of metadata) {
      expect(value).not.toMatch(/sourceFingerprint|digest|sha-?256/iu);
      expect(value).not.toMatch(/\b[a-f0-9]{64}\b/iu);
      expect(value).not.toMatch(
        /settings-secret-sentinel|inert-root-sentinel|repository-sentinel/iu,
      );
    }
  });

  it('copies retained validated configuration bytes across a source path swap', async () => {
    const original = 'theme = "dark"\nprivate = "original"\n';
    const replacement = 'theme = "dark"\nprivate = "path-swap-secret"\n';
    const { source, destination } = await seedProfile({ settings: original });
    const outside = join(testRoot!, 'outside-settings.toml');
    writeFileSync(outside, replacement, { mode: 0o600 });
    const applying = runProfileMigration({
      mode: 'apply',
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'config-swap-owner',
    });
    const outcome = applying.then(
      (value) => ({ value, error: undefined as unknown }),
      (error: unknown) => ({ value: undefined, error }),
    );
    const marker = join(destination, IMPORTED_PROFILE_OWNER_MARKER);
    await waitForCondition(() => existsSync(marker), 'migration lease');
    const settings = join(source, 'settings.toml');
    const originalPath = join(testRoot!, 'original-settings.toml');
    renameSync(settings, originalPath);
    symlinkSync(outside, settings);
    let settled = false;
    void outcome.then(() => {
      settled = true;
    });
    await waitForCondition(() => {
      const candidate = candidateRoot(destination);
      return (
        (candidate !== undefined &&
          existsSync(join(candidate, 'preserved-electron', 'settings.toml')) &&
          statSync(join(candidate, 'preserved-electron', 'settings.toml'))
            .size > 0) ||
        settled
      );
    }, 'candidate configuration or rejection');
    const candidate = candidateRoot(destination);
    const copiedSettings =
      candidate === undefined
        ? undefined
        : join(candidate, 'preserved-electron', 'settings.toml');
    if (copiedSettings !== undefined && existsSync(copiedSettings)) {
      expect(readFileSync(copiedSettings, 'utf8')).toBe(original);
    }
    renameSync(settings, join(testRoot!, 'used-settings-link'));
    renameSync(originalPath, settings);

    const result = await outcome;
    if (result.error !== undefined) {
      expect(result.error).toMatchObject({
        code: expect.stringMatching(/invalid_input|conflict/u),
      });
      expect(existsSync(join(destination, IMPORTED_PROFILE_POINTER))).toBe(
        false,
      );
    } else {
      expect(result.value).toMatchObject({ status: 'applied' });
      expect(
        readFileSync(
          join(
            await activeProfile(destination),
            'preserved-electron',
            'settings.toml',
          ),
          'utf8',
        ),
      ).toBe(original);
    }
  });

  it('refuses a source database inode swap before copying it', async () => {
    const { source, destination } = await seedProfile();
    writer!.close();
    writer = undefined;
    const databasePath = join(source, 'app.db');
    const replacement = join(testRoot!, 'replacement.db');
    copyFileSync(databasePath, replacement);
    const alternate = new BetterSqlite3(replacement);
    alternate
      .prepare('UPDATE projects SET name = ? WHERE id = ?')
      .run('path-swap-project-name', 'dynamic-project-id');
    alternate.close();

    const applying = runProfileMigration({
      mode: 'apply',
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'database-swap-owner',
    });
    const outcome = applying.then(
      (value) => ({ value, error: undefined as unknown }),
      (error: unknown) => ({ value: undefined, error }),
    );
    const marker = join(destination, IMPORTED_PROFILE_OWNER_MARKER);
    await waitForCondition(() => existsSync(marker), 'migration lease');
    const original = join(testRoot!, 'original.db');
    renameSync(databasePath, original);
    renameSync(replacement, databasePath);
    let settled = false;
    void outcome.then(() => {
      settled = true;
    });
    await waitForCondition(() => {
      const candidate = candidateRoot(destination);
      return (
        (candidate !== undefined && existsSync(join(candidate, 'app.db'))) ||
        settled
      );
    }, 'candidate database or rejection');
    renameSync(databasePath, join(testRoot!, 'used-replacement.db'));
    renameSync(original, databasePath);

    const result = await outcome;
    expect(result.value).toBeUndefined();
    expect(result.error).toMatchObject({
      code: 'conflict',
      details: { category: 'source-changed' },
    });
    expect(existsSync(join(destination, IMPORTED_PROFILE_POINTER))).toBe(false);
  });

  it('does not unlink a path-swapped migration lease', async () => {
    const { source, destination } = await seedProfile();
    const marker = join(destination, IMPORTED_PROFILE_OWNER_MARKER);
    const replacement = Buffer.from(
      '{"version":1,"ownerId":"replacement-owner"}\n',
      'utf8',
    );
    await expect(
      runProfileMigration({
        mode: 'apply',
        sourceProfileRoot: source,
        destinationParent: destination,
        ownerId: 'lease-swap-owner',
        afterLeaseAcquired() {
          expect(readFileSync(marker, 'utf8')).not.toMatch(
            /sourceFingerprint|digest|sha-?256|\b[a-f0-9]{64}\b/iu,
          );
          renameSync(marker, join(testRoot!, 'original-migration-owner'));
          writeFileSync(marker, replacement, { mode: 0o600, flag: 'wx' });
        },
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(readFileSync(marker)).toEqual(replacement);
  });

  it('migrates a genuine version-one database only in the private candidate', async () => {
    cleanupRoot = mkdtempSync(
      join(tmpdir(), 'harness-tauri-profile-v1-migration-'),
    );
    testRoot = realpathSync(cleanupRoot);
    const source = join(testRoot, 'electron-profile-v1');
    const destination = join(testRoot, 'tauri-profile-v1');
    mkdirSync(source, { mode: 0o700 });
    const sourceDatabasePath = join(source, 'app.db');
    const oldDatabase = new BetterSqlite3(sourceDatabasePath);
    migration0001Core.up(oldDatabase);
    oldDatabase.pragma('user_version = 1');
    oldDatabase
      .prepare(
        `INSERT INTO projects
         (id, name, origin_url, default_branch, repo_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'version-one-project',
        'Version one project',
        'https://example.invalid/version-one',
        'main',
        '/private/version-one-project',
        1,
      );
    oldDatabase
      .prepare(
        `INSERT INTO workspaces
         (id, project_id, name, branch, base_branch, worktree_path, status,
          source_kind, source_ref, harness, port, created_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'version-one-workspace',
        'version-one-project',
        'Version one workspace',
        'feature/version-one',
        'main',
        '/private/version-one-worktree',
        'idle',
        'branch',
        'feature/version-one',
        'codex',
        null,
        2,
        null,
      );
    oldDatabase.close();

    await expect(
      runProfileMigration({
        mode: 'apply',
        sourceProfileRoot: source,
        destinationParent: destination,
        ownerId: 'genuine-version-one-owner',
      }),
    ).resolves.toMatchObject({
      status: 'applied',
      sourceSchemaVersion: 1,
      schemaVersion: LATEST_SCHEMA_VERSION,
      projectCount: 1,
      workspaceCount: 1,
    });

    const unchangedSource = new BetterSqlite3(sourceDatabasePath, {
      readonly: true,
    });
    expect(unchangedSource.pragma('user_version', { simple: true })).toBe(1);
    expect(
      unchangedSource
        .prepare(
          "SELECT count(*) AS count FROM pragma_table_info('projects') WHERE name = 'directory_name'",
        )
        .get(),
    ).toEqual({ count: 0 });
    unchangedSource.close();

    const candidate = new BetterSqlite3(
      join(await activeProfile(destination), 'app.db'),
      { readonly: true },
    );
    expect(candidate.pragma('user_version', { simple: true })).toBe(
      LATEST_SCHEMA_VERSION,
    );
    expect(
      candidate.prepare('SELECT id FROM projects ORDER BY id').all(),
    ).toEqual([{ id: 'version-one-project' }]);
    expect(
      candidate.prepare('SELECT id FROM workspaces ORDER BY id').all(),
    ).toEqual([{ id: 'version-one-workspace' }]);
    candidate.close();
  });

  it('leaves a lowered current-schema source untouched and rejects a newer schema', async () => {
    const older = await seedProfile({
      sourceVersion: LATEST_SCHEMA_VERSION - 1,
    });
    await runProfileMigration({
      mode: 'apply',
      sourceProfileRoot: older.source,
      destinationParent: older.destination,
      ownerId: 'older-owner',
    });
    expect(writer!.pragma('user_version', { simple: true })).toBe(
      LATEST_SCHEMA_VERSION - 1,
    );
    const candidate = new BetterSqlite3(
      join(await activeProfile(older.destination), 'app.db'),
      { readonly: true },
    );
    expect(candidate.pragma('user_version', { simple: true })).toBe(
      LATEST_SCHEMA_VERSION,
    );
    candidate.close();

    writer!.close();
    writer = undefined;
    removeTestDirectory(cleanupRoot!);
    testRoot = undefined;
    cleanupRoot = undefined;

    const newer = await seedProfile({
      sourceVersion: LATEST_SCHEMA_VERSION + 1,
    });
    await expect(
      runProfileMigration({
        mode: 'apply',
        sourceProfileRoot: newer.source,
        destinationParent: newer.destination,
      }),
    ).rejects.toMatchObject({ details: { category: 'schema-newer' } });
    expect(existsSync(newer.destination)).toBe(false);
  });

  it('includes approved configuration and committed WAL state in idempotence identity', async () => {
    const { source, destination } = await seedProfile();
    const options = {
      mode: 'apply' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'identity-owner',
    };
    await expect(runProfileMigration(options)).resolves.toMatchObject({
      status: 'applied',
    });
    await expect(runProfileMigration(options)).resolves.toMatchObject({
      status: 'unchanged',
    });

    writeFileSync(
      join(source, 'settings.toml'),
      'theme = "dark"\nprivate = "changed-settings-sentinel"\n',
      { mode: 0o600 },
    );
    await expect(runProfileMigration(options)).resolves.toMatchObject({
      status: 'applied',
    });
    expect(
      readFileSync(
        join(
          await activeProfile(destination),
          'preserved-electron',
          'settings.toml',
        ),
        'utf8',
      ),
    ).toContain('changed-settings-sentinel');
  });

  it('does not accept a same-size, timestamp-restored settings change as unchanged', async () => {
    const original = 'theme = "dark"\nprivate = "alpha"\n';
    const changed = 'theme = "dark"\nprivate = "bravo"\n';
    expect(Buffer.byteLength(changed)).toBe(Buffer.byteLength(original));
    const { source, destination } = await seedProfile({ settings: original });
    const options = {
      mode: 'apply' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'content-identity-owner',
    };
    await runProfileMigration(options);

    const settingsPath = join(source, 'settings.toml');
    const before = statSync(settingsPath);
    writeFileSync(settingsPath, changed, { mode: 0o600 });
    utimesSync(settingsPath, before.atime, before.mtime);
    expect(statSync(settingsPath).size).toBe(before.size);

    await expect(runProfileMigration(options)).resolves.toMatchObject({
      status: 'applied',
    });
    expect(
      readFileSync(
        join(
          await activeProfile(destination),
          'preserved-electron',
          'settings.toml',
        ),
        'utf8',
      ),
    ).toBe(changed);
  });

  it('does not treat an unchanged main DB file as unchanged when WAL rows advance', async () => {
    const { source, destination } = await seedProfile();
    const options = {
      mode: 'apply' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'wal-owner',
    };
    await runProfileMigration(options);
    const mainBefore = statSync(join(source, 'app.db'));
    insertWorkspace('second-wal-workspace', 'second-private-name', 4);
    const mainAfter = statSync(join(source, 'app.db'));
    expect([mainAfter.size, mainAfter.mtimeMs]).toEqual([
      mainBefore.size,
      mainBefore.mtimeMs,
    ]);

    await expect(runProfileMigration(options)).resolves.toMatchObject({
      status: 'applied',
      workspaceCount: 2,
    });
    const copied = openCurrentSchemaReadOnly(
      join(await activeProfile(destination), 'app.db'),
    );
    try {
      await expect(
        copied.selectFrom('workspaces').select('id').execute(),
      ).resolves.toEqual([
        { id: 'dynamic-workspace-id' },
        { id: 'second-wal-workspace' },
      ]);
    } finally {
      await copied.destroy();
    }
  });

  it('fails closed on linked artifacts, faults, and an unknown destination', async () => {
    const linked = await seedProfile();
    const settings = join(linked.source, 'settings.toml');
    const hardLink = join(testRoot!, 'settings-hard-link');
    linkSync(settings, hardLink);
    await expect(
      runProfileMigration({
        sourceProfileRoot: linked.source,
        destinationParent: linked.destination,
      }),
    ).rejects.toMatchObject({ details: { category: 'source-artifact' } });

    writer!.close();
    writer = undefined;
    removeTestDirectory(cleanupRoot!);
    testRoot = undefined;
    cleanupRoot = undefined;

    const fault = await seedProfile();
    await expect(
      runProfileMigration({
        mode: 'apply',
        sourceProfileRoot: fault.source,
        destinationParent: fault.destination,
        ownerId: 'fault-owner',
        faultAt: 'after-validation',
      }),
    ).rejects.toMatchObject({ details: { category: 'fault' } });
    await expect(activeProfile(fault.destination)).rejects.toMatchObject({
      details: { category: 'destination-missing' },
    });

    const unknown = join(fault.destination, IMPORTED_PROFILE_DIRECTORY);
    mkdirSync(unknown, { mode: 0o700 });
    await expect(
      runProfileMigration({
        mode: 'apply',
        sourceProfileRoot: fault.source,
        destinationParent: fault.destination,
        ownerId: 'unknown-owner',
      }),
    ).rejects.toMatchObject({ details: { category: 'destination-unknown' } });
    expect(existsSync(unknown)).toBe(true);
    expect(existsSync(join(unknown, 'app.db'))).toBe(false);
  });

  it.each(['after-backup', 'after-config', 'before-publish'] as const)(
    'removes unpublished generations after an injected %s fault',
    async (faultAt) => {
      const { source, destination } = await seedProfile();
      await expect(
        runProfileMigration({
          mode: 'apply',
          sourceProfileRoot: source,
          destinationParent: destination,
          ownerId: `fault-${faultAt}`,
          faultAt,
        }),
      ).rejects.toMatchObject({ details: { category: 'fault' } });

      expect(existsSync(join(destination, IMPORTED_PROFILE_POINTER))).toBe(
        false,
      );
      const generations = join(destination, 'generations');
      expect(existsSync(generations) ? readdirSync(generations) : []).toEqual(
        [],
      );
      expect(existsSync(join(source, 'app.db'))).toBe(true);
    },
  );

  it('preserves the current generation when publication faults before pointer commit', async () => {
    const { source, destination } = await seedProfile({
      settings: 'theme = "dark"\n',
    });
    const applyOptions = {
      mode: 'apply' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'pre-pointer-owner',
    };
    await runProfileMigration(applyOptions);
    const previousProfile = await activeProfile(destination);
    const pointerBefore = readFileSync(
      join(destination, IMPORTED_PROFILE_POINTER),
    );
    const generationsBefore = readdirSync(
      join(destination, IMPORTED_PROFILE_DIRECTORY),
    ).sort();
    writeFileSync(join(source, 'settings.toml'), 'theme = "light"\n', {
      mode: 0o600,
    });

    await expect(
      runProfileMigration({
        ...applyOptions,
        ownerId: 'pre-pointer-fault-owner',
        faultAt: 'after-generation-publish',
      }),
    ).rejects.toMatchObject({ details: { category: 'fault' } });
    expect(readFileSync(join(destination, IMPORTED_PROFILE_POINTER))).toEqual(
      pointerBefore,
    );
    expect(await activeProfile(destination)).toBe(previousProfile);
    expect(
      readdirSync(join(destination, IMPORTED_PROFILE_DIRECTORY)).sort(),
    ).toEqual(generationsBefore);

    await expect(
      runProfileMigration({
        ...applyOptions,
        ownerId: 'pre-pointer-retry-owner',
      }),
    ).resolves.toMatchObject({ status: 'applied' });
  });

  it('never deletes a generation after its pointer has committed', async () => {
    const { source, destination } = await seedProfile({
      settings: 'theme = "dark"\n',
    });
    const applyOptions = {
      mode: 'apply' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'post-pointer-owner',
    };
    await runProfileMigration(applyOptions);
    const previousProfile = await activeProfile(destination);
    writeFileSync(join(source, 'settings.toml'), 'theme = "light"\n', {
      mode: 0o600,
    });

    await expect(
      runProfileMigration({
        ...applyOptions,
        ownerId: 'post-pointer-fault-owner',
        faultAt: 'after-pointer-commit',
      }),
    ).rejects.toMatchObject({ details: { category: 'fault' } });

    const pointer = JSON.parse(
      readFileSync(join(destination, IMPORTED_PROFILE_POINTER), 'utf8'),
    ) as { generation: string; previousGeneration: string | null };
    expect(pointer.previousGeneration).toBe(basename(previousProfile));
    const currentProfile = await activeProfile(destination);
    expect(basename(currentProfile)).toBe(pointer.generation);
    expect(existsSync(previousProfile)).toBe(true);
    expect(existsSync(currentProfile)).toBe(true);
    expect(
      readFileSync(
        join(currentProfile, 'preserved-electron', 'settings.toml'),
        'utf8',
      ),
    ).toBe('theme = "light"\n');

    await expect(
      runProfileMigration({
        ...applyOptions,
        ownerId: 'post-pointer-retry-owner',
      }),
    ).resolves.toMatchObject({ status: 'unchanged' });
    expect(await activeProfile(destination)).toBe(currentProfile);
  });

  it('rejects source symlinks and preserves an active profile through explicit rollback quarantine', async () => {
    const { source, destination } = await seedProfile();
    const linkedSource = join(testRoot!, 'source-link');
    symlinkSync(source, linkedSource, 'dir');
    await expect(
      runProfileMigration({
        sourceProfileRoot: linkedSource,
        destinationParent: destination,
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    await runProfileMigration({
      mode: 'apply',
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'rollback-owner',
    });
    const rollbackOptions = {
      mode: 'rollback' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'rollback-owner',
    };
    await expect(
      runProfileMigration({
        ...rollbackOptions,
      }),
    ).resolves.toMatchObject({ status: 'rolled-back' });
    expect(existsSync(join(destination, IMPORTED_PROFILE_POINTER))).toBe(false);
    await expect(activeProfile(destination)).rejects.toMatchObject({
      details: { category: 'destination-missing' },
    });
    await expect(runProfileMigration(rollbackOptions)).resolves.toMatchObject({
      status: 'rolled-back',
    });
    expect(existsSync(join(destination, IMPORTED_PROFILE_POINTER))).toBe(false);
    expect(existsSync(join(source, 'app.db'))).toBe(true);
  });

  it('keeps the restored prior generation active across repeated rollback', async () => {
    const { source, destination } = await seedProfile({
      settings: 'theme = "dark"\n',
    });
    const applyOptions = {
      mode: 'apply' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'prior-owner',
    };
    await runProfileMigration(applyOptions);
    const priorGeneration = await activeProfile(destination);
    writeFileSync(join(source, 'settings.toml'), 'theme = "light"\n', {
      mode: 0o600,
    });
    await runProfileMigration(applyOptions);
    expect(await activeProfile(destination)).not.toBe(priorGeneration);

    const rollbackOptions = { ...applyOptions, mode: 'rollback' as const };
    await expect(runProfileMigration(rollbackOptions)).resolves.toMatchObject({
      status: 'rolled-back',
    });
    expect(await activeProfile(destination)).toBe(priorGeneration);
    await expect(runProfileMigration(rollbackOptions)).resolves.toMatchObject({
      status: 'rolled-back',
    });
    expect(await activeProfile(destination)).toBe(priorGeneration);
  });

  it('rolls back the durable destination without inspecting an unavailable Electron source', async () => {
    const { source, destination } = await seedProfile();
    await runProfileMigration({
      mode: 'apply',
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'source-independent-apply',
    });
    writer!.close();
    writer = undefined;
    rmSync(source, { recursive: true, force: true });

    await expect(
      runProfileMigration({
        mode: 'rollback',
        sourceProfileRoot: source,
        destinationParent: destination,
        ownerId: 'source-independent-rollback',
      }),
    ).resolves.toMatchObject({ status: 'rolled-back' });
    expect(existsSync(join(destination, IMPORTED_PROFILE_POINTER))).toBe(false);
  });

  it('does not create a missing destination while rejecting rollback', async () => {
    const { source, destination } = await seedProfile();
    expect(existsSync(destination)).toBe(false);

    await expect(
      runProfileMigration({
        mode: 'rollback',
        sourceProfileRoot: source,
        destinationParent: destination,
        ownerId: 'missing-destination-rollback',
      }),
    ).rejects.toMatchObject({
      code: 'not_found',
      details: { category: 'destination-missing' },
    });
    expect(existsSync(destination)).toBe(false);
  });

  it('shares one stable ownership lease between migration and imported reads', async () => {
    const { source, destination } = await seedProfile();
    const options = {
      mode: 'apply' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'shared-owner',
    };
    await runProfileMigration(options);
    const imported = await openImportedProfileReadSession({
      profileRoot: await activeProfile(destination),
      ownershipRoot: destination,
      generation: 41,
    });
    writeFileSync(join(source, 'settings.toml'), 'theme = "light"\n', {
      mode: 0o600,
    });
    try {
      await expect(runProfileMigration(options)).rejects.toMatchObject({
        code: 'conflict',
        details: { category: 'migration-owned' },
      });
      if (process.platform === 'darwin') {
        await expect(
          runProfileMigration({ ...options, mode: 'recover' }),
        ).rejects.toMatchObject({
          details: { category: 'recovery-ownership' },
        });
      }
    } finally {
      await imported.close();
    }
    await expect(runProfileMigration(options)).resolves.toMatchObject({
      status: 'applied',
    });
  });

  it('refuses a tampered generation manifest instead of blessing it as unchanged', async () => {
    const { source, destination } = await seedProfile();
    const options = {
      mode: 'apply' as const,
      sourceProfileRoot: source,
      destinationParent: destination,
      ownerId: 'manifest-owner',
    };
    await runProfileMigration(options);
    const manifestPath = join(
      await activeProfile(destination),
      'migration-manifest.json',
    );
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<
      string,
      unknown
    >;
    writeFileSync(
      manifestPath,
      `${JSON.stringify({ ...manifest, injected: 'private-sentinel' })}\n`,
      { mode: 0o600 },
    );

    let thrown: unknown;
    try {
      await runProfileMigration(options);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      code: 'conflict',
      details: { category: 'destination-unknown' },
    });
    expect(String(thrown)).not.toContain('private-sentinel');
  });

  it.skipIf(process.platform !== 'darwin' || process.getuid?.() === 0)(
    'preserves the active generation if the recovery pointer is unreadable',
    async () => {
      const { source, destination } = await seedProfile();
      const options = {
        sourceProfileRoot: source,
        destinationParent: destination,
      };
      await runProfileMigration({ ...options, mode: 'apply' });
      const active = await activeProfile(destination);
      const pointer = join(destination, IMPORTED_PROFILE_POINTER);
      chmodSync(pointer, 0);
      try {
        await expect(
          runProfileMigration({ ...options, mode: 'recover' }),
        ).rejects.toMatchObject({ code: 'conflict' });
        expect(existsSync(join(active, 'app.db'))).toBe(true);
      } finally {
        chmodSync(pointer, 0o600);
      }
      await expect(activeProfile(destination)).resolves.toBe(active);
    },
  );
});
