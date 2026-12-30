import { useSyncExternalStore } from 'react';

type TerminalSession =
  | { lifetime: symbol; state: 'opening' | 'ended' }
  | { lifetime: symbol; state: 'live'; ptyId: string };

let sessions: ReadonlyMap<string, TerminalSession> = new Map();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTerminalSessions(): ReadonlyMap<string, TerminalSession> {
  return useSyncExternalStore(subscribe, () => sessions);
}

export function getTerminalSession(tabId: string): TerminalSession | undefined {
  return sessions.get(tabId);
}

function publish(tabId: string, session?: TerminalSession): void {
  const next = new Map(sessions);
  if (session) next.set(tabId, session);
  else next.delete(tabId);
  sessions = next;
  listeners.forEach((notify) => notify());
}

// A replacement owns the tab even before its first started frame. Only a
// successful end of the original stream can stand in for its live attachment.
export function beginTerminalSession(tabId: string) {
  const lifetime = Symbol();
  publish(tabId, { lifetime, state: 'opening' });
  const current = () => sessions.get(tabId)?.lifetime === lifetime;
  return {
    start(ptyId: string): boolean {
      if (!current() || sessions.get(tabId)?.state !== 'opening') return false;
      publish(tabId, { lifetime, state: 'live', ptyId });
      return true;
    },
    end(): void {
      if (current()) publish(tabId, { lifetime, state: 'ended' });
    },
    dispose(): void {
      if (current()) publish(tabId);
    },
  };
}

export function attachTerminalPty(tabId: string, ptyId: string): () => void {
  const session = beginTerminalSession(tabId);
  session.start(ptyId);
  return session.dispose;
}

export function getTerminalPty(tabId: string): string | undefined {
  const session = sessions.get(tabId);
  return session?.state === 'live' ? session.ptyId : undefined;
}
