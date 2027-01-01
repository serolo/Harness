import type { AppDatabase } from '../index';

export type ProjectSettingsObject = Record<string, unknown>;

// All repository instances for this database share the admission fence.
// An unresolved write must not look like a stable settings snapshot.
const revisions = new WeakMap<
  AppDatabase,
  Map<string, { version: number; pending: number }>
>();

function revision(db: AppDatabase, projectId: string) {
  let projects = revisions.get(db);
  if (!projects) {
    projects = new Map();
    revisions.set(db, projects);
  }
  let state = projects.get(projectId);
  if (!state) {
    state = { version: 0, pending: 0 };
    projects.set(projectId, state);
  }
  return state;
}

export class ProjectSettingsRepo {
  constructor(private readonly db: AppDatabase) {}

  generation(projectId: string) {
    const state = revisions.get(this.db)?.get(projectId);
    return state?.pending ? undefined : (state?.version ?? 0);
  }

  async get(projectId: string): Promise<ProjectSettingsObject | null> {
    const row = await this.db
      .selectFrom('project_settings')
      .select('settings_json')
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const value: unknown = JSON.parse(row.settings_json);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('Stored project settings must be an object');
    }
    return value as ProjectSettingsObject;
  }

  async save(
    projectId: string,
    settings: ProjectSettingsObject,
  ): Promise<void> {
    const state = revision(this.db, projectId);
    state.pending++;
    try {
      await this.db
        .insertInto('project_settings')
        .values({
          project_id: projectId,
          settings_json: JSON.stringify(settings),
          updated_at: Date.now(),
        })
        .onConflict((conflict) =>
          conflict.column('project_id').doUpdateSet({
            settings_json: JSON.stringify(settings),
            updated_at: Date.now(),
          }),
        )
        .execute();
      state.version++;
    } finally {
      state.pending--;
    }
  }
}
