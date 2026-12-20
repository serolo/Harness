// Verification only. Expand fixed symbols into private records. The storage
// tests check their serialized bytes, claim transaction and retained IDs.
import {
  forkPairSlot,
  forkPairInput,
} from '../../../src/main/tauri/devShellOrdinaryForkPair';
import { RESUME_PROMPT } from '../../../src/shared/sessionRecovery';
import {
  parseOrdinaryStart,
  ordinaryTerminalStatus,
} from '../../../src/main/tauri/devShellOrdinaryConcurrency';
import {
  childLineage,
  reserveChildHandles,
} from '../../../src/main/tauri/devShellOrdinaryMixed';
import {
  ordinaryChildMarker,
  ordinaryProjection,
} from '../../../src/main/tauri/devShellOrdinaryForkExecution';
import {
  EXAMPLE_MODEL,
  EXAMPLE_PROMPT,
  exampleMarker,
} from '../../../src/main/tauri/devShellOrdinaryFork';
import {
  canAdmitOrdinary,
  type StreamWorkspace,
} from '../../../src/main/tauri/devShellChatStreamStore';
import { decideChatStream } from '../../../src/main/tauri/devShellChatStreamState';
import { ordinaryHistory } from '../../../src/main/tauri/devShellOrdinaryClear';
import { ordinaryTabTurns } from '../../../src/main/tauri/devShellOrdinaryTabs';
import {
  pendingReply,
  reduceFixtureReply,
  type FixtureReply,
} from '../../../src/renderer/features/chat/fixtureChatStreamReducer';

type Input = {
  first: string;
  mode: string;
  lineage: string;
  peer: string;
  intent: 'send' | 'resume';
  generation: number;
  feed: number;
  revision: number;
  crossed: boolean;
  retained: number;
  padding: number;
  pending: boolean;
};
const bounded = (n: number, max: number) =>
  Number.isSafeInteger(n) && n >= 0 && n <= max;
function valid(v: Input) {
  return (
    !!v &&
    Object.keys(v).length === 12 &&
    ['left', 'right'].includes(v.first) &&
    ['first', 'second', 'together', 'stop', 'force'].includes(v.mode) &&
    [
      'own',
      'missing',
      'older',
      'foreign',
      'projected',
      'duplicate',
      'pending',
      'cleared',
      'detached',
      'parent',
      'spent',
      'interrupted',
      'exchanged',
      'sourceClosed',
      'sourceCleared',
    ].includes(v.lineage) &&
    [
      'none',
      'ordinary',
      'child',
      'exclusive',
      'foreign',
      'full',
      'same',
      'unverified',
      'stale',
      'uncaptured',
      'settling',
    ].includes(v.peer) &&
    ['send', 'resume'].includes(v.intent) &&
    [v.generation, v.feed, v.revision].every((n) => bounded(n, 100)) &&
    bounded(v.retained, 32) &&
    bounded(v.padding, 65536) &&
    typeof v.crossed === 'boolean' &&
    typeof v.pending === 'boolean'
  );
}
const id = (n: number) =>
  '01923456-aaaa-7abc-8bcd-' + String(n).padStart(12, '0');
const child = id(1);
const sibling = id(2);
const owner = 'main:1';
const workspaceId = 'dev-workspace';
const inherited = { workspaceId, harness: 'codex', model: EXAMPLE_MODEL };
const own = ordinaryChildMarker(child);

