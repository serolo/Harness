import { useLayoutEffect, useRef, useState } from 'react';
import {
  invoke,
  resumeFixtureChat,
  startFixtureForkStream,
  subscribeStream,
} from '@renderer/ipc';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import {
  DEVELOPMENT_REPLY,
  validOrdinarySeeds,
} from '@renderer/ipc/ordinaryChatFork';
import {
  ordinaryChildFor,
  ordinaryChildOrdinaryOnlyFor,
  ordinaryChildFirstWithEstablishedFor,
  ordinaryChildFirstWithFirstFor,
  ordinaryChildFirstWithFirstAndEstablishedFor,
  ordinaryChildPairedFor,
  type ChildStart,
} from '@renderer/ipc/ordinaryChatForkExecution';
import {
  ordinaryCloseFor,
  ordinaryScopeChanged,
  ordinarySendFor,
  scopedOrdinarySends,
} from '@renderer/ipc/ordinaryChatConcurrency';
import { ordinaryEditFor } from '@renderer/ipc/ordinaryChatTabs';
import { ordinaryResumeFor } from '@renderer/ipc/ordinaryChatResume';
import type { ChatContextRecord } from '@shared/models';
import {
  forkSource,
  selectForkIntent,
  validForkSession,
  type ForkSource,
} from './fixtureChatForkStream';
import { RESUME_PROMPT } from './sessionRecovery';
import {
  fixtureResumeFrame,
  matchesFixtureResume,
  type FixtureResume,
} from './fixtureChatResume';
import type { RenderedTurn } from '@renderer/stores/chat';
import { historyToTurns } from './chatHistoryProjection';
import {
  pendingReply,
  reduceFixtureReply,
  type FixtureReply,
} from './fixtureChatStreamReducer';

const FORCE_DELAY = 5_000;
const MAX_PROMPT_BYTES = 1_024;

// Check the persisted event boundaries before historyToTurns merges adjacent
// text. A matching concatenation alone cannot prove ordered delivery.
export function validOrdinaryHistory(
  tabs: ChatContextRecord[],
  history: ChatHistory,
  live?: ReadonlyMap<string, Send>,
): boolean {
  const ids = new Set<string>();
  if (
    !tabs.length ||
    tabs.length > 8 ||
    history.turns.length > 32 ||
    !validOrdinarySeeds(tabs, history.turns)
  )
    return false;
  for (const [i, tab] of tabs.entries()) {
    if (
      tab.workspaceId !== 'dev-workspace' ||
      !Number.isSafeInteger(tab.position) ||
      tab.position < 0 ||
      (i && tabs[i - 1].position >= tab.position) ||
      !tab.id ||
      ids.has(tab.id)
    )
      return false;
    ids.add(tab.id);
  }
  // Closed turns retain their global indices in SQLite. The visible sequence
  // is strictly ordered but can start above zero and contain gaps.
  const seen = new Set<string>();
  return history.turns.every((turn, index) => {
    const prompt = turn.events[0]?.event;
    if (
      !turn.id ||
      seen.has(turn.id) ||
      turn.workspaceId !== 'dev-workspace' ||
      !turn.contextId ||
      !ids.has(turn.contextId) ||
      !Number.isInteger(turn.idx) ||
      turn.idx < 0 ||
      turn.idx >= 32 ||
      (index && turn.idx <= history.turns[index - 1].idx) ||
      turn.mode !== 'default' ||
      (turn.sessionId === null &&
        (turn.harness != null || turn.model != null)) ||
      prompt?.kind !== 'user_message' ||
      !validFixturePrompt(prompt.text)
    )
      return false;
    seen.add(turn.id);
    const parts = turn.events.slice(1);
    if (turn.status === 'error') {
      const error = parts.pop()?.event;
      if (
        error?.kind !== 'error' ||
        error.message !== 'Offline reply timed out.'
      )
        return false;
    } else if (turn.status === 'completed') {
      if (parts.length !== DEVELOPMENT_REPLY.length) return false;
    } else if (turn.status === 'streaming') {
      const job = live?.get(turn.contextId);
      if (
        !job ||
        !matchesOwner(job, turn) ||
        job.prompt !== prompt.text ||
        turn.endedAt !== null ||
        history.turns
          .filter((row) => row.contextId === turn.contextId)
          .at(-1) !== turn
      )
        return false;
    } else if (turn.status !== 'interrupted') return false;
    return parts.every(
      ({ event }, i) =>
        event.kind === 'text' && event.delta === DEVELOPMENT_REPLY[i],
    );
  });
}

