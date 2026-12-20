import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import BetterSqlite3 from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { openDbAtPath } from '../db/openAtPath';
import { LATEST_SCHEMA_VERSION, runMigrations } from '../db/migrations';
import { removeTestDirectory } from '../test-utils';
import {
  IMPORTED_PROJECT_PATH,
  IMPORTED_READ_ROUTES,
  IMPORTED_WORKSPACE_PATH,
  openImportedProfileReadSession,
  type ImportedProfileReadSession,
} from './importedProfileRead';
import { IMPORTED_PROFILE_OWNER_MARKER } from './profileMigration';

let cleanupRoot: string | undefined;
let session: ImportedProfileReadSession | undefined;
const missingCheckoutName = 'repository-must-not-cross';

afterEach(async () => {
  await session?.close();
  session = undefined;
  if (cleanupRoot !== undefined) removeTestDirectory(cleanupRoot);
  cleanupRoot = undefined;
});

async function seedImportedProfile(): Promise<string> {
  cleanupRoot = mkdtempSync(join(tmpdir(), 'harness-imported-read-'));
  const root = join(realpathSync(cleanupRoot), 'profile-v1');
  mkdirSync(root, { mode: 0o700 });
  const database = new BetterSqlite3(join(root, 'app.db'));
  try {
    runMigrations(database);
    database
      .prepare(
        `INSERT INTO projects
         (id, name, origin_url, default_branch, repo_path, created_at, directory_name, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'project-dynamic-α',
        'Visible project',
        'git@private.invalid:owner/repository.git',
        'main',
        join(root, missingCheckoutName),
        1,
        'visible-project',
        null,
      );
    for (const workspace of [
      {
        id: 'workspace-dynamic-one',
        name: 'Visible workspace',
        path: '/private/worktree-must-not-cross',
        status: 'idle',
        archivedAt: null,
      },
      {
        id: 'workspace-archived',
        name: 'Archived workspace',
        path: null,
        status: 'archived',
        archivedAt: 3,
      },
    ]) {
      database
        .prepare(
          `INSERT INTO workspaces
           (id, project_id, name, branch, base_branch, worktree_path, status,
            source_kind, source_ref, harness, port, created_at, archived_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          workspace.id,
          'project-dynamic-α',
          workspace.name,
          'visible-branch',
          'main',
          workspace.path,
          workspace.status,
          null,
          null,
          'codex',
          null,
          2,
          workspace.archivedAt,
        );
    }
    database
      .prepare(
        `INSERT INTO integrations
         (id, kind, account_label, token_ref, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        'integration-private',
        'github',
        'private-account',
        'legacy-secret.enc',
        4,
      );
  } finally {
    database.close();
  }
  return root;
}

function openFixtureSession(
  profileRoot: string,
  generation: number,
): Promise<ImportedProfileReadSession> {
  return openImportedProfileReadSession({
    profileRoot,
    ownershipRoot: realpathSync(cleanupRoot!),
    generation,
  });
}

describe('imported profile read session', () => {
  it('exposes exactly four dynamic-ID reads and redacts every stored path', async () => {
    const profileRoot = await seedImportedProfile();
    const databaseBefore = readFileSync(join(profileRoot, 'app.db'));
    session = await openFixtureSession(profileRoot, 7);

    expect(IMPORTED_READ_ROUTES).toEqual([
      'app:ping',
      'project:list',
      'workspace:list',
      'workspace:get',
    ]);
    await expect(session.invoke('app:ping', null)).resolves.toBe('ok');
    const projects = await session.invoke('project:list', null);
    expect(projects).toEqual([
      expect.objectContaining({
        id: 'project-dynamic-α',
        name: 'Visible project',
        repoPath: IMPORTED_PROJECT_PATH,
      }),
    ]);
    await expect(
      session.invoke('workspace:list', { projectId: 'project-dynamic-α' }),
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'workspace-dynamic-one',
        worktreePath: IMPORTED_WORKSPACE_PATH,
      }),
    ]);
    await expect(
      session.invoke('workspace:list', {
        projectId: 'project-dynamic-α',
        includeArchived: true,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'workspace-dynamic-one',
        worktreePath: IMPORTED_WORKSPACE_PATH,
      }),
      expect.objectContaining({
        id: 'workspace-archived',
        worktreePath: null,
      }),
    ]);
    await expect(
      session.invoke('workspace:get', { id: 'workspace-dynamic-one' }),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'workspace-dynamic-one',
        worktreePath: IMPORTED_WORKSPACE_PATH,
      }),
    );
    await expect(
      session.invoke('workspace:get', { id: 'missing-dynamic-id' }),
    ).resolves.toBeNull();
    expect(JSON.stringify(projects)).not.toContain('/private/');
    expect(JSON.stringify(projects)).not.toContain(missingCheckoutName);
    expect(JSON.stringify(projects)).not.toContain('legacy-secret.enc');
    expect(JSON.stringify(projects)).not.toContain('private-account');

    await session.close();
    session = undefined;
    expect(
      readFileSync(join(profileRoot, 'app.db')).equals(databaseBefore),
    ).toBe(true);
  });

  it('compares exactly one independently approved checkout to an active project without opening it', async () => {
    const profileRoot = await seedImportedProfile();
    const approvedCheckout = join(profileRoot, missingCheckoutName);
    expect(existsSync(approvedCheckout)).toBe(false);
    const databasePath = join(profileRoot, 'app.db');
    const database = new BetterSqlite3(databasePath);
    try {
      const insert = database.prepare(
        `INSERT INTO projects
         (id, name, origin_url, default_branch, repo_path, created_at, directory_name, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const project of [
        {
          id: 'other-project',
          path: `${approvedCheckout}-other`,
          archivedAt: null,
        },
        {
          id: 'alias-project',
          path: `${profileRoot}/./${missingCheckoutName}`,
          archivedAt: null,
        },
        { id: 'archived-project', path: approvedCheckout, archivedAt: 4 },
      ]) {
        insert.run(
          project.id,
          project.id,
          '',
          'main',
          project.path,
          2,
          project.id,
          project.archivedAt,
        );
      }
    } finally {
      database.close();
    }
    const databaseBefore = readFileSync(databasePath);

    session = await openImportedProfileReadSession({
      profileRoot,
      ownershipRoot: realpathSync(cleanupRoot!),
      generation: 1,
      approvedRepositoryPath: approvedCheckout,
    });
    await expect(
      session.authorizesRepositoryProject('project-dynamic-α'),
    ).resolves.toBe(true);
    for (const id of [
      'other-project',
      'alias-project',
      'archived-project',
      'missing-project',
    ]) {
      await expect(session.authorizesRepositoryProject(id)).resolves.toBe(
        false,
      );
    }
    await expect(session.invoke('project:list', null)).resolves.toEqual([
      expect.objectContaining({ repoPath: IMPORTED_PROJECT_PATH }),
      expect.objectContaining({ repoPath: IMPORTED_PROJECT_PATH }),
      expect.objectContaining({ repoPath: IMPORTED_PROJECT_PATH }),
    ]);
    await expect(
      session.invoke('__harness:authorizedRepositoryProject', {
        projectId: 'project-dynamic-α',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await session.close();
    await expect(
      session.authorizesRepositoryProject('project-dynamic-α'),
    ).resolves.toBe(false);
    session = undefined;
    expect(readFileSync(databasePath)).toEqual(databaseBefore);

    session = await openFixtureSession(profileRoot, 2);
    await expect(
      session.authorizesRepositoryProject('project-dynamic-α'),
    ).resolves.toBe(false);
  });

  it.each([
    'project:listBranches',
    'workspace:update',
    'workspace:archive',
    'github:listPrs',
    'pty:write',
    'pty:open',
    'workspace:create',
    '__harness:workspaceEvents',
    'settings:get',
    'integration:list',
  ])(
    'rejects unsupported authority %s without reflecting request content',
    async (route) => {
      const profileRoot = await seedImportedProfile();
      session = await openFixtureSession(profileRoot, 1);
      const privateValue = '/private/request-secret';
      let thrown: unknown;
      try {
        await session.invoke(route, { path: privateValue });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toMatchObject({ code: 'conflict' });
      expect(String(thrown)).not.toContain(privateValue);
    },
  );

  it('validates dynamic read selectors and never treats them as filesystem authority', async () => {
    const profileRoot = await seedImportedProfile();
    session = await openFixtureSession(profileRoot, 2);
    for (const request of [
      { projectId: '' },
      { projectId: ' leading-space' },
      { projectId: 'x'.repeat(129) },
      { projectId: 'control\u0000value' },
      { projectId: '../private/path', path: '/private/extra' },
    ]) {
      await expect(
        session.invoke('workspace:list', request),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    }
  });

  it('holds exclusive read ownership and releases it exactly once after the DB closes', async () => {
    const profileRoot = await seedImportedProfile();
    const ownershipRoot = realpathSync(cleanupRoot!);
    session = await openFixtureSession(profileRoot, 3);
    expect(existsSync(join(ownershipRoot, IMPORTED_PROFILE_OWNER_MARKER))).toBe(
      true,
    );
    await expect(openFixtureSession(profileRoot, 4)).rejects.toMatchObject({
      code: 'conflict',
    });

    await session.close();
    await session.close();
    session = undefined;
    expect(existsSync(join(ownershipRoot, IMPORTED_PROFILE_OWNER_MARKER))).toBe(
      false,
    );

    const replacement = await openFixtureSession(profileRoot, 5);
    await expect(
      replacement.invoke('workspace:get', { id: 'workspace-dynamic-one' }),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'workspace-dynamic-one',
        worktreePath: IMPORTED_WORKSPACE_PATH,
      }),
    );
    await replacement.close();
  });

  it('does not unlink a path-swapped ownership marker with copied contents', async () => {
    const profileRoot = await seedImportedProfile();
    const ownershipRoot = realpathSync(cleanupRoot!);
    const marker = join(ownershipRoot, IMPORTED_PROFILE_OWNER_MARKER);
    session = await openFixtureSession(profileRoot, 11);
    const original = readFileSync(marker);
    unlinkSync(marker);
    writeFileSync(marker, original, { mode: 0o600, flag: 'wx' });

    await expect(session.close()).rejects.toMatchObject({ code: 'conflict' });
    session = undefined;
    expect(existsSync(marker)).toBe(true);
  });

  it('rejects noncanonical, linked, missing, and invalid-generation roots', async () => {
    const profileRoot = await seedImportedProfile();
    const alias = join(realpathSync(cleanupRoot!), 'profile-link');
    symlinkSync(profileRoot, alias, 'dir');
    for (const options of [
      { profileRoot: `${profileRoot}/../profile-v1`, generation: 1 },
      { profileRoot: alias, generation: 1 },
      {
        profileRoot: join(realpathSync(cleanupRoot!), 'missing'),
        generation: 1,
      },
      { profileRoot, generation: 0 },
      { profileRoot, generation: Number.NaN },
    ]) {
      await expect(
        openImportedProfileReadSession(options),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/invalid_input|not_found/u),
      });
    }
    expect(
      existsSync(
        join(realpathSync(cleanupRoot!), IMPORTED_PROFILE_OWNER_MARKER),
      ),
    ).toBe(false);
  });

  it('rejects a database symlink before acquiring durable read ownership', async () => {
    const profileRoot = await seedImportedProfile();
    const outsideDatabase = join(realpathSync(cleanupRoot!), 'outside.db');
    const created = openDbAtPath(outsideDatabase);
    await created.destroy();
    unlinkSync(join(profileRoot, 'app.db'));
    symlinkSync(outsideDatabase, join(profileRoot, 'app.db'));

    await expect(openFixtureSession(profileRoot, 9)).rejects.toMatchObject({
      code: expect.stringMatching(/invalid_input|not_found/u),
    });
    expect(
      existsSync(
        join(realpathSync(cleanupRoot!), IMPORTED_PROFILE_OWNER_MARKER),
      ),
    ).toBe(false);
  });

  it('rejects a stale generation after acquiring the durable reader lease', async () => {
    cleanupRoot = mkdtempSync(join(tmpdir(), 'harness-imported-published-'));
    const ownershipRoot = realpathSync(cleanupRoot);
    const generations = join(ownershipRoot, 'generations');
    const staleGeneration = '11111111-1111-4111-8111-111111111111';
    const currentGeneration = '22222222-2222-4222-8222-222222222222';
    const staleRoot = join(generations, staleGeneration);
    const currentRoot = join(generations, currentGeneration);
    mkdirSync(generations, { mode: 0o700 });
    mkdirSync(staleRoot, { mode: 0o700 });
    mkdirSync(currentRoot, { mode: 0o700 });
    const staleDatabase = new BetterSqlite3(join(staleRoot, 'app.db'));
    runMigrations(staleDatabase);
    staleDatabase
      .prepare(
        `INSERT INTO projects
         (id, name, origin_url, default_branch, repo_path, created_at, directory_name, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'published-project',
        'Published project',
        'https://example.invalid/published',
        'main',
        '/private/published-repository',
        1,
        'published-project',
        null,
      );
    staleDatabase.close();
    chmodSync(join(staleRoot, 'app.db'), 0o600);
    copyFileSync(join(staleRoot, 'app.db'), join(currentRoot, 'app.db'));
    chmodSync(join(currentRoot, 'app.db'), 0o600);
    for (const root of [staleRoot, currentRoot]) {
      writeFileSync(
        join(root, 'migration-manifest.json'),
        `${JSON.stringify({
          version: 1,
          schemaVersion: LATEST_SCHEMA_VERSION,
        })}\n`,
        { mode: 0o600 },
      );
    }
    writeFileSync(
      join(ownershipRoot, 'current.json'),
      `${JSON.stringify({
        version: 1,
        generation: currentGeneration,
        previousGeneration: staleGeneration,
      })}\n`,
      { mode: 0o600 },
    );

    await expect(
      openImportedProfileReadSession({
        profileRoot: staleRoot,
        ownershipRoot,
        generation: 21,
        requirePublishedGeneration: true,
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(existsSync(join(ownershipRoot, IMPORTED_PROFILE_OWNER_MARKER))).toBe(
      false,
    );

    session = await openImportedProfileReadSession({
      profileRoot: currentRoot,
      ownershipRoot,
      generation: 22,
      requirePublishedGeneration: true,
    });
    await expect(session.invoke('project:list', null)).resolves.toHaveLength(1);
  });
});
