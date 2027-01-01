// Test-only service reference. Run on Node 22 after npm rebuild better-sqlite3.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { insertDevelopment } from '../../src/main/tauri/devShellOrdinaryChatSeed';

import { AppError } from '@shared/errors';
import type { EventPayload, TurnStreamChunk } from '@shared/ipc';
import { openDbAtPath, type AppDatabase } from '../../src/main/db/openAtPath';
import { openOrdinaryChat } from '../../src/main/tauri/devShellOrdinaryChat';

const workspaceId = 'dev-workspace';
const contextId = '00000000-0000-7000-8000-000000000001';
const turnId = '00000000-0000-7000-8000-000000000002';
const streamId = '00000000-0000-4000-8000-000000000003';

async function captureChat(db: AppDatabase) {
  // Mirror devShellOrdinaryChat.test.ts. Neither path is dereferenced. Only
  // the workspace guard is synthetic, so this does not prove Git ownership.
  await db
    .transaction()
    .execute((tx) =>
      insertDevelopment(
        tx,
        '/synthetic/repository',
        '/synthetic/development',
        'idle',
      ),
    );
  const events: {
    channel: 'workspace:status';
    payload: EventPayload<'workspace:status'>;
  }[] = [];
  const chat = await openOrdinaryChat(
    db,
    {
      withFixtureWorkspace(id, use) {
        assert.equal(id, workspaceId);
        return use('/synthetic/development', async () => {});
      },
    },
    (channel, payload) => events.push({ channel, payload }),
    1,
  );
  const error = await chat.read(workspaceId, false).then(
    () => assert.fail('History admitted without a list read'),
    (cause: unknown) => {
      assert(cause instanceof AppError);
      return cause.toJSON();
    },
  );
  const before = Date.now();
  const contexts = await chat.read(workspaceId, true);
  assert(Array.isArray(contexts) && contexts.length === 1);
  const response = await chat.read(workspaceId, false);
  const request = {
    workspaceId,
    contextId: contexts[0].id,
    prompt: 'Parity check',
    sessionId: null,
    attachments: [],
  };
  const stream: TurnStreamChunk[] = [];
  await chat.start(
    'main',
    streamId,
    request,
    new AbortController().signal,
    (value) => stream.push(value),
  );
  const after = Date.now();

  const database = await db
    .selectFrom('turns')
    .selectAll()
    .orderBy('idx')
    .execute();
  const persisted = await db
    .selectFrom('events')
    .selectAll()
    .orderBy('ts')
    .orderBy('id')
    .execute();
  const tabs = await db
    .selectFrom('chat_contexts')
    .selectAll()
    .orderBy('position')
    .execute();
  const workspace = await db
    .selectFrom('workspaces')
    .select(['id', 'status'])
    .executeTakeFirstOrThrow();

  // Normalize volatile identifiers and timestamps only after checking the
  // original relationships, ordering and bounds. Preserve all payloads.
  assert.equal(database.length, 1);
  assert.equal(tabs.length, 1);
  const turn = database[0];
  const first = stream[0];
  assert(first.kind === 'started');
  assert.equal(first.turnId, turn.id);
  assert.equal(turn.context_id, request.contextId);
  assert.equal(tabs[0].id, request.contextId);
  assert.equal(tabs[0].created_at, contexts[0].createdAt);
  const ids = [request.contextId, turn.id, ...persisted.map((row) => row.id)];
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids)
    assert.match(
      id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  assert(turn.ended_at !== null);
  const times = [
    before,
    contexts[0].createdAt,
    turn.started_at,
    ...persisted.map((row) => row.ts),
    turn.ended_at,
    after,
  ];
  times.forEach((ts, i) =>
    assert(Number.isSafeInteger(ts) && (!i || ts >= times[i - 1])),
  );
  for (const row of persisted) assert.equal(row.turn_id, turn.id);

  return {
    contexts: [{ ...contexts[0], id: contextId, createdAt: 1000 }],
    response,
    error,
    request: { ...request, contextId },
    stream: [{ ...first, turnId }, ...stream.slice(1)],
    events,
    database: [
      {
        ...turn,
        id: turnId,
        context_id: contextId,
        started_at: 1001,
        ended_at: 1002 + persisted.length,
      },
    ],
    persisted: persisted.map((row, i) => ({
      ...row,
      id: `00000000-0000-7000-8000-${String(i + 4).padStart(12, '0')}`,
      turn_id: turnId,
      ts: 1002 + i,
    })),
    tabs: [{ ...tabs[0], id: contextId, created_at: 1000 }],
    workspace,
  };
}

export async function captureBaseline() {
  const db = openDbAtPath(':memory:');
  try {
    return await captureChat(db);
  } finally {
    await db.destroy();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  assert(
    !args.length || (args.length === 1 && args[0] === '--check'),
    'Expected no arguments or --check',
  );
  const result = JSON.stringify(await captureBaseline(), null, 2);
  if (args.length) {
    const expected = await readFile(
      new URL('./baseline.json', import.meta.url),
      'utf8',
    );
    assert.deepEqual(JSON.parse(result), JSON.parse(expected));
    console.log('Synthetic offline chat matches baseline');
  } else {
    console.log(result);
  }
}
