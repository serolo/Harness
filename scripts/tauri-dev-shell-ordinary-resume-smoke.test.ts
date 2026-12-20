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
const probe = resolve('scripts/tauri-dev-shell-ordinary-resume-probe.cjs');
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

type Turn = [string, 'streaming' | 'completed' | 'interrupted', number];

describe.skipIf(process.platform === 'win32')(
  'private ordinary Resume SQLite evidence',
  () => {
    let raw: string, root: string, file: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'resume-probe-'));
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

    const first: Turn = ['Recovery sample', 'interrupted', 1];
    const resume =
      'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
    const full: Turn = [resume, 'completed', 4];
    it.each([
      ['before', 'idle', [first]],
      ['started', 'working', [first, [resume, 'streaming', 0]]],
      ['delta', 'working', [first, [resume, 'streaming', 1]]],
      ['terminal', 'needs_attention', [first, full]],
      ['send', 'working', [['Recovery sample', 'streaming', 1]]],
    ] as [string, Parameters<typeof fixture>[0], Turn[]][])(
      'requires the precise prefix at the %s crash',
      async (phase, status, turns) => {
        await fixture(status, turns);
        inspect(phase, 'barrier', 0);
        inspect(phase === 'started' ? 'delta' : 'started', 'barrier', 1);
        inspect(phase, 'exit', 1);
      },
    );
    it('requires one completed follow-up and an unchanged original', async () => {
      await fixture('idle', [first, full]);
      inspect('reload', 'exit', 0);
      inspect('missing', 'exit', 0);
      inspect('wrong', 'exit', 1);
      inspect('exercise', 'exit', 1);
    });
    it('requires a different source after each interruption including Force', async () => {
      const stopped: Turn = [resume, 'interrupted', 1];
      await fixture('idle', [
        first,
        stopped,
        stopped,
        full,
        ['Edited draft', 'completed', 4],
      ]);
      inspect('exercise', 'exit', 0);
      inspect('shutdown', 'exit', 1);
    });
    it('rejects expanded prompts and drafts disguised as a successful reply', async () => {
      await fixture('idle', [first, ['Edited draft', 'completed', 4]]);
      inspect('reload', 'exit', 1);
    });
    it('checks the original user event was retained after cancellation', async () => {
      await fixture('needs_attention', [first, [resume, 'interrupted', 1]]);
      inspect('shutdown', 'exit', 0);
      inspect('switch', 'exit', 1);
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
        await fixture('idle', [first, full], corruptions[key]);
        inspect('visible', 'exit', 1);
      },
    );
    it('rejects a second turn even if the first one is correct', async () => {
      await fixture('idle', [first, full, full]);
      inspect('missing', 'exit', 1);
    });
    it('rejects wrong phases, links and foreign WAL paths', async () => {
      await fixture('idle', [first, full]);
      inspect('visible', 'exit', 0);
      inspect('missing', 'exit', 0);
      inspect('unknown', 'exit', 1);
      const other = join(mkdtempSync(join(root, 'copy-')), 'app.db');
      copyFileSync(file, other);
      symlinkSync(file, other + '-wal');
      inspect('visible', 'exit', 1, other);
    });
    it('validates committed rows present only in a copied WAL', async () => {
      await fixture('working', [first, [resume, 'streaming', 1]], async () => {
        const copied = join(mkdtempSync(join(root, 'barrier-')), 'app.db');
        copyFileSync(file, copied);
        copyFileSync(file + '-wal', copied + '-wal');
        inspect('delta', 'barrier', 0, copied);
      });
    });
    it('rejects a hard-linked snapshot', async () => {
      await fixture('idle', [first, full]);
      linkSync(file, file + '.other');
      inspect('visible', 'exit', 1);
    });
  },
);

