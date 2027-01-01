// Test-only oracle. Exchange closed synthetic copies through pipes, never caller-supplied paths.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Sqlite from 'better-sqlite3';
import { migration0001Core } from '../../src/main/db/migrations/0001_core';
import { migration0003TurnsEvents } from '../../src/main/db/migrations/0003_turns_events';
import { migration0005DiffReview } from '../../src/main/db/migrations/0005_diff_review';
import { migration0006Integrations } from '../../src/main/db/migrations/0006_integrations';
import { migration0007WorkspacePr } from '../../src/main/db/migrations/0007_workspace_pr';
import { migration0008ScheduledTasks } from '../../src/main/db/migrations/0008_scheduled_tasks';
import { migration0011ProjectSettings } from '../../src/main/db/migrations/0011_project_settings';
import {
  openCurrentSchemaReadOnly,
  openDbAtPath,
} from '../../src/main/db/openAtPath';
import { insertDevelopment } from '../../src/main/tauri/devShellOrdinaryChatSeed';

function legacy(path: string) {
  const db = new Sqlite(path);
  try {
    // Sibling 0008 advanced the marker without adding location. A branch
    // created project_settings ahead of the knowledge budget migration.
    for (const migration of [
      migration0001Core,
      migration0003TurnsEvents,
      migration0005DiffReview,
      migration0006Integrations,
      migration0007WorkspacePr,
      migration0008ScheduledTasks,
      migration0011ProjectSettings,
    ])
      migration.up(db);
    db.exec(`
      INSERT INTO projects VALUES ('p','Example','none','main','/synthetic/repository',1);
      INSERT INTO workspaces(id,project_id,name,branch,base_branch,status,harness,created_at)
        VALUES ('w','p','Legacy','topic','main','idle','codex',2);
      INSERT INTO turns(id,workspace_id,idx,status,started_at)
        VALUES ('manual','w',0,'completed',3), ('task','w',1,'completed',4);
      INSERT INTO scheduled_tasks(id,workspace_id,prompt,state,origin,turn_id,created_at,updated_at)
        VALUES ('a','w','first','done','user','task',3,4), ('b','w','second','pending','user',NULL,4,5);
      INSERT INTO project_settings VALUES ('p','{"knowledge":{"search":{"max_context_tokens":12000}}}',5);
      CREATE TRIGGER keep_history BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'preserve'); END;
      PRAGMA user_version = 8;
    `);
  } finally {
    db.close();
  }
}

async function snapshot(path: string) {
  const reader = openCurrentSchemaReadOnly(path);
  try {
    assert.equal(
      (await reader.selectFrom('workspaces').select('id').execute()).length,
      1,
    );
  } finally {
    await reader.destroy();
  }
  const db = new Sqlite(path, { readonly: true });
  try {
    assert.equal(db.pragma('user_version', { simple: true }), 28);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    const schema = db
      .prepare(
        'SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name',
      )
      .all() as { type: string; name: string; sql: string | null }[];
    const rows: Record<string, Record<string, unknown>[]> = {};
    for (const object of schema) {
      if (object.type !== 'table') continue;
      assert.match(object.name, /^[a-zA-Z0-9_]+$/);
      rows[object.name] = db
        .prepare(`SELECT * FROM "${object.name}" ORDER BY rowid`)
        .all() as Record<string, unknown>[];
    }
    // Version 16 generates one identity per legacy workspace. Substitute
    // only after checking its ownership and the task exclusion.
    if (rows.workspaces[0].id === 'w') {
      assert.equal(rows.chat_contexts.length, 1);
      const context = rows.chat_contexts[0];
      assert.match(
        String(context.id),
        /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
      );
      assert(
        Number.isSafeInteger(context.created_at) &&
          Number(context.created_at) > 0,
      );
      assert.equal(rows.turns[0].context_id, context.id);
      assert.equal(rows.turns[1].context_id, null);
      context.id = rows.turns[0].context_id = 'generated';
      context.created_at = 0;
    }
    return { schema, rows };
  } finally {
    db.close();
  }
}

async function run() {
  const mode = process.argv[2];
  assert.equal(process.argv.length, 3);
  const root = mkdtempSync(join(tmpdir(), 'harness-storage-'));
  const path = join(root, 'app.db');
  try {
    if (mode === 'legacy') legacy(path);
    else {
      assert(mode === 'fresh' || mode === 'upgrade' || mode === 'check');
      if (mode !== 'fresh') {
        const bytes = readFileSync(0);
        assert(bytes.length > 0 && bytes.length < 4 * 1024 * 1024);
        writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
      }
      const before = mode === 'check' ? await snapshot(path) : undefined;
      const db = openDbAtPath(path);
      try {
        // Kysely must acquire the connection for destroy() to flush the WAL.
        await db.selectFrom('projects').select('id').execute();
        if (mode === 'fresh')
          await db
            .transaction()
            .execute((tx) =>
              insertDevelopment(
                tx,
                '/synthetic/repository',
                '/synthetic/development',
                'idle',
              ),
            );
      } finally {
        await db.destroy();
      }
      if (before) {
        assert.deepEqual(await snapshot(path), before);
        process.stdout.write(JSON.stringify(before));
        return;
      }
    }
    process.stdout.write(readFileSync(path));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await run();
