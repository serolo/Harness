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
import { assertNoRuntimeResidue } from './tauri-dev-shell.mjs';

const workspaceId = 'dev-workspace';
const probe = resolve('scripts/tauri-dev-shell-ordinary-fork-pair-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

it('keeps the two native context proofs separate from runtime ownership markers', async () => {
  const native = readFileSync(
    resolve('scripts/tauri-workflow/ordinary-fork-pair.rs'),
    'utf8',
  );
  const names = Array.from(
    native.matchAll(/save\("([a-z-]+)", &digest\(/gu),
    (m) => m[1],
  );
  expect(new Set(names).size).toBe(2);
  const control = mkdtempSync(join(tmpdir(), 'pair-residue-'));
  try {
    for (const name of names)
      writeFileSync(join(control, name), '0'.repeat(64), {
        mode: 0o600,
        flag: 'wx',
      });
    await expect(assertNoRuntimeResidue(control)).resolves.toBe(true);
    writeFileSync(join(control, 'owner-retained'), '', {
      mode: 0o600,
      flag: 'wx',
    });
    await expect(assertNoRuntimeResidue(control)).rejects.toMatchObject({
      category: 'runtime-residue',
    });
  } finally {
    removeTestDirectory(control);
  }
});

// Compile the actual private verifier without linking a WebView or Tauri.
// The package proof runs on Apple silicon. Other Electron hosts do not
// require a Rust toolchain for this suite.
it.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')(
  'checks authenticated Rust crash prefixes and accepts attention only at the final commit',
  () => {
    const source = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-fork-pair.rs'),
      'utf8',
    ).split(/^fn ordinary_fork_pair\(/m);
    expect(source).toHaveLength(2);
    // Compile the real native release branch with deterministic callbacks.
    // The ticket index is admission order while probe names identify tabs.
    const release = source[1]
      .split('let mut closed = None;')[1]
      .split('"together" =>')[0];
    const dispatch = source[1].slice(
      source[1].indexOf('let reversed ='),
      source[1].indexOf('let single ='),
    );
    const checkRelease = `
      #[test]
      fn dispatched_owner_matches_followup_observation() -> Check<()> {
        struct Active;
        impl Active { fn chat_idle(&self)->bool{false} }
        let state=Active;
        for (phase,expected) in [
          ("ab",["a","b"]),("ba",["a","b"]),("reverse",["b","a"])
        ]{
          let phase=phase.to_string();
          let (a,b,c)=("a","b","c");
          ${dispatch}
          let schedule=order.clone();
          let mut releases=Vec::new();
          let mut observations=Vec::new();
          let mut resume=|slot:usize|{ releases.push(schedule[slot]);Ok::<_,()>(())};
          let mut require=|name:&str|{observations.push(name.to_string());Ok::<_,()>(())};
          ${release}
            _=>return Err(()),
          }
          assert_eq!(releases,expected,"release order for {phase}");
          assert_eq!(observations,expected.map(|id|format!("completed-{id}")),"completion UI for {phase}");
        }
        Ok(())
      }
    `;
    const cases = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-fork-pair-trace.test.rs'),
      'utf8',
    );
    const root = mkdtempSync(join(tmpdir(), 'pair-trace-'));
    try {
      const binary = join(root, 'trace-tests');
      const compile = spawnSync(
        'rustc',
        ['--test', '--edition=2021', '-', '-o', binary],
        {
          encoding: 'utf8',
          input: [
            'type Check<T> = Result<T, ()>;',
            source[0],
            cases,
            checkRelease,
          ].join('\n'),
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
      expect(test.stdout).toContain('3 passed');
    } finally {
      removeTestDirectory(root);
    }
  },
  20000,
);

describe('private fork-pair WebView observations', () => {
  const driver = readFileSync(
    resolve('scripts/tauri-workflow/ordinary-fork-pair.js'),
    'utf8',
  );
  const page = () => {
    const tab = (label: string, i: number) =>
      `<div role="tab" aria-selected="${i === 3}" aria-busy="${i >= 2}"><button>${label}</button><span data-testid="chat-tab-status" aria-hidden="true"></span></div>`;
    const { window } = new JSDOM(`
      <div data-testid="center-tabs">${['Untitled', 'Offline fork example', 'Forked chat', 'Forked chat'].map(tab).join('')}</div>
      <button data-testid="chat-new" disabled>New</button>
      <textarea data-testid="chat-fixture-prompt" readonly></textarea>
      <button data-testid="chat-fixture-stop">Stop</button>
      <div data-testid="chat-fixture-transcript">
       <div data-testid="turn" data-status="completed">
        <span data-testid="chat-user-message-bubble">Sibling</span>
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
    const run = runInNewContext(driver + '\n_ordinaryForkPair', {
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
    'other child history': (d) => {
      d.querySelector(
        '[data-status=completed] [data-testid=chat-user-message-bubble]',
      )!.textContent = 'Branch';
    },
    'duplicate user message': (d) => {
      const node = d.querySelector(
        '[data-status=streaming] [data-testid=chat-user-message-bubble]',
      )!;
      node.after(node.cloneNode(true));
    },
    'hidden child history': (d) =>
      d.querySelector('[data-status=completed]')!.setAttribute('hidden', ''),
    'wrong pending child': (d) =>
      d.querySelector('[data-status=completed]')!.remove(),
    'sibling text in child tab': (d) => {
      d.querySelector(
        '[data-status=streaming] [data-testid=chat-user-message-bubble]',
      )!.textContent = 'Alpha';
    },
    'completed instead of partial': (d) => {
      d.querySelector(
        '[data-status=streaming] [data-testid=chat-text]',
      )!.textContent = 'Development offline reply ready.';
    },
    'hidden sibling busy dot': (d) =>
      d
        .querySelectorAll('[data-testid=chat-tab-status]')[2]
        .setAttribute('hidden', ''),
    'missing child progress': (d) =>
      d.querySelectorAll('[role=tab]')[3].setAttribute('aria-busy', 'false'),
    'hidden sibling owner': (d) =>
      d.querySelectorAll('[role=tab]')[2].setAttribute('inert', ''),
    'inactive Stop': (d) =>
      d
        .querySelector('[data-testid=chat-fixture-stop]')!
        .setAttribute('disabled', ''),
    'third ordinary job': (d) =>
      d.querySelectorAll('[role=tab]')[0].setAttribute('aria-busy', 'true'),
    'busy example': (d) =>
      d.querySelectorAll('[role=tab]')[1].setAttribute('aria-busy', 'true'),
    'unlocked new tab': (d) =>
      d.querySelector('[data-testid=chat-new]')!.removeAttribute('disabled'),
  };
  it.each(Object.keys(faults))('refuses paired overlap with %s', (fault) => {
    const { window, document, run } = page();
    try {
      expect(run('both', 'ab')).toBe(1);
      faults[fault](document);
      expect(run('both', 'ab')).not.toBe(1);
    } finally {
      window.close();
    }
  });

  it('requires the other established exchange when switching during overlap', () => {
    const { window, document, run } = page();
    try {
      expect(run('both', 'ab')).toBe(1);
      const tabs = document.querySelectorAll('[role=tab]');
      tabs[3].setAttribute('aria-selected', 'false');
      tabs[2].setAttribute('aria-selected', 'true');
      expect(run('back', 'ab')).toBe(0);
      const questions = document.querySelectorAll(
        '[data-testid=chat-user-message-bubble]',
      );
      questions[0].textContent = 'Branch';
      expect(run('back', 'ab')).toBe(0);
      questions[1].textContent = 'Alpha';
      expect(run('back', 'ab')).toBe(1);
      expect(run('both', 'ba')).toBe(1);
    } finally {
      window.close();
    }
  });
  it.each(['ab', 'ba', 'reverse'])(
    'checks the released transcript by identity in %s independent of admission order',
    (phase) => {
      const { window, document, run } = page();
      try {
        const tabs = document.querySelectorAll('[role=tab]');
        const b = phase === 'reverse';
        tabs[2].setAttribute('aria-selected', String(!b));
        tabs[3].setAttribute('aria-selected', String(b));
        tabs[b ? 3 : 2].setAttribute('aria-busy', 'false');
        document.querySelector('textarea')!.readOnly = false;
        document.querySelector<HTMLButtonElement>(
          '[data-testid=chat-fixture-stop]',
        )!.dataset.testid = 'chat-fixture-send';
        const turn = document.querySelector<HTMLElement>(
          '[data-status=streaming]',
        )!;
        turn.dataset.status = 'completed';
        turn.querySelector('[data-testid=chat-text]')!.textContent =
          'Development offline reply ready.';
        const questions = document.querySelectorAll(
          '[data-testid=chat-user-message-bubble]',
        );
        questions[0].textContent = b ? 'Sibling' : 'Branch';
        questions[1].textContent = b ? 'Bravo' : 'Alpha';
        expect(run(b ? 'completed-b' : 'completed-a', phase)).toBe(1);
        expect(run(b ? 'completed-a' : 'completed-b', phase)).not.toBe(1);
        questions[1].textContent = b ? 'Alpha' : 'Bravo';
        expect(run(b ? 'completed-b' : 'completed-a', phase)).not.toBe(1);
      } finally {
        window.close();
      }
    },
  );
  it('checks a refused third attempt and independently retained draft', () => {
    const { window, document, run } = page();
    try {
      const tabs = document.querySelectorAll('[role=tab]');
      tabs[3].setAttribute('aria-selected', 'false');
      tabs[0].setAttribute('aria-selected', 'true');
      document
        .querySelector('[data-testid=chat-fixture-transcript]')!
        .replaceChildren();
      const input = document.querySelector('textarea')!;
      input.readOnly = false;
      const send = document.querySelector<HTMLButtonElement>(
        '[data-testid=chat-fixture-stop]',
      )!;
      send.dataset.testid = 'chat-fixture-send';
      send.disabled = true;
      const keys: string[] = [];
      input.addEventListener('keydown', (e) => keys.push(e.key));
      expect(run('third', 'ab')).toBe(0);
      expect(run('third', 'ab')).toBe(0);
      expect(run('third', 'ab')).toBe(1);
      expect(keys).toEqual(['Enter']);
      expect(input.value).toBe('Unsent third');
      send.disabled = false;
      expect(run('third', 'ab')).not.toBe(1);
      input.value = '';
      expect(run('draft', 'ab')).not.toBe(1);
    } finally {
      window.close();
    }
  });
});

describe.skipIf(process.platform === 'win32')(
  'private paired fork SQLite proof',
  () => {
    let raw: string, root: string, live: string, exit: string, seed: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'pair-proof-'));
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
      let parent = '';
      const sessions = ['', ''];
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
          harness: 'codex',
          model: 'offline-example-v1',
        });
        ids.push(turnId);
        if (position === 1)
          parent = 'offline48-' + hash('harness/offline48/' + turnId);
        sessions[position] =
          position === 1
            ? parent
            : 'child49-' + hash('harness/offline49/' + contextId);
        await turns.setSessionId(turnId, sessions[position]);
        const events = new EventsRepo(db);
        await events.append({
          turnId,
          ts: start,
          event: { kind: 'user_message', text },
        });
        for (const [n, delta] of fragments
          .slice(0, idx < 3 ? 4 : 1)
          .entries()) {
          await events.append({
            turnId,
            ts: idx === 0 ? start : start + n + 1,
            event: { kind: 'text', delta },
          });
        }
        if (idx < 3)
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
          'Forked chat',
        ]) {
          const tab = await tabs.create({ workspaceId, label });
          owners.push(tab.id);
          base = Math.max(base, tab.createdAt);
        }
        await save(db, 0, 1, 'Show an offline fork example.');
        await save(db, 1, 2, 'Branch');
        await save(db, 2, 3, 'Sibling');
      });
      copyFileSync(seed, live);
      await write(live, async (db) => {
        await db.updateTable('workspaces').set({ status: 'working' }).execute();

        await save(db, 3, 2, 'Alpha');
        await save(db, 4, 3, 'Bravo');
      });
      return { owners, ids, base, parent, sessions };
    }
    it('demands two distinct established child histories with simultaneous committed partials', async () => {
      const { owners, ids, base, parent, sessions } = await fixture();
      inspect(seed, 'ab', 'seed', 0);
      inspect(live, 'ab', 'live', 0);
      inspect(live, 'ba', 'live', 1);
      const faults: Record<string, (db: AppDatabase) => Promise<unknown>> = {
        'child transferred to ordinary tab': (db) =>
          db
            .updateTable('turns')
            .set({ context_id: owners[0] })
            .where('idx', '=', 3)
            .execute(),
        'child transferred to sibling': (db) =>
          db
            .updateTable('turns')
            .set({ context_id: owners[3] })
            .where('idx', '=', 3)
            .execute(),
        'inherited sibling session': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: sessions[3] })
            .where('idx', '=', 3)
            .execute(),
        'inherited parent session': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: parent })
            .where('idx', '=', 4)
            .execute(),
        'exchanged sessions': async (db) => {
          for (const idx of [3, 4])
            await db
              .updateTable('turns')
              .set({ session_id: sessions[6 - idx] })
              .where('idx', '=', idx)
              .execute();
        },
        'lost first session': (db) =>
          db
            .updateTable('turns')
            .set({ session_id: null })
            .where('idx', '=', 1)
            .execute(),
        'cleared historical turn': (db) =>
          db
            .updateTable('turns')
            .set({ reverted_at: base + 24 })
            .where('idx', '=', 2)
            .execute(),
        'restored parent seed': (db) =>
          db
            .updateTable('chat_contexts')
            .set({
              fork_session: 1,
              initial_session_id: parent,
              initial_model: 'offline-example-v1',
              initial_harness: 'codex',
            })
            .where('position', '=', 3)
            .execute(),
        'early attention': (db) =>
          db
            .updateTable('workspaces')
            .set({ status: 'needs_attention' })
            .execute(),
        'missing second partial': (db) =>
          db
            .deleteFrom('events')
            .where('turn_id', '=', ids[4])
            .where('kind', '=', 'text')
            .execute(),
        'crossed template': (db) =>
          db
            .updateTable('events')
            .set({ payload_json: '{"kind":"user_message","text":"Alpha"}' })
            .where('turn_id', '=', ids[4])
            .where('kind', '=', 'user_message')
            .execute(),
        'sequential completion': (db) =>
          db
            .updateTable('turns')
            .set({ status: 'completed', ended_at: base + 36 })
            .where('idx', '=', 3)
            .execute(),
      };
      for (const [reason, mutation] of Object.entries(faults)) {
        copyFileSync(live, exit);
        await write(exit, mutation);
        inspect(exit, 'ab', 'live', 1, undefined, reason);
      }
    }, 15000);

    it.each([
      { kind: 'hard', link: linkSync },
      { kind: 'symbolic', link: symlinkSync },
    ])('rejects a $kind link to a paired snapshot', async ({ link }) => {
      await fixture();
      link(live, exit);
      inspect(exit, 'ab', 'live', 1);
    });

    it('distinguishes two pre-capture commits from a captured second job', async () => {
      const { ids, base, owners, parent } = await fixture();
      await write(live, async (db) => {
        await db
          .deleteFrom('events')
          .where('turn_id', '=', ids[4])
          .where('kind', '=', 'text')
          .execute();
      });
      inspect(live, 'capture2-after', 'barrier', 0);
      inspect(live, 'capture2-during', 'barrier', 1);
      await write(live, (db) =>
        db
          .updateTable('turns')
          .set({ session_id: null })
          .where('idx', '=', 4)
          .execute(),
      );
      inspect(live, 'capture2-during', 'barrier', 0);
      inspect(live, 'capture2-after', 'barrier', 1);
      inspect(live, 'provisional', 'barrier', 1);
      await write(live, async (db) => {
        await db
          .deleteFrom('events')
          .where('turn_id', '=', ids[3])
          .where('kind', '=', 'text')
          .execute();
        await db
          .updateTable('turns')
          .set({ session_id: null })
          .where('idx', '=', 3)
          .execute();
      });
      inspect(live, 'provisional', 'barrier', 0);
      const snapshot = (dir: string) => {
        mkdirSync(join(root, dir), { mode: 0o700 });
        const file = join(root, dir, 'app.db');
        copyFileSync(live, file);
        return file;
      };
      snapshot('barrier');
      inspect(live, 'reordered', 'provisional', 0);
      inspect(live, 'capture2-during', 'barrier', 1);
      await write(live, async (db) => {
        await db.updateTable('workspaces').set({ status: 'idle' }).execute();
        await db
          .updateTable('turns')
          .set({ status: 'interrupted', ended_at: base + 50 })
          .where('status', '=', 'streaming')
          .execute();
      });
      inspect(live, 'provisional', 'reconciled', 0);
      const prior = snapshot('reconciled');
      copyFileSync(live, exit);
      const digest = (...values: unknown[]) => hash(JSON.stringify(values));
      const receipts = join(root, 'pair.receipts');
      const tickets = [digest(1, owners[2], 'x'), digest(1, owners[3], 'y')];
      writeFileSync(
        join(root, 'pair.1'),
        tickets
          .map((ticket, i) => ticket + ' ' + digest(ids[i + 3]) + '\n')
          .join(''),
        { mode: 0o600 },
      );
      const crash = (ticket: string, turn: string) =>
        'fault ' + digest('provisional', 'admit-after', ticket, turn) + '\n';
      const prefix =
        ['Branch', 'Sibling']
          .map(
            (q, i) =>
              'claim ' +
              digest(owners[i + 2]) +
              '\nexecute ' +
              digest(
                owners[i + 2],
                true,
                parent,
                'codex',
                'offline-example-v1',
                q,
                false,
              ) +
              '\n',
          )
          .join('') +
        tickets.map((t) => 'dispatch ' + digest(t) + '\n').join('');
      const expected = crash(tickets[1], ids[4]);
      writeFileSync(receipts, prefix + expected, { mode: 0o600 });
      inspect(exit, 'provisional', 'exit', 0, prior);
      inspect(exit, 'provisional', 'exit', 1, seed);
      for (const invalid of [
        '',
        crash(tickets[0], ids[3]),
        crash(tickets[1], ids[3]),
        expected + expected,
      ]) {
        writeFileSync(receipts, prefix + invalid);
        inspect(exit, 'provisional', 'exit', 1, prior);
      }
    }, 15000);

    it('correlates both stream tickets, first-send claims and persisted turns across checkpoints', async () => {
      const { owners, ids, sessions, parent, base } = await fixture();
      copyFileSync(live, exit);
      await write(exit, async (db) => {
        const events = new EventsRepo(db);
        const turns = new TurnsRepo(db);
        for (const i of [3, 4]) {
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
      const digest = (...values: unknown[]) => hash(JSON.stringify(values));
      const receipts = join(root, 'pair.receipts');
      const bindings = join(root, 'pair.1');
      const tickets = [
        digest(1, owners[2], 'left'),
        digest(1, owners[3], 'right'),
      ];
      const proofs = tickets.map(
        (ticket, i) => ticket + ' ' + digest(ids[i + 3]) + '\n',
      );
      const executed = (position: number, first: boolean, q: string) =>
        'execute ' +
        digest(
          owners[position],
          first,
          first ? parent : sessions[position],
          'codex',
          'offline-example-v1',
          q,
          false,
        );
      const lines = [
        'claim ' + digest(owners[2]),
        executed(2, true, 'Branch'),
        'claim ' + digest(owners[3]),
        executed(3, true, 'Sibling'),
        'dispatch ' + digest(tickets[0]),
        executed(2, false, 'Alpha'),
        'partial ' + digest(tickets[0], ids[3]),
        'dispatch ' + digest(tickets[1]),
        executed(3, false, 'Bravo'),
        'partial ' + digest(tickets[1], ids[4]),
        '',
      ].join('\n');
      writeFileSync(bindings, proofs.join(''), { mode: 0o600 });
      writeFileSync(receipts, lines, { mode: 0o600 });
      inspect(exit, 'ab', 'exit', 0, live);
      for (const [reason, invalid] of [
        ['duplicate claim', lines.split('\n')[0] + '\n' + lines],
        [
          'mismatched admission',
          lines.replace(digest(tickets[0]), digest(tickets[1])),
        ],
        [
          'foreign turn',
          lines.replace(digest(tickets[1], ids[4]), digest(tickets[1], ids[3])),
        ],
        ['reused release', lines + lines.split('\n')[9] + '\n'],
        [
          'omitted dispatch',
          lines.replace('dispatch ' + digest(tickets[1]) + '\n', ''),
        ],
      ]) {
        writeFileSync(receipts, invalid);
        inspect(exit, 'ab', 'exit', 1, live, reason);
      }
      const replay = lines
        .replace(digest(tickets[1]), digest(tickets[0]))
        .replace(digest(tickets[1], ids[4]), digest(tickets[0], ids[4]));
      writeFileSync(receipts, replay);
      writeFileSync(
        bindings,
        proofs[0] + proofs[1].replace(tickets[1], tickets[0]),
      );
      inspect(
        exit,
        'ab',
        'exit',
        1,
        live,
        'same barrier ticket for both children',
      );
      writeFileSync(receipts, lines);
      writeFileSync(
        bindings,
        proofs.join('').replace(digest(ids[3]), digest(ids[2])),
      );
      inspect(
        exit,
        'ab',
        'exit',
        1,
        live,
        'native admission linked to prior turn',
      );
      writeFileSync(bindings, proofs.join(''));
      await write(exit, (db) =>
        db
          .updateTable('events')
          .set({ ts: base + 32 })
          .where('turn_id', '=', ids[3])
          .where('ts', '=', base + 31)
          .execute(),
      );
      inspect(
        exit,
        'ab',
        'exit',
        1,
        live,
        'changed checkpoint after completion',
      );
    }, 15000);
  },
);
