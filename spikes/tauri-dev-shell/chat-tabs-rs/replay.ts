import {
  chatTabLabel,
  closedChatTab,
  createdChatTab,
  restoreChatTab,
} from '../../../src/renderer/features/chat/chatTabSelection';

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/u.test(value);
}

// Keep this boundary pure. Empty output signals an invalid probe, never a
// valid decision, including when no tab is active.
export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 8192
  )
    return '';
  try {
    const sample: Record<string, unknown> = JSON.parse(encoded);
    const { ids, activeId, remembered, createdId, closedId, draft } = sample;
    if (
      Object.keys(sample).length !== 6 ||
      !Array.isArray(ids) ||
      ids.length > 8 ||
      !ids.every(identifier) ||
      !(activeId === null || identifier(activeId)) ||
      !(remembered === null || identifier(remembered)) ||
      !identifier(createdId) ||
      !identifier(closedId) ||
      !Array.isArray(draft) ||
      draft.length > 256 ||
      !draft.every(
        (unit) => Number.isInteger(unit) && unit >= 0 && unit <= 65535,
      )
    )
      return '';
    const label = chatTabLabel(String.fromCharCode(...draft));
    const closed = closedChatTab(ids, activeId, closedId);
    const created = createdChatTab(ids, createdId);
    // Serialize fields in lexical order to match serde_json.
    return JSON.stringify({
      closed: { activeId: closed.activeId, ids: closed.ids },
      created: { activeId: created.activeId, ids: created.ids },
      label: Array.from({ length: label.length }, (_, i) =>
        label.charCodeAt(i),
      ),
      restored: restoreChatTab(ids, remembered),
    });
  } catch {
    return '';
  }
}
