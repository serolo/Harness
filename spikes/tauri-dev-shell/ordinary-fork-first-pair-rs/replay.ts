// Verification only. Expand fixed symbols into private records. The storage
// tests check their serialized bytes, claim transaction and retained IDs.
import { firstEstablishedSlot } from '../../../src/main/tauri/devShellOrdinaryForkFirstEstablished';
import { firstCompatible } from '../../../src/main/tauri/devShellOrdinaryForkFirst';
import { forkPairSlot } from '../../../src/main/tauri/devShellOrdinaryForkPair';
import { parseChildStart } from '../../../src/main/tauri/devShellOrdinaryForkExecutionStore';

import {
  claimedBesideFirst,
  pendingBesideFirst,
  firstPairSlot,
  pinFirstRead,
  retainedFirstPair,
} from '../../../src/main/tauri/devShellOrdinaryForkFirstPair';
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
  grant: string;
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
      'pending',
      'sourceCleared',
      'sourceClosed',
      'spent',
      'duplicate',
      'foreign',
      'wrongModel',
      'wrongOwner',
      'tamper',
      'noWinner',
      'beforeClaim',
      'afterClaim',
      'beforeCapture',
      'revoked',
      'alias',
      'exchanged',
    ].includes(v.lineage) &&
    [
      'captured',
      'full',
      'same',
      'foreign',
      'settling',
      'stale',
      'reserved',
      'claimed',
      'uncaptured',
      'unverified',
    ].includes(v.peer) &&
    ['combined', 'narrow', 'legacy', 'unilateral', 'substituted'].includes(
      v.grant,
    ) &&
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

