// Small renderer-local control bus between the terminal toolbar and the mounted xterm
// instance. Tab ids are renderer identities, so these controls never cross IPC directly;
// `useTerminal` translates rerun/stop into the existing typed PTY commands.

export type TerminalControl = 'rerun' | 'stop' | 'clear';

type TerminalControlListener = (control: TerminalControl) => void;

const listeners = new Map<string, Set<TerminalControlListener>>();

export function dispatchTerminalControl(
  tabId: string,
  control: TerminalControl,
): void {
  listeners.get(tabId)?.forEach((listener) => listener(control));
}

export function subscribeTerminalControls(
  tabId: string,
  listener: TerminalControlListener,
): () => void {
  const tabListeners = listeners.get(tabId) ?? new Set();
  tabListeners.add(listener);
  listeners.set(tabId, tabListeners);

  return () => {
    tabListeners.delete(listener);
    if (tabListeners.size === 0) listeners.delete(tabId);
  };
}
