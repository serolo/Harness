// Only the private broker sends these preconditions. A handle never replaces
// the supervised owner's read, checkout guard, or committed SQLite comparison.
import { UUID } from './devShellChatEditPolicy';
import { requireStream } from './devShellChatStreamStore';

const keys = [
  'contextId',
  'intent',
  'generation',
  'feed',
  'revision',
  'expectedLatestTurnId',
];

export function parseOrdinaryStart(input: unknown, source?: string) {
  requireStream(
    input !== null &&
      typeof input === 'object' &&
      Object.getPrototypeOf(input) === Object.prototype &&
      Reflect.ownKeys(input).length === keys.length,
  );
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    requireStream(descriptor?.enumerable && 'value' in descriptor);
    fields[key] = descriptor.value;
  }
  const {
    contextId,
    intent,
    generation,
    feed,
    revision,
    expectedLatestTurnId,
  } = fields;
  requireStream(
    typeof contextId === 'string' &&
      UUID.test(contextId) &&
      (generation === 1 || generation === 2) &&
      typeof feed === 'number' &&
      Number.isSafeInteger(feed) &&
      feed > 0 &&
      typeof revision === 'number' &&
      Number.isSafeInteger(revision) &&
      revision > 0 &&
      (expectedLatestTurnId === null ||
        (typeof expectedLatestTurnId === 'string' &&
          UUID.test(expectedLatestTurnId))) &&
      (source === undefined
        ? intent === 'send'
        : intent === 'resume' && source === expectedLatestTurnId),
  );
  return {
    contextId,
    intent,
    generation,
    feed,
    revision,
    expectedLatestTurnId,
  };
}

interface Owner {
  contextId: string;
  ordinaryOwner?: string;
  settling?: boolean;
}

// A reserved slot is already occupied. A lone job that sealed its final
// transaction must finish before a new busy interval can begin.
export function ordinarySlot(
  owners: readonly Owner[],
  target: string,
  owner: string | undefined,
) {
  return (
    owners.length === 0 ||
    (owners.length === 1 &&
      owner !== undefined &&
      owners[0].ordinaryOwner === owner &&
      owners[0].contextId !== target &&
      !owners[0].settling)
  );
}

export function ordinaryTerminalStatus(turns: readonly { status: string }[]) {
  return turns.some((turn) => turn.status === 'streaming')
    ? 'working'
    : 'needs_attention';
}
