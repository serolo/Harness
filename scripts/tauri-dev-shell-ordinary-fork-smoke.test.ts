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
const probe = resolve('scripts/tauri-dev-shell-ordinary-fork-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

describe.skipIf(process.platform === 'win32')(
  'private ordinary fork SQLite evidence',
  () => {
    let raw: string, root: string, file: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'fork-probe-'));
      root = realpathSync(raw);
      mkdirSync(join(root, 'exit'), { mode: 0o700 });
      file = join(root, 'exit', 'app.db');
    });
    afterEach(() => removeTestDirectory(raw));

    async function fixture(
      action: string,
      point: string,
      tamper?: (db: AppDatabase) => Promise<unknown>,
    ) {
      const db = openDbAtPath(file);
      const lines: string[] = [];
      try {
        await insertDevelopment(db, root, root, 'idle');
        const tabs = new ChatContextsRepo(db);
        await tabs.create({ workspaceId });
        const capture = async (stage: string) => {
          lines.push(
            stage +
              ' ' +
              createHash('sha256')
                .update(
                  JSON.stringify([
                    await db
                      .selectFrom('chat_contexts')
                      .selectAll()
                      .orderBy('position')
                      .execute(),
                    await db
                      .selectFrom('turns')
                      .selectAll()
                      .orderBy('idx')
                      .execute(),
                    await db
                      .selectFrom('events')
                      .selectAll()
                      .orderBy('ts')
                      .orderBy('id')
                      .execute(),
                    await db.selectFrom('checkpoints').selectAll().execute(),
                  ]),
                )
                .digest('hex'),
          );
        };
        const commits = point === 'ack' || point === 'after';
        await capture('example-before');
        if (action === 'example' && !commits) {
          if (point === 'during')
            lines.push('example-during ' + 'a'.repeat(64));
        } else {
          const source = await tabs.create({
            workspaceId,
            label: 'Offline fork example',
          });
          const turns = new TurnsRepo(db);
          const turn = await turns.create({
            workspaceId,
            contextId: source.id,
            idx: 0,
            mode: 'default',
            status: 'streaming',
            harness: 'codex',
            model: 'offline-example-v1',
          });
          const initialSessionId =
            'offline48-' +
            createHash('sha256')
              .update('harness/offline48/' + turn.id)
              .digest('hex');
          await turns.setSessionId(turn.id, initialSessionId);
          const events = new EventsRepo(db);
          const target = { turnId: turn.id, ts: turn.startedAt };
          await events.append({
            ...target,
            event: {
              kind: 'user_message',
              text: 'Show an offline fork example.',
            },
          });
          for (const delta of fragments)
            await events.append({ ...target, event: { kind: 'text', delta } });
          await turns.setStatus(turn.id, 'completed', {
            endedAt: turn.startedAt,
          });
          await capture('example-during');
          lines.push('example-after');
          if (action === 'fork') {
            await capture('fork-before');
            if (commits) {
              await tabs.create({
                workspaceId,
                label: 'Forked chat',
                forkSession: true,
                initialSessionId,
                initialHarness: 'codex',
                initialModel: 'offline-example-v1',
              });
              await capture('fork-during');
              lines.push('fork-after');
            } else if (point === 'during')
              lines.push('fork-during ' + 'b'.repeat(64));
          }
        }
        writeFileSync(join(root, 'fork.receipts'), lines.join('\n') + '\n', {
          mode: 0o600,
        });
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
        [probe, sqlite, path, phase, when, join(root, 'fork.receipts')],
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

    for (const action of ['example', 'fork']) {
      it.each(['before', 'during', 'after', 'ack'])(
        'requires exact ' + action + ' rows at %s',
        async (point) => {
          await fixture(action, point);
          inspect(action + '-' + point, 'barrier', 0);
          inspect(action + '-' + point, 'exit', 0);
          inspect(
            action +
              (['before', 'during'].includes(point) ? '-after' : '-during'),
            'exit',
            1,
          );
          inspect(
            (action === 'example' ? 'fork' : 'example') + '-' + point,
            'exit',
            1,
          );
        },
      );
    }
    const mutations: Record<string, (db: AppDatabase) => Promise<unknown>> = {
      'altered event': (db) =>
        db.updateTable('events').set({ payload_json: '{}' }).execute(),
      'missing event': (db) =>
        db.deleteFrom('events').where('kind', '=', 'text').execute(),
      'consumed seed': (db) =>
        db.updateTable('chat_contexts').set({ fork_session: 0 }).execute(),
      'wrong tuple': (db) =>
        db
          .updateTable('chat_contexts')
          .set({ initial_model: 'canary' })
          .where('position', '=', 2)
          .execute(),
      'duplicate child': async (db) => {
        const row = await db
          .selectFrom('chat_contexts')
          .selectAll()
          .where('position', '=', 2)
          .executeTakeFirstOrThrow();
        await new ChatContextsRepo(db).create({
          workspaceId,
          initialHarness: 'codex',
          initialModel: row.initial_model,
          initialSessionId: row.initial_session_id,
          forkSession: true,
          label: row.label,
        });
      },
      'copied transcript': async (db) => {
        const tabs = await new ChatContextsRepo(db).listOrBootstrap(
          workspaceId,
        );
        const turn = await new TurnsRepo(db).create({
          workspaceId,
          idx: 1,
          contextId: tabs[2].id,
          status: 'streaming',
        });
        await new EventsRepo(db).append({
          turnId: turn.id,
          ts: turn.startedAt,
          event: {
            kind: 'user_message',
            text: 'Show an offline fork example.',
          },
        });
      },
      'unauthorized stream': (db) =>
        db.updateTable('workspaces').set({ status: 'working' }).execute(),
      'changed tab identity': (db) =>
        db.updateTable('chat_contexts').set({ created_at: 17 }).execute(),
      'omitted checkpoint': async (db) => {
        const row = await db
          .selectFrom('turns')
          .selectAll()
          .executeTakeFirstOrThrow();
        await db
          .insertInto('checkpoints')
          .values({
            id: '01923456-aaaa-7abc-8bcd-0123456789ac',
            turn_id: row.id,
            workspace_id: workspaceId,
            ref_name: 'refs/checkpoints/dev-workspace/0',
            sha: 'c'.repeat(40),
            created_at: 123,
          })
          .execute();
        const digest = createHash('sha256')
          .update(
            JSON.stringify([
              await db
                .selectFrom('chat_contexts')
                .selectAll()
                .orderBy('position')
                .execute(),
              await db.selectFrom('turns').selectAll().orderBy('idx').execute(),
              await db
                .selectFrom('events')
                .selectAll()
                .orderBy('ts')
                .orderBy('id')
                .execute(),
              await db.selectFrom('checkpoints').selectAll().execute(),
            ]),
          )
          .digest('hex');
        const path = join(root, 'fork.receipts');
        writeFileSync(
          path,
          readFileSync(path, 'utf8').replace(
            /fork-during [a-f0-9]{64}/u,
            'fork-during ' + digest,
          ),
        );
        await db.deleteFrom('checkpoints').execute();
      },
    };
    it.each(Object.keys(mutations))(
      'rejects %s without reporting data',
      async (key) => {
        await fixture('fork', 'after', mutations[key]);
        inspect('fork-after', 'exit', 1);
      },
    );
    it('rejects linked copies, linked WAL files and unknown phases', async () => {
      await fixture('fork', 'after');
      inspect('fork-fake', 'exit', 1);
      const dir = mkdtempSync(join(root, 'snapshot-'));
      const local = join(dir, 'app.db');
      copyFileSync(file, local);
      symlinkSync(file, local + '-wal');
      inspect('fork-after', 'exit', 1, local);
      linkSync(file, file + '.linked');
      inspect('fork-after', 'exit', 1);
    });
  },
);

