// Verify decisions against the actual returned claim, adapter input, committed
// rows and started frame. These observations live only in disposable scratch.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { seedChatProfile } from '../../../src/main/tauri/devShellChatSeed';
import { DevShellChat } from '../../../src/main/tauri/devShellChat';
import { openDbAtPath } from '../../../src/main/db/openAtPath';
import { ChatContextsRepo } from '../../../src/main/db/repos/chatContexts';

const expected = new WeakMap();
function check(ok) {
  if (!ok) throw new Error('Offline fork observation mismatch');
}
export function verifySessionProjection(sample, encoded) {
  const [, selection, session] = JSON.parse(encoded);
  check(isDeepStrictEqual([selection, session], expected.get(sample)));
}
const workspaceId = 'dev-workspace';
const resume =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const tuple = ({
  forkSession,
  sessionId,
  harness,
  model,
  recovered,
  prompt,
}) => [forkSession, sessionId, harness, model, recovered, prompt];

async function exercise(scenario) {
  const [profile, repo, active, empty] = [
    'profile',
    'repo',
    'active',
    'empty',
  ].map((name) => {
    const dir = scenario + '-' + name;
    mkdirSync(dir, { mode: 0o700 });
    return realpathSync(dir);
  });
  await seedChatProfile(profile, repo, active, empty, 'codex');
  const db = openDbAtPath(join(profile, 'app.db'));
  try {
    const seen = [];
    const chat = await DevShellChat.open(
      db,
      { withFixtureWorkspace: (_id, read) => read(active, async () => {}) },
      () => {},
      {
        stream: true,
        forkStream: true,
        observeFork: (input) => seen.push(input),
        forkFault: scenario === 'missing' ? 'missing' : undefined,
      },
    );
    const request = (route, arg = { workspaceId }) =>
      chat.invoke(route, arg, 'main');
    const read = async () => {
      const tabs = await request('chat:contexts:list');
      const { turns } = await request('chat:history');
      return { tabs, turns };
    };
    const before = await read();
    const child = await request('chat:contexts:fork', {
      workspaceId,
      turnId: before.turns[1].id,
    });
    const contextId = child.id;
    const { tabs, turns } = await read();
    check(
      isDeepStrictEqual(tabs[2], child) &&
        isDeepStrictEqual(before.turns, turns),
    );
    const samples = [];
    const record = (sample, result) => {
      samples.push(sample);
      expected.set(sample, result);
    };
    const first = {
      provider: 'codex',
      tab: child,
      turns,
      intent: 'first',
      expectedLatestTurnId: null,
      sessionId: null,
      prompt: 'Sample child request',
      reported: null,
      claim: child,
    };
    if (scenario === 'race') {
      const contexts = new ChatContextsRepo(db);
      const claims = await Promise.all([
        contexts.claimForkSeed(contextId, workspaceId),
        contexts.claimForkSeed(contextId, workspaceId),
      ]);
      check(isDeepStrictEqual(claims.filter(Boolean), [child]));
      for (const claim of claims) {
        record({ ...first, claim }, [
          claim
            ? [
                true,
                'fixture-only-codex',
                'codex',
                'fixture-model',
                false,
                first.prompt,
              ]
            : null,
          null,
        ]);
      }
      // Between commits A and B no child turn exists. Recovery cannot borrow
      // a session from either the parent or an earlier in-memory claim.
      const consumed = await contexts.get(contextId);
      check(
        !consumed.forkSession &&
          consumed.initialSessionId === null &&
          consumed.initialHarness === null &&
          consumed.initialModel === null,
      );
      record({ ...first, tab: consumed, claim: null }, [null, null]);
      record({ ...first, tab: consumed, claim: null, intent: 'send' }, [
        [false, null, null, null, false, first.prompt],
        null,
      ]);
      return samples;
    }
    for (let i = 0; i < 2; i++) {
      const snapshot = await read();
      const latest = snapshot.turns.findLast((t) => t.contextId === contextId);
      const intent = i ? 'resume' : 'first';
      const prompt = i ? resume : first.prompt;
      const sessionId = latest?.sessionId ?? null;
      const expectedLatestTurnId = latest?.id ?? null;
      const streamId = '00000000-0000-4000-8000-00000000000' + i;
      let started;
      await chat.stream.start(
        'main',
        streamId,
        { workspaceId, contextId, sessionId, prompt, attachments: [] },
        new AbortController().signal,
        (chunk) => {
          if (chunk.kind === 'started') started = chunk;
          else if (chunk.event.kind === 'text')
            chat.stream.interrupt(
              'main',
              { workspaceId, contextId, streamId },
              false,
            );
        },
        undefined,
        { intent, expectedLatestTurnId },
      );
      const after = await read();
      const saved = after.turns.at(-1);
      const reported =
        scenario === 'missing' && !i ? null : 'fixture-child-' + contextId;
      check(
        saved.contextId === contextId &&
          saved.id === started.turnId &&
          saved.status === 'interrupted' &&
          saved.sessionId === reported &&
          started.sessionId === (reported ?? '') &&
          saved.model === 'fixture-model' &&
          saved.harness === 'codex' &&
          saved.events.length === 2 &&
          saved.events[0].event.text === prompt &&
          !after.tabs[2].forkSession &&
          after.tabs[2].initialSessionId === null &&
          isDeepStrictEqual(after.turns.slice(0, 3), before.turns),
      );
      const adapter = seen[i];
      check(
        seen.length === i + 1 &&
          adapter.forkSession === (i === 0) &&
          adapter.recovered === (i === 1 && scenario === 'missing'),
      );
      if (adapter.recovered)
        check(
          adapter.prompt.includes(first.prompt) &&
            !adapter.prompt.includes('Check delivery.'),
        );
      record(
        {
          ...first,
          tab: snapshot.tabs[2],
          turns: snapshot.turns,
          claim: i ? null : child,
          intent,
          expectedLatestTurnId,
          prompt,
          sessionId,
          reported,
        },
        [tuple(adapter), reported],
      );
    }
    return samples;
  } finally {
    await db.destroy();
  }
}

export async function sessionSamples() {
  return [
    ...(await exercise('normal')),
    ...(await exercise('missing')),
    ...(await exercise('race')),
  ];
}
