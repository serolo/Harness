import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { UUID } from '../../../src/main/tauri/devShellChatEditPolicy';
import {
  validPrompt,
  reply,
  type StreamWorkspace,
} from '../../../src/main/tauri/devShellChatStreamStore';
import { ordinaryHistory } from '../../../src/main/tauri/devShellOrdinaryClear';
import { ordinaryTabTurns } from '../../../src/main/tauri/devShellOrdinaryTabs';
import { ordinaryExampleWitness } from '../../../src/main/tauri/devShellOrdinaryFork';
import {
  childPending,
  firstChildInput,
  continuedChildInput,
  spentChild,
  validChildHistory,
  ordinaryProjection,
  captureOrdinaryChild,
  type ChildStart,
} from '../../../src/main/tauri/devShellOrdinaryForkExecution';
import { createHash } from 'node:crypto';
type Sample = Pick<
  ChildStart,
  'contextId' | 'intent' | 'expectedLatestTurnId' | 'sourceTurnId'
> & {
  tabs: ChatContextRecord[];
  turns: (TurnRecord & { stamp: number | null })[];
  ownerId: string;
  winner: ChatContextRecord | null;
  prompt: string;
  reported: string | null;
  status: StreamWorkspace['status'];
  authorized: boolean;
};
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const uuid = (id: unknown) => typeof id === 'string' && UUID.test(id);

function tabShape(tab: ChatContextRecord) {
  return (
    Object.keys(tab).length === 9 &&
    uuid(tab.id) &&
    positive(tab.createdAt) &&
    Number.isSafeInteger(tab.position) &&
    tab.position >= 0 &&
    typeof tab.label === 'string' &&
    typeof tab.workspaceId === 'string' &&
    typeof tab.forkSession === 'boolean' &&
    [tab.initialHarness, tab.initialModel, tab.initialSessionId].every(
      (v) => v === null || typeof v === 'string',
    )
  );
}

// Replay the fields used by the actual decisions. The storage suite separately
// validates event IDs, raw bytes, quotas and SQL ownership before projection.
function snapshot(input: Sample): StreamWorkspace | null {
  const { tabs, turns, status, winner, authorized } = input;
  if (
    Object.keys(input).length !== 12 ||
    !['idle', 'working', 'needs_attention'].includes(status) ||
    typeof authorized !== 'boolean' ||
    !uuid(input.ownerId) ||
    !uuid(input.contextId) ||
    !['first', 'send', 'resume'].includes(input.intent) ||
    ![input.expectedLatestTurnId, input.sourceTurnId].every(
      (v) => v === null || uuid(v),
    ) ||
    !(input.reported === null || typeof input.reported === 'string') ||
    !validPrompt(input.prompt) ||
    !(winner === null || tabShape(winner)) ||
    !Array.isArray(tabs) ||
    !tabs.length ||
    tabs.length > 8 ||
    !tabs.every(tabShape) ||
    !Array.isArray(turns) ||
    turns.length > 32
  )
    return null;
  const members = new Set(tabs.map((t) => t.id));
  const used = new Set(members);
  if (used.size !== tabs.length) return null;
  const cleared = new Map<string, number>();
  const fragments = reply('Development');
  for (const [idx, t] of turns.entries()) {
    const prompt = t.events[0].event;
    if (
      Object.keys(t).length !== 13 ||
      !uuid(t.id) ||
      used.has(t.id) ||
      t.idx !== idx ||
      t.workspaceId !== 'dev-workspace' ||
      !(t.contextId === null || (t.contextId && members.has(t.contextId))) ||
      t.mode !== 'default' ||
      !positive(t.startedAt) ||
      !['interrupted', 'completed', 'error', 'streaming'].includes(t.status) ||
      (t.status === 'streaming'
        ? t.endedAt !== null ||
          t.contextId === null ||
          t.stamp !== null ||
          idx !== turns.length - 1
        : t.endedAt === null ||
          !positive(t.endedAt) ||
          t.endedAt < t.startedAt) ||
      ![t.sessionId, t.harness, t.model].every(
        (v) => v === null || typeof v === 'string',
      ) ||
      !(t.stamp === null || positive(t.stamp)) ||
      !Array.isArray(t.events) ||
      t.events.length > 5 ||
      prompt.kind !== 'user_message' ||
      !validPrompt(prompt.text) ||
      t.events.some(
        ({ ts, event }, i) =>
          Object.keys(t.events[i]).length !== 2 ||
          Object.keys(event).length !== 2 ||
          !positive(ts) ||
          ts < t.startedAt ||
          (t.endedAt !== null && ts > t.endedAt) ||
          (i > 0 &&
            (event.kind !== 'text' || event.delta !== fragments[i - 1])),
      )
    )
      return null;
    used.add(t.id);
    if (t.stamp !== null) cleared.set(t.id, t.stamp);
  }
  const ws = { tabs, turns, status, cleared };
  return validChildHistory(ws) ? ws : null;
}

export function replay(encoded: string): string {
  try {
    if (
      typeof encoded !== 'string' ||
      new TextEncoder().encode(encoded).length > 65536
    )
      return '';
    const input: Sample = JSON.parse(encoded);
    const ws = snapshot(input);
    if (!ws) return '';
    const { contextId, intent, winner, prompt, reported, ownerId, authorized } =
      input;
    // Transport checks are outside this replay. The owner is pinned by
    // Rust before it admits the authenticated request to the Node sidecar.
    const start = { ...input, feed: 1, generation: 1, revision: 1 };
    const source = ordinaryProjection(ws).turns.find(
      (t) => t.sessionId !== null,
    );
    const matchesOwner =
      ordinaryExampleWitness(ordinaryProjection(ws))?.owner ===
      createHash('sha256').update(ownerId).digest('hex');
    const eligible = matchesOwner && !!childPending(ws, start);
    const first = intent === 'first';
    const selection = !authorized
      ? null
      : first
        ? eligible && firstChildInput(ws, start, winner, prompt)
        : continuedChildInput(ws, start, prompt);
    const claimed = first && !!selection;
    if (claimed)
      ws.tabs = ws.tabs.map((t) => (t.id === contextId ? spentChild(t) : t));
    if (!validChildHistory(ws)) return '';
    const repeat = claimed && !!firstChildInput(ws, start, winner, prompt);
    const captured = captureOrdinaryChild(
      contextId,
      first ? (source?.sessionId ?? null) : null,
      reported,
    );
    const visible = ordinaryHistory(ws).turns;
    return JSON.stringify([
      eligible,
      claimed,
      ws.tabs.filter((t) => t.forkSession).map((t) => t.id),
      repeat,
      selection
        ? [
            selection.prompt,
            selection.recovered,
            selection.sessionId,
            selection.harness,
            selection.model,
            selection.forkSession,
          ]
        : null,
      captured === undefined ? false : captured,
      visible.map((t) => t.id),
      ordinaryTabTurns(visible, contextId).map((t) => t.id),
      !!selection,
      ws.turns.map((t) => t.id),
    ]);
  } catch {
    return '';
  }
}
