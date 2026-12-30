import type { ChatHistory } from '@shared/ipc';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { getRendererTransport } from './transport';
import type { OrdinaryChatTransport } from './ordinaryChatResume';

export type OrdinaryAppend = () => Promise<ChatContextRecord>;

interface ForkTransport extends OrdinaryChatTransport {
  ordinaryExampleFor?(history: ChatHistory): OrdinaryAppend | undefined;
  ordinaryForkFor?(
    history: ChatHistory,
    contextId: string,
    turnId: string,
  ): OrdinaryAppend | undefined;
}

export function ordinaryExampleFor(history: ChatHistory) {
  const transport: ForkTransport = getRendererTransport();
  if (transport.disposableWorkspaceReview && !transport.disposableFixtureChat)
    return transport.ordinaryExampleFor?.(history);
  return undefined;
}

export function ordinaryForkFor(
  history: ChatHistory,
  contextId: string,
  turnId: string,
) {
  const transport: ForkTransport = getRendererTransport();
  if (transport.disposableWorkspaceReview && !transport.disposableFixtureChat)
    return transport.ordinaryForkFor?.(history, contextId, turnId);
  return undefined;
}

export const DEVELOPMENT_REPLY = [
  'Development ',
  'offline ',
  'reply ',
  'ready.',
];
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
function inertTuple(session: string | null, harness: unknown, model: unknown) {
  return (
    typeof session === 'string' &&
    /^offline48-[0-9a-f]{64}$/u.test(session) &&
    harness === 'codex' &&
    model === 'offline-example-v1'
  );
}

// Check the literal response before projection merges its text events.
// Only the native ledger can prove provenance or authorize a write.
function exampleTurn(turn: TurnRecord) {
  const question = turn.events[0]?.event;
  return (
    turn.workspaceId === 'dev-workspace' &&
    uuid.test(turn.id) &&
    !!turn.contextId &&
    uuid.test(turn.contextId) &&
    Number.isSafeInteger(turn.startedAt) &&
    turn.endedAt !== null &&
    Number.isSafeInteger(turn.endedAt) &&
    turn.endedAt >= turn.startedAt &&
    turn.inputTokens === null &&
    turn.outputTokens === null &&
    turn.cachedInputTokens == null &&
    turn.pricingKey == null &&
    turn.costMicros == null &&
    turn.mode === 'default' &&
    turn.status === 'completed' &&
    inertTuple(turn.sessionId, turn.harness, turn.model) &&
    question?.kind === 'user_message' &&
    question.text === 'Show an offline fork example.' &&
    turn.events.length === DEVELOPMENT_REPLY.length + 1 &&
    new Set(turn.events.map((e) => e.id)).size === turn.events.length &&
    turn.events.every(
      ({ id, turnId, kind, event, ts }, i) =>
        uuid.test(id) &&
        Number.isSafeInteger(ts) &&
        ts >= turn.startedAt &&
        turn.endedAt !== null &&
        ts <= turn.endedAt &&
        (i === 0 || ts >= turn.events[i - 1].ts) &&
        turnId === turn.id &&
        kind === event.kind &&
        (i === 0 ||
          (event.kind === 'text' && event.delta === DEVELOPMENT_REPLY[i - 1])),
    )
  );
}

// A removed or cleared example may leave several empty pending siblings.
// Their identical inert tuple never grants authority over hidden history.
export function validOrdinarySeeds(
  tabs: ChatContextRecord[],
  turns: TurnRecord[],
): boolean {
  const sources = turns.filter((t) => t.sessionId !== null);
  const source = sources[0];
  if (
    sources.length > 1 ||
    (source &&
      (!exampleTurn(source) ||
        !tabs.some((tab) => tab.id === source.contextId) ||
        turns.some((t) => t !== source && t.contextId === source.contextId)))
  )
    return false;
  let seed = source?.sessionId;
  for (const tab of tabs) {
    if (tab.forkSession === true) {
      if (
        !uuid.test(tab.id) ||
        !inertTuple(
          tab.initialSessionId,
          tab.initialHarness,
          tab.initialModel,
        ) ||
        (seed && seed !== tab.initialSessionId) ||
        turns.some((t) => t.contextId === tab.id)
      )
        return false;
      seed = tab.initialSessionId;
    } else if (
      (tab.forkSession !== undefined && tab.forkSession !== false) ||
      tab.initialSessionId !== null ||
      tab.initialHarness != null ||
      tab.initialModel != null
    )
      return false;
  }
  return true;
}

export function validOrdinaryAppend(
  created: ChatContextRecord,
  previous: ChatContextRecord[],
  source?: TurnRecord,
) {
  return (
    !!created &&
    uuid.test(created.id) &&
    Number.isSafeInteger(created.position) &&
    created.workspaceId === 'dev-workspace' &&
    Number.isSafeInteger(created.createdAt) &&
    created.createdAt > 0 &&
    !previous.some((tab) => tab.id === created.id) &&
    created.position === (previous.at(-1)?.position ?? -1) + 1 &&
    (source
      ? created.label === 'Forked chat' &&
        created.forkSession === true &&
        created.initialSessionId === source.sessionId &&
        created.initialHarness === source.harness &&
        created.initialModel === source.model
      : created.label === 'Offline fork example' &&
        !created.forkSession &&
        created.initialSessionId === null &&
        created.initialHarness == null &&
        created.initialModel == null)
  );
}