export function validFixturePrompt(text: string): boolean {
  return (
    text.length <= MAX_PROMPT_BYTES &&
    text.trim().length > 0 &&
    !/[\p{Cc}\p{Cs}]/u.test(text.replaceAll('\n', '')) &&
    new TextEncoder().encode(text).length <= MAX_PROMPT_BYTES
  );
}

type Phase = 'sending' | 'stopping' | 'force' | 'forcing' | 'confirming';

export interface FixtureComposerState {
  draft: string;
  setDraft: (text: string) => void;
  phase?: Phase;
  resuming: boolean;
  resume?: () => void;
  blocked: boolean;
  draftOnly: boolean;
  firstMessage?: boolean;
  uncertain: boolean;
  canRefresh: boolean;
  submit: () => void;
  interrupt: () => void;
}

// Capture the exact bounded rows before merging text for display. Even a
// same-ID successor cannot replace the original interruption or its events.
export function bindOrdinaryResume(history: ChatHistory, contextId: string) {
  if (
    history.turns.filter((t) => t.contextId === contextId).at(-1)?.status !==
    'interrupted'
  )
    return undefined;
  return ordinaryResumeFor(history, contextId);
}

type OrdinaryBinding = ReturnType<typeof bindOrdinaryResume>;

interface OrdinaryView {
  records: ChatContextRecord[];
  exampleSelected: boolean;
  pending: boolean;
  hasSource: boolean;
  current: () => boolean;
  onFirst: () => void;
  title: (prompt: string) => string | null;
}

interface ChildAction {
  start: ChildStart;
  view: OrdinaryView;
}

// Keep the role chosen at dispatch through terminal verification. A captured
// session or a spent seed cannot turn the first job into a continuation.
type PeerRole =
  | 'ordinary'
  | 'first'
  | 'firstWithEstablished'
  | 'firstWithFirst'
  | 'firstWithFirstAndEstablished'
  | 'established';

function permitsFirst(role?: PeerRole) {
  return role === 'firstWithFirst' || role === 'firstWithFirstAndEstablished';
}
function permitsEstablished(role?: PeerRole) {
  return (
    role === 'established' ||
    role === 'firstWithEstablished' ||
    role === 'firstWithFirstAndEstablished'
  );
}
function isFirst(role?: PeerRole) {
  return (
    role === 'first' || role === 'firstWithEstablished' || permitsFirst(role)
  );
}
function childRole(
  history: ChatHistory,
  contextId: string,
  pending: boolean,
  resuming: boolean,
): PeerRole | undefined {
  if (pending) {
    if (resuming) return undefined;
    const permissions: PeerRole[] = [];
    if (ordinaryChildFirstWithEstablishedFor(history, contextId, 'first'))
      permissions.push('firstWithEstablished');
    if (ordinaryChildFirstWithFirstFor(history, contextId, 'first'))
      permissions.push('firstWithFirst');
    if (
      ordinaryChildFirstWithFirstAndEstablishedFor(history, contextId, 'first')
    )
      permissions.push('firstWithFirstAndEstablished');
    if (ordinaryChildOrdinaryOnlyFor(history, contextId, 'first'))
      permissions.push('first');
    return permissions.length === 1 ? permissions[0] : undefined;
  }
  return ordinaryChildPairedFor(
    history,
    contextId,
    resuming ? 'resume' : 'send',
  )
    ? 'established'
    : undefined;
}

// Freeze the eligible pending peers before spending this job's grant.
// A later read may remove a peer, but can never introduce a new one.
function firstPeers(
  history: ChatHistory,
  tabs: ChatContextRecord[],
  owner: string,
) {
  return new Set(
    tabs
      .filter(
        (t) =>
          t.id !== owner &&
          t.forkSession &&
          permitsFirst(childRole(history, t.id, true, false)) &&
          ordinaryChildFor(history, t.id, 'first'),
      )
      .map((t) => t.id),
  );
}

function compatible(
  running: { role?: PeerRole; phase: Phase; firstPeers?: ReadonlySet<string> },
  contextId: string,
  incoming?: PeerRole,
) {
  return (
    running.phase !== 'confirming' &&
    !!running.role &&
    !!incoming &&
    (running.role === 'ordinary' ||
      incoming === 'ordinary' ||
      (running.role === 'established' && permitsEstablished(incoming)) ||
      (incoming === 'established' && permitsEstablished(running.role)) ||
      (permitsFirst(running.role) &&
        permitsFirst(incoming) &&
        running.firstPeers?.has(contextId) === true))
  );
}

