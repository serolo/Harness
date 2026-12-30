import { StrictMode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@renderer/app/AppLayout';
import { Providers } from '@renderer/app/providers';
import * as transport from '@renderer/ipc/transport';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import type { PtyOpenArg, PtyStreamChunk } from '@shared/ipc';
import { useTerminalStore } from '../terminal/terminalStore';
import { TasksPanel } from './TasksPanel';

// Keep the real retained panels, portal and useTerminal lifecycle. Only
// the xterm display and the transport are external to this renderer test.
const inputs = new Set<(data: string) => void>();
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options = {};
    loadAddon() {}
    open() {}
    onData(emit: (data: string) => void) {
      inputs.add(emit);
      return { dispose: () => inputs.delete(emit) };
    }
    onResize() {
      return { dispose() {} };
    }
    attachCustomKeyEventHandler() {}
    write() {}
    dispose() {}
  },
}));

const a = 'dev-workspace';
const b = 'second-workspace';
const first = '01234567-1234-4567-8123-012345678901';
const second = '01234567-1234-4567-8123-012345678902';
const tabs = (id: string) =>
  useTerminalStore.getState().tabsByWorkspace[id] ?? [];
const close = (id: string) =>
  screen.getByTestId('terminal-tab-close-' + tabs(id)[0]!.id);
const terminate = () => screen.queryByRole('button', { name: 'Terminate' });

function installTransport({ delayAbort = false } = {}) {
  const sessions = new Map<
    string,
    {
      start: () => void;
      end: () => void;
      fail: () => void;
      signal: AbortSignal;
    }
  >();
  const requestClose = vi
    .fn<(request: unknown) => Promise<boolean>>()
    .mockResolvedValue(true);
  const teardown = vi.fn();
  const invoke = vi.fn(async (channel: string, request: unknown) => {
    if (channel === 'pty:requestClose') return requestClose(request);
    if (channel === 'pty:close') return teardown(request);
    if (channel === 'app:ping') return 'ok';
    if (channel === 'chat:history') return { turns: [] };
    if (channel === 'update:getStatus')
      return { state: 'idle', currentVersion: '1.0.0' };
    if (channel.startsWith('settings:')) return {};
    if (channel.includes(':list') || channel === 'diff:commits') return [];
  });
  const open = vi.fn(
    (
      channel: string,
      { workspaceId }: PtyOpenArg,
      emit: (chunk: PtyStreamChunk) => void,
      { signal }: { signal: AbortSignal },
    ) => {
      if (channel !== 'pty:open') throw new Error('Unexpected stream');
      const ptyId = sessions.size === 0 ? first : second;
      return new Promise<void>((end, reject) => {
        if (!delayAbort)
          signal.addEventListener('abort', () => end(), { once: true });
        sessions.set(workspaceId, {
          start: () =>
            emit({
              kind: 'started',
              ptyId,
            }),
          end,
          fail: () => reject(new Error('stream disconnected')),
          signal,
        });
      });
    },
  );
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
    disposableSettings: true,
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: open as transport.RendererTransport['subscribeStream'],
    onEvent: () => () => {},
    getPathForFile: vi.fn(),
  });
  async function session(id: string, previous?: AbortSignal) {
    if (previous)
      await waitFor(() => expect(sessions.get(id)?.signal).not.toBe(previous));
    await waitFor(() => expect(sessions.has(id)).toBe(true));
    return sessions.get(id)!;
  }
  function holdClose() {
    let resolve!: (allowed: boolean) => void;
    let reject!: (error: Error) => void;
    requestClose.mockReturnValueOnce(
      new Promise<boolean>((yes, no) => {
        resolve = yes;
        reject = no;
      }),
    );
    fireEvent.click(close(a));
    fireEvent.click(screen.getByRole('button', { name: 'Terminate' }));
    expect(requestClose).toHaveBeenCalledExactlyOnceWith({ ptyId: first });
    return { resolve, reject };
  }
  return { session, requestClose, teardown, open, holdClose, invoke };
}

function host(workspaceId: string, suspended = false) {
  return (
    <StrictMode>
      <TasksPanel workspaceId={workspaceId} suspended={suspended} />
    </StrictMode>
  );
}

