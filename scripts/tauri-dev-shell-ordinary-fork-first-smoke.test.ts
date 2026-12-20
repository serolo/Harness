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
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDbAtPath, type AppDatabase } from '../src/main/db/openAtPath';
import { ChatContextsRepo } from '../src/main/db/repos/chatContexts';
import { TurnsRepo } from '../src/main/db/repos/turns';
import { EventsRepo } from '../src/main/db/repos/events';
import { insertDevelopment } from '../src/main/tauri/devShellOrdinaryChatSeed';
import { removeTestDirectory } from '../src/main/test-utils';

const workspaceId = 'dev-workspace';
const probe = resolve('scripts/tauri-dev-shell-ordinary-fork-first-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

// Compile the actual private verifier without linking a WebView or Tauri.
// The package proof runs on Apple silicon. Other Electron hosts do not
// require a Rust toolchain for this suite.
it.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')(
  'checks authenticated Rust crash prefixes and accepts attention only at the final commit',
  () => {
    const source = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-fork-first.rs'),
      'utf8',
    ).split(/^fn ordinary_fork_first\(/m);
    expect(source).toHaveLength(2);
    const cases = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-fork-first-trace.test.rs'),
      'utf8',
    );
    const root = mkdtempSync(join(tmpdir(), 'first-trace-'));
    try {
      const binary = join(root, 'trace-tests');
      const compile = spawnSync(
        'rustc',
        ['--test', '--edition=2021', '-', '-o', binary],
        {
          encoding: 'utf8',
          input: ['type Check<T> = Result<T, ()>;', source[0], cases].join(
            '\n',
          ),
          timeout: 15000,
        },
      );
      expect(compile.error).toBeUndefined();
      expect(compile.status, compile.stderr).toBe(0);
      const test = spawnSync(binary, ['--test-threads=1'], {
        encoding: 'utf8',
        timeout: 3000,
      });
      expect(test.error).toBeUndefined();
      expect(test.status, test.stdout + test.stderr).toBe(0);
      expect(test.stdout).toContain('2 passed');
    } finally {
      removeTestDirectory(root);
    }
  },
  20000,
);

