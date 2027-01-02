import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type { Project } from '@shared/models';
import type { SettingsIssue } from '@shared/settings';
import type { AppDatabase } from '../db';
import {
  ProjectSettingsRepo,
  type ProjectSettingsObject,
} from '../db/repos/projectSettings';
import { SettingsService } from '.';
import {
  layerFiles,
  PROJECT_SETTINGS_DIR,
  PROJECT_SHARED_FILE,
  readLegacyProjectSettings,
  withSettingValue,
} from './write';

export interface StoredProjectSettings {
  value: ProjectSettingsObject;
  issues: SettingsIssue[];
}

type PreviewReader = (path: string) => Promise<string | undefined>;

// Match Desktop's two stages. A failed strict import supplies an empty shared
// layer, so the tolerant merge cannot pick up a rejected legacy script.
export async function previewProjectSettings(
  db: AppDatabase,
  project: Project,
  read?: PreviewReader,
) {
  const snapshot = read && { read, files: new Map<string, string>() };
  const stored = await resolveProjectSettings(db, project, 'preview', snapshot);
  return new SettingsService().loadResult(
    {
      projectDir: project.repoPath,
      projectSettings: stored.value,
    },
    snapshot?.files,
  ).settings;
}

export async function loadStoredProjectSettings(
  db: AppDatabase,
  project: Project,
): Promise<StoredProjectSettings> {
  return resolveProjectSettings(db, project, 'migrate');
}

async function resolveProjectSettings(
  db: AppDatabase,
  project: Project,
  mode: 'preview' | 'migrate',
  snapshot?: { read: PreviewReader; files: Map<string, string> },
): Promise<StoredProjectSettings> {
  const repo = new ProjectSettingsRepo(db);
  const stored = await repo.get(project.id);
  // Capture only active layers once. I/O failures must escape the tolerant
  // parse path, and absent files must never trigger synchronous fallback.
  if (snapshot) {
    for (const { file } of layerFiles({
      projectDir: project.repoPath,
      projectSettings: stored ?? undefined,
    })) {
      const text = await snapshot.read(file);
      if (text !== undefined) snapshot.files.set(file, text);
    }
  }
  if (stored !== null) return { value: stored, issues: [] };

  const file = join(
    project.repoPath,
    PROJECT_SETTINGS_DIR,
    PROJECT_SHARED_FILE,
  );
  let legacy: ProjectSettingsObject | undefined;
  try {
    legacy = readLegacyProjectSettings(project.repoPath, snapshot?.files);
    const value = legacy ?? {};
    const validator = new SettingsService();
    validator.load(
      {
        projectDir: project.repoPath,
        projectSettings: value,
      },
      snapshot?.files,
    );
    const concurrentlyStored = await repo.get(project.id);
    // Consent and revalidation can read the winning layer but never migrate it.
    if (mode === 'preview')
      return { value: concurrentlyStored ?? value, issues: [] };
    if (concurrentlyStored !== null) {
      if (existsSync(file)) unlinkSync(file);
      return { value: concurrentlyStored, issues: [] };
    }
    await repo.save(project.id, value);
    if (legacy !== undefined && existsSync(file)) unlinkSync(file);
    return { value, issues: [] };
  } catch (error) {
    return {
      value: {},
      issues: [
        {
          file,
          message: `Could not migrate project settings to the database: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ],
    };
  }
}

export async function saveStoredProjectSetting(
  db: AppDatabase,
  project: Project,
  keyPath: string,
  value: unknown,
): Promise<ProjectSettingsObject> {
  const loaded = await loadStoredProjectSettings(db, project);
  if (loaded.issues.length > 0) {
    throw new AppError('settings', loaded.issues[0].message);
  }
  const next = withSettingValue(loaded.value, keyPath, value);
  const validator = new SettingsService();
  const result = validator.loadResult({
    projectDir: project.repoPath,
    projectSettings: next,
  });
  if (result.issues.length > 0) {
    throw new AppError(
      'settings',
      `Setting ${keyPath} to that value is invalid: ${result.issues[0].message}`,
      { keyPath, layer: 'project-shared' },
    );
  }
  await new ProjectSettingsRepo(db).save(project.id, next);
  return next;
}
