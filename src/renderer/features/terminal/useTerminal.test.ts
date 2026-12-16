import { StrictMode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PtyOpenArg, PtyStreamChunk } from '@shared/ipc';
import {
  dispatchTerminalControl,
  subscribeTerminalControls,
} from './terminalControls';
import { getTerminalPty } from './terminalSessions';
import { useTerminalStore } from './terminalStore';
import { useTerminal } from './useTerminal';

const ipc = vi.hoisted(() => ({
  invoke: vi.fn().mockResolvedValue(undefined),
  subscribeStream:
    vi.fn<
      (
        channel: 'pty:open',
        arg: PtyOpenArg,
        onChunk: (chunk: PtyStreamChunk) => void,
        options: { signal: AbortSignal },
      ) => Promise<void>
    >(),
}));

vi.mock('@renderer/ipc', () => ipc);
vi.mock('@renderer/app/providers', () => ({
  useTheme: () => ({ appearance: 'dark' }),
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options = {};
    loadAddon() {}
    open() {}
    onData() {
      return { dispose() {} };
    }
    onResize() {
      return { dispose() {} };
    }
    attachCustomKeyEventHandler() {}
    write() {}
    dispose() {}
  },
}));

const actionId = 'custom:0:api';
function mountAction() {
  const tabId = useTerminalStore
    .getState()
    .openTab('ws1', { title: 'API', actionId, scriptName: 'api' });
  const container = { current: document.createElement('div') };
  renderHook(() => useTerminal('ws1', tabId, container, actionId), {
    wrapper: StrictMode,
  });
  const status = () =>
    useTerminalStore
      .getState()
      .tabsByWorkspace.ws1.find((tab) => tab.id === tabId)?.actionStatus;
  return { tabId, status };
}

describe('custom action terminal input', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens one PTY by saved ID and waits for its exit after Stop before releasing the script', async () => {
    let finish!: () => void;
    ipc.subscribeStream.mockImplementationOnce((_channel, _args, emit) => {
      emit({ kind: 'started', ptyId: 'pty-1' });
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    const { tabId, status } = mountAction();
    await waitFor(() => expect(getTerminalPty(tabId)).toBe('pty-1'));
    expect(ipc.subscribeStream).toHaveBeenCalledOnce();
    expect(ipc.subscribeStream).toHaveBeenCalledWith(
      'pty:open',
      { workspaceId: 'ws1', actionId, cols: 80, rows: 24 },
      expect.any(Function),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(ipc.invoke).not.toHaveBeenCalled();
    dispatchTerminalControl(tabId, 'stop');
    expect(ipc.invoke).toHaveBeenCalledWith('pty:write', {
      ptyId: 'pty-1',
      data: '\x03',
    });
    expect(status()).toBe('running');
    await act(async () => finish());
    expect(status()).toBe('finished');
    expect(getTerminalPty(tabId)).toBeUndefined();
  });

  it('waits for the interrupted run before rerunning, then releases a failed launch for retry', async () => {
    let finish!: () => void;
    ipc.subscribeStream
      .mockImplementationOnce((_channel, _args, emit) => {
        emit({ kind: 'started', ptyId: 'pty-1' });
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      })
      .mockRejectedValueOnce(new Error('Cannot launch'))
      .mockResolvedValueOnce(undefined);
    const { tabId, status } = mountAction();
    await waitFor(() => expect(getTerminalPty(tabId)).toBe('pty-1'));
    await act(async () => dispatchTerminalControl(tabId, 'rerun'));
    expect(ipc.invoke).toHaveBeenCalledWith('pty:write', {
      ptyId: 'pty-1',
      data: '\x03',
    });
    expect(ipc.subscribeStream).toHaveBeenCalledOnce();
    await act(async () => finish());
    expect(ipc.subscribeStream).toHaveBeenCalledTimes(2);
    expect(status()).toBe('failed');
    await act(async () => dispatchTerminalControl(tabId, 'rerun'));
    expect(ipc.subscribeStream).toHaveBeenCalledTimes(3);
    expect(status()).toBe('finished');
  });

  it('routes toolbar controls only to the matching mounted tab', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeTerminalControls('tab-1', listener);

    dispatchTerminalControl('tab-2', 'clear');
    dispatchTerminalControl('tab-1', 'clear');
    unsubscribe();
    dispatchTerminalControl('tab-1', 'stop');

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith('clear');
  });
});