describe('private first Send WebView observations', () => {
  const driver = readFileSync(
    resolve('scripts/tauri-workflow/ordinary-fork-first.js'),
    'utf8',
  );
  const page = () => {
    const tab = (label: string, i: number) =>
      `<div role="tab" aria-selected="${i === 2}" aria-busy="${i === 0 || i === 2}"><button>${label}</button><span data-testid="chat-tab-status" aria-hidden="true"></span></div>`;
    const { window } = new JSDOM(`
      <div data-testid="center-tabs">${['Alpha', 'Offline fork example', 'Forked chat', 'Untitled'].map(tab).join('')}</div>
      <button data-testid="chat-new" disabled>New</button>
      <textarea data-testid="chat-fixture-prompt" readonly></textarea>
      <button data-testid="chat-fixture-stop">Stop</button>
      <div data-testid="chat-fixture-transcript">
       <div data-testid="turn" data-status="streaming">
        <span data-testid="chat-user-message-bubble">Bravo</span>
        <span data-testid="chat-text">Development </span>
       </div>
      </div>
    `);
    const { document, HTMLTextAreaElement, Event, KeyboardEvent } = window;
    const marks = new Set<string>();
    Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
      value: () => [1],
    });
    const run = runInNewContext(driver + '\n_ordinaryForkFirst', {
      document,
      HTMLTextAreaElement,
      Event,
      KeyboardEvent,
      performance: {
        mark: (key: string) => marks.add(key),
        getEntriesByName: (key: string) => (marks.has(key) ? [{}] : []),
      },
      getComputedStyle: (node: HTMLElement) => ({
        visibility: node.style.visibility || 'visible',
      }),
    }) as (step: string, phase: string) => number;
    return { window, document, run };
  };
  const faults: Record<string, (doc: Document) => void> = {
    'extra parent history': (d) => {
      const current = d.querySelector('[data-testid=turn]')!;
      const source = current.cloneNode(true) as HTMLElement;
      source.dataset.status = 'completed';
      source.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent = 'Show an offline fork example.';
      current.before(source);
    },
    'duplicate literal': (d) => {
      const prompt = d.querySelector('[data-testid=chat-user-message-bubble]')!;
      prompt.after(prompt.cloneNode(true));
    },
    'hidden prompt': (d) =>
      d
        .querySelector('[data-testid=chat-user-message-bubble]')!
        .setAttribute('inert', ''),
    'ordinary text in child tab': (d) => {
      d.querySelector(
        '[data-status=streaming] [data-testid=chat-user-message-bubble]',
      )!.textContent = 'Alpha';
    },
    'completed instead of partial': (d) => {
      d.querySelector(
        '[data-status=streaming] [data-testid=chat-text]',
      )!.textContent = 'Development offline reply ready.';
    },
    'hidden ordinary busy dot': (d) =>
      d
        .querySelector('[data-testid=chat-tab-status]')!
        .setAttribute('hidden', ''),
    'missing child progress': (d) =>
      d.querySelectorAll('[role=tab]')[2].setAttribute('aria-busy', 'false'),
    'hidden ordinary owner': (d) =>
      d.querySelector('[role=tab]')!.setAttribute('inert', ''),
    'inactive Stop': (d) =>
      d
        .querySelector('[data-testid=chat-fixture-stop]')!
        .setAttribute('disabled', ''),
    'third ordinary job': (d) =>
      d.querySelectorAll('[role=tab]')[3].setAttribute('aria-busy', 'true'),
    'busy example': (d) =>
      d.querySelectorAll('[role=tab]')[1].setAttribute('aria-busy', 'true'),
    'unlocked new tab': (d) =>
      d.querySelector('[data-testid=chat-new]')!.removeAttribute('disabled'),
  };
  it.each(Object.keys(faults))(
    'refuses first-message overlap with %s',
    (fault) => {
      const { window, document, run } = page();
      try {
        expect(run('both', 'ab')).toBe(1);
        faults[fault](document);
        expect(run('both', 'ab')).not.toBe(1);
      } finally {
        window.close();
      }
    },
  );
  it('distinguishes Alpha and Bravo after switching a live pair', () => {
    const { window, document, run } = page();
    try {
      expect(run('both', 'ab')).toBe(1);
      expect(run('back', 'ba')).toBe(1);
      const tabs = document.querySelectorAll('[role=tab]');
      tabs[2].setAttribute('aria-selected', 'false');
      tabs[0].setAttribute('aria-selected', 'true');
      expect(run('back', 'ab')).not.toBe(1);
      document.querySelector(
        '[data-testid=chat-user-message-bubble]',
      )!.textContent = 'Alpha';
      expect(run('back', 'ab')).toBe(1);
      expect(run('both', 'ba')).toBe(1);
      tabs[2].setAttribute('aria-busy', 'false');
      expect(run('both', 'ba')).not.toBe(1);
    } finally {
      window.close();
    }
  });
  it('checks the one-use explanation and tries Enter and submit before explicit first activation', () => {
    const { window, document, run } = page();
    try {
      document
        .querySelectorAll('[role=tab]')[2]
        .setAttribute('aria-busy', 'false');
      document
        .querySelector('[data-testid=chat-fixture-transcript]')!
        .replaceChildren();
      const form = document.createElement('form');
      const input = document.querySelector('textarea')!;
      input.readOnly = false;
      const button = document.querySelector<HTMLButtonElement>(
        '[data-testid=chat-fixture-stop]',
      )!;
      button.type = 'button';
      button.dataset.testid = 'chat-fixture-send';
      button.textContent = 'Send first message';
      const pending = document.createElement('div');
      pending.dataset.testid = 'chat-fixture-pending';
      pending.textContent = 'Pending offline fork.';
      form.append(input, button);
      document.body.append(form, pending);
      const actions: string[] = [];
      input.addEventListener('keydown', (e) => actions.push(e.key));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        actions.push('submit');
      });
      button.addEventListener('click', () => actions.push('click'));
      const attempt = () => run('bravo', 'ab');
      expect(attempt()).toBe(0);
      expect(input.value).toBe('Bravo');
      expect(attempt()).toBe(0);
      expect(actions).toEqual([]);
      pending.textContent =
        'Pending offline fork. Sending the first message uses the branch point once. The original messages stay in the source conversation.';
      expect(attempt()).toBe(0);
      expect(actions).toEqual(['Enter', 'submit']);
      expect(attempt()).toBe(0);
      expect(actions).toEqual(['Enter', 'submit', 'click', 'click']);
      expect(attempt()).toBe(0);
      expect(actions).toHaveLength(4);
    } finally {
      window.close();
    }
  });
});
describe.skipIf(process.platform === 'win32')(
  'private first-message SQLite proof',
  () => {
    let raw: string, root: string, live: string, exit: string, seed: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'fork-first-proof-'));
      root = realpathSync(raw);
      const file = (dir: string) => {
        const path = join(root, dir);
        mkdirSync(path, { mode: 0o700 });
        return join(path, 'app.db');
      };
      live = file('live');
      exit = file('exit');
      seed = file('seed');
    });
    afterEach(() => removeTestDirectory(raw));
    function inspect(
      path: string,
      phase: string,
      when: string,
      expected: number,
      prior?: string,
      reason = phase + '/' + when,
    ) {
      const before = readFileSync(path);
      const result = spawnSync(
        process.execPath,
        [probe, sqlite, path, phase, when, ...(prior ? [prior] : [])],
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
      expect(result.status, reason).toBe(expected);
      expect(readFileSync(path).equals(before)).toBe(true);
    }
    async function write(
      path: string,
      action: (db: AppDatabase) => Promise<unknown>,
    ) {
      const db = openDbAtPath(path);
      try {
        await action(db);
      } finally {
        await db.destroy();
      }
    }
    const hash = (text: string) =>
      createHash('sha256').update(text).digest('hex');
    async function fixture(reverse = false) {
      const owners: string[] = [];
      const ids: string[] = [];
      let base = 0;
      let parent = '',
        child = '';
      async function save(
        db: AppDatabase,
        idx: number,
        position: number,
        text: string,
      ) {
        const start = base + idx * 10;
        const contextId = owners[position];
        const turns = new TurnsRepo(db);
        const { id: turnId } = await turns.create({
          workspaceId,
          contextId,
          idx,
          startedAt: start,
          mode: 'default',
          status: 'streaming',
          ...(position === 0
            ? {}
            : { harness: 'codex', model: 'offline-example-v1' }),
        });
        ids.push(turnId);
        if (position === 1)
          parent = 'offline48-' + hash('harness/offline48/' + turnId);
        if (position === 2)
          child = 'child49-' + hash('harness/offline49/' + contextId);
        if (position)
          await turns.setSessionId(turnId, position === 1 ? parent : child);
        const events = new EventsRepo(db);
        await events.append({
          turnId,
          ts: start,
          event: { kind: 'user_message', text },
        });
        for (const [n, delta] of fragments
          .slice(0, idx === 0 ? 4 : 1)
          .entries()) {
          await events.append({
            turnId,
            ts: idx === 0 ? start : start + n + 1,
            event: { kind: 'text', delta },
          });
        }
        if (idx === 0)
          await turns.setStatus(turnId, 'completed', {
            endedAt: idx === 0 ? start : start + 5,
          });
      }
      await write(seed, async (db) => {
        await insertDevelopment(db, root, root, 'idle');
        const tabs = new ChatContextsRepo(db);
        for (const label of [
          'Untitled',
          'Offline fork example',
          'Forked chat',
          'Untitled',
        ]) {
          const tab = await tabs.create({ workspaceId, label });
          owners.push(tab.id);
          base = Math.max(base, tab.createdAt);
        }
        await save(db, 0, 1, 'Show an offline fork example.');
        await db
          .updateTable('chat_contexts')
          .set({
            initial_session_id: parent,
            initial_harness: 'codex',
            initial_model: 'offline-example-v1',
            fork_session: 1,
          })
          .where('position', '=', 2)
          .execute();
      });
      copyFileSync(seed, live);
      await write(live, async (db) => {
        await db.updateTable('workspaces').set({ status: 'working' }).execute();
        await db
          .updateTable('chat_contexts')
          .set({ label: 'Alpha' })
          .where('position', '=', 0)
          .execute();
        const winner = await new ChatContextsRepo(db).claimForkSeed(
          owners[2],
          workspaceId,
        );
        expect(winner?.initialSessionId).toBe(parent);
        if (reverse) {
          await save(db, 1, 2, 'Bravo');
          await save(db, 2, 0, 'Alpha');
        } else {
          await save(db, 1, 0, 'Alpha');
          await save(db, 2, 2, 'Bravo');
        }
      });
      return { owners, ids, base, parent, child };
    }

    it('requires partial ordinary and child replies, each in its original tab and session', async () => {
      const { owners, ids, parent, child, base } = await fixture();
      inspect(seed, 'ab', 'seed', 0);
      inspect(live, 'ab', 'live', 0);
      inspect(live, 'ba', 'live', 1);

      const faults: Record<string, (db: AppDatabase) => Promise<unknown>> = {
        'lost child session': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: null })
            .where('idx', '=', 2)
            .execute(),
        'child replayed parent': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: parent })
            .where('idx', '=', 2)
            .execute(),
        'ordinary inherited child': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: child })
            .where('idx', '=', 1)
            .execute(),
        'child reclassified': (db) =>
          db
            .updateTable('turns')
            .set({ context_id: owners[3] })
            .where('idx', '=', 2)
            .execute(),
        'hidden ancestry': (db) =>
          db
            .updateTable('turns')
            .set({ reverted_at: base })
            .where('idx', '=', 0)
            .execute(),
        'seed restored': (db) =>
          db
            .updateTable('chat_contexts')
            .set({
              fork_session: 1,
              initial_session_id: parent,
              initial_harness: 'codex',
              initial_model: 'offline-example-v1',
            })
            .where('position', '=', 2)
            .execute(),
        'early attention': (db) =>
          db
            .updateTable('workspaces')
            .set({ status: 'needs_attention' })
            .execute(),
        'wrong start order': (db) =>
          db
            .updateTable('events')
            .set({ ts: base + 22 })
            .where('turn_id', '=', ids[1])
            .where('kind', '=', 'text')
            .execute(),
        'missing partial': (db) =>
          db
            .deleteFrom('events')
            .where('turn_id', '=', ids[2])
            .where('kind', '=', 'text')
            .execute(),
        'unexpected private content': (db) =>
          db
            .updateTable('events')
            .set({ payload_json: '{"kind":"text","delta":"private-canary"}' })
            .where('turn_id', '=', ids[2])
            .where('kind', '=', 'text')
            .execute(),
      };
      for (const [reason, fault] of Object.entries(faults)) {
        copyFileSync(live, exit);
        await write(exit, fault);
        inspect(exit, 'ab', 'live', 1, undefined, reason);
      }
    }, 15000);

    it.each([
      { kind: 'hard', link: linkSync },
      { kind: 'symbolic', link: symlinkSync },
    ])('rejects a $kind link to the live snapshot', async ({ link }) => {
      await fixture();
      link(live, exit);
      inspect(exit, 'ab', 'live', 1);
    });

    it('requires the reverse order to have its own child session on the older row', async () => {
      const { ids, parent } = await fixture(true);
      inspect(live, 'ba', 'live', 0);
      inspect(live, 'ab', 'live', 1);
      await write(live, (db) =>
        db
          .updateTable('turns')
          .set({ session_id: parent })
          .where('id', '=', ids[1])
          .execute(),
      );
      inspect(live, 'ba', 'live', 1);
    });
    it('distinguishes a pending claim, spent empty child, provisional insertion and capture during the ordinary stream', async () => {
      const { ids, owners, parent } = await fixture();
      await write(live, (db) =>
        db
          .deleteFrom('events')
          .where('turn_id', '=', ids[2])
          .where('kind', '=', 'text')
          .execute(),
      );
      inspect(live, 'capture-after', 'barrier', 0);
      inspect(live, 'capture-during', 'barrier', 1);
      await write(live, (db) =>
        db
          .updateTable('turns')
          .set({ session_id: null })
          .where('idx', '=', 2)
          .execute(),
      );
      for (const phase of ['admit-after', 'capture-before', 'capture-during'])
        inspect(live, phase, 'barrier', 0);
      inspect(live, 'capture-after', 'barrier', 1);
      await write(live, async (db) => {
        await db.deleteFrom('events').where('turn_id', '=', ids[2]).execute();
        await db.deleteFrom('turns').where('idx', '=', 2).execute();
      });
      for (const phase of ['claim-after', 'admit-before', 'admit-during'])
        inspect(live, phase, 'barrier', 0);
      inspect(live, 'claim-during', 'barrier', 1);
      await write(live, (db) =>
        db
          .updateTable('chat_contexts')
          .set({
            fork_session: 1,
            initial_harness: 'codex',
            initial_model: 'offline-example-v1',
            initial_session_id: parent,
          })
          .where('id', '=', owners[2])
          .execute(),
      );
      inspect(live, 'claim-before', 'barrier', 0);
      inspect(live, 'claim-during', 'barrier', 0);
      inspect(live, 'claim-after', 'barrier', 1);
    }, 15000);
    it('requires one claim, the claimed tuple, two distinct native tickets and both committed partials', async () => {
      const { ids, owners, parent, base } = await fixture();
      copyFileSync(live, exit);
      await write(exit, async (db) => {
        const events = new EventsRepo(db),
          turns = new TurnsRepo(db);
        for (const i of [1, 2]) {
          const start = base + 30 + i * 10;
          for (const [n, delta] of fragments.slice(1).entries()) {
            await events.append({
              turnId: ids[i],
              ts: start + n,
              event: { kind: 'text', delta },
            });
          }
          await turns.setStatus(ids[i], 'completed', { endedAt: start + 3 });
        }
        await db.updateTable('workspaces').set({ status: 'idle' }).execute();
      });
      const digest = (...args: unknown[]) => hash(JSON.stringify(args));
      const a = digest(1, owners[0], 'x'),
        b = digest(1, owners[2], 'y');
      const native = join(root, 'first.1'),
        node = join(root, 'first.receipts');
      const tickets =
        a + ' ' + digest(ids[1]) + '\n' + b + ' ' + digest(ids[2]) + '\n';
      const lines = [
        'dispatch ' + digest(a),
        'partial ' + digest(a, ids[1]),
        'dispatch ' + digest(b),
        'claim ' + digest(owners[2]),
        'execute ' +
          digest(
            owners[2],
            true,
            parent,
            'codex',
            'offline-example-v1',
            'Bravo',
            false,
          ),
        'partial ' + digest(b, ids[2]),
      ];
      const record = (rows: string[]) =>
        writeFileSync(node, rows.join('\n') + '\n', { mode: 0o600 });
      writeFileSync(native, tickets, { mode: 0o600 });
      record(lines);
      inspect(exit, 'ab', 'exit', 0, live);
      for (const [i, entry] of lines.entries()) {
        const missing = lines.filter((_, j) => j !== i);
        record(missing);
        inspect(exit, 'ab', 'exit', 1, live, 'lost ' + i);
        record([...lines.slice(0, i), entry, ...lines.slice(i)]);
        inspect(exit, 'ab', 'exit', 1, live, 'duplicated ' + i);
      }
      for (const wrong of [
        [lines[0], lines[1], lines[2], lines[4], lines[3], lines[5]],
        [...lines.slice(0, 3), 'claim ' + digest(owners[0]), ...lines.slice(4)],
        [...lines.slice(0, 5), 'partial ' + digest(a, ids[2])],
        [
          ...lines.slice(0, 4),
          'execute ' +
            digest(
              owners[2],
              true,
              'other',
              'codex',
              'offline-example-v1',
              'Bravo',
              false,
            ),
          lines[5],
        ],
      ]) {
        record(wrong);
        inspect(exit, 'ab', 'exit', 1, live);
      }
      record(lines);
      for (const bad of [
        tickets.replace(b, a),
        tickets.replace(digest(ids[2]), digest(ids[0])),
        tickets + tickets,
      ]) {
        writeFileSync(native, bad);
        inspect(exit, 'ab', 'exit', 1, live);
      }
      writeFileSync(native, tickets);
      await write(exit, (db) =>
        db
          .updateTable('events')
          .set({ ts: base + 15 })
          .where('turn_id', '=', ids[1])
          .where('ts', '=', base + 11)
          .execute(),
      );
      inspect(
        exit,
        'ab',
        'exit',
        1,
        live,
        'replaced committed event timestamp',
      );
    }, 20000);
  },
);
