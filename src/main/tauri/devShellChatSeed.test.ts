import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { LATEST_SCHEMA_VERSION } from '../db/migrations';
import { removeTestDirectory } from '../test-utils';
import { seedChatProfile } from './devShellChatSeed';

describe('launcher-owned chat seed', () => {
  let temporary: string;
  let root: string;
  let profile: string;
  function seed() {
    return seedChatProfile(
      profile,
      join(root, 'repository'),
      join(root, 'development'),
      join(root, 'empty'),
    );
  }
  beforeEach(() => {
    temporary = mkdtempSync(join(tmpdir(), 'dev-chat-seed-'));
    root = realpathSync(temporary);
    for (const name of ['profile', 'repository', 'development', 'empty'])
      mkdirSync(join(root, name));
    profile = join(root, 'profile');
  });
  afterEach(() => removeTestDirectory(temporary));
  it('seeds a checkpointed, migrated file with real turn ownership and an untouched second workspace', async () => {
    await seed();
    const file = join(profile, 'app.db');
    expect(existsSync(file + '-wal')).toBe(false);
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(
        LATEST_SCHEMA_VERSION,
      );
      expect(db.pragma('foreign_key_check')).toEqual([]);
      expect(
        db.prepare('SELECT id, status FROM workspaces ORDER BY id').all(),
      ).toEqual([
        { id: 'dev-empty', status: 'idle' },
        { id: 'dev-workspace', status: 'working' },
      ]);
      expect(
        db
          .prepare(
            'SELECT label,initial_session_id FROM chat_contexts ORDER BY position',
          )
          .all(),
      ).toEqual([
        { label: 'Research', initial_session_id: null },
        { label: 'Delivery', initial_session_id: null },
      ]);
      expect(
        db
          .prepare(
            'SELECT c.label,t.status,t.session_id FROM turns t JOIN chat_contexts c ON c.id=t.context_id WHERE t.reverted_at IS NULL ORDER BY t.idx',
          )
          .all(),
      ).toEqual([
        { label: 'Research', status: 'completed', session_id: null },
        { label: 'Delivery', status: 'completed', session_id: null },
        { label: 'Research', status: 'streaming', session_id: null },
      ]);
      expect(
        db
          .prepare('SELECT DISTINCT kind FROM events ORDER BY kind')
          .pluck()
          .all(),
      ).toEqual(['text', 'user_message']);
    } finally {
      db.close();
    }
  });
  it('never overwrites an existing database', async () => {
    await seed();
    await expect(seed()).rejects.toThrow();
  });
  it('rejects a symlink in place of a fresh DB before following it', async () => {
    const target = join(root, 'outside.db');
    symlinkSync(target, join(profile, 'app.db'));
    await expect(seed()).rejects.toThrow();
    expect(existsSync(target)).toBe(false);
  });
});