// A sibling can observe an authorized claim before the first turn or
// title exists. Verify actual committed tabs against the last verified
// read for every child, never against a prediction made at dispatch.
function sameChildTabs(
  jobs: ReadonlyMap<string, Send>,
  actual: ChatContextRecord[],
  history: ChatHistory,
  detached?: string,
) {
  return [...jobs.values()].every(({ child }) => {
    if (!child) return true;
    const expected = child.tabs.filter((tab) => tab.id !== detached);
    return (
      actual.length === expected.length &&
      actual.every((tab, index) => {
        const prior = expected[index];
        // validOrdinarySeeds also requires a fully cleared tuple and
        // refuses any inserted turn whose tab still holds the seed.
        const claimed =
          prior.forkSession &&
          tab.forkSession === false &&
          jobs.get(prior.id)?.child?.pending;
        // A title changes only on insertion, never on a claim alone.
        // verifyProgress already tied every new row to its own submitted text.
        const first = history.turns.find((row) => row.contextId === prior.id)
          ?.events[0]?.event;
        const label =
          prior.label === 'Untitled' &&
          first?.kind === 'user_message' &&
          !child.previousTurns.has(prior.id)
            ? child.title(first.text)
            : prior.label;
        return (
          tab.id === prior.id &&
          tab.position === prior.position &&
          tab.label === label &&
          tab.createdAt === prior.createdAt &&
          tab.workspaceId === prior.workspaceId &&
          (claimed ||
            (!!tab.forkSession === !!prior.forkSession &&
              tab.initialSessionId === prior.initialSessionId &&
              (tab.initialHarness ?? null) === (prior.initialHarness ?? null) &&
              (tab.initialModel ?? null) === (prior.initialModel ?? null)))
        );
      })
    );
  });
}

// A first message can change a tab's title, never its identity or position.
function membership(tabs: ChatContextRecord[]) {
  return JSON.stringify(
    tabs.map((t) => [t.id, t.workspaceId, t.position, t.createdAt]),
  );
}

interface Send {
  original?: ChatHistory;
  child?: {
    tabs: ChatContextRecord[];
    pending: boolean;
    previousTurns: Set<string>;
    title: OrdinaryView['title'];
  };
  witnessedId?: string;
  base?: ChatHistory;
  role?: PeerRole;
  firstPeers?: ReadonlySet<string>;
  // An ordinary peer can be observed after its insertion but before its
  // public frame while the first owner is being confirmed.
  alongsideFirst?: boolean;
  settle?: (history?: ChatHistory) => void;
  committed?: ChatHistory;
  finished?: Promise<ChatHistory | undefined>;
  forceOnStart?: boolean;
  resume?: FixtureResume;
  fork?: ForkSource;
  resuming: boolean;
  reportedSession?: string;
  waitingForRead?: boolean;
  contextId: string;
  prompt: string;
  controller: AbortController;
  phase: Phase;
  timer?: number;
  reply: FixtureReply;
}

// The sibling's read can observe the child between insertion and session
// capture, before its started frame. Only that exact run can later claim it.
function matchesOwner(send: Send, row: ChatHistory['turns'][number]) {
  const id = send.reply.turnId ?? send.witnessedId;
  return id
    ? id === row.id
    : !!send.role &&
        (!!send.child || !!send.alongsideFirst) &&
        row.status === 'streaming';
}

function advanceHistory(
  jobs: ReadonlyMap<string, Send>,
  history: ChatHistory,
  tabs: ChatContextRecord[],
) {
  for (const job of jobs.values()) {
    if (!job.reply.turnId && (job.child || job.alongsideFirst) && job.role) {
      job.witnessedId ??= history.turns.find(
        (t) => t.contextId === job.contextId && t.status === 'streaming',
      )?.id;
    }
    job.base = structuredClone(history);
    if (job.child) {
      job.child.tabs = structuredClone(tabs);
      for (const row of history.turns)
        if (row.contextId) job.child.previousTurns.add(row.contextId);
    }
  }
}

interface Preview {
  resuming: boolean;
  role?: PeerRole;
  firstPeers?: ReadonlySet<string>;
  turn: RenderedTurn;
  owner: string;
  phase: Phase;
}

