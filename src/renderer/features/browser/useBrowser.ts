import { useLayoutEffect, useRef, useState } from 'react';
import type {
  BrowserControl,
  BrowserRequest,
  BrowserScope,
  BrowserState,
} from '@shared/browser';
import { AppError } from '@shared/errors';
import { invoke, onEvent } from '@renderer/ipc';

type Proposal = Omit<
  Extract<BrowserRequest, { action: 'propose' }>,
  keyof BrowserScope
>;
const OVERLAYS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], dialog[open]';

// Native child views sit above the whole renderer, including portals. Follow the
// slot geometry and detach for overlays instead of trying to stack above the page.
function observeViewport(
  slot: HTMLElement,
  scope: BrowserScope,
  onError: () => void,
): () => void {
  let previous = '';
  function sync(): void {
    const rect = slot.getBoundingClientRect();
    const hidden =
      document.hidden ||
      document.querySelector(OVERLAYS) ||
      rect.width < 1 ||
      rect.height < 1;
    const bounds = hidden
      ? null
      : {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
    const key = JSON.stringify(bounds);
    if (key === previous) return;
    previous = key;
    void invoke('browser:control', {
      ...scope,
      action: 'bounds',
      bounds,
    }).catch(onError);
  }

  const resize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
  resize?.observe(slot);
  // Streaming chat also mutates the document. Only remeasure for overlay changes.
  const overlays = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (
        [...mutation.addedNodes, ...mutation.removedNodes].some(
          (node) =>
            node instanceof Element &&
            (node.matches(OVERLAYS) || node.querySelector(OVERLAYS)),
        )
      ) {
        sync();
        break;
      }
    }
  });
  overlays.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    resize?.disconnect();
    overlays.disconnect();
    window.removeEventListener('resize', sync);
    document.removeEventListener('visibilitychange', sync);
  };
}

export function useBrowser(
  workspaceId: string,
  contextId: string,
  reviewing: boolean,
  requestId?: string,
) {
  const viewport = useRef<HTMLDivElement>(null);
  const [scope, setScope] = useState<BrowserScope>();
  const [state, setState] = useState<BrowserState>();
  const launch = useRef(requestId);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    // An old mount's delayed close or event must never affect the new page,
    // even if the user has already returned to exactly the same chat.
    const identity = { workspaceId, contextId, panelId: crypto.randomUUID() };
    let active = true;
    let opened = false;
    const unsubscribe = onEvent('browser:state', (next) => {
      if (
        active &&
        next.panelId === identity.panelId &&
        next.workspaceId === workspaceId &&
        next.contextId === contextId
      ) {
        setState(next);
      }
    });
    // StrictMode discards the first layout effect. Only the surviving mount
    // may claim the one-shot launch request.
    queueMicrotask(() => {
      if (!active) return;
      opened = true;
      void invoke('browser:control', { ...identity, action: 'open' }).then(
        () => {
          if (active) setScope(identity);
        },
        () => {
          if (active)
            setError(
              'Could not start the browser. Reopen this panel to try again.',
            );
        },
      );
    });
    return () => {
      active = false;
      unsubscribe();
      if (!opened) return;
      void invoke('browser:control', { ...identity, action: 'close' }).catch(
        () => {
          // The owning window may already have closed and disposed of the guest.
        },
      );
    };
  }, [workspaceId, contextId]);

  const showPage = Boolean(state?.url) && !reviewing;
  useLayoutEffect(() => {
    if (!scope) return;
    const failed = (): void =>
      setError('Could not display the page. Reopen the browser to try again.');
    if (showPage && viewport.current)
      return observeViewport(viewport.current, scope, failed);
    void invoke('browser:control', {
      ...scope,
      action: 'bounds',
      bounds: null,
    }).catch(failed);
    return undefined;
  }, [scope, showPage]);

  useLayoutEffect(() => {
    if (!scope || !launch.current) return;
    const requestId = launch.current;
    launch.current = undefined;
    void invoke('browser:control', {
      ...scope,
      action: 'ready',
      requestId,
    }).catch(() => setError('Could not open the requested page.'));
  }, [scope]);

  async function send(control: BrowserControl | Proposal): Promise<boolean> {
    if (!scope) return false;
    setError('');
    try {
      await invoke('browser:control', { ...scope, ...control });
      return true;
    } catch (reason) {
      setError(
        reason instanceof AppError && reason.code !== 'internal'
          ? reason.message
          : 'Browser request failed. Try again.',
      );
      return false;
    }
  }
  return {
    viewport,
    state,
    ready: Boolean(scope && state),
    send,
    error,
    clearError: () => setError(''),
  };
}
