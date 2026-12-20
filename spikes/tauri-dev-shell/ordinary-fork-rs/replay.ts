import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { UUID } from '../../../src/main/tauri/devShellChatEditPolicy';
import {
  validPrompt,
  reply,
  type StreamWorkspace,
} from '../../../src/main/tauri/devShellChatStreamStore';
import { ordinaryHistory } from '../../../src/main/tauri/devShellOrdinaryClear';
import { ordinaryTabTurns } from '../../../src/main/tauri/devShellOrdinaryTabs';
import {
  ordinaryExampleEligible,
  ordinaryForkSeed,
  validOrdinaryForks,
  ordinaryCanStart,
  ordinaryForkAppend,
} from '../../../src/main/tauri/devShellOrdinaryFork';

type Sample = {
  tabs: ChatContextRecord[];
  turns: (TurnRecord & { stamp: number | null })[];
  turnId: string;
  child: ChatContextRecord;
  status: StreamWorkspace['status'];
  capacity: boolean;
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
  const { tabs, turns, status, turnId, child, capacity } = input;
  if (
    Object.keys(input).length !== 6 ||
    !['idle', 'working', 'needs_attention'].includes(status) ||
    typeof capacity !== 'boolean' ||
    !uuid(turnId) ||
    !tabShape(child) ||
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
      (t.sessionId === null && (t.harness !== null || t.model !== null)) ||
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
  return validOrdinaryForks(ws) ? ws : null;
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
    const example = ordinaryExampleEligible(ws, input.capacity);
    const seed = ordinaryForkSeed(ws, input.turnId);
    const append = !!seed && ordinaryForkAppend(ws, input.child, seed);
    if (append) ws.tabs.push(input.child);
    const visible = ordinaryHistory(ws).turns;
    return JSON.stringify([
      example,
      !!seed,
      seed && [
        seed.initialSessionId,
        seed.initialHarness,
        seed.initialModel,
        seed.forkSession,
      ],
      append,
      ws.turns.map((t) => t.id),
      visible.map((t) => t.id),
      ws.tabs.map((tab) => ordinaryTabTurns(visible, tab.id).map((t) => t.id)),
      ws.tabs.map((tab) => ordinaryCanStart(ws, tab.id)),
      ws.tabs.filter((tab) => tab.forkSession).map((t) => t.id),
    ]);
  } catch {
    return '';
  }
}