function project(send: Send): Preview {
  const { contextId, prompt, phase, reply } = send;
  const turn: RenderedTurn = {
    contextId,
    turnId: reply.turnId ?? reply.owner,
    status: 'streaming',
    mode: send.resume?.mode ?? 'default',
    events: [{ kind: 'user_message', text: prompt }],
  };
  if (reply.text) turn.events.push({ kind: 'text', delta: reply.text });
  return {
    turn,
    owner: reply.owner,
    phase,
    resuming: send.resuming,
    role: send.role,
    firstPeers: send.firstPeers,
  };
}

// Preserve every previously verified row. A live sibling may append
// fragments and settle while this read is pending, but never replace
// history or introduce an unrelated row. Rust checks the retained ledger.
function verifyProgress(
  base: ChatHistory,
  history: ChatHistory,
  jobs: ReadonlyMap<string, Send>,
  detached?: string,
) {
  const prefix = base.turns.filter((t) => t.contextId !== detached);
  if (history.turns.length < prefix.length) return false;
  return history.turns.every((row, i) => {
    const prior = prefix[i];
    if (prior && prior.status !== 'streaming')
      return JSON.stringify(prior) === JSON.stringify(row);
    if (!row.contextId || row.contextId === detached) return false;
    const owner = jobs.get(row.contextId);
    const first = row.events[0]?.event;
    if (
      !owner ||
      !matchesOwner(owner, row) ||
      first?.kind !== 'user_message' ||
      first.text !== owner.prompt
    )
      return false;
    if (!prior) return true;
    return (
      JSON.stringify(prior) ===
      JSON.stringify({
        ...row,
        status: prior.status,
        endedAt: prior.endedAt,
        events: row.events.slice(0, prior.events.length),
      })
    );
  });
}

// Reading a sibling during a send can return a shorter prefix than the UI has
// already received. Reconcile only the exact turn that just settled.
async function confirmTurn(
  workspaceId: string,
  send: Send,
  ordinary: boolean,
  jobs: ReadonlyMap<string, Send>,
): Promise<{
  turn: RenderedTurn;
  tab: ChatContextRecord;
  history: ChatHistory;
  verifiedTabs?: ChatContextRecord[];
  members: string;
}> {
  const { contextId, reply, controller } = send;
  const tabs = await invoke('chat:contexts:list', { workspaceId });
  const tab = tabs.find(
    (row) => row.workspaceId === workspaceId && row.id === contextId,
  );
  if (controller.signal.aborted || !tab)
    throw new Error('Conversation changed');
  const history = await invoke('chat:history', { workspaceId });
  const rows = history.turns.filter((row) => row.id === reply.turnId);
  const [turn] = historyToTurns({ turns: rows });
  if (
    rows.length !== 1 ||
    controller.signal.aborted ||
    (ordinary &&
      (!validOrdinaryHistory(tabs, history, jobs) ||
        rows[0].sessionId !== null ||
        tab.forkSession ||
        history.turns.filter((t) => t.contextId === contextId).at(-1)?.id !==
          reply.turnId ||
        rows[0].events.length !==
          reply.deltas + (reply.terminal === 'error' ? 2 : 1))) ||
    (ordinary &&
      (!send.base ||
        !verifyProgress(send.base, history, jobs) ||
        !sameChildTabs(jobs, tabs, history))) ||
    (ordinary &&
      send.original &&
      ordinaryScopeChanged(history, send.original)) ||
    (ordinary &&
      send.resume &&
      history.turns.filter((row) => row.contextId === contextId).at(-2)?.id !==
        send.resume.sourceTurnId) ||
    rows[0].workspaceId !== workspaceId ||
    turn.contextId !== contextId ||
    (send.resume && !matchesFixtureResume(send.resume, turn)) ||
    turn.status === 'streaming' ||
    (turn.status === 'error') !== (reply.terminal === 'error') ||
    turn.events[0]?.kind !== 'user_message' ||
    turn.events[0].text !== send.prompt ||
    (turn.events.find((e) => e.kind === 'text')?.delta ?? '') !== reply.text
  )
    throw new Error('Could not confirm the saved reply');
  // With a peer, the exact spent tuple and terminal row prove the
  // result even while the next edit or Send is unavailable.
  if (
    send.child &&
    ((!send.role &&
      (!ordinaryEditFor(history, send.original) ||
        !ordinaryChildFor(history, contextId, 'send') ||
        !!ordinaryChildFor(history, contextId, 'resume') !==
          (turn.status === 'interrupted'))) ||
      ordinaryChildFor(history, contextId, 'first') ||
      ordinarySendFor(history, contextId) ||
      ordinaryResumeFor(history, contextId))
  )
    throw new Error('Could not confirm the child conversation');
  if (send.fork) {
    const local = history.turns.filter((row) => row.contextId === contextId);
    const saved = forkSource(tab, tab.position, turn);
    if (
      !saved ||
      saved.pending ||
      saved.parent !== send.fork.parent ||
      saved.inherited !== send.fork.inherited ||
      (saved.sessionId ?? '') !== send.reportedSession ||
      turn.mode !== 'default' ||
      local.at(-1)?.id !== turn.turnId ||
      (local.at(-2)?.id ?? null) !== send.fork.latestTurnId
    )
      throw new Error('Could not confirm forked conversation');
  }
  return {
    turn,
    tab,
    history,
    verifiedTabs: ordinary ? tabs : undefined,
    members: membership(tabs),
  };
}

