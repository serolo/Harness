import type { Transaction } from 'kysely';
import type { Database } from '../db/schema';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { TurnsRepo } from '../db/repos/turns';
import { UUID } from './devShellChatEditPolicy';
import {
  canAdmitOrdinary,
  requireStream,
  type StreamWorkspace,
} from './devShellChatStreamStore';
import {
  childPending,
  firstChildInput,
  spentChild,
  type ChildStart,
} from './devShellOrdinaryForkExecution';

// Copy own primitive values once before yielding control to the checkout queue.
export function parseChildStart(input: unknown, source?: string): ChildStart {
  const keys = [
    'contextId',
    'intent',
    'sourceTurnId',
    'expectedLatestTurnId',
    'feed',
    'generation',
    'revision',
  ];
  requireStream(
    input &&
      typeof input === 'object' &&
      Object.getPrototypeOf(input) === Object.prototype &&
      Reflect.ownKeys(input).length === keys.length,
  );
  const {
    contextId,
    intent,
    sourceTurnId,
    expectedLatestTurnId,
    feed,
    generation,
    revision,
  } = Object.fromEntries(
    keys.map((key) => {
      const entry = Object.getOwnPropertyDescriptor(input, key);
      requireStream(entry?.enumerable && 'value' in entry);
      return [key, entry.value as unknown];
    }),
  );
  const uuid = (value: unknown): value is string =>
    typeof value === 'string' && UUID.test(value);
  requireStream(
    uuid(contextId) &&
      (intent === 'first' || intent === 'send' || intent === 'resume') &&
      (uuid(sourceTurnId) || sourceTurnId === null) &&
      (uuid(expectedLatestTurnId) || expectedLatestTurnId === null) &&
      (intent === 'first') === (sourceTurnId !== null) &&
      (intent === 'first') === (expectedLatestTurnId === null) &&
      (intent === 'resume'
        ? source === expectedLatestTurnId
        : source === undefined) &&
      typeof feed === 'number' &&
      Number.isSafeInteger(feed) &&
      feed > 0 &&
      typeof revision === 'number' &&
      Number.isSafeInteger(revision) &&
      revision > 0 &&
      (generation === 1 || generation === 2),
  );
  return {
    contextId,
    intent,
    sourceTurnId,
    expectedLatestTurnId,
    feed,
    generation,
    revision,
  };
}

export async function claimOrdinaryChild(
  tx: Transaction<Database>,
  ws: StreamWorkspace,
  start: ChildStart,
  prompt: string,
) {
  const child = childPending(ws, start);
  requireStream(child && canAdmitOrdinary(ws, prompt));
  const claim = await new ChatContextsRepo(tx).claimForkSeed(
    child.id,
    child.workspaceId,
  );
  const selected = firstChildInput(ws, start, claim, prompt);
  requireStream(selected);
  Object.assign(child, spentChild(child));
  return selected;
}

export async function saveOrdinaryChildHandle(
  tx: Transaction<Database>,
  ws: StreamWorkspace,
  contextId: string,
  turnId: string,
  handle: string,
) {
  const row = ws.turns.at(-1);
  requireStream(
    row?.id === turnId &&
      row.contextId === contextId &&
      row.sessionId === null &&
      row.status === 'streaming',
  );
  await new TurnsRepo(tx).setSessionId(turnId, handle);
  row.sessionId = handle;
}
