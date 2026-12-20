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
const probe = resolve('scripts/tauri-dev-shell-ordinary-mixed-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

// Compile the actual private verifier without linking a WebView or Tauri.
// The package proof runs on Apple silicon. Other Electron hosts do not
// require a Rust toolchain for this suite.
it.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')(
  'checks authenticated Rust crash prefixes and accepts attention only at the final commit',
  () => {
    const source = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-mixed.rs'),
      'utf8',
    ).split(/^fn ordinary_mixed\(/m);
    expect(source).toHaveLength(2);
    const cases = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-mixed-trace.test.rs'),
      'utf8',
    );
    const root = mkdtempSync(join(tmpdir(), 'mixed-trace-'));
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

describe('private mixed WebView observations', () => {
  const driver = readFileSync(
    resolve('scripts/tauri-workflow/ordinary-mixed.js'),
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
       <div data-testid="turn" data-status="completed">
        <span data-testid="chat-user-message-bubble">Branch</span>
        <span data-testid="chat-text">Development offline reply ready.</span>
       </div>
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
    const run = runInNewContext(driver + '\n_ordinaryMixed', {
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
    'hidden child history': (d) =>
      d.querySelector('[data-status=completed]')!.setAttribute('hidden', ''),
    'wrong pending child': (d) =>
      d.querySelector('[data-status=completed]')!.remove(),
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
  it.each(Object.keys(faults))('refuses mixed overlap with %s', (fault) => {
    const { window, document, run } = page();
    try {
      expect(run('both', 'ab')).toBe(1);
      faults[fault](document);
      expect(run('both', 'ab')).not.toBe(1);
    } finally {
      window.close();
    }
  });
  it('offers a first Send beside Alpha, keeps the seed through Enter and form submission and refuses a third job', () => {
    const { window, document, run } = page();
    try {
      const tabs = document.querySelectorAll('[role=tab]');
      tabs[2].setAttribute('aria-selected', 'false');
      tabs[2].setAttribute('aria-busy', 'false');
      tabs[3].setAttribute('aria-selected', 'true');
      tabs[3].querySelector('button')!.textContent = 'Forked chat';
      document
        .querySelector('[data-testid=chat-fixture-transcript]')!
        .replaceChildren();
      const form = document.createElement('form');
      const input = document.querySelector('textarea')!;
      const button = document.querySelector<HTMLButtonElement>(
        '[data-testid=chat-fixture-stop]',
      )!;
      input.readOnly = false;
      button.dataset.testid = 'chat-fixture-send';
      button.type = 'button';
      button.textContent = 'Send first message';
      const notice = document.createElement('div');
      notice.dataset.testid = 'chat-fixture-pending';
      const explanation =
        'Pending offline fork. Sending the first message uses the branch point once. The original messages stay in the source conversation.';
      notice.textContent = explanation;
      form.append(input, button);
      document.body.append(notice, form);
      const actions: string[] = [];
      input.addEventListener('keydown', (e) => actions.push(e.key));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        actions.push('submit');
      });
      button.addEventListener('click', () => actions.push('click'));
      const offer = () => run('first-offered', 'pending');
      expect(offer()).toBe(0);
      expect(input.value).toBe('Unsent third');
      expect(offer()).toBe(0);
      expect(offer()).toBe(1);
      expect(actions).toEqual(['Enter', 'submit']);
      expect(input.value).toBe('Unsent third');
      notice.textContent = 'Pending offline fork.';
      expect(offer()).not.toBe(1);
      notice.textContent = explanation;
      button.disabled = true;
      expect(offer()).not.toBe(1);
      button.disabled = false;
      tabs[2].setAttribute('aria-busy', 'true');
      expect(offer()).not.toBe(1);
      expect(run('third', 'pending')).not.toBe(1);
      button.disabled = true;
      notice.textContent =
        'Pending offline fork. Wait for the current reply to finish before sending your first message.';
      input.value = '';
      expect(run('third', 'pending')).not.toBe(1);
      expect(input.value).toBe('');
      input.value = 'Unsent third';
      expect(run('third', 'pending')).toBe(0);
      expect(run('third', 'pending')).toBe(1);
      expect(input.value).toBe('Unsent third');
      expect(actions).not.toContain('click');
    } finally {
      window.close();
    }
  });
  it.each([
    ['third', 'ab'],
    ['denied', 'pending'],
    ['denied', 'siblings'],
  ])(
    'attempts %s Send only once during %s and checks the draft survived',
    (step, phase) => {
      const { window, document, run } = page();
      try {
        const tabs = document.querySelectorAll('[role=tab]');
        tabs[2].setAttribute('aria-selected', 'false');
        tabs[3].setAttribute('aria-selected', 'true');
        const input = document.querySelector('textarea')!;
        input.readOnly = false;
        if (step === 'denied') {
          tabs[phase === 'pending' ? 2 : 0].setAttribute('aria-busy', 'false');
          tabs[3].querySelector('button')!.textContent = 'Forked chat';
        }
        if (phase === 'siblings') {
          document.querySelector('[data-status=streaming]')!.remove();
          document.querySelector(
            '[data-testid=chat-user-message-bubble]',
          )!.textContent = 'Sibling';
        } else {
          document
            .querySelector('[data-testid=chat-fixture-transcript]')!
            .replaceChildren();
        }
        const button = document.querySelector(
          'button[data-testid=chat-fixture-stop]',
        )!;
        button.dataset.testid = 'chat-fixture-send';
        if (phase === 'pending') {
          button.setAttribute('type', 'button');
          button.textContent = 'Send first message';
          button.insertAdjacentHTML(
            'beforebegin',
            '<div data-testid="chat-fixture-pending">Pending offline fork. Wait for the current reply to finish before sending your first message.</div>',
          );
        } else button.textContent = 'Send';
        button.setAttribute('disabled', '');
        const keys: string[] = [];
        input.addEventListener('keydown', (e) => keys.push(e.key));
        if (phase === 'siblings') {
          // T52 checks the available slot without dispatching. The historical
          // denied replay below still exercises the disabled T51 equivalent.
          const clicks: string[] = [];
          button.addEventListener('click', () => clicks.push('Send'));
          button.removeAttribute('disabled');
          expect(run('offered', phase)).toBe(0);
          expect(input.value).toBe('Unsent third');
          expect(run('offered', phase)).toBe(1);
          expect(run(step, phase)).not.toBe(1);
          expect([clicks, keys]).toEqual([[], []]);
          button.setAttribute('disabled', '');
          expect(run('offered', phase)).not.toBe(1);
          input.value = '';
        }
        expect(run(step, phase)).toBe(0);
        expect(input.value).toBe('Unsent third');
        expect(run(step, phase)).toBe(0);
        expect(run(step, phase)).toBe(1);
        expect(keys).toEqual(['Enter']);
        tabs[3].setAttribute('aria-busy', 'true');
        expect(run(step, phase)).not.toBe(1);
        tabs[3].setAttribute('aria-busy', 'false');
        button.removeAttribute('disabled');
        expect(run(step, phase)).not.toBe(1);
        button.setAttribute('disabled', '');
        if (step === 'denied') {
          const label = tabs[3].querySelector('button')!;
          label.textContent = 'Untitled';
          expect(run(step, phase)).not.toBe(1);
          label.textContent = 'Forked chat';
        }
        if (phase === 'pending') {
          document.querySelector(
            '[data-testid=chat-fixture-pending]',
          )!.textContent = 'Pending offline fork — execution unavailable.';
          expect(run(step, phase)).not.toBe(1);
        }
        if (phase === 'siblings') {
          document.querySelector(
            '[data-testid=chat-user-message-bubble]',
          )!.textContent = 'Branch';
          expect(run(step, phase)).not.toBe(1);
        }
      } finally {
        window.close();
      }
    },
  );
});

describe.skipIf(process.platform === 'win32')(
  'private mixed execution SQLite proof',
  () => {
    let raw: string, root: string, live: string, exit: string, seed: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'mixed-proof-'));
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
    async function fixture() {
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
          .slice(0, idx < 2 ? 4 : 1)
          .entries()) {
          await events.append({
            turnId,
            ts: idx === 0 ? start : start + n + 1,
            event: { kind: 'text', delta },
          });
        }
        if (idx < 2)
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
        await save(db, 1, 2, 'Branch');
      });
      copyFileSync(seed, live);
      await write(live, async (db) => {
        await db.updateTable('workspaces').set({ status: 'working' }).execute();
        await db
          .updateTable('chat_contexts')
          .set({ label: 'Alpha' })
          .where('position', '=', 0)
          .execute();
        await save(db, 2, 0, 'Alpha');
        await save(db, 3, 2, 'Bravo');
      });
      return { owners, ids, base, parent, child };
    }

    it('requires partial ordinary and child replies, each in its original tab and session', async () => {
      const { owners, ids, parent, child, base } = await fixture();
      inspect(seed, 'ab', 'seed', 0);
      inspect(live, 'ab', 'live', 0);
      inspect(live, 'ba', 'live', 1);
      inspect(live, 'admit1-after', 'live', 1);
      const faults: Record<string, (db: AppDatabase) => Promise<unknown>> = {
        'lost child session': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: null })
            .where('idx', '=', 3)
            .execute(),
        'child replayed parent': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: parent })
            .where('idx', '=', 3)
            .execute(),
        'ordinary inherited child': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: child })
            .where('idx', '=', 2)
            .execute(),
        'child reclassified': (db) =>
          db
            .updateTable('turns')
            .set({ context_id: owners[3] })
            .where('idx', '=', 3)
            .execute(),
        'hidden ancestry': (db) =>
          db
            .updateTable('turns')
            .set({ reverted_at: base })
            .where('idx', '=', 1)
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
            .set({ ts: base + 32 })
            .where('turn_id', '=', ids[2])
            .where('kind', '=', 'text')
            .execute(),
        'missing partial': (db) =>
          db
            .deleteFrom('events')
            .where('turn_id', '=', ids[3])
            .where('kind', '=', 'text')
            .execute(),
        'unexpected private content': (db) =>
          db
            .updateTable('events')
            .set({ payload_json: '{"kind":"text","delta":"private-canary"}' })
            .where('turn_id', '=', ids[3])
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

    it('requires the denied sibling to retain the unconsumed parent seed', async () => {
      const { parent, child } = await fixture();
      await write(live, (db) =>
        db
          .updateTable('chat_contexts')
          .set({
            label: 'Forked chat',
            initial_session_id: parent,
            initial_model: 'offline-example-v1',
            initial_harness: 'codex',
            fork_session: 1,
          })
          .where('position', '=', 3)
          .execute(),
      );
      inspect(live, 'pending', 'live', 0);
      await write(live, (db) =>
        db
          .updateTable('chat_contexts')
          .set({ initial_session_id: child })
          .where('position', '=', 3)
          .execute(),
      );
      inspect(live, 'pending', 'live', 1);
    });

    it('requires a retained cleared source while its child streams independently', async () => {
      const { base } = await fixture();
      inspect(live, 'source', 'live', 1);
      await write(live, (db) =>
        db
          .updateTable('turns')
          .set({ reverted_at: base + 16 })
          .where('idx', '=', 0)
          .execute(),
      );
      inspect(live, 'source', 'live', 0);
      await write(live, (db) =>
        db
          .updateTable('turns')
          .set({ reverted_at: base + 16 })
          .where('idx', '=', 1)
          .execute(),
      );
      inspect(live, 'source', 'live', 1);
    });

    it('distinguishes an uncommitted child capture from an already committed session', async () => {
      const { ids, base } = await fixture();
      await write(live, (db) =>
        db
          .deleteFrom('events')
          .where('turn_id', '=', ids[3])
          .where('kind', '=', 'text')
          .execute(),
      );
      inspect(live, 'capture-after', 'barrier', 0);
      inspect(live, 'capture-during', 'barrier', 1);
      await write(live, (db) =>
        db
          .updateTable('turns')
          .set({ session_id: null })
          .where('idx', '=', 3)
          .execute(),
      );
      inspect(live, 'capture-during', 'barrier', 0);
      inspect(live, 'capture-after', 'barrier', 1);
      await write(live, async (db) => {
        await db.updateTable('workspaces').set({ status: 'idle' }).execute();
        await db
          .updateTable('turns')
          .set({ status: 'interrupted', ended_at: base + 40 })
          .where('status', '=', 'streaming')
          .execute();
      });
      inspect(live, 'capture-during', 'reconciled', 0);
      inspect(live, 'capture-during', 'exit', 1, seed);
    });

    it('checks the full lineage across committed snapshots and rejects repeated claims or a changed partial', async () => {
      const { owners, ids, base, parent, child } = await fixture();
      copyFileSync(live, exit);
      await write(exit, async (db) => {
        const events = new EventsRepo(db);
        const turns = new TurnsRepo(db);
        for (const i of [2, 3]) {
          const next = base + i * 20;
          for (const [n, delta] of fragments.slice(1).entries()) {
            await events.append({
              turnId: ids[i],
              ts: next + n,
              event: { kind: 'text', delta },
            });
          }
          await turns.setStatus(ids[i], 'completed', { endedAt: next + 3 });
        }
        await db.updateTable('workspaces').set({ status: 'idle' }).execute();
      });
      const sum = (...parts: unknown[]) => hash(JSON.stringify(parts));
      const receipts = join(root, 'mixed.receipts');
      const lines = [
        'claim',
        'execute ' +
          sum(true, parent, 'codex', 'offline-example-v1', 'Branch', false),
        'partial ' + sum(1, owners[0], 'a'),
        'execute ' +
          sum(false, child, 'codex', 'offline-example-v1', 'Bravo', false),
        'partial ' + sum(1, owners[2], 'b'),
        '',
      ].join('\n');
      writeFileSync(receipts, lines, { mode: 0o600 });
      inspect(exit, 'ab', 'exit', 0, live);
      writeFileSync(receipts, 'claim\n' + lines);
      inspect(exit, 'ab', 'exit', 1, live);
      writeFileSync(receipts, lines);
      await write(exit, (db) =>
        db
          .updateTable('events')
          .set({ ts: base + 22 })
          .where('turn_id', '=', ids[2])
          .where('ts', '=', base + 21)
          .execute(),
      );
      inspect(exit, 'ab', 'exit', 1, live);
    });
  },
);
