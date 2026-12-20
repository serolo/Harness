import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  linkSync,
  symlinkSync,
} from 'node:fs';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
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
const probe = resolve('scripts/tauri-dev-shell-ordinary-clear-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

type Turn = [string, 'streaming' | 'completed' | 'interrupted', number];

describe.skipIf(process.platform === 'win32')(
  'private ordinary clear SQLite evidence',
  () => {
    let raw: string, root: string, file: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'clear-probe-'));
      root = realpathSync(raw);
      mkdirSync(join(root, 'exit'), { mode: 0o700 });
      file = join(root, 'exit', 'app.db');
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
        [probe, sqlite, path, phase, when, join(root, 'clear.receipts')],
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

    const first: Turn = ['Alpha', 'interrupted', 1];
    const b: Turn = ['Bravo', 'interrupted', 1];

    async function capture(db: AppDatabase, scope: string, point: string) {
      const contexts = new ChatContextsRepo(db);
      const owner = (await contexts.listOrBootstrap(workspaceId))[0].id;
      const other = await contexts.create({ workspaceId, label: 'Bravo' });
      await db
        .updateTable('turns')
        .set({ context_id: other.id })
        .where('idx', '=', 1)
        .execute();
      const digest = async () =>
        createHash('sha256')
          .update(
            JSON.stringify([
              await db.selectFrom('turns').selectAll().orderBy('idx').execute(),
              await db
                .selectFrom('events')
                .selectAll()
                .orderBy('ts')
                .orderBy('id')
                .execute(),
              [],
            ]),
          )
          .digest('hex');
      const lines = ['before ' + (await digest())];
      if (point !== 'before') {
        const turns = new TurnsRepo(db);
        if (scope === 'context')
          await turns.clearContextHistory(workspaceId, owner);
        else await turns.clearWorkspaceHistory(workspaceId);
        lines.push('during ' + (await digest()));
        if (point === 'during')
          await db.updateTable('turns').set({ reverted_at: null }).execute();
        else lines.push('after');
      }
      writeFileSync(join(root, 'clear.receipts'), lines.join('\n') + '\n', {
        mode: 0o600,
      });
    }
    for (const scope of ['context', 'workspace']) {
      it.each(['before', 'during', 'after', 'ack'])(
        'requires the exact ' + scope + ' state at %s',
        async (point) => {
          await fixture('idle', [first, b], (db) => capture(db, scope, point));
          inspect(scope + '-' + point, 'barrier', 0);
          inspect(scope + '-' + point, 'exit', 0);
          inspect(
            scope +
              (point === 'before' || point === 'during' ? '-after' : '-before'),
            'exit',
            1,
          );
          if (point === 'after')
            inspect(
              (scope === 'workspace' ? 'context' : 'workspace') + '-after',
              'exit',
              1,
            );
        },
      );
    }

    const corruption: Record<string, (db: AppDatabase) => Promise<unknown>> = {
      'missing event': (db) =>
        db.deleteFrom('events').where('kind', '=', 'text').execute(),
      'changed sibling': (db) =>
        db
          .updateTable('turns')
          .set({ reverted_at: 1 })
          .where('idx', '=', 1)
          .execute(),
      'missing sibling': async (db) => {
        const sibling = db
          .selectFrom('turns')
          .select('id')
          .where('idx', '=', 1);
        await db.deleteFrom('events').where('turn_id', 'in', sibling).execute();
        await db.deleteFrom('turns').where('idx', '=', 1).execute();
      },
      'valid-looking restamp': (db) =>
        db
          .updateTable('turns')
          .set({ reverted_at: 1 })
          .where('idx', '=', 0)
          .execute(),
      'provider metadata': (db) =>
        db.updateTable('turns').set({ session_id: 'private-canary' }).execute(),
      'wrong payload': (db) =>
        db
          .updateTable('events')
          .set({ payload_json: '{"kind":"text","delta":"private-canary"}' })
          .where('kind', '=', 'text')
          .execute(),
      'hidden timestamp': (db) =>
        db
          .updateTable('turns')
          .set({ ended_at: Date.now() + 10000 })
          .where('idx', '=', 0)
          .execute(),
      'duplicated receipts': async () => {
        const f = join(root, 'clear.receipts');
        writeFileSync(f, readFileSync(f), { flag: 'a' });
      },
    };
    it.each(Object.keys(corruption))(
      'rejects %s without leaking any content',
      async (key) => {
        await fixture('idle', [first, b], async (db) => {
          await capture(db, 'context', 'after');
          await corruption[key](db);
        });
        inspect('context-after', 'exit', 1);
      },
    );
    it('rejects linked copies, linked WAL files and unknown phases', async () => {
      await fixture('idle', [first, b], (db) =>
        capture(db, 'context', 'after'),
      );
      inspect('context-fake', 'exit', 1);
      const dir = mkdtempSync(join(root, 'snapshot-'));
      const local = join(dir, 'app.db');
      copyFileSync(file, local);
      symlinkSync(file, local + '-wal');
      inspect('context-after', 'exit', 1, local);
      linkSync(file, file + '.linked');
      inspect('context-after', 'exit', 1);
    });
  },
);