function snapshot() {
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
    contextId: id(0),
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

  for (const tab of tabs.slice(1))
    Object.assign(tab, {
      forkSession: true,
      initialHarness: 'codex',
      initialModel: EXAMPLE_MODEL,
      initialSessionId: source.sessionId,
    });
  return {
    tabs,
    turns: [source],
    cleared: new Map(),
    status: 'idle',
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

function bound(v: Input, child: string) {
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

// Keep the two pending preimages separate from subsequent committed rows.
// A substituted winner shares the same source but has the wrong context ID.
function admit(
  v: Input,
  ws: StreamWorkspace,
  authorized: boolean,
  budget: boolean,
  child: string,
  sibling: string,
) {
  const start = {
    generation: v.generation,
    feed: v.feed,
    revision: v.revision,
    contextId: child,
    sourceTurnId: v.lineage === 'wrongOwner' ? id(9) : id(10),
    expectedLatestTurnId: null,
    intent: 'first' as const,
  };
  const peers = new Set([child, sibling]);
  const read = pinFirstRead(structuredClone(ws), peers, [], v.revision)!;
  const original = pinFirstRead(
    structuredClone(ws),
    v.grant === 'unilateral' ? new Set([sibling]) : peers,
    [],
    1,
  )!;
  const incoming = ws.tabs.find((t) => t.id === child)!;
  const previous = ws.tabs.find((t) => t.id === sibling)!;
  const seed = { ...previous };
  const source = ws.turns[0];
  const live = !['claimed', 'reserved'].includes(v.peer);
  const peer = {
    contextId: v.peer === 'same' ? child : sibling,
    ordinaryOwner: v.peer === 'foreign' ? 'other' : owner,
    childOwner: owner,
    firstSource: v.peer === 'unverified' ? undefined : source.id,
    firstRead: v.grant === 'legacy' ? undefined : original,
    settling: v.peer === 'settling',
    claimed: v.peer !== 'reserved',
    firstTitle: 'First',
    admittedId: live ? (v.peer === 'stale' ? id(14) : id(13)) : undefined,
  };
  if (v.grant === 'substituted')
    original.pending.find((t) => t.id === sibling)!.createdAt++;
  if (peer.claimed) Object.assign(previous, spentChild(previous));
  const row = (
    contextId: string,
    turnId: string,
  ): StreamWorkspace['turns'][number] => ({
    ...inherited,
    harness: 'codex',
    mode: 'default',
    startedAt: 2,
    endedAt: null,
    inputTokens: null,
    outputTokens: null,
    id: turnId,
    idx: ws.turns.length,
    contextId,
    sessionId: null,
    status: 'streaming',
    events: [],
  });
  const peerRow = live ? row(sibling, id(13)) : null;
  if (peerRow) {
    previous.label = peer.firstTitle;
    if (v.peer !== 'uncaptured')
      peerRow.sessionId = ordinaryChildMarker(sibling);
    ws.turns.push(peerRow);
    ws.status = 'working';
  }
  switch (v.lineage) {
    case 'sourceClosed':
      ws.tabs.shift();
      source.contextId = null;
      break;
    case 'sourceCleared':
      ws.cleared!.set(source.id, 2);
      break;
    case 'tamper':
      source.events.pop();
      break;
    case 'spent':
      Object.assign(incoming, spentChild(incoming));
      break;
    case 'foreign':
      incoming.initialSessionId = 'other';
      break;
    case 'wrongModel':
      incoming.initialModel = 'other';
      break;
    case 'duplicate':
      ws.turns.push({
        ...row(child, id(15)),
        contextId: null,
        sessionId: ordinaryChildMarker(child),
        status: 'completed',
        endedAt: 3,
      });
      break;
  }
  // Neither earlier dispatch path may authorize a pair of first actions.
  if (
    firstEstablishedSlot([peer], child, owner, true, false) ||
    (firstCompatible(true, !!peer.firstSource, true, true) &&
      forkPairSlot([peer], child, owner, false))
  )
    throw Error('legacy grant widened');
  const room = firstPairSlot(
    v.peer === 'full' ? [peer, peer] : [peer],
    start,
    read,
    owner,
  );
  const tab = pendingBesideFirst(ws, start, peer, read, owner);
  const eligible = !!tab;
  const winner =
    v.lineage === 'noWinner' || !tab
      ? null
      : v.lineage === 'exchanged'
        ? seed
        : { ...tab };
  const claim = () =>
    claimedBesideFirst(ws, start, winner, 'first', peer, read, owner);
  const selected =
    authorized && room && budget && eligible && v.lineage !== 'beforeClaim'
      ? claim()
      : null;
  if (!selected || !tab) return [eligible, room, null];
  if (
    !selected.forkSession ||
    selected.recovered ||
    selected.prompt !== 'first' ||
    selected.sessionId !== source.sessionId
  )
    throw Error('invalid winner');
  Object.assign(tab, spentChild(tab));
  const retry = !!claim();
  let session: string | null = null;
  if (v.lineage !== 'afterClaim') {
    const turn = row(child, id(12));
    ws.turns.push(turn);
    const evidence = (contextId: string) =>
      retainedFirstPair(
        ws.turns,
        ws.tabs,
        ws.cleared!,
        turn,
        (key) =>
          key === turn.id
            ? { contextId, firstSource: source.id, firstRead: read }
            : key === peerRow?.id
              ? peer
              : undefined,
        false,
      );
    if (!evidence(child) || evidence(sibling)) throw Error('invalid overlap');
    if (
      peerRow &&
      !retainedFirstPair(
        ws.turns,
        ws.tabs,
        ws.cleared!,
        peerRow,
        (key) =>
          key === turn.id
            ? { contextId: child, firstSource: source.id, firstRead: read }
            : key === peerRow?.id
              ? peer
              : undefined,
        false,
      )
    )
      throw Error('invalid predecessor');
    session =
      captureOrdinaryChild(
        child,
        selected.sessionId,
        v.lineage === 'alias'
          ? ordinaryChildMarker(sibling)
          : v.lineage === 'beforeCapture'
            ? null
            : ordinaryChildMarker(child),
      ) ?? null;
    if (ws.turns[turn.idx].id !== turn.id) throw Error('wrong target');
    turn.sessionId = session;
    turn.endedAt = 3;
    turn.status = session ? 'completed' : 'interrupted';
    // Only a committed terminal can transition an idle peer to attention.
    // A reservation or a claim alone leaves the prior workspace state intact.
    ws.status = ordinaryTerminalStatus(ws.turns);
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
    peerRow?.sessionId ?? null,
  ];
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
    const ws = snapshot();
    const child = id(v.first === 'left' ? 2 : 1),
      sibling = id(v.first === 'left' ? 1 : 2);
    const authorized = bound(v, child) && v.lineage !== 'revoked';
    const budget = capacity(v);
    const [eligible, room, decision, peerSession] = admit(
      v,
      ws,
      authorized,
      budget,
      child,
      sibling,
    );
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
      ws.status,
      budget,
      ordinaryTabTurns(ordinaryHistory(ws).turns, child).map((t) => t.idx),
      trace(v),
      decision ? peerSession : null,
    ]);
  } catch {
    return '';
  }
}
