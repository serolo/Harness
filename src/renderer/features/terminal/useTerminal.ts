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
import { attachTerminalPty } from './terminalSessions';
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

/** Quote one value as a single POSIX-shell argument, preserving embedded apostrophes. */
function quoteShellArgument(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

/**
 * Submit a saved action followed by one Return key.
 *
 * A multiline action must reach the interactive shell as ONE complete command. Sending
 * Return after every line queues the remaining lines as terminal input while the first
 * long-running child owns the PTY, allowing that child to consume them from stdin. A
 * nested shell parses the complete program first, then runs its lines sequentially.
 */
export function writeInitialTerminalCommand(
  ptyId: string,
  command: string,
): Promise<void> {
  const normalized = command.replace(/\r\n?/g, '\n');
  const input = normalized.includes('\n')
    ? `sh -c ${quoteShellArgument(normalized)}`
    : normalized;
  return invoke('pty:write', { ptyId, data: `${input}\r` });
}

/** Interrupt the foreground process just like pressing Ctrl+C in the terminal. */
export function stopTerminalCommand(ptyId: string): Promise<void> {
  return invoke('pty:write', { ptyId, data: '\x03' });
}

/** Interrupt any current run, then submit the saved project action again. */
export async function rerunTerminalCommand(
  ptyId: string,
  command: string,
): Promise<void> {
  await stopTerminalCommand(ptyId);
  await writeInitialTerminalCommand(ptyId, command);
}

/**
 * Mount an interactive terminal into `containerRef` for one workspace tab. Keystrokes and
 * pastes are forwarded to the PTY (`pty:write`); container resizes refit the viewport and
 * resize the PTY (`pty:resize`). Everything is torn down on unmount / workspace change:
 * the stream is aborted, the xterm instance + addons disposed, and the PTY closed.
 *
 * `tabId` is part of the effect key so a new tab always gets a fresh shell; it is otherwise
 * unused (the main-side `ptyId` is the real handle, captured from the stream).
 */
export function useTerminal(
  workspaceId: string,
  tabId: string,
  containerRef: React.RefObject<HTMLDivElement | null>,
  initialCommand?: string,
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

    const unsubscribeControls = subscribeTerminalControls(tabId, (control) => {
      if (control === 'clear') {
        term.clear();
        return;
      }
      if (!ptyId) return;
      if (control === 'stop') {
        void stopTerminalCommand(ptyId).catch(() => {});
        return;
      }
      if (initialCommand) {
        void rerunTerminalCommand(ptyId, initialCommand).catch(() => {
          if (!disposed) {
            term.write(
              '\r\n\x1b[31m[custom action could not be restarted]\x1b[0m\r\n',
            );
          }
        });
      }
    });

    void subscribeStream(
      'pty:open',
      { workspaceId, cols: term.cols, rows: term.rows },
      (chunk) => {
        if (chunk.kind === 'started') {
          if (disposed) return;
          ptyId = chunk.ptyId;
          detachPty = attachTerminalPty(tabId, ptyId);
          if (initialCommand) {
            // Submit only after main confirms the interactive shell exists. The command
            // is already user-authored project configuration; append Enter exactly as
            // if the user had pasted it into xterm and pressed Return.
            void writeInitialTerminalCommand(ptyId, initialCommand).catch(
              () => {
                if (!disposed) {
                  term.write(
                    '\r\n\x1b[31m[custom action could not be started]\x1b[0m\r\n',
                  );
                }
              },
            );
          }
          return;
        }
        term.write(chunk.data);
      },
      { signal: controller.signal },
    )
      .catch(() => {
        // Stream ended in error, or the shell exited. Surface it in the pane (unless we're
        // tearing down, in which case the terminal is already gone).
        if (!disposed) term.write('\r\n\x1b[31m[process exited]\x1b[0m\r\n');
      })
      .finally(() => detachPty?.());

    return () => {
      disposed = true;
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
  }, [workspaceId, tabId, containerRef, initialCommand]);
}
