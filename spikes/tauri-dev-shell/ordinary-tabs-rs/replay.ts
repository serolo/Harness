import type { ChatContextRecord, TurnRecord } from '@shared/models';
import {
  closedChatTab,
  createdChatTab,
  restoreChatTab,
  chatTabLabel,
} from '../../../src/renderer/features/chat/chatTabSelection';
import {
  ordinaryChatTitle,
  validPrompt,
} from '../../../src/main/tauri/devShellChatStreamStore';
import {
  UUID,
  validLabel,
} from '../../../src/main/tauri/devShellChatEditPolicy';
import {
  ordinaryEditAllowed,
  validOrdinaryTab,
  ordinaryTitleEligible,
  ordinaryTabTurns,
  visibleOrdinaryTurns,
} from '../../../src/main/tauri/devShellOrdinaryTabs';
import { prepareOrdinaryResume } from '../../../src/main/tauri/devShellOrdinaryResume';

interface Sample {
  tabs: ChatContextRecord[];
  turns: TurnRecord[];
  activeId: string | null;
  closedId: string;
  createdId: string;
  draft: string;
  prompt: string;
  source: string;
  session?: string | null;
}

// Rust Anything can perturb the serialized argument. Reject malformed data
// before calling helpers intended to operate on validated database rows.
export function replay(encoded: string): string {
  try {
    if (
      typeof encoded !== 'string' ||
      new TextEncoder().encode(encoded).length > 65536
    )
      return '';
    const {
      tabs,
      turns,
      activeId,
      closedId,
      createdId,
      draft,
      prompt,
      source,
      session,
    }: Sample = JSON.parse(encoded);
    if (
      !Array.isArray(tabs) ||
      !tabs.length ||
      tabs.length > 8 ||
      !Array.isArray(turns) ||
      turns.length > 32 ||
      !validLabel(draft) ||
      typeof prompt !== 'string' ||
      !validPrompt(prompt) ||
      ![closedId, createdId, source].every(
        (id) => typeof id === 'string' && UUID.test(id),
      ) ||
      !(
        activeId === null ||
        (typeof activeId === 'string' && UUID.test(activeId))
      )
    )
      return '';
    const ids = tabs.map((t) => t.id);
    if (
      new Set(ids).size !== tabs.length ||
      ids.includes(createdId) ||
      tabs.some(
        (t, i) =>
          !validOrdinaryTab(t, tabs[i - 1]?.position ?? -1) ||
          typeof t.id !== 'string' ||
          !UUID.test(t.id) ||
          !Number.isSafeInteger(t.createdAt) ||
          t.createdAt <= 0 ||
          t.forkSession !== false ||
          Object.keys(t).length !== 9,
      )
    )
      return '';
    if (
      turns.some(
        (t, i) =>
          typeof t.id !== 'string' ||
          !UUID.test(t.id) ||
          (t.contextId !== null && !ids.includes(t.contextId!)) ||
          !Number.isSafeInteger(t.idx) ||
          t.idx < 0 ||
          t.idx > 31 ||
          t.idx <= (turns[i - 1]?.idx ?? -1) ||
          !Array.isArray(t.events) ||
          t.events.length !== 1 ||
          t.events[0].event.kind !== 'user_message' ||
          typeof t.events[0].event.text !== 'string',
      )
    )
      return '';

    const restored = restoreChatTab(ids, activeId)!;
    const tab = tabs.find((t) => t.id === restored)!;
    const closed = closedChatTab(ids, restored, closedId);
    const remaining = closed.ids.length
      ? closed
      : createdChatTab([], createdId);
    const visible = visibleOrdinaryTurns(turns, tabs);
    const selected = ordinaryTabTurns(visible, restored);
    const offer = prepareOrdinaryResume(
      selected,
      restored,
      selected.at(-1)?.id ?? '',
      null,
    );
    const accepted = prepareOrdinaryResume(selected, restored, source, session);
    return JSON.stringify([
      restored,
      remaining.activeId,
      remaining.ids,
      chatTabLabel(draft),
      ordinaryEditAllowed(
        { kind: 'create', workspaceId: 'dev-workspace', label: 'Untitled' },
        tabs,
      ),
      ordinaryEditAllowed({ kind: 'close', contextId: closedId }, tabs),
      ordinaryTitleEligible(tab, visible)
        ? ordinaryChatTitle(prompt)
        : tab.label,
      visible.map((t) => t.idx),
      selected.map((t) => t.idx),
      offer?.sourceTurnId ?? null,
      accepted?.sourceTurnId ?? null,
    ]);
  } catch {
    return '';
  }
}
