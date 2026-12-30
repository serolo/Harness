import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type { AppDatabase } from '../db/openAtPath';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import {
  decideChatAction,
  fixtureSeed,
  type FixtureProvider,
} from './devShellChatActions';
import {
  childSession,
  clearedSeed,
  pendingSeed,
} from './devShellChatForkStream';
import type { StreamWorkspace } from './devShellChatStreamStore';

export const FORK_ERROR = 'Offline reply failed.';

export function validForkTurn(
  tab: ChatContextRecord,
  turn: TurnRecord,
  previous: TurnRecord | undefined,
  provider: FixtureProvider,
) {
  if (tab.workspaceId !== 'dev-workspace') return false;
  if (tab.position === 0)
    return (
      (turn.idx === 0 || turn.idx === 2) &&
      turn.sessionId === null &&
      turn.harness === null &&
      turn.model === null
    );
  const seed = fixtureSeed(provider);
  const inherited = turn.harness === seed.harness && turn.model === seed.model;
  if (tab.position === 1) return inherited && turn.sessionId === seed.sessionId;
  // After a crash between claim and admission, a new ordinary child has
  // no provider metadata. Never fill it from the parent or a previous ID.
  return (
    clearedSeed(tab) &&
    (!previous ||
      (turn.harness === previous.harness && turn.model === previous.model)) &&
    (inherited
      ? turn.sessionId === null || turn.sessionId === childSession(tab.id)
      : turn.sessionId === null && turn.harness === null && turn.model === null)
  );
}

export async function createFork(
  db: AppDatabase,
  ws: StreamWorkspace,
  turnId: string,
  provider: FixtureProvider,
) {
  const workspaceId = 'dev-workspace';
  const { tabs, turns } = ws;
  const source = turns[1];
  if (
    tabs.length !== 2 ||
    source.id !== turnId ||
    source.contextId !== tabs[1].id
  )
    return null;
  const decision = decideChatAction({
    provider,
    tabs,
    action: { kind: 'fork', workspaceId, turnId },
    turns: turns.map((turn) => ({
      ...turn,
      contextId: turn.contextId ?? null,
      harness: turn.harness ?? null,
      model: turn.model ?? null,
      revertedAt: null,
      text: turn.events
        .map(({ event }) => (event.kind === 'text' ? event.delta : ''))
        .join(''),
    })),
  });
  if (!decision?.fork) return null;
  const { initialSessionId, initialHarness, initialModel, position } =
    decision.fork;
  const child = await new ChatContextsRepo(db).create({
    workspaceId,
    label: 'Forked chat',
    forkSession: true,
    initialSessionId,
    initialHarness,
    initialModel,
  });
  if (!pendingSeed(child, provider) || child.position !== position) return null;
  ws.tabs.push(child);
  return child;
}

// Reserve space for committed jobs and all pre-admission jobs, including a
// concurrent sibling in the interval between claim and insertion. The fixed
// budget covers each turn, prompt envelope, four deltas and timeout event.
export function canAdmit(ws: StreamWorkspace, prompts: readonly string[]) {
  let events = 0;
  let reserved = 0;
  for (const turn of ws.turns) {
    events += turn.events.length;
    if (turn.status === 'streaming') reserved += 6 - turn.events.length;
  }
  const bytes = prompts.reduce(
    (total, prompt) => total + Buffer.byteLength(JSON.stringify(prompt)) + 2560,
    0,
  );
  return (
    ws.turns.length + prompts.length <= 32 &&
    events + reserved + prompts.length * 6 <= 128 &&
    Buffer.byteLength(JSON.stringify({ turns: ws.turns })) +
      reserved * 320 +
      bytes +
      128 <=
      65536
  );
}
