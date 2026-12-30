// Bundled for the launcher only. Do not import this seeder from the sidecar.
import { lstat, readdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'kysely';
import { openDbAtPath, type AppDatabase } from '../db/openAtPath';
import { insertDevelopment } from './devShellOrdinaryChatSeed';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { EventsRepo } from '../db/repos/events';
import { TurnsRepo } from '../db/repos/turns';
import { DELIVERY_SESSION } from './devShellChatResume';
import { chatSamples } from './devShellChatFixture';
import { fixtureSeed, type FixtureProvider } from './devShellChatActions';

const WORKSPACE = 'dev-workspace';

async function insertConversations(
  db: AppDatabase,
  actions?: FixtureProvider,
  resume = false,
): Promise<void> {
  const contexts = new ChatContextsRepo(db);
  const turns = new TurnsRepo(db);
  const events = new EventsRepo(db);
  const research = await contexts.create({
    workspaceId: WORKSPACE,
    label: 'Research',
  });
  const delivery = await contexts.create({
    workspaceId: WORKSPACE,
    label: 'Delivery',
  });

  // The two adjacent fragments have the same timestamp. Their UUIDv7 order
  // checks the repository's tiebreak before the renderer coalesces them.
  for (const [idx, sample] of chatSamples.entries()) {
    const startedAt = 1000 + idx * 100;
    const turn = await turns.create({
      workspaceId: WORKSPACE,
      contextId: idx === 1 ? delivery.id : research.id,
      idx,
      status: 'streaming',
      ...(idx === 1 && actions ? fixtureSeed(actions) : {}),
      ...(idx === 1 && resume ? DELIVERY_SESSION : {}),
      startedAt,
    });
    const ts = startedAt + 1;
    await events.append({
      turnId: turn.id,
      event: { kind: 'user_message', text: sample.prompt },
      ts,
    });
    for (const delta of sample.fragments)
      await events.append({
        turnId: turn.id,
        event: { kind: 'text', delta },
        ts,
      });
    if (idx !== chatSamples.length - 1)
      await turns.setStatus(
        turn.id,
        idx === 1 && resume ? 'interrupted' : 'completed',
        { endedAt: ts },
      );
  }
}

export async function seedChatProfile(
  profileDir: string,
  repositoryRoot: string,
  worktreeRoot: string,
  emptyWorktreeRoot: string,
  actions?: FixtureProvider,
  resume = false,
): Promise<void> {
  if (typeof resume !== 'boolean' || (resume && actions !== undefined))
    throw new Error('Invalid chat fixture mode');
  for (const root of [
    profileDir,
    repositoryRoot,
    worktreeRoot,
    emptyWorktreeRoot,
  ]) {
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
      await insertDevelopment(db, repositoryRoot, worktreeRoot, 'working');
      const branch = 'chat-empty';
      await db
        .insertInto('workspaces')
        .values({
          id: 'dev-empty',
          project_id: 'dev-project',
          name: 'Empty',
          branch,
          base_branch: 'main',
          worktree_path: emptyWorktreeRoot,
          status: 'idle',
          source_kind: 'branch',
          source_ref: branch,
          harness: 'codex',
          port: null,
          created_at: 150,
          archived_at: null,
          pr_number: null,
          location: 'worktree',
          is_unread: 0,
          is_pinned: 0,
          jira_site: null,
          jira_issue_key: null,
          jira_issue_title: null,
          jira_issue_status: null,
          jira_attached_at: null,
          jira_refreshed_at: null,
        })
        .execute();
      await insertConversations(db, actions, resume);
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
