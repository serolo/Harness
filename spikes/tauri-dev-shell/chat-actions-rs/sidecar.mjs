// Construct samples from actual migrated tables. The packaged smoke separately
// verifies the launcher and checkout guard. Here every path lives in scratch.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { seedChatProfile } from '../../../src/main/tauri/devShellChatSeed';
import { DevShellChat } from '../../../src/main/tauri/devShellChat';
import { openDbAtPath } from '../../../src/main/db/openAtPath';

const workspaceId = 'dev-workspace';
async function snapshot(db) {
  const tabs = await db
    .selectFrom('chat_contexts')
    .select(['id', 'workspace_id as workspaceId', 'position'])
    .orderBy('position')
    .execute();
  const events = await db
    .selectFrom('events')
    .selectAll()
    .orderBy('ts')
    .orderBy('id')
    .execute();
  const rows = await db
    .selectFrom('turns')
    .select([
      'id',
      'workspace_id as workspaceId',
      'idx',
      'context_id as contextId',
      'status',
      'reverted_at as revertedAt',
      'session_id as sessionId',
      'harness',
      'model',
      'mode',
    ])
    .orderBy('idx')
    .execute();
  const turns = rows.map((t) => ({
    ...t,
    text: events
      .filter((e) => e.turn_id === t.id && e.kind === 'text')
      .map((e) => JSON.parse(e.payload_json).delta)
      .join(''),
  }));
  return { tabs, turns };
}

function check(ok) {
  if (!ok) throw new Error('Disposable session mismatch');
}

// Use persisted state AFTER the real mutation as an independent oracle.
// No expected result is obtained from the recording adapter.
const observations = new WeakMap();
export function verifySessionProjection(sample, encodedResult) {
  check(isDeepStrictEqual(JSON.parse(encodedResult), observations.get(sample)));
}

async function run(provider) {
  const [profile, repo, active, empty] = [
    'profile',
    'repo',
    'active',
    'empty',
  ].map((name) => {
    const path = join(provider + '-' + name);
    mkdirSync(path, { mode: 0o700 });
    return realpathSync(path);
  });
  await seedChatProfile(profile, repo, active, empty, provider);
  const db = openDbAtPath(join(profile, 'app.db'));
  try {
    const chat = await DevShellChat.open(
      db,
      {
        withFixtureWorkspace: (id, read) =>
          read(id === workspaceId ? active : empty, async () => {}),
      },
      () => {},
      { edit: true, actions: provider },
    );
    const invoke = (route, req) => chat.invoke(route, req, 'main');
    const refresh = async () => {
      await invoke('chat:contexts:list', { workspaceId });
      return invoke('chat:history', { workspaceId });
    };
    const samples = [];
    const first = await refresh();
    const delivery = first.turns[1];
    const fork = { workspaceId, turnId: delivery.id };
    const clear = { workspaceId, contextId: delivery.contextId };
    const perform = async (kind, route, req) => {
      const before = await snapshot(db);
      const sample = { ...before, provider, action: { kind, ...req } };
      const result = await invoke(route, req);
      const history = await refresh();
      const after = await snapshot(db);
      const affected = [];
      check(before.turns.length === after.turns.length);
      for (const [i, t] of before.turns.entries()) {
        const next = after.turns[i];
        if (t.revertedAt === null && next.revertedAt !== null)
          affected.push(t.id);
        else check(t.revertedAt === next.revertedAt);
        check(isDeepStrictEqual({ ...t, revertedAt: next.revertedAt }, next));
      }
      let seed = null;
      if (kind === 'fork') {
        const row = await db
          .selectFrom('chat_contexts')
          .selectAll()
          .where('id', '=', result.id)
          .executeTakeFirstOrThrow();
        check(
          row.fork_session === 1 &&
            after.tabs.length === before.tabs.length + 1,
        );
        seed = {
          turnId: req.turnId,
          initialHarness: row.initial_harness,
          initialModel: row.initial_model,
          initialSessionId: row.initial_session_id,
          position: row.position,
        };
      } else check(isDeepStrictEqual(before.tabs, after.tabs));
      observations.set(sample, {
        fork: seed,
        affected,
        visible: history.turns.map((t) => t.id),
      });
      samples.push(sample);
    };
    await perform('fork', 'chat:contexts:fork', fork);
    await perform('context', 'chat:clearContext', clear);
    if (provider === 'claude_code') {
      await invoke('chat:contexts:close', {
        contextId: first.turns[0].contextId,
      });
      await refresh();
    }
    await perform('workspace', 'chat:clear', { workspaceId });
    return samples;
  } finally {
    await db.destroy();
  }
}
export async function sessionSamples() {
  return [...(await run('codex')), ...(await run('claude_code'))];
}