export function useFixtureChatStream(
  workspaceId: string | null,
  retry: number,
  onCommit: (
    turn: RenderedTurn,
    tab: ChatContextRecord,
    history: ChatHistory,
    verifiedTabs?: ChatContextRecord[],
  ) => void,
  ordinary = false,
) {
  const jobs = useRef(new Map<string, Send>()).current;
  const serial = useRef(0);
  const latest = useRef<{ history: ChatHistory; members: string }>();
  // Native list and history share a ticket. Another list or start would
  // invalidate it, so serialize just these short reads, never the streams.
  const confirmation = useRef<Promise<void> | null>(null);
  const serialize = <T>(read: () => Promise<T>) => {
    const next = confirmation.current
      ? confirmation.current.then(read)
      : read();
    const release = () => {
      if (confirmation.current === barrier) confirmation.current = null;
    };
    const barrier = next.then(release, release);
    confirmation.current = barrier;
    return next;
  };
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [drafts, setDrafts] = useState(() => new Map<string, string>());
  const [uncertain, setUncertain] = useState(() => new Set<string>());

  // Tab selection keeps jobs attached. Leaving the workspace retires them all
  // before abort callbacks can update a later mount of this same workspace.
  useLayoutEffect(() => {
    if (!workspaceId) return;
    setPreviews([]);
    setUncertain(new Set());
    return () => {
      const departing = Array.from(jobs.values());
      jobs.clear();
      latest.current = undefined;
      confirmation.current = null;
      for (const send of departing) {
        window.clearTimeout(send.timer);
        send.controller.abort();
        send.settle?.();
      }
    };
  }, [workspaceId, retry, jobs]);

  const publish = () => setPreviews(Array.from(jobs.values(), project));
  const setDraft = (contextId: string, text: string) => {
    setDrafts((current) =>
      new Map(current).set(workspaceId + ':' + contextId, text),
    );
  };

  const forceForClose = (send: Send) => {
    if (
      !workspaceId ||
      jobs.get(send.contextId) !== send ||
      send.reply.terminal ||
      send.phase === 'forcing'
    )
      return;
    if (!send.reply.turnId && !send.witnessedId) {
      // The stream may still be waiting on event registration. Force only
      // once its own started frame confirms admission.
      send.forceOnStart = true;
      return;
    }
    window.clearTimeout(send.timer);
    send.phase = 'forcing';
    publish();
    void invoke('turn:forceInterruptContext', {
      workspaceId,
      contextId: send.contextId,
    }).catch(() => {
      if (jobs.get(send.contextId) === send && !send.reply.terminal)
        send.controller.abort();
    });
  };

  const submit = async (
    contextId: string,
    prompt: string,
    resume?: FixtureResume,
    fork?: ForkSource,
    resuming = false,
    ordinaryBinding?: OrdinaryBinding,
    history?: ChatHistory,
    child?: ChildAction,
    scopedStart?: ChildStart,
  ): Promise<void> => {
    const role =
      ordinary && history
        ? child
          ? childRole(history, contextId, child.view.pending, resuming)
          : scopedStart ||
              (resuming && ordinaryBinding && scopedOrdinarySends())
            ? 'ordinary'
            : undefined
        : undefined;

    if (
      !workspaceId ||
      !contextId ||
      jobs.has(contextId) ||
      jobs.size >= 2 ||
      (ordinary &&
        (confirmation.current ||
          [...jobs.values()].some(
            (job) => !compatible(job, contextId, role),
          ))) ||
      (ordinary &&
        (fork ||
          !history ||
          uncertain.size ||
          (resuming &&
            ((!child && !ordinaryBinding) || resume?.sessionId !== null)))) ||
      uncertain.has(contextId) ||
      !validFixturePrompt(prompt)
    )
      return;
    const selector =
      fork && selectForkIntent(fork.pending, fork.latestTurnId, resuming);
    if (fork && (!selector || (resuming && !fork.canResume))) return;
    const owner = 'pending:' + ++serial.current;
    const send: Send = {
      original: history,
      base: history && structuredClone(history),
      role,
      firstPeers:
        permitsFirst(role) && child && history
          ? firstPeers(history, child.view.records, contextId)
          : undefined,
      child:
        child && history
          ? {
              previousTurns: new Set(
                history.turns.flatMap((row) =>
                  row.contextId ? [row.contextId] : [],
                ),
              ),
              title: child.view.title,
              tabs: structuredClone(child.view.records),
              pending: child.view.pending,
            }
          : undefined,
      resume,
      fork,
      resuming,
      contextId,
      prompt,
      controller: new AbortController(),
      reply: pendingReply(owner),
      phase: 'sending',
    };
    if (ordinary)
      send.finished = new Promise((resolve) => {
        send.settle = resolve;
      });
    for (const peer of jobs.values()) {
      if (isFirst(role)) peer.alongsideFirst = true;
      if (isFirst(peer.role)) send.alongsideFirst = true;
    }
    jobs.set(contextId, send);
    publish();
    const current = () => jobs.get(contextId) === send;
    try {
      const arg = {
        workspaceId,
        contextId,
        prompt,
        attachments: [],
        sessionId: fork?.sessionId ?? resume?.sessionId ?? null,
      };
      const onChunk = (chunk: TurnStreamChunk) => {
        if (!current()) return;
        if (send.controller.signal.aborted) return;
        if (
          ordinary &&
          chunk.kind === 'started' &&
          ((send.witnessedId
            ? send.witnessedId !== chunk.turnId
            : send.base?.turns.some((t) => t.id === chunk.turnId)) ||
            [...jobs.values()].some(
              (j) =>
                j !== send &&
                (j.reply.turnId ?? j.witnessedId) === chunk.turnId,
            ))
        )
          throw new Error('Reused offline turn identity');
        if (
          ordinary &&
          chunk.kind === 'event' &&
          chunk.event.kind === 'text' &&
          chunk.event.delta !== DEVELOPMENT_REPLY[send.reply.deltas]
        )
          throw new Error('Unexpected offline reply fragment');
        let frame = resume ? fixtureResumeFrame(resume, chunk) : chunk;
        if (fork && chunk.kind === 'started') {
          if (
            chunk.turnId === fork.latestTurnId ||
            !validForkSession(fork, contextId, chunk.sessionId)
          ) {
            send.controller.abort();
            return;
          }
          send.reportedSession = chunk.sessionId;
          frame = { ...chunk, sessionId: '' };
        }
        const reply = reduceFixtureReply(send.reply, owner, frame);
        if (!reply) {
          if (!fork) throw new Error('Unexpected offline chat frame');
          send.controller.abort();
          return;
        }
        send.reply = reply;
        if (chunk.kind === 'started' && send.forceOnStart) forceForClose(send);
        // Keep a rejected draft until the sidecar confirms durable admission.
        if (chunk.kind === 'started' && !send.resuming) {
          const key = workspaceId + ':' + contextId;
          setDrafts((current) =>
            current.get(key) === prompt
              ? new Map(current).set(key, '')
              : current,
          );
        }
        if (reply.terminal) {
          window.clearTimeout(send.timer);
          send.phase = 'confirming';
        }
        publish();
      };
      const options = { signal: send.controller.signal };
      if (child) {
        if (child.view.pending) child.view.onFirst();
        await child.start(arg, onChunk, options);
      } else if (selector) {
        while (confirmation.current) {
          send.waitingForRead = true;
          await confirmation.current;
          if (!current() || send.controller.signal.aborted) return;
        }
        send.waitingForRead = false;
        await startFixtureForkStream(arg, selector, onChunk, options);
      } else if (resume) {
        const start = ordinary ? ordinaryBinding : resumeFixtureChat;
        if (!start) throw new Error('Offline Resume unavailable');
        await start(arg, resume.sourceTurnId, onChunk, options);
      } else if (scopedStart) {
        await scopedStart(arg, onChunk, options);
      } else {
        await subscribeStream('turn:start', arg, onChunk, options);
      }
      if (!current()) return;
      if (send.controller.signal.aborted || !send.reply.terminal)
        throw new Error('Incomplete reply');
      const read = async () => {
        if (!current()) return;
        const committed = await confirmTurn(workspaceId, send, ordinary, jobs);
        if (current()) {
          // A later confirmation must use the newest authenticated prefix,
          // including any earlier terminal or partial sibling row.
          if (committed.verifiedTabs) {
            latest.current = committed;
            advanceHistory(jobs, committed.history, committed.verifiedTabs);
          }
          onCommit(
            committed.turn,
            committed.tab,
            committed.history,
            committed.verifiedTabs,
          );
          send.committed = committed.history;
        }
      };
      if (fork || ordinary) await serialize(read);
      else await read();
    } catch {
      if (current()) setUncertain((ids) => new Set(ids).add(contextId));
    } finally {
      if (current()) {
        jobs.delete(contextId);
        send.settle?.(send.committed);
        window.clearTimeout(send.timer);
        publish();
      }
    }
  };

  const interrupt = (contextId: string, owner: string) => {
    const send = jobs.get(contextId);
    if (
      !workspaceId ||
      !send ||
      send.reply.owner !== owner ||
      (send.phase !== 'sending' && send.phase !== 'force')
    )
      return;
    if (send.waitingForRead) {
      // There is no native owner to interrupt. Retire this exact reservation
      // synchronously, leaving the saved draft and unclaimed seed intact.
      jobs.delete(contextId);
      send.controller.abort();
      publish();
      return;
    }
    if (
      (isFirst(send.role) || send.alongsideFirst) &&
      !send.reply.turnId &&
      !send.witnessedId
    ) {
      // Registration may not have reached the supervisor. The exact
      // stream signal cancels even in that window. Re-read before retry.
      send.controller.abort();
      return;
    }
    const force = send.phase === 'force';
    send.phase = force ? 'forcing' : 'stopping';
    if (!force) {
      send.timer = window.setTimeout(() => {
        if (jobs.get(contextId) !== send || send.phase !== 'stopping') return;
        send.phase = 'force';
        publish();
      }, FORCE_DELAY);
    }
    publish();
    void invoke(
      force ? 'turn:forceInterruptContext' : 'turn:interruptContext',
      { workspaceId, contextId },
    ).catch(() => {
      // A late command failure cannot retire a successor or a committed turn.
      if (jobs.get(contextId) === send && send.phase === 'forcing' && force)
        send.controller.abort();
    });
  };

  return {
    turns: previews.map((p) => p.turn),
    hasUnconfirmed: uncertain.size > 0,
    discardDraft(contextId: string) {
      setDrafts((current) => {
        const next = new Map(current);
        next.delete(workspaceId + ':' + contextId);
        return next;
      });
    },
    captureClose(contextId: string, tabs?: ChatContextRecord[]) {
      const send = jobs.get(contextId);
      if (!workspaceId || !ordinary || !send?.finished || !tabs)
        return undefined;
      const members = membership(tabs);
      const duringFirst = isFirst(send.role) || send.alongsideFirst;
      return async (original: ChatHistory, current: () => boolean) => {
        if (!current() || (jobs.has(contextId) && jobs.get(contextId) !== send))
          throw new Error('Stale close');
        // A first-message close confirms an active interruption, never
        // permission to detach a job that settled while the dialog was up.
        if (duringFirst && (send.reply.terminal || !jobs.has(contextId)))
          return false;
        if (duringFirst && !send.reply.turnId && !send.witnessedId) {
          // No committed target to detach. Cancel the exact reservation
          // and require fresh confirmation after the outcome is known.
          send.controller.abort();
          return false;
        }
        forceForClose(send);
        const committed = await send.finished;
        const turnId = send.reply.turnId;
        if (!current() || !turnId || !committed || !send.base)
          throw new Error('Missing terminal read');
        const target = send.base.turns
          .filter((row) => row.contextId === contextId)
          .at(-1);
        if (!target || target.id !== turnId || target.status === 'streaming')
          throw new Error('Missing terminal turn');
        if (duringFirst && target.status !== 'interrupted') return false;
        // A sibling may have settled while the dialog was open or Force
        // was in flight. Select and consume authority inside the read queue
        // so that another confirmation cannot invalidate the chosen read.
        return serialize(async () => {
          const view = latest.current;
          const row = view?.history.turns
            .filter((t) => t.contextId === contextId)
            .at(-1);
          if (
            !current() ||
            jobs.has(contextId) ||
            !view ||
            view.members !== members ||
            JSON.stringify(row) !== JSON.stringify(target)
          )
            throw new Error('Stale close');
          const previous = view.history;
          const busy = jobs.size > 0;
          const edit = busy
            ? ordinaryCloseFor(previous, original, contextId, turnId)
            : ordinaryEditFor(previous, original);
          if (!edit) throw new Error('Missing tab binding');
          await edit('chat:contexts:close', { contextId });
          if (!current()) throw new Error('Stale close');
          if (!busy) return;
          // Read back in place. A full tab reload would retire the sibling.
          const records = await invoke('chat:contexts:list', { workspaceId });
          if (!current()) throw new Error('Stale close');
          const history = await invoke('chat:history', { workspaceId });
          if (
            !current() ||
            ordinaryScopeChanged(history, previous) ||
            membership(records) !==
              membership(tabs.filter((t) => t.id !== contextId)) ||
            !validOrdinaryHistory(records, history, jobs) ||
            !verifyProgress(previous, history, jobs, contextId) ||
            !sameChildTabs(jobs, records, history, contextId)
          )
            throw new Error('Could not confirm close');
          advanceHistory(jobs, history, records);
          return { records, history, previous };
        });
      };
    },
    markUncertain(contextId: string) {
      setUncertain((ids) => new Set(ids).add(contextId));
    },
    composer(
      contextId: string,
      busy: boolean,
      source: FixtureResume | null,
      fork?: ForkSource,
      history?: ChatHistory,
      editing = false,
      view?: OrdinaryView,
    ): FixtureComposerState {
      // Capture the exact private callbacks while this tab and read are current.
      // A pending tab without a live grant remains draft-only.
      const firstMessage = !!view?.pending;
      const child =
        history &&
        view &&
        !view.exampleSelected &&
        (!firstMessage || view.hasSource)
          ? ordinaryChildFor(
              history,
              contextId,
              firstMessage ? 'first' : 'send',
            )
          : undefined;
      const childResume =
        history &&
        child &&
        source &&
        !firstMessage &&
        (!previews.length ||
          ordinaryChildPairedFor(history, contextId, 'resume'))
          ? ordinaryChildFor(history, contextId, 'resume')
          : undefined;
      const ordinaryBinding =
        history && source && !child
          ? bindOrdinaryResume(history, contextId)
          : undefined;
      const draftOnly =
        ordinary && (!view || view.exampleSelected || (firstMessage && !child));
      const scopedStart =
        ordinary && history && !child && !draftOnly
          ? ordinarySendFor(history, contextId)
          : undefined;
      const role =
        child && history
          ? childRole(history, contextId, firstMessage, false)
          : scopedStart
            ? 'ordinary'
            : undefined;
      const blocked =
        ordinary &&
        (draftOnly ||
          editing ||
          previews.length >= 2 ||
          previews.some((p) => !compatible(p, contextId, role)) ||
          (!child && scopedOrdinarySends() && !scopedStart));
      // A competing child or a full workspace temporarily suppresses
      // the first-message action without orphaning the pending seed.
      const waitingForFirst =
        firstMessage && view?.hasSource && previews.length > 0 && blocked;
      const preview = previews.find((p) => p.turn.contextId === contextId);
      const failed = ordinary
        ? !preview && uncertain.size > 0
        : uncertain.has(contextId);
      const draft = drafts.get(workspaceId + ':' + contextId) ?? '';
      return {
        draft,
        setDraft: (text: string) => setDraft(contextId, text),
        phase: preview?.phase,
        resuming: preview?.resuming ?? false,
        resume:
          (source || fork?.canResume) &&
          !busy &&
          !blocked &&
          !preview &&
          (!ordinary || !!ordinaryBinding || !!childResume) &&
          !failed
            ? () => {
                if (ordinary && !view?.current()) return;
                void submit(
                  contextId,
                  RESUME_PROMPT,
                  source ?? undefined,
                  fork,
                  true,
                  ordinaryBinding,
                  history,
                  childResume && view
                    ? { start: childResume, view }
                    : undefined,
                );
              }
            : undefined,
        firstMessage: firstMessage && (!!child || waitingForFirst),
        blocked,
        draftOnly: draftOnly && !waitingForFirst,
        uncertain: failed || (busy && !preview),
        canRefresh: previews.length === 0,
        submit: () => {
          if (!busy && !blocked && (!ordinary || view?.current()))
            void submit(
              contextId,
              draft,
              undefined,
              fork,
              false,
              undefined,
              history,
              child && view ? { start: child, view } : undefined,
              scopedStart,
            );
        },
        interrupt: () => {
          if (preview) interrupt(contextId, preview.owner);
        },
      };
    },
  };
}
