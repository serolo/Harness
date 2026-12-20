import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import BetterSqlite3, { type Database } from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { removeTestDirectory } from '../test-utils';
import { LATEST_SCHEMA_VERSION } from './migrations';
import { openCurrentSchemaReadOnly, openDbAtPath } from './openAtPath';
import {
  acquireProfileOwnership,
  createProfileSnapshot,
  type ProfileSnapshot,
} from './profileSnapshot';

let testRoot: string | undefined;
let writer: Database | undefined;
let snapshot: ProfileSnapshot | undefined;

afterEach(async () => {
  await snapshot?.release();
  snapshot = undefined;
  writer?.close();
  writer = undefined;
  if (testRoot) removeTestDirectory(testRoot);
  testRoot = undefined;
});

async function seedSource(): Promise<{
  sourceRoot: string;
  destinationParent: string;
}> {
  testRoot = mkdtempSync(join(tmpdir(), 'harness-profile-snapshot-'));
  const sourceRoot = join(testRoot, 'source');
  const destinationParent = join(testRoot, 'copies');
  mkdirSync(join(sourceRoot, 'secrets'), { recursive: true, mode: 0o700 });
  mkdirSync(destinationParent, { mode: 0o700 });
  writeFileSync(
    join(sourceRoot, 'root-directory.json'),
    '{"path":"/fixture"}\n',
  );
  writeFileSync(join(sourceRoot, 'settings.toml'), 'theme = "system"\n');
  writeFileSync(
    join(sourceRoot, 'secrets', 'read-model-fixture.enc'),
    Buffer.from('ciphertext-shaped-fixture'),
  );

  const migrated = openDbAtPath(join(sourceRoot, 'app.db'));
  await migrated.destroy();
  writer = new BetterSqlite3(join(sourceRoot, 'app.db'));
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
      'project-sentinel',
      'fixture',
      'fixture-origin',
      'main',
      '/fixture',
      1,
      'fixture',
      null,
    );
  writer
    .prepare(
      `INSERT INTO workspaces
       (id, project_id, name, branch, base_branch, worktree_path, status,
        source_kind, source_ref, harness, port, created_at, archived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'workspace-archived',
      'project-sentinel',
      'archived-fixture',
      'archived-branch',
      'main',
      null,
      'archived',
      null,
      null,
      'codex',
      null,
      1,
      3,
    );
  writer
    .prepare(
      `INSERT INTO workspaces
       (id, project_id, name, branch, base_branch, worktree_path, status,
        source_kind, source_ref, harness, port, created_at, archived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'workspace-sentinel',
      'project-sentinel',
      'fixture',
      'fixture-branch',
      'main',
      '/fixture/worktree',
      'idle',
      null,
      null,
      'codex',
      null,
      2,
      null,
    );
  expect(existsSync(join(sourceRoot, 'app.db-wal'))).toBe(true);
  return { sourceRoot, destinationParent };
}

describe('createProfileSnapshot', () => {
  it('uses an online backup to preserve WAL rows and source bytes', async () => {
    const { sourceRoot, destinationParent } = await seedSource();
    const sourceDbBefore = readFileSync(join(sourceRoot, 'app.db'));
    const sourceWalBefore = readFileSync(join(sourceRoot, 'app.db-wal'));

    snapshot = await createProfileSnapshot({
      sourceProfileRoot: sourceRoot,
      destinationParent,
      ownerId: 'owner-one',
    });

    const copied = openCurrentSchemaReadOnly(snapshot.databasePath);
    try {
      const projects = await copied
        .selectFrom('projects')
        .selectAll()
        .execute();
      const workspaces = await copied
        .selectFrom('workspaces')
        .selectAll()
        .execute();
      expect(projects.map((project) => project.id)).toEqual([
        'project-sentinel',
      ]);
      expect(workspaces.map((workspace) => workspace.id).sort()).toEqual([
        'workspace-archived',
        'workspace-sentinel',
      ]);
    } finally {
      await copied.destroy();
    }
    expect(snapshot.sourceIntegrity.projectCount).toBe(1);
    expect(snapshot.sourceIntegrity.workspaceCount).toBe(2);
    expect(snapshot.sourceIntegrity.logicalDigest).toMatch(/^[a-f0-9]{64}$/u);
    expect(readFileSync(join(sourceRoot, 'app.db'))).toEqual(sourceDbBefore);
    expect(readFileSync(join(sourceRoot, 'app.db-wal'))).toEqual(
      sourceWalBefore,
    );
    expect(readFileSync(join(snapshot.profileRoot, 'settings.toml'))).toEqual(
      readFileSync(join(sourceRoot, 'settings.toml')),
    );
  });

  it('holds exclusive ownership and removes the private copy on release', async () => {
    const { sourceRoot, destinationParent } = await seedSource();
    snapshot = await createProfileSnapshot({
      sourceProfileRoot: sourceRoot,
      destinationParent,
      ownerId: 'owner-one',
    });
    await expect(
      acquireProfileOwnership(snapshot.profileRoot, 'owner-two'),
    ).rejects.toMatchObject({ code: 'conflict' });

    const profileRoot = snapshot.profileRoot;
    await snapshot.release();
    snapshot = undefined;
    expect(existsSync(profileRoot)).toBe(false);
  });

  it('rejects extra artifacts and symlinks without leaving a destination', async () => {
    const { sourceRoot, destinationParent } = await seedSource();
    writeFileSync(join(sourceRoot, 'unexpected.txt'), 'unexpected');
    await expect(
      createProfileSnapshot({
        sourceProfileRoot: sourceRoot,
        destinationParent,
        ownerId: 'owner-one',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(readdirSync(destinationParent)).toEqual([]);
    unlinkSync(join(sourceRoot, 'unexpected.txt'));

    const external = join(testRoot!, 'external');
    writeFileSync(external, 'external');
    const linked = join(sourceRoot, 'linked');
    symlinkSync(external, linked);
    await expect(
      createProfileSnapshot({
        sourceProfileRoot: sourceRoot,
        destinationParent,
        ownerId: 'owner-one',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(readdirSync(destinationParent)).toEqual([]);
    unlinkSync(linked);
  });

  it('rejects traversal, incomplete fixtures, schema drift, and destination aliasing', async () => {
    const { sourceRoot, destinationParent } = await seedSource();
    await expect(
      createProfileSnapshot({
        sourceProfileRoot: `${sourceRoot}${sep}..${sep}source`,
        destinationParent,
        ownerId: 'owner-one',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    const settings = join(sourceRoot, 'settings.toml');
    const settingsBytes = readFileSync(settings);
    unlinkSync(settings);
    await expect(
      createProfileSnapshot({
        sourceProfileRoot: sourceRoot,
        destinationParent,
        ownerId: 'owner-one',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    writeFileSync(settings, settingsBytes);

    writer!.pragma(`user_version = ${LATEST_SCHEMA_VERSION - 1}`);
    await expect(
      createProfileSnapshot({
        sourceProfileRoot: sourceRoot,
        destinationParent,
        ownerId: 'owner-one',
      }),
    ).rejects.toMatchObject({
      code: 'conflict',
      details: { category: 'migration_required' },
    });
    writer!.pragma(`user_version = ${LATEST_SCHEMA_VERSION}`);

    await expect(
      createProfileSnapshot({
        sourceProfileRoot: sourceRoot,
        destinationParent: sourceRoot,
        ownerId: 'owner-one',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(readdirSync(destinationParent)).toEqual([]);
  });
});