describe('terminal close across retained workspaces', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    useTerminalStore.setState({
      tabsByWorkspace: {},
      activeTabByWorkspace: {},
      bigTerminal: false,
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    useWorkspacesStore.setState(useWorkspacesStore.getInitialState());
  });

  it.each(['workspace', 'suspended', 'section'])(
    'revokes visible consent when switching %s without killing the shell',
    async (kind) => {
      const { session, requestClose, teardown } = installTransport();
      const view = render(host(a));
      const original = await session(a);
      act(original.start);
      const trigger = close(a);
      trigger.focus();
      fireEvent.click(trigger);
      const old = screen.getByRole('button', { name: 'Terminate' });
      await act(async () => {
        if (kind === 'section')
          fireEvent.click(screen.getByTestId('workspace-tab-tasks'));
        else view.rerender(kind === 'workspace' ? host(b) : host(a, true));
      });

      expect(terminate()).toBeNull();
      expect(trigger).not.toHaveFocus();
      fireEvent.click(old);
      // Simulate a queued click reaching a retained but hidden tab.
      fireEvent.click(trigger);
      expect(terminate()).toBeNull();
      await act(async () => {
        if (kind === 'section')
          fireEvent.click(screen.getByTestId('workspace-tab-terminal'));
        else view.rerender(host(a));
      });
      expect(terminate()).toBeNull();
      expect(requestClose).not.toHaveBeenCalled();
      expect(teardown).not.toHaveBeenCalled();
      expect(original.signal.aborted).toBe(false);
      expect(close(a)).toBe(trigger);
      fireEvent.click(trigger);
      expect(terminate()).toBeVisible();
    },
  );

  it.each(['right-tool-terminal', 'right-tool-files', 'open-settings'])(
    'revokes consent when the outer workbench changes via %s',
    async (tool) => {
      const { session, requestClose, teardown } = installTransport();
      useWorkspacesStore.setState({ selectedWorkspaceId: a });
      render(
        <Providers loadRuntimeTheme={false}>
          <AppLayout />
        </Providers>,
      );
      fireEvent.click(screen.getByTestId('right-tool-terminal'));
      const original = await session(a);
      act(original.start);
      fireEvent.click(close(a));
      expect(terminate()).toBeVisible();
      await act(async () => {
        fireEvent.click(screen.getByTestId(tool));
      });
      if (tool === 'open-settings')
        expect(screen.getByTestId('settings-overlay')).toBeVisible();
      expect(terminate()).toBeNull();
      expect(requestClose).not.toHaveBeenCalled();
      expect(teardown).not.toHaveBeenCalled();
      expect(original.signal.aborted).toBe(false);
    },
  );

  it.each([
    ['success', false],
    ['denied', false],
    ['error', false],
    ['success', true],
    ['denied', true],
    ['error', true],
    ['exit before success', false],
  ] as const)(
    'settles A after switching to B (%s, returned before settlement: %s)',
    async (result, returned) => {
      const { session, requestClose, teardown, holdClose, open } =
        installTransport();
      const view = render(host(a));
      const original = await session(a);
      act(original.start);
      const reply = holdClose();
      view.rerender(host(b));
      const other = await session(b);
      act(other.start);
      const target = close(b);
      target.focus();
      const returnToA = async () => {
        await act(async () => view.rerender(host(a)));
      };
      if (returned) await returnToA();
      if (result === 'exit before success')
        await act(async () => original.end());
      await act(async () => {
        if (result === 'error') reply.reject(new Error('private failure'));
        else reply.resolve(result !== 'denied');
      });
      if (!returned) {
        expect(target).toHaveFocus();
        expect(screen.queryByRole('alert', { hidden: true })).toBeNull();
        await returnToA();
      }
      if (returned && result === 'error') {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Harness could not close this terminal. Try again.',
        );
        await act(async () => view.rerender(host(b)));
      }
      expect(screen.queryByRole('alert', { hidden: true })).toBeNull();
      expect(close(b)).toBe(target);
      expect(other.signal.aborted).toBe(false);
      expect(teardown).toHaveBeenCalledTimes(result === 'success' ? 1 : 0);
      if (result === 'success')
        expect(teardown).toHaveBeenCalledWith({ ptyId: first });
      expect(screen.queryByText(/private failure/)).toBeNull();
      expect(terminate()).toBeNull();
      expect(tabs(a)).toHaveLength(
        result === 'success' || result === 'exit before success' ? 0 : 1,
      );
      expect(requestClose).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledTimes(2);
    },
  );

  it('revokes a visible confirmation on stream exit before dispatch', async () => {
    const { session, requestClose, teardown, open } = installTransport();
    render(host(a));
    const original = await session(a);
    act(original.start);
    fireEvent.click(close(a));
    const stale = screen.getByRole('button', { name: 'Terminate' });
    await act(async () => original.end());
    expect(terminate()).toBeNull();
    fireEvent.click(stale);
    expect(tabs(a)).toHaveLength(1);
    fireEvent.click(close(a));
    expect(tabs(a)).toHaveLength(0);
    expect(requestClose).not.toHaveBeenCalled();
    expect(teardown).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('removes once when the original stream exits after success', async () => {
    const { session, requestClose, teardown, open, holdClose } =
      installTransport({ delayAbort: true });
    render(host(a));
    const original = await session(a);
    act(original.start);
    const reply = holdClose();
    await act(async () => reply.resolve(true));
    expect(tabs(a)).toHaveLength(0);
    expect(original.signal.aborted).toBe(true);
    await act(async () => original.end());
    expect(tabs(a)).toHaveLength(0);
    expect(requestClose).toHaveBeenCalledTimes(1);
    expect(teardown).toHaveBeenCalledExactlyOnceWith({ ptyId: first });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each(['lost stream', 'pending remount'])(
    'keeps the same tab with a fresh shell and no replay after %s',
    async (mode) => {
      const { session, requestClose, teardown, open, holdClose, invoke } =
        installTransport();
      const view = render(host(a));
      const original = await session(a);
      const id = tabs(a)[0]!.id;
      act(original.start);
      const writes = () =>
        invoke.mock.calls.filter(([channel]) => channel === 'pty:write');
      for (const emit of inputs) emit('a');
      expect(writes()).toEqual([['pty:write', { ptyId: first, data: 'a' }]]);
      const reply = holdClose();
      if (mode === 'lost stream') {
        await act(async () => original.fail());
        await act(async () => reply.resolve(true));
        expect(tabs(a)[0]?.id).toBe(id);
        expect(open).toHaveBeenCalledTimes(1);
        expect(teardown).not.toHaveBeenCalled();
      }
      view.unmount();
      expect(original.signal.aborted).toBe(true);
      render(host(a));
      const replacement = await session(a, original.signal);
      if (mode === 'pending remount')
        await act(async () => reply.resolve(true));
      expect(tabs(a)[0]?.id).toBe(id);
      expect(replacement.signal.aborted).toBe(false);
      act(replacement.start);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(terminate()).toBeNull();
      expect(requestClose).toHaveBeenCalledTimes(1);
      expect(writes()).toHaveLength(1);
      for (const emit of inputs) emit('b');
      expect(writes()).toEqual([
        ['pty:write', { ptyId: first, data: 'a' }],
        ['pty:write', { ptyId: second, data: 'b' }],
      ]);
      expect(open).toHaveBeenCalledTimes(2);
      expect(teardown).toHaveBeenCalledTimes(mode === 'lost stream' ? 0 : 1);
      if (mode === 'pending remount')
        expect(teardown).toHaveBeenCalledWith({ ptyId: first });
      fireEvent.click(close(a));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Terminate' }));
      });
      expect(requestClose).toHaveBeenNthCalledWith(2, { ptyId: second });
      expect(tabs(a)).toHaveLength(0);
      expect(teardown).toHaveBeenLastCalledWith({ ptyId: second });
    },
  );

  it('does not carry close consent across an opening stream', async () => {
    const { session, requestClose, teardown } = installTransport();
    render(host(a));
    const opening = await session(a);
    fireEvent.click(close(a));
    act(opening.start);
    expect(requestClose).not.toHaveBeenCalled();
    expect(teardown).not.toHaveBeenCalled();
    expect(terminate()).toBeNull();
    if (opening.signal.aborted) expect(tabs(a)).toHaveLength(0);
    else {
      fireEvent.click(close(a));
      expect(terminate()).toBeVisible();
    }
  });
});
