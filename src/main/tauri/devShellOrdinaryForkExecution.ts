// Only the supervised owner supplies snapshots. Keep decisions independent
// of display labels, tab order and the standalone Delivery fixture.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import {
  RESUME_PROMPT,
  prepareSessionRecoveryPrompt,
} from '../../shared/sessionRecovery';
import { UUID } from './devShellChatEditPolicy';
import { projectResumeHistory } from './devShellChatResume';
import type { ForkInput } from './devShellChatForkStream';
import type { StreamWorkspace } from './devShellChatStreamStore';
import { ordinaryTabTurns } from './devShellOrdinaryTabs';
import { unrevertedTurns } from './devShellOrdinaryClear';
import {
  EXAMPLE_MODEL,
  validExampleTurn,
  validOrdinaryForks,
} from './devShellOrdinaryFork';

export interface ChildStart {
  contextId: string;
  intent: 'first' | 'send' | 'resume';
  expectedLatestTurnId: string | null;
  sourceTurnId: string | null;
  feed: number;
  revision: number;
  generation: number;
}

function digest(input: string) {
  return createHash('sha256').update(input).digest('hex');
}

export function ordinaryChildMarker(id: string) {
  return 'child49-' + digest('harness/offline49/' + id);
}

export function captureOrdinaryChild(
  id: string,
  parent: string | null,
  result: string | null,
) {
  if (result === null || result === parent) return null;
  return result === ordinaryChildMarker(id) ? result : undefined;
}

// Missing handles still carry the inherited tuple. Detached rows have lost
// their FK, so the native ledger additionally pins their original digest.
export function isChildTurn(turn: TurnRecord) {
  return (
    turn.workspaceId === 'dev-workspace' &&
    turn.harness === 'codex' &&
    turn.model === EXAMPLE_MODEL &&
    (turn.sessionId === null ||
      (turn.contextId === null
        ? /^child49-[a-f0-9]{64}$/u.test(turn.sessionId)
        : !!turn.contextId &&
          UUID.test(turn.contextId) &&
          turn.sessionId === ordinaryChildMarker(turn.contextId)))
  );
}

export function ordinaryProjection(ws: StreamWorkspace) {
  return {
    ...ws,
    turns: ws.turns.map((t) =>
      isChildTurn(t)
        ? { ...t, sessionId: null, harness: null, model: null }
        : t,
    ),
  };
}

// A child starts with a new, empty tab. Once cleared it can only start over
// as an ordinary null-session chat, never regain an inherited tuple.
export function validChildHistory(ws: StreamWorkspace) {
  if (!ws.cleared) return false;
  let example: TurnRecord | undefined;
  const last = new Map<string, TurnRecord>();
  for (const turn of ws.turns) {
    const id = turn.contextId;
    const previous = id ? last.get(id) : undefined;
    if (isChildTurn(turn)) {
      if (!example || (id && id === example.contextId)) return false;
      if (
        previous &&
        (!isChildTurn(previous) ||
          ws.cleared.get(previous.id) !== ws.cleared.get(turn.id))
      )
        return false;
    } else if (turn.sessionId !== null) {
      if (example || !validExampleTurn(turn)) return false;
      example = turn;
    } else if (
      turn.harness !== null ||
      turn.model !== null ||
      (previous && isChildTurn(previous) && !ws.cleared.has(previous.id))
    )
      return false;
    if (id) last.set(id, turn);
  }
  return validOrdinaryForks(ordinaryProjection(ws));
}

export function ordinaryChildEvidence(ws: StreamWorkspace, revision: number) {
  const children = ws.turns.filter(isChildTurn);
  if (!children.length && !ws.tabs.some((t) => t.forkSession)) return {};
  return {
    ordinaryChildRevision: revision,
    ordinaryChildWitnesses: children.map((t) => ({
      id: t.id,
      digest: digest(
        JSON.stringify([
          t.id,
          t.workspaceId,
          t.idx,
          t.startedAt,
          t.endedAt,
          t.sessionId,
          t.harness,
          t.model,
          t.mode,
          t.status,
          t.events.map(({ id, turnId, ts, kind, event }) => [
            id,
            turnId,
            ts,
            kind,
            event.kind === 'text'
              ? event.delta
              : event.kind === 'user_message'
                ? event.text
                : null,
          ]),
        ]),
      ),
      owner: t.contextId ? digest(t.contextId) : null,
      clearedAt: ws.cleared?.get(t.id) ?? null,
    })),
  };
}

export function childPending(ws: StreamWorkspace, start: ChildStart) {
  const child = ws.tabs.find((t) => t.id === start.contextId);
  const source = ws.turns.find((t) => t.id === start.sourceTurnId);
  if (
    start.intent !== 'first' ||
    start.expectedLatestTurnId !== null ||
    !ws.cleared ||
    ws.status !== 'idle' ||
    !child?.forkSession ||
    !source?.contextId ||
    source.contextId === child.id ||
    !validExampleTurn(source) ||
    ws.cleared.has(source.id) ||
    !ws.tabs.some((t) => t.id === source.contextId && !t.forkSession) ||
    ws.turns.some(
      (t) =>
        t.contextId === child.id ||
        t.status === 'streaming' ||
        (t.contextId === source.contextId && t.id !== source.id),
    ) ||
    child.workspaceId !== source.workspaceId ||
    child.initialHarness !== source.harness ||
    child.initialModel !== source.model ||
    child.initialSessionId !== source.sessionId
  )
    return null;
  return child;
}

export function spentChild(tab: ChatContextRecord) {
  return {
    ...tab,
    initialSessionId: null,
    initialHarness: null,
    initialModel: null,
    forkSession: false,
  };
}

export function firstChildInput(
  ws: StreamWorkspace,
  start: ChildStart,
  winner: ChatContextRecord | null,
  prompt: string,
): ForkInput | null {
  if (!winner || !isDeepStrictEqual(winner, childPending(ws, start)))
    return null;
  return {
    prompt,
    recovered: false,
    sessionId: winner.initialSessionId,
    harness: winner.initialHarness ?? null,
    model: winner.initialModel ?? null,
    forkSession: true,
  };
}

export function continuedChildInput(
  ws: StreamWorkspace,
  start: ChildStart,
  prompt: string,
): ForkInput | null {
  if (
    !ws.cleared ||
    ws.status !== 'idle' ||
    start.sourceTurnId !== null ||
    (start.intent !== 'send' && start.intent !== 'resume') ||
    !ws.tabs.some((t) => t.id === start.contextId && !t.forkSession)
  )
    return null;
  const turns = ordinaryTabTurns(unrevertedTurns(ws), start.contextId);
  const latest = turns.at(-1);
  if (
    !latest ||
    latest.id !== start.expectedLatestTurnId ||
    turns.some((t) => t.status === 'streaming' || !isChildTurn(t)) ||
    (start.intent === 'resume' &&
      (prompt !== RESUME_PROMPT ||
        latest.status !== 'interrupted' ||
        !latest.events.some(
          ({ event }) => event.kind === 'user_message' && event.text.trim(),
        )))
  )
    return null;
  return {
    ...prepareSessionRecoveryPrompt(
      prompt,
      projectResumeHistory(turns),
      latest.sessionId,
    ),
    sessionId: latest.sessionId,
    harness: latest.harness ?? null,
    model: latest.model ?? null,
    forkSession: false,
  };
}
