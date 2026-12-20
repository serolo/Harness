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
  if (!ok) throw new Error('Offline Resume observation mismatch');
}
export function verifySessionProjection(sample, encoded) {
  check(isDeepStrictEqual(JSON.parse(encoded)[1], expected.get(sample)));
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
  await seedChatProfile(profile, repo, active, empty, undefined, true);
  const db = openDbAtPath(join(profile, 'app.db'));
  try {
    const workspaceId = 'dev-workspace';
    const seen = [];
    const chat = await DevShellChat.open(
      db,
      { withFixtureWorkspace: (_id, read) => read(active, async () => {}) },
      () => {},
      {
        stream: true,
        resume: true,
        observeResume: (input) => seen.push(input),
      },
    );
    const samples = [];
    const prompt =
      'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
    for (const [i, tab] of [0, 1, 0, 1].entries()) {
      const tabs = await chat.invoke(
        'chat:contexts:list',
        { workspaceId },
        'main',
      );
      const { turns } = await chat.invoke(
        'chat:history',
        { workspaceId },
        'main',
      );
      const contextId = tabs[tab].id;
      const latest = turns.findLast((t) => t.contextId === contextId);
      const session = tab === 1 ? 'fixture-only-codex' : null;
      check(latest.status === 'interrupted' && latest.sessionId === session);
      const sample = {
        turns,
        source: latest.id,
        contextId,
        session,
        pendingFork: false,
      };
      const streamId = '00000000-0000-4000-8000-00000000000' + i;
      let id;
      await chat.stream.start(
        'main',
        streamId,
        { workspaceId, contextId, attachments: [], prompt, sessionId: session },
        new AbortController().signal,
        (chunk) => {
          if (chunk.kind === 'started') id = chunk.turnId;
          else if (chunk.event.kind === 'text')
            chat.stream.interrupt(
              'main',
              { workspaceId, contextId, streamId },
              i >= 2,
            );
        },
        latest.id,
      );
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
        turn.id !== latest.id &&
          turn.context_id === contextId &&
          turn.status === 'interrupted' &&
          turn.session_id === session &&
          turn.mode === (tab ? 'plan' : 'default') &&
          turn.harness === (tab ? 'codex' : null) &&
          turn.model === (tab ? 'fixture-model' : null) &&
          events.length === 2 &&
          events[0].kind === 'user_message' &&
          events[0].text === prompt &&
          events[1].kind === 'text' &&
          events[1].delta === tabs[tab].label + ' ',
      );
      check(
        seen.length === i + 1 &&
          seen[i].recovered === !tab &&
          seen[i].sessionId === session,
      );
      if (tab) check(seen[i].prompt === prompt);
      else
        check(
          seen[i].prompt.includes('Inspect the retry.') &&
            !seen[i].prompt.includes('Check delivery.') &&
            seen[i].prompt.includes('Research ') === (i === 2),
        );
      expected.set(sample, [
        latest.id,
        turn.session_id,
        turn.mode,
        turn.harness,
        turn.model,
        seen[i].recovered,
        seen[i].prompt,
        prompt,
      ]);
      samples.push(sample);
    }
    return samples;
  } finally {
    await db.destroy();
  }
}