function snapshot(v: Input) {
  const tag = v.lineage;
  const tabs = [0, 1, 2].map((n) => ({
    id: id(n),
    workspaceId,
    position: n,
    label: 'Chat',
    createdAt: 1,
    initialSessionId: null,
    initialHarness: null,
    initialModel: null,
    forkSession: false,
  }));
  const source = {
    ...inherited,
    id: id(10),
    idx: 0,
    contextId: tag === 'sourceClosed' ? null : id(0),
    status: 'completed',
    mode: 'default',
    startedAt: 1,
    endedAt: 1,
    sessionId: exampleMarker(id(10)),
    events: Array.from({ length: 5 }, (_, n) => ({
      ts: 1,
      event: n
        ? { kind: 'text', delta: 'part' }
        : { kind: 'user_message', text: EXAMPLE_PROMPT },
    })),
  };
  if (tag === 'pending')
    Object.assign(tabs[1], {
      forkSession: true,
      initialHarness: 'codex',
      initialModel: EXAMPLE_MODEL,
      initialSessionId: source.sessionId,
    });
  if (tag === 'sourceClosed') tabs.shift();
  const turn = {
    ...inherited,
    id: id(11),
    idx: 1,
    contextId: tag === 'detached' ? null : child,
    sessionId: own,
    status: tag === 'interrupted' ? 'interrupted' : 'completed',
    events: [{ event: { kind: 'user_message', text: 'fixture' } }],
  };
  const turns: unknown[] = [source];
  if (!['spent', 'pending'].includes(tag)) turns.push(turn);
  if (tag === 'missing') Object.assign(turn, { sessionId: null });
  if (tag === 'older')
    turns.push({ ...turn, id: id(12), idx: 2, sessionId: null });
  if (tag === 'exchanged' || tag === 'foreign')
    turn.sessionId = ordinaryChildMarker(sibling);
  if (tag === 'parent') turn.sessionId = source.sessionId;
  if (tag === 'duplicate')
    turns.push({ ...turn, id: id(12), idx: 2, contextId: sibling });
  const cleared = new Map<string, number>();
  if (tag === 'sourceCleared') cleared.set(source.id, 2);
  if (tag === 'cleared') cleared.set(turn.id, 2);
  const live = v.peer !== 'none';
  if (live) {
    const paired = v.peer !== 'ordinary';
    if (paired)
      turns.push({
        ...inherited,
        id: id(14),
        idx: turns.length,
        contextId: sibling,
        status: 'completed',
        sessionId: tag === 'exchanged' ? own : ordinaryChildMarker(sibling),
        events: [{ event: { kind: 'user_message', text: 'sibling-only' } }],
      });
    turns.push({
      id: id(13),
      idx: turns.length,
      contextId: sibling,
      status: 'streaming',
      ...(paired ? inherited : { harness: null, model: null }),
      sessionId:
        paired && v.peer !== 'uncaptured' ? ordinaryChildMarker(sibling) : null,
      events: [],
    });
  }
  const ws = {
    tabs,
    turns,
    cleared,
    status: live ? 'working' : 'idle',
  } as StreamWorkspace;
  return tag === 'projected' ? ordinaryProjection(ws) : ws;
}

function capacity(v: Input) {
  // Include the provisional streaming child so the real quota decision
  // has to account for its outstanding 72-byte handle before capture.
  const provisional = {
    ...inherited,
    contextId: child,
    sessionId: null,
    status: 'streaming',
    events: [null],
    padding: 'x'.repeat(v.padding),
  };
  const retained = Array.from({ length: v.retained }, (_, i) => ({
    id: id(i + 50),
    contextId: null,
    status: 'completed',
    events: Array(6).fill(null),
  }));
  const rows = [
    ...retained,
    provisional,
    ...(v.peer === 'uncaptured'
      ? [{ ...provisional, contextId: sibling, padding: '' }]
      : []),
  ] as unknown as StreamWorkspace['turns'];
  return canAdmitOrdinary(
    { turns: reserveChildHandles(rows) } as StreamWorkspace,
    'test',
    v.pending ? ['peer'] : [],
  );
}

function bound(v: Input) {
  try {
    const parsed = parseOrdinaryStart({
      contextId: child,
      generation: v.generation,
      feed: v.feed,
      revision: v.revision,
      expectedLatestTurnId: null,
      intent: 'send',
    });
    return (
      parsed.generation === 1 && parsed.feed === 1 && parsed.revision === 2
    );
  } catch {
    return false;
  }
}

