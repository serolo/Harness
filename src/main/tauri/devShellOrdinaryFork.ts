// Decisions over the validated retained ledger, including closed and cleared
// turns. A marker identifies an inert example. It never authorizes execution.
import { createHash } from 'node:crypto';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import type { StreamWorkspace } from './devShellChatStreamStore';
import { MAX_CONTEXTS, UUID } from './devShellChatEditPolicy';
import { validOrdinaryTab } from './devShellOrdinaryTabs';

export const EXAMPLE_PROMPT = 'Show an offline fork example.';
export const EXAMPLE_LABEL = 'Offline fork example';
export const EXAMPLE_MODEL = 'offline-example-v1';
const DEVELOPMENT = 'dev-workspace';

export function exampleMarker(id: string) {
  return (
    'offline48-' +
    createHash('sha256')
      .update('harness/offline48/' + id)
      .digest('hex')
  );
}

export function ordinaryExampleWitness(ws: StreamWorkspace) {
  const turn = ws.turns.find((t) => t.sessionId !== null);
  if (!turn || !ws.cleared) return null;
  if (turn.contextId === undefined) throw new Error('Missing example owner.');
  // The owner edge and clear stamp can only disappear or become set,
  // respectively. Keep them separate from immutable transcript identity.
  const events = turn.events.map(({ id, turnId, ts, kind, event }) => [
    id,
    turnId,
    ts,
    kind,
    event.kind === 'text'
      ? event.delta
      : event.kind === 'user_message'
        ? event.text
        : null,
  ]);
  const bytes = JSON.stringify([
    turn.id,
    turn.workspaceId,
    turn.idx,
    turn.startedAt,
    turn.endedAt,
    turn.sessionId,
    turn.harness,
    turn.model,
    turn.mode,
    turn.status,
    events,
  ]);
  return {
    digest: createHash('sha256').update(bytes).digest('hex'),
    owner:
      turn.contextId === null
        ? null
        : createHash('sha256').update(turn.contextId).digest('hex'),
    cleared: ws.cleared.has(turn.id),
    detached: turn.contextId === null,
  };
}

// The store separately checks exact event bodies, IDs, timestamps, and
// canonical bytes. This is the only exception to null session metadata.
export function validExampleTurn(turn: TurnRecord) {
  const prompt = turn.events[0]?.event;
  return (
    turn.workspaceId === DEVELOPMENT &&
    UUID.test(turn.id) &&
    turn.status === 'completed' &&
    turn.mode === 'default' &&
    turn.sessionId === exampleMarker(turn.id) &&
    turn.harness === 'codex' &&
    turn.model === EXAMPLE_MODEL &&
    prompt?.kind === 'user_message' &&
    prompt.text === EXAMPLE_PROMPT &&
    turn.events.length === 5 &&
    turn.events.every((row) => row.ts === turn.startedAt) &&
    turn.endedAt === turn.startedAt
  );
}

function inheritedSeed(source: TurnRecord) {
  return {
    initialSessionId: source.sessionId,
    initialHarness: source.harness ?? null,
    initialModel: source.model ?? null,
    forkSession: true,
  } as const;
}

export function validOrdinaryForks(ws: StreamWorkspace) {
  const sources = ws.turns.filter((t) => t.sessionId !== null);
  const source = sources[0];
  if (!ws.cleared || sources.length > 1) return false;
  if (source) {
    if (!validExampleTurn(source)) return false;
    if (source.contextId !== null) {
      const parent = ws.tabs.find((t) => t.id === source.contextId);
      if (!parent || parent.forkSession) return false;
      // It was created in a fresh tab and became writable only after clear.
      if (
        ws.turns.some(
          (t) =>
            t.contextId === source.contextId &&
            t.id !== source.id &&
            (t.idx < source.idx || !ws.cleared?.has(source.id)),
        )
      )
        return false;
    }
  }
  return ws.tabs.every((tab, i) => {
    const previous = ws.tabs[i - 1]?.position ?? -1;
    if (!tab.forkSession) return validOrdinaryTab(tab, previous);
    if (!source || ws.turns.some((t) => t.contextId === tab.id)) return false;
    const seed = inheritedSeed(source);
    return (
      tab.initialSessionId === seed.initialSessionId &&
      tab.initialHarness === seed.initialHarness &&
      tab.initialModel === seed.initialModel &&
      validOrdinaryTab(
        {
          ...tab,
          initialSessionId: null,
          initialHarness: null,
          initialModel: null,
          forkSession: false,
        },
        previous,
      )
    );
  });
}

function room(ws: StreamWorkspace, slots: number) {
  const last = ws.tabs.at(-1);
  return (
    !!last &&
    ws.status === 'idle' &&
    ws.tabs.length + slots <= MAX_CONTEXTS &&
    Number.isSafeInteger(last.position + slots) &&
    !ws.turns.some((t) => t.status === 'streaming')
  );
}

export function ordinaryExampleEligible(
  ws: StreamWorkspace,
  capacity: boolean,
) {
  return (
    capacity &&
    room(ws, 2) &&
    !!ws.cleared &&
    ws.turns.every((t) => t.sessionId === null)
  );
}

export function ordinaryForkSeed(ws: StreamWorkspace, turnId: string) {
  const source = ws.turns.find((t) => t.id === turnId);
  if (
    !source ||
    !ws.cleared ||
    !room(ws, 1) ||
    !source.contextId ||
    ws.cleared.has(turnId) ||
    !validExampleTurn(source) ||
    !ws.tabs.some((t) => t.id === source.contextId && !t.forkSession) ||
    ws.turns.some((t) => t.contextId === source.contextId && t.idx > source.idx)
  )
    return null;
  return inheritedSeed(source);
}

export function ordinaryForkAppend(
  ws: StreamWorkspace,
  child: ChatContextRecord,
  seed: ReturnType<typeof ordinaryForkSeed>,
) {
  const last = ws.tabs.at(-1);
  return (
    !!last &&
    UUID.test(child.id) &&
    !ws.tabs.some((t) => t.id === child.id) &&
    child.position === last.position + 1 &&
    child.workspaceId === DEVELOPMENT &&
    child.label === (seed ? 'Forked chat' : EXAMPLE_LABEL) &&
    child.forkSession === !!seed &&
    child.initialSessionId === (seed?.initialSessionId ?? null) &&
    child.initialHarness === (seed?.initialHarness ?? null) &&
    child.initialModel === (seed?.initialModel ?? null)
  );
}

export function ordinaryCanStart(ws: StreamWorkspace, id: string) {
  return (
    !!ws.cleared &&
    ws.tabs.some((t) => t.id === id && !t.forkSession) &&
    !ws.turns.some(
      (t) =>
        t.contextId === id && t.sessionId !== null && !ws.cleared?.has(t.id),
    )
  );
}
