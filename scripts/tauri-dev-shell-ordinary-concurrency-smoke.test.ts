import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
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
const probe = resolve('scripts/tauri-dev-shell-ordinary-concurrency-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

// Compile the actual private verifier without linking a WebView or Tauri.
// The package proof runs on Apple silicon. Other Electron hosts do not
// require a Rust toolchain for this suite.
it.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')(
  'accepts attention only at the final commit in the authenticated Rust trace',
  () => {
    const source = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-concurrency.rs'),
      'utf8',
    ).split(/^fn ordinary_concurrency\(/m);
    expect(source).toHaveLength(2);
    const cases = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-concurrency-trace.test.rs'),
      'utf8',
    );
    const root = mkdtempSync(join(tmpdir(), 'concurrency-trace-'));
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
      const test = spawnSync(binary, ['--exact', 'verify_last_commit_status'], {
        encoding: 'utf8',
        timeout: 3000,
      });
      expect(test.error).toBeUndefined();
      expect(test.status, test.stdout + test.stderr).toBe(0);
      expect(test.stdout).toContain('1 passed');
    } finally {
      removeTestDirectory(root);
    }
  },
  20000,
);

describe.skipIf(process.platform === 'win32')(
  'private concurrent chat SQLite proof',
  () => {
    let raw: string, root: string, live: string, exit: string, barrier: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'concurrency-proof-'));
      root = realpathSync(raw);
      const file = (dir: string) => {
        const path = join(root, dir);
        mkdirSync(path, { mode: 0o700 });
        return join(path, 'app.db');
      };
      live = file('live');
      exit = file('exit');
      barrier = file('barrier');
    });
    afterEach(() => removeTestDirectory(raw));
    function inspect(
      path: string,
      phase: string,
      when: string,
      expected: number,
      prior?: string,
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
      expect(result.status).toBe(expected);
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
    // Build an independent schedule with committed A and B partial replies.
    // The earlier checkpoint and later snapshot share all original identities.
    async function start(path = live, count = 2, late = false) {
      const ids: string[] = [];
      let base = 0;
      await write(path, async (db) => {
        await insertDevelopment(db, root, root, count ? 'working' : 'idle');
        const tabs = new ChatContextsRepo(db);
        const turns = new TurnsRepo(db);
        const events = new EventsRepo(db);
        for (const [idx, label] of ['Alpha', 'Bravo', 'Untitled'].entries()) {
          const tab = await tabs.create({
            workspaceId,
            label: idx < count ? label : 'Untitled',
          });
          base = Math.max(base, tab.createdAt);
        }
        const rows = await tabs.listOrBootstrap(workspaceId);
        for (const [idx, tab] of rows.slice(0, count).entries()) {
          const startedAt = base + idx * (late ? 100 : 3);
          const { id: turnId } = await turns.create({
            workspaceId,
            contextId: tab.id,
            idx,
            startedAt,
            mode: 'default',
            status: 'streaming',
          });
          ids.push(turnId);
          await events.append({
            turnId,
            ts: startedAt,
            event: { kind: 'user_message', text: tab.label },
          });
          await events.append({
            turnId,
            ts: startedAt + 1,
            event: { kind: 'text', delta: fragments[0] },
          });
        }
      });
      return { base, ids };
    }
    async function complete(
      path: string,
      job: Awaited<ReturnType<typeof start>>,
      i: number,
      offset: number,
    ) {
      await write(path, async (db) => {
        const events = new EventsRepo(db);
        const turnId = job.ids[i];
        for (const [n, delta] of fragments.slice(1).entries()) {
          await events.append({
            turnId,
            ts: job.base + offset + n,
            event: { kind: 'text', delta },
          });
        }
        await new TurnsRepo(db).setStatus(turnId, 'completed', {
          endedAt: job.base + offset + 3,
        });
      });
    }
    async function idle() {
      await write(exit, (db) =>
        db.updateTable('workspaces').set({ status: 'idle' }).execute(),
      );
    }
    it.each(['ab', 'ba', 'together'])(
      'verifies a live overlap and subsequent %s completion without rewriting saved rows',
      async (phase) => {
        const job = await start();
        inspect(live, phase, 'live', 0);
        copyFileSync(live, exit);
        const first = phase === 'ba' ? 1 : 0;
        await complete(exit, job, first, 10);
        await complete(exit, job, 1 - first, phase === 'together' ? 10 : 20);
        await idle();
        inspect(exit, phase, 'exit', 0, live);
        if (phase !== 'together')
          inspect(exit, phase === 'ab' ? 'ba' : 'ab', 'exit', 1, live);
        await write(exit, (db) =>
          db
            .updateTable('events')
            .set({ ts: job.base + 2 })
            .where('ts', '=', job.base + 1)
            .execute(),
        );
        inspect(exit, phase, 'exit', 1, live);
      },
    );
    it('rejects sequential transcripts even with two complete valid replies in the right terminal order', async () => {
      const job = await start(exit, 2, true);
      await complete(exit, job, 0, 10);
      await complete(exit, job, 1, 110);
      await idle();
      inspect(exit, 'ab', 'exit', 1);
    });
    it('accepts attention only across the last terminal commit, then requires acknowledged idle on exit', async () => {
      const job = await start(barrier);
      await complete(barrier, job, 0, 10);
      await complete(barrier, job, 1, 20);
      inspect(barrier, 'finish2-after', 'barrier', 1);
      await write(barrier, (db) =>
        db
          .updateTable('workspaces')
          .set({ status: 'needs_attention' })
          .execute(),
      );
      inspect(barrier, 'finish2-after', 'barrier', 0);
      copyFileSync(barrier, exit);
      inspect(exit, 'finish2-after', 'exit', 1, barrier);
      await idle();
      inspect(exit, 'finish2-after', 'exit', 0, barrier);
    });
    it.each(['force', 'close'])(
      'requires %s to interrupt just the designated turn and retain its partial',
      async (phase) => {
        const job = await start();
        copyFileSync(live, exit);
        const target = phase === 'close' ? 0 : 1;
        await complete(exit, job, 1 - target, 20);
        await write(exit, async (db) => {
          await new TurnsRepo(db).setStatus(job.ids[target], 'interrupted', {
            endedAt: job.base + 10,
          });
          if (phase === 'close') {
            const tabs = new ChatContextsRepo(db);
            await tabs.close(
              (await tabs.listOrBootstrap(workspaceId))[target].id,
            );
          }
        });
        await idle();
        inspect(exit, phase, 'exit', 0, live);
        await write(exit, (db) =>
          db
            .deleteFrom('events')
            .where('turn_id', '=', job.ids[target])
            .where('kind', '=', 'text')
            .execute(),
        );
        inspect(exit, phase, 'exit', 1, live);
      },
    );
    it.each(['stream', 'finish1-after'])(
      'recovers only the streaming owners at the %s crash barrier',
      async (phase) => {
        const job = await start(barrier);
        if (phase === 'finish1-after') await complete(barrier, job, 0, 10);
        inspect(barrier, phase, 'barrier', 0);
        inspect(barrier, phase, 'exit', 1);
        copyFileSync(barrier, exit);
        await write(exit, (db) =>
          db
            .updateTable('turns')
            .set({ status: 'interrupted', ended_at: job.base + 50 })
            .where('status', '=', 'streaming')
            .execute(),
        );
        await idle();
        inspect(exit, phase, 'exit', 0, barrier);
        await write(exit, (db) =>
          db
            .updateTable('turns')
            .set({ status: 'completed' })
            .where('idx', '=', 1)
            .execute(),
        );
        inspect(exit, phase, 'exit', 1, barrier);
      },
    );
    it.each([0, 1])(
      'distinguishes a crash just before or after admission %i',
      async (n) => {
        await start(barrier, n);
        const k = n + 1;
        inspect(barrier, 'admit' + k + '-before', 'barrier', 0);
        inspect(barrier, 'admit' + k + '-after', 'barrier', 1);
      },
    );
    const corruptions: Record<string, (db: AppDatabase) => Promise<unknown>> = {
      'premature attention': (db) =>
        db
          .updateTable('workspaces')
          .set({ status: 'needs_attention' })
          .execute(),
      'idle acknowledgement': (db) =>
        db.updateTable('workspaces').set({ status: 'idle' }).execute(),
      'substituted session': (db) =>
        db
          .updateTable('turns')
          .set({ session_id: 'private-canary' })
          .where('idx', '=', 1)
          .execute(),
      'pending fork': (db) =>
        db
          .updateTable('chat_contexts')
          .set({ fork_session: 1 })
          .where('position', '=', 1)
          .execute(),
      'missing second partial': (db) =>
        db.deleteFrom('events').where('kind', '=', 'text').execute(),
      'forged payload': (db) =>
        db
          .updateTable('events')
          .set({ payload_json: '{"kind":"text","delta":"private-canary"}' })
          .execute(),
      'cleared history': (db) =>
        db.updateTable('turns').set({ reverted_at: 1234 }).execute(),
      'duplicate owner': async (db) => {
        const tab = await db
          .selectFrom('chat_contexts')
          .select('id')
          .where('position', '=', 0)
          .executeTakeFirstOrThrow();
        await db.updateTable('turns').set({ context_id: tab.id }).execute();
      },
    };
    it.each(Object.keys(corruptions))(
      'refuses %s without echoing values from the partial snapshot',
      async (fault) => {
        await start();
        await write(live, corruptions[fault]);
        inspect(live, 'ab', 'live', 1);
      },
    );
    it('rejects aliases and unrecognized phases or checkpoint selectors', async () => {
      await start();
      inspect(live, 'unknown', 'live', 1);
      inspect(live, 'ab', 'other', 1);
      const alias = join(root, 'app.db');
      symlinkSync(live, alias);
      inspect(alias, 'ab', 'live', 1);
      linkSync(live, exit);
      inspect(exit, 'ab', 'live', 1);
    });
  },
);

