const ptyByTab = new Map<string, string>();

export function attachTerminalPty(tabId: string, ptyId: string): () => void {
  ptyByTab.set(tabId, ptyId);
  return () => {
    if (ptyByTab.get(tabId) === ptyId) ptyByTab.delete(tabId);
  };
}

export function getTerminalPty(tabId: string): string | undefined {
  return ptyByTab.get(tabId);
}
