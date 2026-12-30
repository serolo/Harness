// Bundled for the launcher only. Do not import this seeder from the sidecar.
import { lstat, readdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'kysely';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';

const WORKSPACE = 'dev-workspace';

export async function seedOrdinaryChatProfile(
  profileDir: string,
  repositoryRoot: string,
  worktreeRoot: string,
): Promise<void> {
  for (const root of [profileDir, repositoryRoot, worktreeRoot]) {
    if (!(await lstat(root)).isDirectory() || (await realpath(root)) !== root)
      throw new Error('Invalid chat fixture directory');
  }
  if ((await readdir(profileDir)).some((file) => file.startsWith('app.db')))
    throw new Error('Chat fixture already exists');

  const path = join(profileDir, 'app.db');
  await writeFile(path, '', { flag: 'wx', mode: 0o600 });
  // Run the real migrations against a fresh file before making the snapshot.
  const database = openDbAtPath(path);
  try {
    await database.transaction().execute(async (db) => {
      await insertDevelopment(db, repositoryRoot, worktreeRoot, 'idle');
    });
    const checkpoint = await sql<{
      busy: number;
    }>`PRAGMA wal_checkpoint(TRUNCATE)`.execute(database);
    if (checkpoint.rows[0]?.busy !== 0)
      throw new Error('Chat fixture checkpoint failed');
  } finally {
    await database.destroy();
  }
}

// Both applications depend on the same launcher-pinned identity. Repo.create
// allocates UUIDs and therefore cannot be used for the two fixed seed rows.
export async function insertDevelopment(
  db: AppDatabase,
  repositoryRoot: string,
  worktreeRoot: string,
  status: 'idle' | 'working',
): Promise<void> {
  const branch = 'feature/tauri-dev-shell';
  await db
    .insertInto('projects')
    .values({
      id: 'dev-project',
      name: 'Tauri Development',
      origin_url: 'https://invalid.example/dev-shell.git',
      default_branch: 'main',
      repo_path: repositoryRoot,
      created_at: 100,
      directory_name: 'tauri-development',
      archived_at: null,
    })
    .execute();
  await db
    .insertInto('workspaces')
    .values({
      id: WORKSPACE,
      project_id: 'dev-project',
      name: 'Development',
      branch,
      base_branch: 'main',
      worktree_path: worktreeRoot,
      status,
      source_kind: 'branch',
      source_ref: branch,
      harness: 'codex',
      port: null,
      created_at: 200,
      archived_at: null,
      pr_number: null,
      location: 'worktree',
      is_unread: 0,
      is_pinned: 1,
      jira_site: null,
      jira_issue_key: null,
      jira_issue_title: null,
      jira_issue_status: null,
      jira_attached_at: null,
      jira_refreshed_at: null,
    })
    .execute();
}
