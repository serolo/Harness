import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  linkSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDbAtPath } from '../src/main/db/openAtPath';
import { ChatContextsRepo } from '../src/main/db/repos/chatContexts';
import { TurnsRepo } from '../src/main/db/repos/turns';
import { EventsRepo } from '../src/main/db/repos/events';
import { insertDevelopment } from '../src/main/tauri/devShellOrdinaryChatSeed';
import { removeTestDirectory } from '../src/main/test-utils';

const workspaceId = 'dev-workspace';
const probe = resolve(
  'scripts/tauri-dev-shell-ordinary-fork-execution-probe.cjs',
);
const sqlite = resolve('node_modules/better-sqlite3');
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];

describe.skipIf(process.platform === 'win32')(
  'private ordinary execution SQLite evidence',
  () => {
    let raw: string, root: string, file: string;
    beforeEach(() => {
      raw = mkdtempSync(join(tmpdir(), 'fork-probe-'));
      root = realpathSync(raw);
      mkdirSync(join(root, 'exit'), { mode: 0o700 });
      file = join(root, 'exit', 'app.db');
    });
    afterEach(() => removeTestDirectory(raw));

    async function fixture(close = false) {
      const db = openDbAtPath(file);
      try {
        await insertDevelopment(db, root, root, 'idle');
        const tabs = new ChatContextsRepo(db);
        await tabs.create({ workspaceId });
        const hash = (text: string) =>
          createHash('sha256').update(text).digest('hex');
        const sum = (...values: unknown[]) => hash(JSON.stringify(values));
        const turns = new TurnsRepo(db);
        const events = new EventsRepo(db);
        const append = async (contextId: string, idx: number, text: string) => {
          const row = await turns.create({
            workspaceId,
            contextId,
            idx,
            mode: 'default',
            status: 'streaming',
            harness: 'codex',
            model: 'offline-example-v1',
          });
          const marker = idx
            ? 'child49-' + hash('harness/offline49/' + contextId)
            : 'offline48-' + hash('harness/offline48/' + row.id);
          await turns.setSessionId(row.id, marker);
          const target = { turnId: row.id, ts: row.startedAt };
          await events.append({
            ...target,
            event: { kind: 'user_message', text },
          });
          for (const delta of close && idx ? fragments.slice(0, 1) : fragments)
            await events.append({ ...target, event: { kind: 'text', delta } });
          await turns.setStatus(
            row.id,
            close && idx ? 'interrupted' : 'completed',
            {
              endedAt: row.startedAt,
            },
          );
          return { id: row.id, marker };
        };
        const parent = await tabs.create({
          workspaceId,
          label: 'Offline fork example',
        });
        const original = await append(
          parent.id,
          0,
          'Show an offline fork example.',
        );
        const child = await tabs.create({
          workspaceId,
          label: 'Forked chat',
          initialSessionId: original.marker,
          initialHarness: 'codex',
          initialModel: 'offline-example-v1',
          forkSession: true,
        });
        const fork = sum(
          (
            await db
              .selectFrom('chat_contexts')
              .selectAll()
              .orderBy('position')
              .execute()
          ).map((t) => [
            close && t.position === 2
              ? 'child49-' + hash('harness/offline49/' + child.id)
              : t.id,
            t.workspace_id,
            t.label,
            t.position,
            t.initial_session_id,
            t.initial_harness,
            t.initial_model,
            t.fork_session,
            close && t.position === 2 ? null : t.created_at,
          ]),
          await db.selectFrom('turns').selectAll().execute(),
          await db
            .selectFrom('events')
            .selectAll()
            .orderBy('ts')
            .orderBy('id')
            .execute(),
        );
        await tabs.claimForkSeed(child.id, workspaceId);
        const saved = await append(child.id, 1, 'Branch');
        if (close) await tabs.close(child.id);
        const lines = [
          'fork ' + fork,
          'request ' + sum(saved.marker, 'first', original.id, null, 'Branch'),
          'child-before-claim',
          'claim',
          'child-during-claim',
          'child-after-claim',
          'before',
          'child-admitted',
          'execute ' +
            sum(
              true,
              original.marker,
              'codex',
              'offline-example-v1',
              'Branch',
              false,
            ),
          'child-during-capture',
          'child-captured',
          'delta',
          'terminal',
        ];
        const receipts = join(root, 'child.receipts');
        writeFileSync(receipts, lines.join('\n') + '\n', { mode: 0o600 });
        return { receipts, lines, saved, original, parent, child };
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
        [probe, sqlite, path, phase, when, join(root, 'child.receipts')],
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
    it('requires the complete authenticated sequence and exact selection even on lost acknowledgement', async () => {
      const { lines, receipts } = await fixture();
      inspect('ack', 'exit', 0);
      inspect('wrong', 'exit', 1);
      inspect('terminal', 'exit', 1);
      inspect('ack', 'barrier', 1);
      for (const invalid of [
        lines.slice(1),
        [...lines, lines[1]],
        lines.filter((s) => s !== 'claim'),
        [...lines, 'claim'],
        [...lines, lines[8]],
        lines.map((s) =>
          s.startsWith('execute ') ? 'execute ' + 'a'.repeat(64) : s,
        ),
      ]) {
        writeFileSync(receipts, invalid.join('\n') + '\n');
        inspect('ack', 'exit', 1);
      }
    });
    it('accepts the original receipt when closing an active child and rejects a substituted detached session', async () => {
      const { saved, parent } = await fixture(true);
      inspect('close', 'exit', 0);
      const db = openDbAtPath(file);
      try {
        await db
          .updateTable('turns')
          .set({
            session_id:
              'child49-' +
              createHash('sha256')
                .update('harness/offline49/' + parent.id)
                .digest('hex'),
          })
          .where('id', '=', saved.id)
          .execute();
      } finally {
        await db.destroy();
      }
      inspect('close', 'exit', 1);
    });
    it('checks the whole launch journal alongside pre-replacement state after a spent empty claim', async () => {
      const { lines, receipts, saved } = await fixture();
      const db = openDbAtPath(file);
      try {
        await db.deleteFrom('events').where('turn_id', '=', saved.id).execute();
        await db.deleteFrom('turns').where('id', '=', saved.id).execute();
      } finally {
        await db.destroy();
      }
      const journal = [
        ...lines.slice(0, 6),
        'request ' +
          createHash('sha256')
            .update(
              JSON.stringify([saved.marker, 'ordinary', null, null, 'New']),
            )
            .digest('hex'),
        'before',
        'started',
        'delta',
        'terminal',
      ];
      writeFileSync(receipts, journal.join('\n') + '\n');
      inspect('child-after-claim', 'barrier', 0);
      writeFileSync(receipts, [...journal, 'claim'].join('\n') + '\n');
      inspect('child-after-claim', 'barrier', 1);
    });
    it('rejects hard linked database and receipts', async () => {
      const { receipts } = await fixture();
      linkSync(receipts, receipts + '.linked');
      inspect('ack', 'exit', 1);
      linkSync(file, file + '.linked');
      inspect('ack', 'exit', 1);
    });
    it.each([
      'parent',
      'foreign',
      'sibling',
      'owner',
      'seed',
      'missing event',
      'extra event',
      'parent text',
      'changed timestamp',
      'checkpoint',
    ])('rejects %s corruption with no disclosure', async (kind) => {
      const { saved, original, parent, child } = await fixture();
      const db = openDbAtPath(file);
      try {
        const turn = db.updateTable('turns').where('id', '=', saved.id);
        switch (kind) {
          case 'parent':
            await turn.set({ session_id: original.marker }).execute();
            break;
          case 'foreign':
            await turn.set({ session_id: 'invented' }).execute();
            break;
          case 'sibling':
            await turn
              .set({
                session_id:
                  'child49-' +
                  createHash('sha256')
                    .update('harness/offline49/' + parent.id)
                    .digest('hex'),
              })
              .execute();
            break;
          case 'owner':
            await turn.set({ context_id: parent.id }).execute();
            break;
          case 'seed':
            await db
              .updateTable('chat_contexts')
              .where('id', '=', child.id)
              .set({
                initial_session_id: original.marker,
                initial_harness: 'codex',
                initial_model: 'offline-example-v1',
                fork_session: 1,
              })
              .execute();
            break;
          case 'missing event':
            await db
              .deleteFrom('events')
              .where('turn_id', '=', saved.id)
              .where('kind', '=', 'text')
              .execute();
            break;
          case 'extra event':
            await new EventsRepo(db).append({
              turnId: saved.id,
              event: { kind: 'text', delta: 'ready.' },
              ts: Date.now(),
            });
            break;
          case 'parent text':
            await db
              .updateTable('events')
              .set({
                payload_json: JSON.stringify({
                  kind: 'user_message',
                  text: 'Show an offline fork example.',
                }),
              })
              .where('turn_id', '=', saved.id)
              .where('kind', '=', 'user_message')
              .execute();
            break;
          case 'changed timestamp':
            await db
              .updateTable('chat_contexts')
              .set({ created_at: 10 })
              .where('id', '=', parent.id)
              .execute();
            break;
          case 'checkpoint':
            await db
              .insertInto('checkpoints')
              .values({
                id: '01923456-aaaa-7abc-8bcd-0123456789ac',
                turn_id: saved.id,
                workspace_id: workspaceId,
                ref_name: 'refs/checkpoints/dev-workspace/0',
                sha: 'c'.repeat(40),
                created_at: 123,
              })
              .execute();
            break;
        }
      } finally {
        await db.destroy();
      }
      inspect('ack', 'exit', 1);
    });
  },
);
