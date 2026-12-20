// Cross-check observed callbacks against committed rows from a fresh migrated
// database. The real checkout guard and launcher are covered by packaged smoke.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { seedChatProfile } from '../../../src/main/tauri/devShellChatSeed';
import { DevShellChat } from '../../../src/main/tauri/devShellChat';
import { openDbAtPath } from '../../../src/main/db/openAtPath';

const expected = new WeakMap();
function check(ok) {
  if (!ok) throw new Error('Offline stream observation mismatch');
}
export function verifySessionProjection(sample, encoded) {
  check(isDeepStrictEqual(JSON.parse(encoded).at(-1), expected.get(sample)));
}
export async function sessionSamples() {
  const [profile, repo, active, empty] = [
    'profile',
    'repo',
    'active',
    'empty',
  ].map((name) => {
    mkdirSync(name, { mode: 0o700 });
    return realpathSync(name);
  });
  await seedChatProfile(profile, repo, active, empty);
  const db = openDbAtPath(join(profile, 'app.db'));
  try {
    const workspaceId = 'dev-workspace';
    const chat = await DevShellChat.open(
      db,
      { withFixtureWorkspace: (_id, read) => read(active, async () => {}) },
      () => {},
      { stream: true },
    );
    const tabs = await chat.invoke(
      'chat:contexts:list',
      { workspaceId },
      'main',
    );
    await chat.invoke('chat:history', { workspaceId }, 'main');
    const samples = [];
    for (const [i, control] of ['stop', 'force', null].entries()) {
      const contextId = tabs[i % 2].id;
      const streamId = '00000000-0000-4000-8000-00000000000' + i;
      const owner = 'sample-' + i;
      const identity = 'turn-' + i;
      const prompt = 'Fixture ' + i;
      const trace = [];
      const tick = (op, data = '') => trace.push([owner, owner, op, data]);
      tick('reserve');
      let id;
      await chat.stream.start(
        'main',
        streamId,
        { workspaceId, contextId, prompt, attachments: [], sessionId: null },
        new AbortController().signal,
        (chunk) => {
          if (chunk.kind === 'started') {
            id = chunk.turnId;
            tick('begin');
            tick('started', identity);
          } else {
            const e = chunk.event;
            tick(e.kind, e.delta);
            if (e.kind === 'text' && control) {
              tick(control);
              chat.stream.interrupt(
                'main',
                { workspaceId, contextId, streamId },
                control === 'force',
              );
            }
          }
        },
      );
      tick('finish');
      const turn = await db
        .selectFrom('turns')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      const events = (
        await db
          .selectFrom('events')
          .selectAll()
          .where('turn_id', '=', id)
          .orderBy('ts')
          .orderBy('id')
          .execute()
      ).map((e) => JSON.parse(e.payload_json));
      check(
        turn.context_id === contextId &&
          turn.status === (control ? 'interrupted' : 'completed') &&
          events.length === (control ? 2 : 5) &&
          events[0].kind === 'user_message' &&
          events[0].text === prompt,
      );
      const deltas = events.slice(1);
      check(deltas.every((e) => e.kind === 'text'));
      expected.set(trace, [
        owner,
        turn.status,
        identity,
        deltas.map((e) => e.delta).join(''),
        deltas.length,
        'turn_end',
        false,
        0,
        1,
      ]);
      samples.push(trace);
    }
    return samples;
  } finally {
    await db.destroy();
  }
}