function slot(v: Input, established: boolean) {
  const peer = {
    contextId: v.peer === 'same' ? child : sibling,
    ordinaryOwner:
      v.peer === 'exclusive'
        ? undefined
        : v.peer === 'foreign'
          ? 'main:2'
          : owner,
    childOwner: v.peer === 'ordinary' ? undefined : owner,
    establishedFrom:
      v.peer === 'unverified'
        ? undefined
        : v.peer === 'stale'
          ? id(15)
          : id(14),
    admittedId: id(13),
    settling: v.peer === 'settling',
  };
  const jobs =
    v.peer === 'none'
      ? []
      : v.peer === 'full'
        ? [peer, { contextId: id(3), ordinaryOwner: owner }]
        : [peer];
  return {
    peer: jobs[0],
    room: established && forkPairSlot(jobs, child, owner, true),
  };
}

function trace(v: Input) {
  const roles = [v.first, v.first === 'left' ? 'right' : 'left', v.first];
  const replies: FixtureReply[] = [];
  const stops: string[] = [];
  const rows: unknown[][] = [];
  const edges: string[] = [];
  const active = new Set<number>();
  function begin(i: number) {
    if (!active.size) edges.push('working');
    active.add(i);
    const role = roles[i];
    replies.push(
      reduceFixtureReply(pendingReply(role), role, {
        kind: 'started',
        turnId: id(20 + i),
        mode: 'default',
        sessionId: '',
      })!,
    );
  }
  function text(target: number, from: number, delta: string) {
    replies[target] = reduceFixtureReply(replies[target], replies[from].owner, {
      kind: 'event',
      event: { kind: 'text', delta },
    })!;
  }
  function finish(i: number) {
    const owner = roles[i];
    const action =
      i === 0 && (v.mode === 'stop' || v.mode === 'force') ? v.mode : null;
    const phase = action
      ? decideChatStream('running', action, owner, owner, active.size)
      : 'running';
    if (action) stops.push(action + '-' + owner);
    const status = decideChatStream(phase, 'finish', owner, owner, active.size);
    const result = reduceFixtureReply(replies[i], owner, {
      kind: 'event',
      event: { kind: 'turn_end' },
    })!;
    rows[i] = [owner, owner + '-session', status, result.text];
    active.delete(i);
    const next = ordinaryTerminalStatus(
      Array.from(active, () => ({ status: 'streaming' })),
    );
    if (next !== edges.at(-1)) edges.push(next);
  }
  begin(0);
  begin(1);
  text(0, 0, 'a');
  text(1, 1, 'b');
  text(0, 0, '1');
  text(1, 1, '2');
  text(0, 1, 'crossed');
  const early = v.mode === 'second' ? 1 : 0;
  finish(early);
  if (stops.length) {
    begin(2);
    text(2, 2, 'resumed');
    finish(2);
  }
  finish(1 - early);
  return { edges, rows, stops };
}

export function replay(encoded: string): string {
  try {
    if (encoded.length > 2048) return '';
    const v: Input = JSON.parse(encoded);
    if (!valid(v)) return '';
    const ws = snapshot(v);
    const lineage = childLineage(ws, child);
    const authorized = bound(v);
    const { room, peer } = slot(v, lineage === 'established');
    const selection =
      authorized && room
        ? forkPairInput(
            ws,
            {
              contextId: child,
              intent: v.intent,
              sourceTurnId: null,
              expectedLatestTurnId: id(11),
              feed: v.feed,
              generation: v.generation,
              revision: v.revision,
            },
            v.intent === 'resume' ? RESUME_PROMPT : 'again',
            peer,
            owner,
          )
        : null;
    // Compare literal, child-only recovery. A leaked sibling prompt is
    // evidence of drift even if the selected handle happened to be correct.
    if (
      selection &&
      (selection.recovered ||
        selection.forkSession ||
        selection.prompt !== (v.intent === 'resume' ? RESUME_PROMPT : 'again'))
    )
      return '';
    const phase = decideChatStream(
      'running',
      v.mode === 'force' ? 'force' : 'stop',
      'a',
      v.crossed ? 'b' : 'a',
      1,
    );
    return JSON.stringify([
      lineage,
      room,
      selection ? selection.sessionId : null,
      authorized,
      phase,
      ordinaryTerminalStatus(ws.turns),
      capacity(v),
      ordinaryTabTurns(ordinaryHistory(ws).turns, child).map((t) => t.idx),
      trace(v),
    ]);
  } catch {
    return '';
  }
}
