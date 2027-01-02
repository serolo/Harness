import {
  promises as fs,
  existsSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb, type AppDatabase } from '../db';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import { ProjectsRepo } from '../db/repos/projects';
import { setUserDataRoot, settingsPath } from '../paths';
import { SettingsService } from '.';
import {
  loadStoredProjectSettings,
  previewProjectSettings,
  saveStoredProjectSetting,
} from './projectStore';

const databases: AppDatabase[] = [];

afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.destroy()));
  setUserDataRoot(undefined);
});

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'harness-project-settings-'));
  mkdirSync(join(root, '.harness'));
  setUserDataRoot(root);
  const db = openDb(join(root, 'app.db'));
  databases.push(db);
  const project = await new ProjectsRepo(db).create({
    name: 'Example',
    originUrl: '',
    defaultBranch: 'main',
    repoPath: root,
  });
  return { root, db, project };
}

describe('database-backed project settings', () => {
  const user = '[scripts]\nsetup = "user"\n[env]\nFROM_USER = "yes"';
  const legacy = '[scripts]\nsetup = "legacy"\n[env]\nFROM_LEGACY = "yes"';
  const malformed = '[scripts\ninvalid';
  it.each([
    { name: 'valid legacy', shared: legacy, local: '', expected: 'legacy' },
    {
      name: 'malformed shared',
      shared: malformed,
      local: '',
      expected: 'user',
    },
    {
      name: 'malformed local',
      shared: legacy,
      local: malformed,
      expected: 'user',
    },
    {
      name: 'invalid local value',
      shared: legacy,
      local: '[git]\nbranchPrefix = 1',
      expected: 'user',
    },
    {
      name: 'malformed user',
      shared: legacy,
      local: '',
      base: malformed,
      expected: undefined,
    },
    {
      name: 'local overrides legacy',
      shared: legacy,
      local: '[scripts]\nsetup = "local"',
      expected: 'local',
    },
    {
      name: 'stored with malformed local',
      shared: legacy,
      local: malformed,
      saved: true,
      expected: 'stored',
    },
  ])(
    'matches Desktop settings for $name without migrating during preview',
    async ({ shared, local, base, saved, expected }) => {
      const { root, db, project } = await fixture();
      const file = join(root, '.harness', 'settings.toml');
      writeFileSync(settingsPath(), base ?? user);
      writeFileSync(file, shared);
      writeFileSync(join(root, '.harness', 'settings.local.toml'), local);
      const repo = new ProjectSettingsRepo(db);
      const row = saved ? { scripts: { setup: 'stored' } } : null;
      if (row) await repo.save(project.id, row);
      const preview = await previewProjectSettings(db, project);
      const reads: string[] = [];
      const asyncPreview = await previewProjectSettings(db, project, (path) => {
        reads.push(path);
        return fs.readFile(path, 'utf8');
      });
      expect(reads.includes(file)).toBe(!saved);
      expect(asyncPreview).toEqual(preview);
      expect(await repo.get(project.id)).toEqual(row);
      expect(existsSync(file)).toBe(true);

      // Match the two-stage Desktop resolver in main/index.ts.
      const stored = await loadStoredProjectSettings(db, project);
      const desktop = new SettingsService().loadResult({
        projectDir: root,
        projectSettings: stored.value,
      }).settings;
      expect(desktop.scripts.setup).toBe(expected);
      expect(preview).toEqual(desktop);
    },
  );

  it('previews legacy setup without migrating it and prefers saved settings', async () => {
    const { root, db, project } = await fixture();
    const legacy = join(root, '.harness', 'settings.toml');
    writeFileSync(legacy, '[scripts]\nsetup = "legacy"\n');
    const stored = new ProjectSettingsRepo(db);
    expect((await previewProjectSettings(db, project)).scripts.setup).toBe(
      'legacy',
    );
    expect(await stored.get(project.id)).toBeNull();
    await stored.save(project.id, { scripts: { setup: 'saved' } });
    expect((await previewProjectSettings(db, project)).scripts.setup).toBe(
      'saved',
    );
    expect(existsSync(legacy)).toBe(true);
  });

  it('imports a legacy settings.toml, persists it, and removes the file', async () => {
    const { root, db, project } = await fixture();
    const legacyFile = join(root, '.harness', 'settings.toml');
    writeFileSync(
      legacyFile,
      '[git]\nbranchPrefix = "feature"\n\n[knowledge]\nenabled = true\n',
    );

    const loaded = await loadStoredProjectSettings(db, project);

    expect(loaded.issues).toEqual([]);
    expect(loaded.value).toMatchObject({
      git: { branchPrefix: 'feature' },
      knowledge: { enabled: true },
    });
    expect(existsSync(legacyFile)).toBe(false);
    expect(await loadStoredProjectSettings(db, project)).toEqual(loaded);
  });

  it('writes project changes to SQLite without recreating settings.toml', async () => {
    const { root, db, project } = await fixture();

    await saveStoredProjectSetting(db, project, 'knowledge.enabled', true);

    expect((await loadStoredProjectSettings(db, project)).value).toMatchObject({
      knowledge: { enabled: true },
    });
    expect(existsSync(join(root, '.harness', 'settings.toml'))).toBe(false);
  });

  it('preserves an invalid legacy file and reports the migration problem', async () => {
    const { root, db, project } = await fixture();
    const legacyFile = join(root, '.harness', 'settings.toml');
    writeFileSync(legacyFile, '[knowledge\ninvalid');

    const loaded = await loadStoredProjectSettings(db, project);

    expect(loaded.issues[0]?.message).toContain(
      'Could not migrate project settings',
    );
    expect(existsSync(legacyFile)).toBe(true);
  });
});