describe('private WebView proof', () => {
  it('rejects forged success, stale history and a remaining Resume even after confirmation', () => {
    const driver = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-clear.js'),
      'utf8',
    );
    const { window } = new JSDOM(
      '<div data-testid="center-tabs"><div role="tab" aria-selected="true"><button>Alpha</button></div></div><button data-testid="chat-clear-context"></button><button data-testid="chat-clear-workspace" disabled></button><span data-testid="chat-clear-notice">Conversation history cleared.</span><textarea data-testid="chat-fixture-prompt"></textarea><div data-testid="chat-fixture-empty"></div><div data-testid="chat-fixture-transcript"><div data-testid="turn"></div></div><button data-testid="chat-fixture-send"></button><button data-testid="chat-fixture-resume"></button>',
    );
    try {
      const { document, Event, HTMLTextAreaElement } = window;
      Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
        value: () => [1],
      });
      const marks = new Set<string>();
      const run = runInNewContext(driver + '\n_ordinaryClear', {
        document,
        Event,
        HTMLTextAreaElement,
        performance: {
          mark: (key: string) => marks.add(key),
          getEntriesByName: (key: string) => (marks.has(key) ? [key] : []),
        },
        getComputedStyle: () => ({ visibility: 'visible' }),
      });
      const proof = () => run('context', 'reload');
      expect(proof()).toBe(0);
      const cancel = document.createElement('button'),
        confirm = document.createElement('button');
      cancel.dataset.testid = 'chat-clear-cancel';
      confirm.dataset.testid = 'chat-clear-confirm';
      confirm.textContent = 'Clear this conversation';
      document.body.append(cancel, confirm);
      expect(proof()).toBe(0);
      expect(marks.has('clearing-context-commit')).toBe(false);
      cancel.focus();
      expect(proof()).toBe(0);
      expect(marks.has('clearing-context-commit')).toBe(true);
      cancel.remove();
      confirm.remove();
      document.querySelector<HTMLButtonElement>(
        '[data-testid=chat-clear-context]',
      )!.disabled = true;
      expect(proof()).toBe(0);
      document.querySelector('[data-testid=turn]')!.remove();
      expect(proof()).toBe(0);
      document.querySelector('[data-testid=chat-fixture-resume]')!.remove();
      expect(proof()).toBe(1);
      document.querySelector('[data-testid=chat-clear-notice]')!.textContent =
        'Workspace history cleared.';
      expect(proof()).not.toBe(1);
      // The two dialogs deliberately share selectors. Once the second
      // opens, its controls must not block observing the first cancellation.
      marks.clear();
      const poll = () => run('cancel', 'exercise');
      for (const scope of ['context', 'workspace']) {
        const button = document.querySelector<HTMLButtonElement>(
          '[data-testid=chat-clear-' + scope + ']',
        )!;
        button.disabled = false;
        expect(poll()).toBe(0);
        confirm.textContent =
          scope === 'context'
            ? 'Clear this conversation'
            : 'Clear workspace history';
        document.body.append(cancel, confirm);
        cancel.focus();
        expect(poll()).toBe(0);
        expect(
          marks.has(
            'clearing-' +
              (scope === 'context' ? 'cancelA' : 'cancelAll') +
              '-commit',
          ),
        ).toBe(true);
        cancel.remove();
        confirm.remove();
      }
    } finally {
      window.close();
    }
  });
});
