import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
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
const probe = resolve('scripts/tauri-dev-shell-ordinary-tabs-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

type Turn = [string, 'streaming' | 'completed' | 'interrupted', number];

describe.skipIf(process.platform === 'win32')(
  'private ordinary tabs SQLite evidence',
  () => {
    let raw: string, root: string, file: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'tabs-probe-'));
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

    const first: Turn = ['Alpha', 'interrupted', 1];
    const b: Turn = ['Bravo', 'interrupted', 1];
    const follow =
      'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
    it.each(['create-before', 'last-detached', 'last-before', 'rename-before'])(
      'checks rollback for %s',
      async (phase) => {
        await fixture('idle', [first]);
        inspect(phase, 'barrier', 0);
        inspect(phase, 'exit', 0);
        inspect(phase.replace(/-.+$/, '-after'), 'barrier', 1);
      },
    );
    it('checks exact ownership, title and detached turns at the close commit', async () => {
      await fixture('idle', [first], async (db) => {
        const tabs = new ChatContextsRepo(db);
        const firstId = (await tabs.listOrBootstrap(workspaceId))[0].id;
        await tabs.create({ workspaceId });
        await tabs.close(firstId);
      });
      inspect('close-after', 'barrier', 0);
      inspect('close-after', 'exit', 0);
      inspect('last-after', 'exit', 1);
    });
    it('retains the active tab after the final frame across a generation change', async () => {
      await fixture(
        'needs_attention',
        [first, ['More', 'interrupted', 1]],
        async (db) => {
          await new ChatContextsRepo(db).create({ workspaceId });
          const copy = join(mkdtempSync(join(root, 'post-frame-')), 'app.db');
          copyFileSync(file, copy);
          copyFileSync(file + '-wal', copy + '-wal');
          inspect('post-frame', 'barrier', 0, copy);
          inspect('post-frame', 'exit', 1, copy);
          await db.updateTable('workspaces').set({ status: 'idle' }).execute();
        },
      );
      inspect('post-frame', 'exit', 0);
      inspect('background', 'exit', 1);
    });
    it('verifies replacement without deleting events', async () => {
      await fixture('idle', [first], async (db) => {
        const tabs = new ChatContextsRepo(db);
        await tabs.close((await tabs.listOrBootstrap(workspaceId))[0].id);
        await tabs.listOrBootstrap(workspaceId);
      });
      inspect('last-after', 'exit', 0);
      inspect('bounds', 'exit', 1);
    });
    const interleave = async (db: AppDatabase) => {
      const repo = new ChatContextsRepo(db);
      const original = (await repo.listOrBootstrap(workspaceId))[0].id;
      const other = await repo.create({ workspaceId, label: 'Custom' });
      await db
        .updateTable('turns')
        .set({ context_id: other.id })
        .where('idx', 'in', [1, 4])
        .execute();
      await repo.close(original);
    };
    const rows: Turn[] = [
      first,
      b,
      [follow, 'interrupted', 1],
      [follow, 'completed', 4],
      ['Bravo next', 'completed', 4],
    ];
    it('requires both retained turns and a subsequent Send with its original global index', async () => {
      await fixture('idle', rows, interleave);
      inspect('exercise', 'exit', 0);
    });
    it('validates the WAL at the Resume crash before reconciliation', async () => {
      await fixture(
        'working',
        [first, b, [follow, 'streaming', 1]],
        async (db) => {
          const tab = await new ChatContextsRepo(db).create({
            workspaceId,
            label: 'Bravo',
          });
          await db
            .updateTable('turns')
            .set({ context_id: tab.id })
            .where('idx', '=', 1)
            .execute();
          const copy = join(mkdtempSync(join(root, 'snapshot-')), 'app.db');
          copyFileSync(file, copy);
          copyFileSync(file + '-wal', copy + '-wal');
          inspect('resume', 'barrier', 0, copy);
          inspect('resume', 'exit', 1, copy);
        },
      );
    });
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
        await fixture('idle', rows, async (db) => {
          await interleave(db);
          await corruptions[key](db);
        });
        inspect('exercise', 'exit', 1);
      },
    );

    it('rejects a hard-linked snapshot or linked WAL', async () => {
      await fixture('idle', [first]);
      const other = join(mkdtempSync(join(root, 'copy-')), 'app.db');
      copyFileSync(file, other);
      symlinkSync(file, other + '-wal');
      inspect('last-before', 'exit', 1, other);
      linkSync(file, file + '.other');
      inspect('last-before', 'exit', 1);
    });
  },
);
describe('private WebView proof', () => {
  it.each([
    'missing Send',
    'missing Resume',
    'disabled Send',
    'disabled Resume',
    'hidden Send',
    'hidden Resume',
    'wrong history',
    'enabled New',
  ])(
    'waits for granted sibling controls without activating them (%s)',
    (fault) => {
      const driver = readFileSync(
        resolve('scripts/tauri-workflow/ordinary-tabs.js'),
        'utf8',
      );
      const { window } = new JSDOM(`
      <div data-testid="center-tabs">
        <div role="tab" aria-selected="true" aria-label="Alpha interrupted"><button>Alpha</button></div>
        <div role="tab" aria-selected="false" aria-label="Custom streaming"><button id="back">Custom</button></div>
      </div>
      <button data-testid="chat-new" disabled></button>
      <textarea data-testid="chat-fixture-prompt">Draft pending</textarea>
      <div data-testid="chat-fixture-transcript"><div data-testid="turn" data-status="interrupted">
        <div data-testid="chat-user-message-bubble">Alpha</div>
        <div data-testid="chat-text">Development</div>
      </div></div>
      <div data-testid="chat-fixture-interrupted"></div>
      <button data-testid="chat-fixture-send">Send</button>
      <button data-testid="chat-fixture-resume">Resume</button>
    `);
      try {
        const { document, Event, KeyboardEvent, HTMLTextAreaElement } = window;
        Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
          value: () => [1],
        });
        const marks = new Set(['tabs-switch', 'tabs-tofirst']);
        const actions: string[] = [];
        document.addEventListener('keydown', () => actions.push('key'));
        document.addEventListener('click', (e) =>
          actions.push((e.target as Element).id),
        );
        const run = runInNewContext(driver + '\n_ordinaryTabs', {
          document,
          Event,
          HTMLTextAreaElement,
          KeyboardEvent,
          performance: {
            mark: (key: string) => marks.add(key),
            getEntriesByName: (key: string) => (marks.has(key) ? [key] : []),
          },
          getComputedStyle: () => ({ visibility: 'visible' }),
        });
        const button = (name: string) =>
          document.querySelector<HTMLButtonElement>(
            `[data-testid="chat-${name}"]`,
          )!;
        const target = button(
          fault.endsWith('Send') ? 'fixture-send' : 'fixture-resume',
        );
        const bubble = document.querySelector(
          '[data-testid="chat-user-message-bubble"]',
        )!;
        if (fault.startsWith('missing')) target.remove();
        if (fault.startsWith('hidden')) target.hidden = true;
        if (fault.startsWith('disabled')) target.disabled = true;
        if (fault === 'wrong history') bubble.textContent = 'Bravo';
        if (fault === 'enabled New') button('new').disabled = false;
        const outcome = run('switch', 'exercise');
        expect(actions).toEqual([]);
        expect(marks.has('tabs-back')).toBe(false);
        if (fault === 'wrong history' || fault === 'enabled New') {
          expect(outcome).not.toBe(1);
          return;
        }
        expect(outcome).toBe(0);
        if (!target.isConnected) document.body.append(target);
        target.disabled = false;
        target.hidden = false;
        expect(run('switch', 'exercise')).toBe(0);
        expect(actions).toEqual(['back']);
        expect(document.querySelector('textarea')!.value).toBe('Draft pending');
      } finally {
        window.close();
      }
    },
  );

  it('requires a real New control, a selected tab and an empty composer before any action', () => {
    const driver = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-tabs.js'),
      'utf8',
    );
    const { window } = new JSDOM(
      '<div data-testid="center-tabs"><div role="tab" aria-selected="true"><button>Untitled</button></div></div><button data-testid="chat-new"></button><div data-testid="chat-fixture-notice">Offline simulated chat</div><textarea data-testid="chat-fixture-prompt"></textarea><div data-testid="chat-fixture-empty"></div><div data-testid="chat-fixture-transcript"></div><button data-testid="chat-fixture-send"></button>',
    );
    try {
      const { document, Event, HTMLTextAreaElement } = window;
      Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
        value: () => [1],
      });
      const marks = new Set<string>();
      const run = runInNewContext(driver + '\n_ordinaryTabs', {
        document,
        Event,
        HTMLTextAreaElement,
        performance: {
          mark: (key: string) => marks.add(key),
          getEntriesByName: (key: string) => (marks.has(key) ? [key] : []),
        },
        getComputedStyle: () => ({ visibility: 'visible' }),
      });
      const tab = document.querySelector('[role=tab]')!;
      expect(run('empty', 'bounds')).toBe(1);
      expect(run('add2', 'bounds')).toBe(0);
      expect(run('add2', 'bounds')).toBe(0);
      const second = tab.cloneNode(true) as Element;
      tab.after(second);
      second.setAttribute('aria-selected', 'false');
      expect(run('add2', 'bounds')).toBe(0);
      tab.setAttribute('aria-selected', 'false');
      second.setAttribute('aria-selected', 'true');
      expect(run('add2', 'bounds')).toBe(1);
      document.querySelector('textarea')!.value = 'draft from another tab';
      expect(run('add2', 'bounds')).toBe(0);
    } finally {
      window.close();
    }
  });
});
