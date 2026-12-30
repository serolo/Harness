// Manual tabs are identified by persisted ID, even when their labels match.
// The panel supplies display order. Database positions may have gaps after a close.
export function restoreChatTab(
  ids: readonly string[],
  remembered: string | null,
): string | null {
  return remembered !== null && ids.includes(remembered)
    ? remembered
    : (ids[0] ?? null);
}

export function createdChatTab(ids: readonly string[], createdId: string) {
  return { ids: [...ids, createdId], activeId: createdId };
}

export function closedChatTab(
  ids: readonly string[],
  activeId: string | null,
  closedId: string,
) {
  const index = ids.indexOf(closedId);
  const remaining = ids.filter((id) => id !== closedId);
  // Keep an inactive close from moving focus. Closing the active tab prefers
  // its successor and falls back to the preceding tab at the end of the strip.
  const next =
    index >= 0 && activeId === closedId
      ? (remaining[Math.min(index, remaining.length - 1)] ?? null)
      : activeId;
  return { ids: remaining, activeId: next };
}

export function chatTabLabel(draft: string): string {
  return draft.trim() || 'Untitled';
}
