// Verification only. Expand fixed symbols into private records. The storage
// tests check their serialized bytes, claim transaction and retained IDs.
import { parseChildStart } from '../../../src/main/tauri/devShellOrdinaryForkExecutionStore';
import { forkPairSlot } from '../../../src/main/tauri/devShellOrdinaryForkPair';
import {
  firstOverlap,
  firstCompatible,
  pendingFirst,
  claimedFirstInput,
} from '../../../src/main/tauri/devShellOrdinaryForkFirst';
import { ordinaryTerminalStatus } from '../../../src/main/tauri/devShellOrdinaryConcurrency';
import {
  childLineage,
  reserveChildHandles,
} from '../../../src/main/tauri/devShellOrdinaryMixed';
import {
  ordinaryChildMarker,
  captureOrdinaryChild,
  spentChild,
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
  intent: 'first' | 'resume';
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
    ['ordinary', 'child'].includes(v.first) &&
    ['first', 'second', 'together', 'stop', 'force'].includes(v.mode) &&
    [
      'pending',
      'sourceCleared',
      'sourceClosed',
      'spent',
      'duplicate',
      'foreign',
      'prior',
      'wrongModel',
      'wrongOwner',
      'tamper',
      'noWinner',
      'beforeClaim',
      'afterClaim',
      'beforeCapture',
      'revoked',
      'alias',
    ].includes(v.lineage) &&
    [
      'ordinary',
      'child',
      'first',
      'none',
      'full',
      'same',
      'foreign',
      'settling',
      'stale',
      'reserved',
      'terminal',
    ].includes(v.peer) &&
    ['first', 'resume'].includes(v.intent) &&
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

  if (tag !== 'spent')
    Object.assign(tabs[1], {
      forkSession: true,
      initialHarness: 'codex',
      initialModel: tag === 'wrongModel' ? 'altered' : EXAMPLE_MODEL,
      initialSessionId: tag === 'foreign' ? 'other' : source.sessionId,
    });
  if (tag === 'sourceClosed') tabs.shift();
  if (tag === 'tamper') source.events.pop();
  const cleared = new Map<string, number>();
  if (tag === 'sourceCleared') cleared.set(source.id, 2);
  const turns: unknown[] = [source];
  if (tag === 'prior' || tag === 'duplicate')
    turns.push({
      ...inherited,
      id: id(11),
      idx: 1,
      contextId: tag === 'prior' ? child : null,
      sessionId: own,
      status: 'completed',
      events: [],
    });
  const live = !['none', 'reserved'].includes(v.peer);
  if (live)
    turns.push({
      workspaceId,
      id: id(13),
      idx: turns.length,
      contextId: sibling,
      status: v.peer === 'terminal' ? 'completed' : 'streaming',
      harness: null,
      model: null,
      sessionId: null,
      events: [],
    });
  return {
    tabs,
    turns,
    cleared,
    status: live
      ? v.peer === 'terminal'
        ? 'needs_attention'
        : 'working'
      : 'idle',
  } as StreamWorkspace;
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
  ] as unknown as StreamWorkspace['turns'];
  return canAdmitOrdinary(
    { turns: reserveChildHandles(rows) } as StreamWorkspace,
    'test',
    v.pending ? ['peer'] : [],
  );
}

function bound(v: Input) {
  try {
    const parsed = parseChildStart({
      contextId: child,
      generation: v.generation,
      feed: v.feed,
      revision: v.revision,
      expectedLatestTurnId: null,
      sourceTurnId: id(10),
      intent: 'first',
    });
    return (
      parsed.generation === 1 && parsed.feed === 1 && parsed.revision === 2
    );
  } catch {
    return false;
  }
}

function admit(
  v: Input,
  ws: StreamWorkspace,
  authorized: boolean,
  budget: boolean,
) {
  const otherChild = v.peer === 'child' || v.peer === 'first';
  const peer = {
    contextId: v.peer === 'same' ? child : sibling,
    ordinaryOwner: v.peer === 'foreign' ? 'other' : owner,
    childOwner: otherChild ? owner : undefined,
    admittedId: v.peer === 'stale' ? id(14) : id(13),
    settling: v.peer === 'settling',
  };
  const jobs =
    v.peer === 'none'
      ? []
      : v.peer === 'full'
        ? [peer, { contextId: id(3), ordinaryOwner: owner }]
        : [peer];
  const room =
    firstCompatible(otherChild, v.peer === 'first', true, true) &&
    forkPairSlot(jobs, child, owner, false);
  const start = {
    contextId: child,
    sourceTurnId: v.lineage === 'wrongOwner' ? id(9) : id(10),
    intent: v.intent,
    expectedLatestTurnId: null,
    feed: v.feed,
    revision: v.revision,
    generation: v.generation,
  };
  const tab = pendingFirst(ws, start, jobs[0], owner);
  const winner = v.lineage === 'noWinner' || !tab ? null : { ...tab };
  const selected =
    authorized && room && budget && v.lineage !== 'beforeClaim'
      ? claimedFirstInput(ws, start, winner, 'first', jobs[0], owner)
      : null;
  if (!selected || !tab) return [!!tab, room, null];
  if (
    !selected.forkSession ||
    selected.recovered ||
    selected.prompt !== 'first' ||
    selected.sessionId !== ws.turns[0].sessionId
  )
    throw Error('invalid winner');
  Object.assign(tab, spentChild(tab));
  const retry = !!claimedFirstInput(ws, start, winner, 'first', jobs[0], owner);
  let session: string | null = null;
  if (v.lineage !== 'afterClaim') {
    session =
      captureOrdinaryChild(
        child,
        selected.sessionId,
        v.lineage === 'alias'
          ? ordinaryChildMarker(sibling)
          : v.lineage === 'beforeCapture'
            ? null
            : own,
      ) ?? null;
    ws.turns.push({
      ...inherited,
      id: id(12),
      idx: ws.turns.length,
      contextId: child,
      sessionId: session,
      status: session ? 'completed' : 'interrupted',
      events: [],
    } as StreamWorkspace['turns'][number]);
    if (ws.status === 'working') {
      const row = ws.turns.at(-1)!;
      const proved = (id: string | undefined) =>
        firstOverlap(
          ws.turns,
          ws.tabs,
          ws.cleared!,
          row,
          new Set([sibling]),
          id,
          false,
        );
      if (!proved(child) || proved(undefined) || proved(sibling))
        throw Error('Invalid overlap witness');
    }
  }
  return [
    true,
    room,
    [
      1,
      selected.harness,
      selected.model,
      session,
      childLineage(ws, child) ?? 'spent',
      retry,
    ],
  ];
}

function trace(v: Input) {
  const roles = [
    v.first,
    v.first === 'ordinary' ? 'child' : 'ordinary',
    v.first,
  ];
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
    rows[i] = [
      owner,
      owner === 'child' ? 'child-session' : null,
      status,
      result.text,
    ];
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
    const authorized = bound(v) && v.lineage !== 'revoked';
    const budget = capacity(v);
    const [eligible, room, decision] = admit(v, ws, authorized, budget);
    const phase = decideChatStream(
      'running',
      v.mode === 'force' ? 'force' : 'stop',
      'a',
      v.crossed ? 'b' : 'a',
      1,
    );
    return JSON.stringify([
      eligible,
      room,
      decision,
      authorized,
      phase,
      ordinaryTerminalStatus(ws.turns),
      budget,
      ordinaryTabTurns(ordinaryHistory(ws).turns, child).map((t) => t.idx),
      trace(v),
    ]);
  } catch {
    return '';
  }
}
