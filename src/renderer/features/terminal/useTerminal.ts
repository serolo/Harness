// useTerminal — bridges one xterm.js instance to a main-process PTY over the FROZEN
// IPC contract. Mirrors `useChat`'s stream discipline: subscribe to `pty:open`, capture
// the allocated `ptyId` from the leading `started` frame, feed `data` frames into the
// terminal, and abort the stream on unmount / workspace change so no listener (or shell)
// leaks. All main access funnels through `@renderer/ipc` — never `window.api` (README §10).
//
// The xterm CSS is imported here so it ships with the terminal module graph (electron-vite
// bundles it); this module is intentionally NOT imported by `RunPanel`, so the run-panel
// test never pulls xterm/webgl into jsdom.

import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import type { ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import { invoke, subscribeStream } from '@renderer/ipc';
import { useTheme } from '@renderer/app/providers';
import { subscribeTerminalControls } from './terminalControls';
import { beginTerminalSession } from './terminalSessions';
import { runningAction, useTerminalStore } from './terminalStore';
import { terminalKeyboardAction } from './terminalKeyboard';

function cssVar(
  style: CSSStyleDeclaration,
  name: string,
  fallback: string,
): string {
  return style.getPropertyValue(name).trim() || fallback;
}

function terminalThemeFromCss(): ITheme {
  const style = getComputedStyle(document.documentElement);
  return {
    background: cssVar(style, '--terminal-bg', '#0c0c0d'),
    foreground: cssVar(style, '--terminal-fg', '#f1f1f3'),
    cursor: cssVar(style, '--accent', '#5b8cff'),
    selectionBackground: cssVar(
      style,
      '--selection-bg',
      'rgba(91, 140, 255, 0.28)',
    ),
  };
}

/** Interrupt the foreground process just like pressing Ctrl+C in the terminal. */
export function stopTerminalCommand(ptyId: string): Promise<void> {
  return invoke('pty:write', { ptyId, data: '\x03' });
}

/**
 * Mount an interactive terminal into `containerRef` for one workspace tab. Keystrokes and
 * pastes are forwarded to the PTY (`pty:write`); container resizes refit the viewport and
 * resize the PTY (`pty:resize`). Everything is torn down on unmount / workspace change:
 * the stream is aborted, the xterm instance + addons disposed, and the PTY closed.
 *
 * A local tab owns a shell. An action tab owns one PTY per run so the end of the
 * stream releases its menu item without requiring the user to close the output.
 */
export function useTerminal(
  workspaceId: string,
  tabId: string,
  containerRef: React.RefObject<HTMLDivElement | null>,
  actionId?: string,
): void {
  const theme = useTheme();
  const terminalRef = useRef<Terminal | null>(null);

  useEffect(() => {
    const term = terminalRef.current;
    if (term) {
      term.options.theme = terminalThemeFromCss();
    }
  }, [theme.appearance]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const controller = new AbortController();
    let disposed = false;
    // The main-side handle, filled in by the leading `started` frame. Until then,
    // writes/resizes are dropped (there is nothing to address yet).
    let ptyId: string | null = null;
    let detachPty: (() => void) | undefined;

    const term = new Terminal({
      fontSize: 13,
      fontFamily:
        'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
      cursorBlink: true,
      theme: terminalThemeFromCss(),
    });
    terminalRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    // WebGL is a perf optimization; if the context can't be created (headless/jsdom,
    // driver issues) fall back to xterm's default renderer rather than failing the mount.
    try {
      term.loadAddon(new WebglAddon());
    } catch {
      /* no WebGL — default renderer is fine */
    }

    /** Fit only when the element has real dimensions (avoids throwing while hidden). */
    const safeFit = (): void => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        try {
          fit.fit();
        } catch {
          /* transient layout — next resize will retry */
        }
      }
    };
    safeFit();

    // Keystrokes + bracketed paste flow through onData → the PTY.
    const dataSub = term.onData((data) => {
      if (ptyId) void invoke('pty:write', { ptyId, data }).catch(() => {});
    });
    // A fit changes cols/rows → propagate to the PTY so the child sees the new size.
    const resizeSub = term.onResize(({ cols, rows }) => {
      if (ptyId)
        void invoke('pty:resize', { ptyId, cols, rows }).catch(() => {});
    });

    // Refit on container resize (pane grow/shrink, tab show, big-terminal toggle).
    const observer = new ResizeObserver(() => safeFit());
    observer.observe(el);

    // Cmd/Ctrl+C copies a selection (and still sends SIGINT when there is no selection).
    // Paste stays with xterm's native textarea path, which emits it once through onData.
    term.attachCustomKeyEventHandler((e) => {
      if (terminalKeyboardAction(e, term.hasSelection()) === 'copy-selection') {
        void navigator.clipboard.writeText(term.getSelection());
        return false;
      }
      return true;
    });

    let live = false;
    let requested: 'stop' | 'rerun' | undefined;
    const { setActionStatus } = useTerminalStore.getState();

    const interrupt = (id: string): void => {
      void stopTerminalCommand(id).catch(() => {
        if (disposed || ptyId !== id) return;
        requested = undefined;
        term.write('\r\n\x1b[31m[could not interrupt action]\x1b[0m\r\n');
      });
    };

    const openPty = async (): Promise<void> => {
      if (actionId) {
        const tabs =
          useTerminalStore.getState().tabsByWorkspace[workspaceId] ?? [];
        const tab = tabs.find((candidate) => candidate.id === tabId);
        if (!tab || runningAction(tabs, actionId, tab.scriptName, tabId)) {
          setActionStatus(workspaceId, tabId, 'finished');
          return;
        }
        setActionStatus(workspaceId, tabId, 'running');
      }
      const session = beginTerminalSession(tabId);
      detachPty = session.dispose;
      live = true;
      requested = undefined;
      try {
        await subscribeStream(
          'pty:open',
          {
            workspaceId,
            cols: term.cols,
            rows: term.rows,
            ...(actionId ? { actionId } : {}),
          },
          (chunk) => {
            if (disposed) return;
            if (chunk.kind === 'started') {
              if (!session.start(chunk.ptyId)) return;
              ptyId = chunk.ptyId;
              if (requested) interrupt(ptyId);
            } else {
              term.write(chunk.data);
            }
          },
          { signal: controller.signal },
        );
        session.end();
      } catch {
        session.dispose();
        if (!disposed) {
          if (actionId) {
            setActionStatus(workspaceId, tabId, 'failed');
            term.write('\r\n\x1b[31m[action could not be started]\x1b[0m\r\n');
          } else {
            term.write('\r\n\x1b[31m[process exited]\x1b[0m\r\n');
          }
        }
        return;
      } finally {
        ptyId = null;
        live = false;
      }
      if (disposed || !actionId) return;
      // Interrupting a process does not mean it has exited. Keep the script
      // reserved until main ends its stream, even when rerunning a group member.
      if (requested === 'rerun') void openPty();
      else setActionStatus(workspaceId, tabId, 'finished');
    };

    const unsubscribeControls = subscribeTerminalControls(tabId, (control) => {
      if (control === 'clear') {
        term.clear();
        return;
      }
      if (!actionId) return;
      if (!live) {
        if (control === 'rerun') void openPty();
        return;
      }
      requested = control;
      if (ptyId) interrupt(ptyId);
    });

    // Skip Strict Mode's discarded mount and never replay a completed action
    // when a workspace surface is remounted.
    queueMicrotask(() => {
      if (disposed || live) return;
      const tab = useTerminalStore
        .getState()
        .tabsByWorkspace[workspaceId]?.find(
          (candidate) => candidate.id === tabId,
        );
      if (!actionId || tab?.actionStatus === 'running') void openPty();
    });

    return () => {
      disposed = true;
      if (actionId && live) setActionStatus(workspaceId, tabId, 'finished');
      detachPty?.();
      controller.abort();
      observer.disconnect();
      unsubscribeControls();
      dataSub.dispose();
      resizeSub.dispose();
      term.dispose();
      if (terminalRef.current === term) {
        terminalRef.current = null;
      }
      // Best-effort: also tell main to kill the shell (abort tears down the stream, but
      // `pty:close` is the explicit deregister so a leaked PTY can't survive the window).
      if (ptyId) void invoke('pty:close', { ptyId }).catch(() => {});
    };
  }, [workspaceId, tabId, containerRef, actionId]);
}
