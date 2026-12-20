import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  linkSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDbAtPath, type AppDatabase } from '../src/main/db/openAtPath';
import { ChatContextsRepo } from '../src/main/db/repos/chatContexts';
import { TurnsRepo } from '../src/main/db/repos/turns';
import { EventsRepo } from '../src/main/db/repos/events';
import { insertDevelopment } from '../src/main/tauri/devShellOrdinaryChatSeed';
import { removeTestDirectory } from '../src/main/test-utils';

const workspaceId = 'dev-workspace';
const probe = resolve('scripts/tauri-dev-shell-ordinary-chat-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

type Turn = [string, 'streaming' | 'completed' | 'interrupted', number];

describe.skipIf(process.platform === 'win32')(
  'private ordinary chat SQLite evidence',
  () => {
    let raw: string, root: string, file: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'chat-probe-'));
      root = realpathSync(raw);
      file = join(root, 'app.db');
    });
    afterEach(() => removeTestDirectory(raw));

    async function fixture(
      status: 'idle' | 'working' | 'needs_attention',
      turns: Turn[],
      tamper?: (db: AppDatabase) => Promise<unknown>,
    ) {
      const db = openDbAtPath(file);
      try {
        await insertDevelopment(db, root, root, 'idle');
        await db
          .updateTable('workspaces')
          .set({ status })
          .where('id', '=', workspaceId)
          .execute();
        const tab = await new ChatContextsRepo(db).create({
          workspaceId,
          label: turns[0]?.[0],
        });
        const saved = new TurnsRepo(db);
        const events = new EventsRepo(db);
        for (const [idx, [text, state, parts]] of turns.entries()) {
          const startedAt = tab.createdAt + idx * 10;
          const turn = await saved.create({
            workspaceId,
            contextId: tab.id,
            idx,
            status: 'streaming',
            mode: 'default',
            startedAt,
          });
          await events.append({
            turnId: turn.id,
            ts: startedAt,
            event: { kind: 'user_message', text },
          });
          for (const [i, delta] of fragments.slice(0, parts).entries())
            await events.append({
              turnId: turn.id,
              ts: startedAt + i + 1,
              event: { kind: 'text', delta },
            });
          if (state !== 'streaming')
            await saved.setStatus(turn.id, state, { endedAt: startedAt + 6 });
        }
        await tamper?.(db);
      } finally {
        await db.destroy();
      }
    }
    function inspect(
      phase: string,
      when: string,
      expected: number,
      path = file,
    ) {
      const before = readFileSync(path);
      const result = spawnSync(
        process.execPath,
        [probe, sqlite, path, phase, when],
        {
          timeout: 4000,
          maxBuffer: 4096,
          encoding: 'utf8',
          env: { ELECTRON_RUN_AS_NODE: '1', TMPDIR: tmpdir(), HOME: root },
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('');
      expect(result.status).toBe(expected);
      expect(readFileSync(path).equals(before)).toBe(true);
    }
    it.each([
      ['before', 'idle', []],
      ['started', 'working', [['Sample crash', 'streaming', 0]]],
      ['delta', 'working', [['Sample crash', 'streaming', 1]]],
      ['terminal', 'needs_attention', [['Sample crash', 'completed', 4]]],
    ] as [string, Parameters<typeof fixture>[0], Turn[]][])(
      'accepts only the committed prefix at %s',
      async (phase, status, turns) => {
        await fixture(status, turns);
        inspect(phase, 'barrier', 0);
        inspect(phase === 'started' ? 'delta' : 'started', 'barrier', 1);
        inspect(phase, 'exit', 1);
      },
    );
    it.each([
      ['before', []],
      ['started', [['Sample crash', 'interrupted', 0]]],
      ['delta', [['Sample crash', 'interrupted', 1]]],
      ['terminal', [['Sample crash', 'completed', 4]]],
    ] as [string, Turn[]][])(
      'requires one subsequent send after %s',
      async (phase, prior) => {
        await fixture('idle', [...prior, ['Sample next', 'completed', 4]]);
        inspect(phase, 'exit', 0);
        inspect(phase, 'barrier', 1);
      },
    );
    it('distinguishes completed and interrupted turns including shutdown', async () => {
      await fixture('needs_attention', [
        ['Sample one', 'completed', 4],
        ['Sample two', 'interrupted', 1],
        ['Sample force', 'interrupted', 1],
        ['Sample reload', 'interrupted', 1],
        ['Sample next', 'completed', 4],
        ['Sample shutdown', 'interrupted', 1],
      ]);
      inspect('workflow', 'exit', 0);
      inspect('workflow', 'barrier', 1);
    });
    const full: Turn = ['Synthetic comparison', 'completed', 4];
    const corruptions: Record<string, (db: AppDatabase) => Promise<unknown>> = {
      metadata: (db) =>
        db.updateTable('turns').set({ session_id: 'private-canary' }).execute(),
      owner: (db) =>
        db.updateTable('turns').set({ context_id: null }).execute(),
      'extra tab': (db) => new ChatContextsRepo(db).create({ workspaceId }),
      'missing deltas': (db) =>
        db.deleteFrom('events').where('kind', '=', 'text').execute(),
      'wrong payload': (db) =>
        db
          .updateTable('events')
          .set({
            payload_json: '{"kind":"user_message","text":"private-canary"}',
          })
          .where('kind', '=', 'user_message')
          .execute(),
      'late events': (db) =>
        db
          .updateTable('events')
          .set({ ts: 0 })
          .where('kind', '=', 'text')
          .execute(),
    };
    it.each(Object.keys(corruptions))(
      'fails without leaking content on %s',
      async (key) => {
        await fixture('idle', [full], corruptions[key]);
        inspect('visible', 'exit', 1);
      },
    );
    it('rejects a second turn even if the first one is correct', async () => {
      await fixture('idle', [full, full]);
      inspect('missing', 'exit', 1);
    });
    it('rejects wrong phases, links and foreign WAL paths', async () => {
      await fixture('idle', [full]);
      inspect('visible', 'exit', 0);
      inspect('missing', 'exit', 0);
      inspect('unknown', 'exit', 1);
      const other = join(mkdtempSync(join(root, 'copy-')), 'app.db');
      copyFileSync(file, other);
      symlinkSync(file, other + '-wal');
      inspect('visible', 'exit', 1, other);
    });
    it('validates committed rows present only in a copied WAL', async () => {
      await fixture('working', [['Sample crash', 'streaming', 1]], async () => {
        const copied = join(mkdtempSync(join(root, 'barrier-')), 'app.db');
        copyFileSync(file, copied);
        copyFileSync(file + '-wal', copied + '-wal');
        inspect('delta', 'barrier', 0, copied);
      });
    });
    it('keeps an interrupted checkout loss separate from a normal completion', async () => {
      await fixture('needs_attention', [['Sample checkout', 'interrupted', 1]]);
      inspect('checkout', 'exit', 0);
      inspect('visible', 'exit', 1);
    });
    it('rejects a hard-linked snapshot', async () => {
      await fixture('idle', [full]);
      linkSync(file, file + '.other');
      inspect('visible', 'exit', 1);
    });
  },
);
