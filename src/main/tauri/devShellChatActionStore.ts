import { isDeepStrictEqual } from 'node:util';
import { sql } from 'kysely';
import type { AppDatabase } from '../db/openAtPath';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { EventsRepo } from '../db/repos/events';
import { TurnsRepo } from '../db/repos/turns';
import { TurnRecorder } from '../harness/turns';
import { chatSamples } from './devShellChatFixture';
import {
  decideChatAction,
  fixtureSeed,
  type ChatAction,
  type FixtureProvider,
} from './devShellChatActions';

const PRIMARY = 'dev-workspace';
const EVENT_COUNT = chatSamples.reduce(
  (count, sample) => count + 1 + sample.fragments.length,
  0,
);

function requireValid(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid disposable conversation state.');
}

// Only these three synthetic turns and their exact events may ever exist,
// including after close or clear. Bound storage before selecting text. The
// ordinary tab and label checks run in the same transaction for each workspace.
export async function actionSnapshot(
  db: AppDatabase,
  provider: FixtureProvider,
  uuid: RegExp,
  recovering = false,
) {
  const seed = fixtureSeed(provider);
  const { rows } = await sql`
    SELECT 1 WHERE (SELECT count(*) FROM turns) <> ${chatSamples.length} OR (SELECT count(*) FROM events) <> ${EVENT_COUNT}
      OR EXISTS (SELECT 1 FROM scheduled_tasks)
      OR EXISTS (SELECT 1 FROM events e LEFT JOIN turns t ON e.turn_id=t.id WHERE t.id IS NULL)
      OR EXISTS (SELECT 1 FROM events WHERE length(CAST(payload_json AS BLOB))>4096 OR typeof(ts)<>'integer')
    UNION ALL
    SELECT 1 FROM chat_contexts WHERE workspace_id NOT IN ('dev-workspace','dev-empty')
      OR NOT ((fork_session=0 AND initial_session_id IS NULL AND initial_harness IS NULL AND initial_model IS NULL)
        OR (workspace_id='dev-workspace' AND fork_session=1 AND initial_session_id IS ${seed.sessionId}
          AND initial_harness IS ${seed.harness} AND initial_model IS ${seed.model}))
    UNION ALL
    SELECT 1 FROM turns WHERE workspace_id<>'dev-workspace'
      OR (idx=1 AND (session_id IS NOT ${seed.sessionId} OR harness IS NOT ${seed.harness} OR model IS NOT ${seed.model}))
      OR (idx<>1 AND (session_id IS NOT NULL OR harness IS NOT NULL OR model IS NOT NULL))
      OR cache_write_input_tokens IS NOT NULL
      OR typeof(idx)<>'integer' OR typeof(started_at)<>'integer'
      OR typeof(ended_at) NOT IN ('integer','null') OR typeof(reverted_at) NOT IN ('integer','null')
    LIMIT 1
  `.execute(db);
  requireValid(rows.length === 0);
  const tabs = await db
    .selectFrom('chat_contexts')
    .selectAll()
    .orderBy('id')
    .execute();
  const turns = await db
    .selectFrom('turns')
    .selectAll()
    .orderBy('idx')
    .execute();
  const events = await db
    .selectFrom('events')
    .selectAll()
    .orderBy('ts')
    .orderBy('id')
    .execute();
  const ids = new Set(tabs.map((tab) => tab.id));
  const observed: string[] = [];
  const text: string[] = [];
  for (const [idx, turn] of turns.entries()) {
    const start = 1000 + idx * 100;
    const pending = recovering && idx === 2 && turn.status === 'streaming';
    requireValid(
      uuid.test(turn.id) &&
        !ids.has(turn.id) &&
        turn.idx === idx &&
        turn.started_at === start &&
        (pending
          ? turn.ended_at === null &&
            turn.reverted_at === null &&
            turn.context_id !== null
          : turn.status === (idx === 2 ? 'interrupted' : 'completed') &&
            turn.ended_at === start + 1) &&
        (turn.reverted_at === null ||
          (Number.isSafeInteger(turn.reverted_at) && turn.reverted_at > 0)),
    );
    ids.add(turn.id);
    if (turn.context_id !== null) {
      const parent = tabs.find((t) => t.id === turn.context_id);
      requireValid(
        parent &&
          parent.workspace_id === PRIMARY &&
          parent.position === idx % 2 &&
          !parent.fork_session,
      );
    }
    const sample = chatSamples[idx];
    const expected = [
      { kind: 'user_message', text: sample.prompt },
      ...sample.fragments.map((delta) => ({ kind: 'text', delta })),
    ];
    const owned = events.filter((e) => e.turn_id === turn.id);
    requireValid(owned.length === expected.length);
    for (const [i, event] of owned.entries()) {
      requireValid(
        uuid.test(event.id) &&
          !ids.has(event.id) &&
          event.ts === start + 1 &&
          event.kind === expected[i].kind &&
          event.payload_json === JSON.stringify(expected[i]),
      );
      ids.add(event.id);
      observed.push(event.id);
    }
    // Each fragment was compared byte for byte before coalescing.
    text.push(sample.fragments.join(''));
  }
  requireValid(
    turns[0].context_id === turns[2].context_id &&
      turns[0].reverted_at === turns[2].reverted_at,
  );
  return { tabs, turns, observed, text };
}