describe('private WebView proof', () => {
  it('refuses forged success until the pending notice, empty transcript and disabled Send agree', () => {
    const driver = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-fork.js'),
      'utf8',
    );
    const { window } = new JSDOM(
      '<form><div data-testid="center-tabs"><div role="tab"><button>Alpha</button></div><div role="tab"><button>Offline fork example</button></div><div role="tab" aria-selected="true"><button>Forked chat</button></div></div><button data-testid="chat-clear-context" disabled></button><textarea data-testid="chat-fixture-prompt"></textarea><div data-testid="chat-fixture-empty"><span data-testid="chat-fixture-pending">Pending offline fork — execution unavailable.</span></div><div data-testid="chat-fixture-transcript"><div data-testid="turn"></div></div><button data-testid="chat-fixture-send"></button><button data-testid="chat-fixture-resume"></button></form>',
    );
    try {
      const { document } = window;
      Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
        value: () => [1],
      });
      const marks = new Set<string>();
      const run = runInNewContext(driver + '\n_ordinaryFork', {
        document,
        Event: window.Event,
        KeyboardEvent: window.KeyboardEvent,
        HTMLTextAreaElement: window.HTMLTextAreaElement,
        HTMLInputElement: window.HTMLInputElement,
        performance: {
          mark: (key: string) => marks.add(key),
          getEntriesByName: (key: string) => (marks.has(key) ? [key] : []),
        },
        getComputedStyle: () => ({ visibility: 'visible' }),
      });
      const proof = () => run('fork', 'exercise');
      expect(proof()).toBe(0);
      marks.add('forking-fork');
      expect(proof()).toBe(0);
      document.querySelector('[data-testid=turn]')!.remove();
      expect(proof()).toBe(0);
      document.querySelector('[data-testid=chat-fixture-resume]')!.remove();
      expect(proof()).toBe(0);
      document.querySelector<HTMLButtonElement>(
        '[data-testid=chat-fixture-send]',
      )!.disabled = true;
      expect(proof()).toBe(0);
      const send = document.querySelector<HTMLButtonElement>(
        '[data-testid=chat-fixture-send]',
      )!;
      const hint = document.querySelector(
        '[data-testid=chat-fixture-pending]',
      )!;
      send.textContent = 'Send first message';
      send.type = 'button';
      expect(proof()).toBe(0);
      hint.textContent =
        'Pending offline fork. Sending the first message uses the branch point once.';
      expect(proof()).toBe(1);
      marks.add('forking-again');
      const input = document.querySelector('textarea')!;
      input.value = 'stale';
      send.disabled = false;
      expect(run('again', 'exercise')).toBe(253);
      input.value = '';
      send.disabled = true;
      expect(run('again', 'exercise')).toBe(0);
      expect(run('again', 'exercise')).toBe(0);
      send.disabled = false;
      expect(run('again', 'exercise')).toBe(1);
      // During rename, the existing pending draft survives but first Send
      // is temporarily disabled until the confirmed readback.
      marks.add('forking-child-again');
      marks.add('forking-renameCustom');
      const edit = document.createElement('input');
      edit.dataset.testid = 'chat-context-name-input';
      edit.value = 'Forked chat';
      const tab = document.querySelector('[aria-selected=true]')!;
      tab.replaceChildren(edit);
      send.disabled = true;
      expect(run('rename', 'exercise')).toBe(0);
      expect(edit.value).toBe('Custom');
      expect(run('rename', 'exercise')).toBe(0);
      expect(marks.has('forking-saveCustom')).toBe(true);
      const renamed = document.createElement('button');
      renamed.textContent = 'Custom';
      tab.replaceChildren(renamed);
      expect(run('rename', 'exercise')).toBe(0);
      send.disabled = false;
      expect(run('rename', 'exercise')).toBe(1);
      marks.add('forking-orphan');
      hint.textContent =
        'Pending offline fork — execution unavailable. The source is unavailable.';
      input.value = '';
      expect(run('orphan', 'exercise')).toBe(0);
      send.type = 'submit';
      send.textContent = 'Send';
      send.disabled = true;
      expect(run('orphan', 'exercise')).toBe(0);
      expect(run('orphan', 'exercise')).toBe(0);
      expect(run('orphan', 'exercise')).toBe(1);
      document.querySelector(
        '[data-testid=chat-fixture-pending]',
      )!.textContent = 'Fork ready.';
      expect(proof()).toBe(0);
    } finally {
      window.close();
    }
  });
});