describe('private WebView Resume proof', () => {
  it('drives a new Resume click after stopping Send and proves the partial delta before completion', () => {
    const driver = readFileSync(
      resolve('scripts/tauri-workflow/ordinary-resume.js'),
      'utf8',
    );
    const { window } = new JSDOM(
      '<div data-testid="chat-fixture-notice">Offline simulated chat</div><textarea data-testid="chat-fixture-prompt"></textarea><div data-testid="chat-fixture-transcript"></div><div id="controls"></div>',
    );
    try {
      const { document, Event, HTMLTextAreaElement } = window;
      const marks = new Set<string>();
      const run = runInNewContext(driver + '\n_ordinaryResume', {
        document,
        Event,
        HTMLTextAreaElement,
        performance: {
          mark: (key: string) => marks.add(key),
          getEntriesByName: (key: string) => (marks.has(key) ? [key] : []),
        },
        getComputedStyle: () => ({ visibility: 'visible' }),
      });
      const poll = (step: string) => run(step, 'exercise');
      const pressed: string[] = [];
      const first = 'Recovery sample';
      const resume =
        'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
      const draw = (status: string, buttons: string[]) => {
        const controls = document.getElementById('controls')!;
        controls.replaceChildren();
        for (const name of buttons) {
          const button = document.createElement('button');
          button.dataset.testid = 'chat-fixture-' + name;
          button.addEventListener('click', () => pressed.push(name));
          controls.appendChild(button);
        }
        const lines = status
          .split(',')
          .filter(Boolean)
          .map(
            (state, i) =>
              '<div data-testid="turn" data-status="' +
              state +
              '"><p data-testid="chat-user-message-bubble">' +
              (i === 0 ? first : resume) +
              '</p><p data-testid="chat-text">' +
              (state === 'completed'
                ? 'Development offline reply ready.'
                : 'Development') +
              '</p></div>',
          );
        document.querySelector(
          '[data-testid=chat-fixture-transcript]',
        )!.innerHTML = lines.join('');
        for (const node of document.querySelectorAll('[data-testid]'))
          Object.defineProperty(node, 'getClientRects', {
            value: () => [1],
            configurable: true,
          });
      };
      draw('', ['empty', 'send']);
      expect(poll('seed')).toBe(0);
      expect(poll('seed')).toBe(0);
      document.querySelector('textarea')!.value = '';
      draw('streaming', ['stop']);
      expect(poll('seed')).toBe(0);
      const stopped = ['send', 'resume', 'interrupted'];
      draw('interrupted', stopped);
      expect(poll('seed')).toBe(1);
      expect(poll('stop')).toBe(0);
      expect(poll('stop')).toBe(0);
      draw('interrupted,streaming', ['stop']);
      expect(poll('stop')).toBe(0);
      expect(poll('stop')).toBe(0);
      expect(pressed).toEqual(['send', 'stop', 'resume', 'resume', 'stop']);
      expect(document.querySelector('textarea')!.value).toBe('Edited draft');
      draw('interrupted,interrupted', stopped);
      expect(poll('stop')).toBe(1);
      expect(poll('force')).toBe(0);
      draw('interrupted,interrupted,streaming', ['stop']);
      expect(poll('force')).toBe(0);
      draw('interrupted,interrupted,streaming', ['force']);
      expect(poll('force')).toBe(0);
      draw('interrupted,interrupted,interrupted', stopped);
      expect(poll('force')).toBe(1);
      expect(pressed.slice(-4)).toEqual(['resume', 'resume', 'stop', 'force']);
      expect(poll('complete')).toBe(0);
      draw('interrupted,interrupted,interrupted,completed', ['send']);
      expect(poll('complete')).toBe(253);
      draw('interrupted,interrupted,interrupted,streaming', ['stop']);
      expect(poll('complete')).toBe(0);
      draw('interrupted,interrupted,interrupted,completed', ['send']);
      expect(poll('complete')).toBe(1);
      document.querySelectorAll('[data-testid=chat-text]')[3]!.textContent =
        'Wrong reply';
      expect(poll('complete')).toBe(254);
    } finally {
      window.close();
    }
  });
});
