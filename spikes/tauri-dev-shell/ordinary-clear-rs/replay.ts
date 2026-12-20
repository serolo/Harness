import type { ChatContextRecord, TurnRecord } from '@shared/models';
import {
  decideChatAction,
  type ChatAction,
} from '../../../src/main/tauri/devShellChatActions';
import { UUID } from '../../../src/main/tauri/devShellChatEditPolicy';
import {
  validPrompt,
  type StreamWorkspace,
} from '../../../src/main/tauri/devShellChatStreamStore';
import {
  ordinaryClearTargets,
  ordinaryHistory,
  unrevertedTurns,
} from '../../../src/main/tauri/devShellOrdinaryClear';
import {
  ordinaryTitleEligible,
  validOrdinaryTab,
  ordinaryTabTurns,
} from '../../../src/main/tauri/devShellOrdinaryTabs';
import { prepareOrdinaryResume } from '../../../src/main/tauri/devShellOrdinaryResume';

type Sample = {
  tabs: ChatContextRecord[];
  turns: (TurnRecord & { stamp: number | null })[];
  status: StreamWorkspace['status'];
  stamp: number;
} & (
  | { scope: 'context'; contextId: string }
  | { scope: 'workspace'; contextId: null }
);

const workspaceId = 'dev-workspace';
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const uuid = (id: unknown) => typeof id === 'string' && UUID.test(id);

// Replay only the fields used by pure decisions. Each turn carries one
// projected user message. Raw event validation belongs to the SQLite suite.
function valid(input: Sample) {
  const { tabs, turns, scope, contextId, stamp, status } = input;
  if (
    Object.keys(input).length !== 6 ||
    !positive(stamp) ||
    !['idle', 'working', 'needs_attention'].includes(status) ||
    !(scope === 'workspace'
      ? contextId === null
      : scope === 'context' && uuid(contextId)) ||
    !Array.isArray(tabs) ||
    !tabs.length ||
    tabs.length > 8 ||
    !Array.isArray(turns) ||
    turns.length > 32
  )
    return false;

  const ids = new Set(tabs.map((tab) => tab.id));
  if (
    ids.size !== tabs.length ||
    tabs.some(
      (tab, i) =>
        Object.keys(tab).length !== 9 ||
        !uuid(tab.id) ||
        !validOrdinaryTab(tab, tabs[i - 1]?.position ?? -1) ||
        !positive(tab.createdAt) ||
        tab.forkSession !== false,
    )
  )
    return false;
  const used = new Set(ids);
  for (const [index, turn] of turns.entries()) {
    const message = turn.events[0].event;
    if (
      Object.keys(turn).length !== 11 ||
      !uuid(turn.id) ||
      used.has(turn.id) ||
      turn.idx !== index ||
      turn.workspaceId !== workspaceId ||
      !(
        turn.contextId === null ||
        (turn.contextId && ids.has(turn.contextId))
      ) ||
      turn.mode !== 'default' ||
      turn.sessionId !== null ||
      turn.harness !== null ||
      turn.model !== null ||
      !(turn.stamp === null || positive(turn.stamp)) ||
      !['completed', 'interrupted', 'error', 'streaming'].includes(
        turn.status,
      ) ||
      (turn.status === 'streaming' &&
        (turn.stamp !== null ||
          turn.contextId === null ||
          index !== turns.length - 1)) ||
      !Array.isArray(turn.events) ||
      turn.events.length !== 1 ||
      message.kind !== 'user_message' ||
      !validPrompt(message.text)
    )
      return false;
    used.add(turn.id);
  }
  return true;
}

export function replay(encoded: string): string {
  try {
    if (
      typeof encoded !== 'string' ||
      new TextEncoder().encode(encoded).length > 65536
    )
      return '';
    const input: Sample = JSON.parse(encoded);
    if (!valid(input)) return '';
    const { tabs, turns, status, stamp } = input;
    const cleared = new Map<string, number>();
    for (const t of turns) if (t.stamp !== null) cleared.set(t.id, t.stamp);
    const ws = { tabs, turns, status, cleared };
    const action: ChatAction =
      input.scope === 'context'
        ? { kind: 'context', workspaceId, contextId: input.contextId }
        : { kind: 'workspace', workspaceId };
    const targets = ordinaryClearTargets(ws, action) ?? [];
    // Tauri 27 allows clearing an idle sibling during a stream. Cross-check
    // target identity only where both implementations authorize a quiet read.
    if (
      status === 'idle' &&
      !turns.some((turn) => turn.status === 'streaming')
    ) {
      const fixture = decideChatAction({
        action,
        provider: 'codex',
        tabs,
        turns: turns.map((t) => ({
          ...t,
          contextId: t.contextId ?? null,
          harness: null,
          model: null,
          revertedAt: t.stamp,
          text: 'synthetic',
        })),
      });
      if (JSON.stringify(targets) !== JSON.stringify(fixture?.affected ?? []))
        return '';
    }
    for (const id of targets) cleared.set(id, stamp);
    const history = ordinaryHistory(ws);
    const visible = history.turns;
    const resume = tabs.map((tab) => {
      const rows = ordinaryTabTurns(visible, tab.id);
      return (
        prepareOrdinaryResume(rows, tab.id, rows.at(-1)?.id ?? '', null)
          ?.sourceTurnId ?? null
      );
    });
    return JSON.stringify([
      targets.length > 0,
      targets,
      turns.map((t) => t.id),
      turns.map((t) => cleared.get(t.id) ?? null),
      visible.map((t) => t.id),
      history.ordinaryDetached === true,
      resume,
      tabs.map((tab) => ordinaryTitleEligible(tab, unrevertedTurns(ws))),
      ws.turns.length,
    ]);
  } catch {
    return '';
  }
}