describe('private concurrency WebView observations', () => {
  const driver = readFileSync(
    resolve('scripts/tauri-workflow/ordinary-concurrency.js'),
    'utf8',
  );
  function page() {
    const { window } = new JSDOM(`
 <div data-testid="center-tabs">
 <div role="tab" aria-selected="false" aria-busy="true"><button>Alpha</button><span data-testid="chat-tab-status" aria-hidden="true"></span></div>
 <div role="tab" aria-selected="true" aria-busy="true"><button>Bravo</button><span data-testid="chat-tab-status" aria-hidden="true"></span></div>
 <div role="tab" aria-selected="false" aria-busy="false"><button>Untitled</button><span data-testid="chat-tab-status" aria-hidden="true"></span></div>
 </div>
 <button data-testid="chat-new" disabled>New</button>
 <textarea data-testid="chat-fixture-prompt" readonly></textarea>
 <button data-testid="chat-fixture-stop">Stop</button>
 <div data-testid="chat-fixture-transcript"><div data-testid="turn" data-status="streaming">
 <span data-testid="chat-user-message-bubble">Bravo</span>
 <span data-testid="chat-text">Development </span></div></div>
 `);
    const { document, HTMLTextAreaElement, Event, KeyboardEvent } = window;
    Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
      value: () => [1],
    });
    const run = runInNewContext(driver + '\n_ordinaryConcurrency', {
      document,
      HTMLTextAreaElement,
      Event,
      KeyboardEvent,
      performance: window.performance,
      getComputedStyle: (node: HTMLElement) => ({
        visibility: node.style.visibility || 'visible',
      }),
    }) as (step: string, phase: string) => number;
    return { window, document, run };
  }
  const faults: Record<string, (d: Document) => void> = {
    'one missing busy indicator': (d) => d.querySelector('span')!.remove(),
    'invisible status dot': (d) => {
      d.querySelector('span')!.style.visibility = 'hidden';
    },
    'hidden status dot': (d) =>
      d.querySelector('span')!.setAttribute('hidden', ''),
    'aria-hidden ancestor': (d) =>
      d
        .querySelector('[data-testid="center-tabs"]')!
        .setAttribute('aria-hidden', 'true'),
    'inert ancestor': (d) =>
      d.querySelector('[data-testid="center-tabs"]')!.setAttribute('inert', ''),
    'disabled Stop': (d) =>
      d
        .querySelector('button[data-testid="chat-fixture-stop"]')!
        .setAttribute('disabled', ''),
    'forged partial': (d) => {
      d.querySelector('[data-testid="chat-text"]')!.textContent =
        'Development offline reply ready.';
    },
    'wrong active prompt': (d) => {
      d.querySelector('[data-testid="chat-user-message-bubble"]')!.textContent =
        'Alpha';
    },
    'hidden first tab': (d) =>
      d.querySelector('[role=tab]')!.setAttribute('hidden', ''),
    'unlocked New': (d) =>
      d.querySelector('[data-testid="chat-new"]')!.removeAttribute('disabled'),
    'third owner': (d) =>
      d.querySelectorAll('[role=tab]')[2].setAttribute('aria-busy', 'true'),
  };
  it.each(Object.keys(faults))('does not credit overlap with %s', (fault) => {
    const { window, document, run } = page();
    try {
      expect(run('both', 'ab')).toBe(1);
      faults[fault](document);
      expect(run('both', 'ab')).not.toBe(1);
    } finally {
      window.close();
    }
  });
});
