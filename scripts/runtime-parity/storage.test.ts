import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { expect, it, vi } from 'vitest';
import { openDbAtPath } from '../../src/main/db/openAtPath';
import { TurnsRepo } from '../../src/main/db/repos/turns';
import { WorkspacesRepo } from '../../src/main/db/repos/workspaces';
import { WorkspaceStatusManager } from '../../src/main/workspace/status';
import expected from './recovery.json';

it('matches the shared Rust startup fixture using the Node recovery repositories', async () => {
  const db = openDbAtPath(':memory:');
  const now = vi.spyOn(Date, 'now').mockReturnValue(200);
  try {
    // Fixed INSERT statements shared with the Rust recovery test.
    const fixture = readFileSync(
      new URL('./recovery.sql', import.meta.url),
      'utf8',
    );
    for (const statement of fixture.split(';')) {
      if (statement.trim()) await sql.raw(statement).execute(db);
    }
    await db.transaction().execute(async (tx) => {
      const workspaces = new WorkspacesRepo(tx);
      const statuses = new WorkspaceStatusManager(workspaces, () => {});
      const affected = await new TurnsRepo(tx).reconcileInterruptedChats();
      expect(affected.sort()).toEqual(['idle', 'old', 'w']);
      for (const id of affected) {
        const item = await workspaces.getById(id);
        if (item?.status === 'working' && item.archivedAt === null)
          await statuses.setStatus(id, 'needs_attention');
      }
    });
    const turns = await db
      .selectFrom('turns')
      .select(['id', 'status', 'ended_at'])
      .orderBy('id')
      .execute();
    const workspaces = await db
      .selectFrom('workspaces')
      .select(['id', 'status'])
      .orderBy('id')
      .execute();
    expect(turns.map((t) => [t.id, t.status, t.ended_at])).toEqual(
      expected.turns,
    );
    expect(workspaces.map((w) => [w.id, w.status])).toEqual(
      expected.workspaces,
    );
    expect(await new TurnsRepo(db).reconcileInterruptedChats()).toEqual([]);
  } finally {
    now.mockRestore();
    await db.destroy();
  }
});