export type ActionSnapshot = Awaited<ReturnType<typeof actionSnapshot>>;

// Validate the exact rows, including rows no longer visible in the renderer.
// A changed target, unexpected trigger or partial update rolls back the write.
export async function applyChatAction(
  db: AppDatabase,
  provider: FixtureProvider,
  action: ChatAction,
  snapshot: ActionSnapshot,
) {
  const { workspaceId } = action;
  const decision = decideChatAction({
    provider,
    action,
    tabs: snapshot.tabs.map((t) => ({
      id: t.id,
      workspaceId: t.workspace_id,
      position: t.position,
    })),
    turns: snapshot.turns.map((t, i) => ({
      id: t.id,
      workspaceId: t.workspace_id,
      idx: t.idx,
      contextId: t.context_id,
      status: t.status,
      revertedAt: t.reverted_at,
      sessionId: t.session_id,
      harness: t.harness,
      model: t.model,
      mode: t.mode,
      text: snapshot.text[i],
    })),
  });
  requireValid(decision);
  if (decision.fork) {
    const { initialSessionId, initialModel, initialHarness, position } =
      decision.fork;
    const child = await new ChatContextsRepo(db).create({
      workspaceId,
      label: 'Forked chat',
      forkSession: true,
      initialSessionId,
      initialHarness,
      initialModel,
    });
    requireValid(child.position === position);
    return child;
  }
  const turns = new TurnsRepo(db);
  const recorder = new TurnRecorder({ turns, events: new EventsRepo(db) });
  if (action.kind === 'context')
    await recorder.clearContext(workspaceId, action.contextId);
  else if (action.kind === 'workspace') await recorder.clear(workspaceId);
  else throw new Error('Invalid action.');
  const stamps = await db
    .selectFrom('turns')
    .select(['idx', 'reverted_at'])
    .orderBy('idx')
    .limit(snapshot.turns.length + 1)
    .execute();
  requireValid(stamps.length === snapshot.turns.length);
  for (const [i, t] of snapshot.turns.entries()) {
    requireValid(stamps[i].idx === t.idx);
    const stamp = stamps[i].reverted_at;
    requireValid(
      decision.affected.includes(t.id)
        ? stamp !== null
        : stamp === t.reverted_at,
    );
  }
  const visible = snapshot.turns
    .filter(
      (t, i) =>
        t.workspace_id === workspaceId &&
        t.context_id !== null &&
        stamps[i].reverted_at === null,
    )
    .map((t) => t.id);
  requireValid(isDeepStrictEqual(visible, decision.visible));
  return undefined;
}
