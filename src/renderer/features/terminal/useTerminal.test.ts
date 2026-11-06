import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from '@renderer/ipc';
import {
  dispatchTerminalControl,
  subscribeTerminalControls,
} from './terminalControls';
import {
  rerunTerminalCommand,
  stopTerminalCommand,
  writeInitialTerminalCommand,
} from './useTerminal';

vi.mock('@renderer/ipc', () => ({
  invoke: vi.fn(() => Promise.resolve()),
  subscribeStream: vi.fn(() => Promise.resolve()),
}));

describe('custom action terminal input', () => {
  beforeEach(() => vi.clearAllMocks());

  it('submits the saved command through pty:write followed by Return', async () => {
    await writeInitialTerminalCommand('pty-1', 'npm run test -- --watch');

    expect(invoke).toHaveBeenCalledWith('pty:write', {
      ptyId: 'pty-1',
      data: 'npm run test -- --watch\r',
    });
  });

  it('submits a multiline action as one shell program', async () => {
    await writeInitialTerminalCommand(
      'pty-1',
      'npm run lint\nnpm run test\nnpm run build',
    );

    expect(invoke).toHaveBeenCalledWith('pty:write', {
      ptyId: 'pty-1',
      data: "sh -c 'npm run lint\nnpm run test\nnpm run build'\r",
    });
  });

  it('preserves single quotes inside a multiline shell program', async () => {
    await writeInitialTerminalCommand(
      'pty-1',
      "printf '%s\\n' ready\nnpm run build",
    );

    expect(invoke).toHaveBeenCalledWith('pty:write', {
      ptyId: 'pty-1',
      data: "sh -c 'printf '\"'\"'%s\\n'\"'\"' ready\nnpm run build'\r",
    });
  });

  it('sends Ctrl+C to stop the active command', async () => {
    await stopTerminalCommand('pty-1');

    expect(invoke).toHaveBeenCalledWith('pty:write', {
      ptyId: 'pty-1',
      data: '\x03',
    });
  });

  it('interrupts before rerunning the saved command', async () => {
    await rerunTerminalCommand('pty-1', 'npm run dev');

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ['pty:write', { ptyId: 'pty-1', data: '\x03' }],
      ['pty:write', { ptyId: 'pty-1', data: 'npm run dev\r' }],
    ]);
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
