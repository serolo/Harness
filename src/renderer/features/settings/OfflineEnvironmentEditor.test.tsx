import { StrictMode } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  OfflineEnvironmentState,
  OfflineEnvironmentTransport,
} from '@renderer/ipc/offlineEnvironment';
import {
  OfflineEnvironmentEditor,
  canSimulateEnvironment,
} from './OfflineEnvironmentEditor';

const initial: OfflineEnvironmentState = {
  version: 1,
  revision: 0,
  token: 'a'.repeat(32),
  pending: false,
  env: [],
  mcp: [],
};
const pending = { ...initial, token: 'b'.repeat(32), pending: true };
const saved: OfflineEnvironmentState = {
  ...initial,
  token: 'c'.repeat(32),
  revision: 1,
  env: [
    [3, 3],
    [1, 2],
  ],
};
const both: OfflineEnvironmentState = {
  ...saved,
  revision: 2,
  token: 'd'.repeat(32),
  mcp: [
    {
      server: 1,
      args: [3, 0, 3],
      env: [
        [2, 1],
        [4, 2],
      ],
    },
  ],
};
const id = (name: string) => screen.getByTestId(name);
const click = (name: string) => fireEvent.click(id(name));
const pick = (name: string, value: number) =>
  fireEvent.change(id(name), { target: { value: String(value) } });
const state = (phase: string) =>
  waitFor(() =>
    expect(id('offline-environment')).toHaveAttribute('data-state', phase),
  );
function masked() {
  // Includes options, accessible labels, titles and hidden elements.
  expect(id('offline-environment').outerHTML).not.toMatch(/Amber|Coral|Jade/);
}
function runtime() {
  return {
    disposableSettings: true,
    disposableWorkspaceReview: true,
    offlineEnvironment:
      vi.fn<NonNullable<OfflineEnvironmentTransport['offlineEnvironment']>>(),
    invoke: vi.fn(),
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
    subscribeStream: vi.fn(),
  } satisfies OfflineEnvironmentTransport;
}
function delay() {
  let resolve!: (state: OfflineEnvironmentState) => void;
  const promise = new Promise<OfflineEnvironmentState>((release) => {
    resolve = release;
  });
  return { promise, resolve };
}

describe('ordinary Environment simulation', () => {
  it('requires the private User grant and rejects mixed discovery hints', () => {
    const transport = runtime();
    expect(canSimulateEnvironment(transport)).toBe(true);
    for (const missing of [
      { disposableSettings: undefined },
      { disposableWorkspaceReview: undefined },
      { offlineEnvironment: undefined },
    ])
      expect(canSimulateEnvironment({ ...transport, ...missing })).toBe(false);
    for (const fixture of [
      'AgentConnections',
      'GithubReads',
      'FixtureKnowledge',
      'FixtureKnowledgeApproval',
      'FixtureKnowledgeRejection',
      'FixtureRuns',
      'FixtureDiff',
      'FixtureGitWorkbench',
      'FixtureGitStaging',
      'FixtureChat',
      'FixtureChatStream',
      'FixtureChatForkStream',
      'FixtureChatResume',
      'FixtureChatEdit',
      'FixtureChatActions',
    ])
      expect(
        canSimulateEnvironment({
          ...transport,
          ['disposable' + fixture]: true,
        }),
      ).toBe(false);
    expect(transport.offlineEnvironment).not.toHaveBeenCalled();
  });

  it('previews duplicate names, skips blanks and saves the last value once after confirmation', async () => {
    const transport = runtime();
    const commit = delay();
    const send = transport.offlineEnvironment
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(pending)
      .mockReturnValueOnce(commit.promise);
    render(
      <StrictMode>
        <OfflineEnvironmentEditor transport={transport} />
      </StrictMode>,
    );
    expect(id('offline-environment')).toHaveTextContent(
      'Offline configuration simulation',
    );
    await state('ready');
    expect(id('environment-reset')).toBeDisabled();
    const add = screen.getByRole('button', { name: /Add variable/ });
    add.focus();
    expect(add).toHaveFocus();
    fireEvent.click(add, { detail: 0 });
    expect(id('environment-save')).toBeDisabled();
    expect(id('mcp-add')).toBeDisabled();
    for (let i = 0; i < 3; i++) click('env-add');
    expect(add).toBeDisabled();
    pick('env-key-0', 3);
    pick('env-key-2', 1);
    pick('env-value-2', 2);
    pick('env-key-3', 3);
    pick('env-value-3', 3);
    expect(id('env-duplicates')).toHaveTextContent('Sample C from row 4');
    expect(send).toHaveBeenCalledExactlyOnceWith({ action: 'read' });
    masked();
    click('env-reveal-3');
    expect(id('env-sample-3')).toHaveTextContent('Jade');
    click('environment-save');
    await state('pending');
    masked();
    expect(send).toHaveBeenLastCalledWith({
      action: 'prepare',
      token: initial.token,
      revision: 0,
      env: saved.env,
    });
    expect(id('env-add')).toBeDisabled();
    expect(id('environment-refresh')).toBeDisabled();
    click('environment-confirm');
    click('environment-confirm');
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenLastCalledWith({
      action: 'commit',
      token: pending.token,
      revision: 0,
    });
    expect(screen.queryByText('Samples saved.')).toBeNull();
    await act(async () => commit.resolve(saved));
    expect(screen.getByText('Samples saved.')).toBeVisible();
    expect(id('env-key-0')).toHaveValue('3');
    expect(id('env-key-1')).toHaveValue('1');
    expect(screen.queryByTestId('env-key-2')).toBeNull();
    masked();
    for (const spy of [
      transport.invoke,
      transport.subscribeStream,
      transport.getPathForFile,
      transport.onEvent,
    ])
      expect(spy).not.toHaveBeenCalled();
  });

  it('retains an invalid MCP draft for correction and preserves argument boundaries and server order', async () => {
    const transport = runtime();
    const send = transport.offlineEnvironment
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce({ ...saved, pending: true, token: pending.token });
    render(<OfflineEnvironmentEditor transport={transport} />);
    await state('ready');
    click('mcp-add');
    click('mcp-add');
    expect(id('mcp-add')).toBeDisabled();
    expect(id('env-add')).toBeDisabled();
    for (let i = 0; i < 4; i++) click('mcp-arg-add-0');
    expect(id('mcp-arg-add-0')).toBeDisabled();
    pick('mcp-arg-0-0', 3);
    pick('mcp-arg-0-3', 3);
    click('mcp-arg-remove-0-1');
    for (const i of [0, 1]) {
      click('mcp-env-add-0');
      pick('mcp-env-key-0-' + i, 2);
    }
    click('mcp-env-add-1');
    pick('mcp-env-key-1-0', 2);
    expect(screen.getByRole('alert')).toHaveTextContent(/duplicate/i);
    expect(id('environment-save')).toBeDisabled();
    click('environment-save');
    expect(send).toHaveBeenCalledOnce();
    pick('mcp-env-key-0-1', 4);
    pick('mcp-env-value-0-1', 2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      id('offline-environment').querySelector(
        'input,textarea,[contenteditable]',
      ),
    ).toBeNull();
    click('environment-save');
    await state('pending');
    expect(send).toHaveBeenLastCalledWith({
      action: 'prepare',
      token: saved.token,
      revision: 1,
      mcp: [...both.mcp, { server: 1, args: [], env: [[2, 1]] }],
    });
  });

  it('remasks both collections on reveal changes, edits, row shifts, discard and identical refresh', async () => {
    const transport = runtime();
    const send = transport.offlineEnvironment
      .mockResolvedValueOnce(both)
      .mockResolvedValueOnce({ ...both, token: initial.token });
    render(<OfflineEnvironmentEditor transport={transport} />);
    await state('ready');
    masked();
    click('env-reveal-0');
    expect(id('env-sample-0')).toHaveTextContent('Jade');
    click('mcp-env-reveal-0-0');
    expect(id('mcp-env-sample-0-0')).toHaveTextContent('Amber');
    expect(id('env-sample-0')).toHaveTextContent('••••');
    click('mcp-env-reveal-0-0');
    masked();
    click('mcp-env-reveal-0-0');
    click('mcp-env-remove-0-0');
    expect(id('mcp-env-value-0-0')).toHaveValue('2');
    masked();
    click('mcp-env-reveal-0-0');
    pick('mcp-arg-0-0', 1);
    masked();
    click('mcp-env-reveal-0-0');
    click('environment-cancel');
    expect(id('mcp-env-value-0-0')).toHaveValue('1');
    masked();
    click('env-reveal-0');
    click('env-remove-0');
    expect(id('env-value-0')).toHaveValue('2');
    masked();
    click('environment-cancel');
    expect(send).toHaveBeenCalledOnce();
    click('env-reveal-0');
    click('environment-refresh');
    await state('ready');
    expect(send).toHaveBeenCalledTimes(2);
    masked();
  });

  it('supports cancellation and a confirmed Reset without automatic retry', async () => {
    const transport = runtime();
    const send = transport.offlineEnvironment
      .mockResolvedValueOnce(both)
      .mockResolvedValueOnce({ ...both, pending: true, token: pending.token })
      .mockResolvedValueOnce({ ...both, token: saved.token })
      .mockResolvedValueOnce({ ...both, pending: true, token: initial.token })
      .mockResolvedValueOnce({
        ...initial,
        revision: 3,
        token: 'e'.repeat(32),
      });
    render(<OfflineEnvironmentEditor transport={transport} />);
    await state('ready');
    click('env-reveal-0');
    click('environment-reset');
    await state('pending');
    masked();
    expect(send).toHaveBeenLastCalledWith({
      action: 'prepare',
      reset: true,
      token: both.token,
      revision: 2,
    });
    click('environment-cancel');
    await state('ready');
    expect(send).toHaveBeenLastCalledWith({
      action: 'cancel',
      token: pending.token,
      revision: 2,
    });
    expect(id('mcp-name-0')).toHaveValue('1');
    click('environment-reset');
    await state('pending');
    click('environment-confirm');
    await state('ready');
    expect(send).toHaveBeenLastCalledWith({
      action: 'commit',
      token: initial.token,
      revision: 2,
    });
    expect(screen.queryByTestId('env-key-0')).toBeNull();
    expect(screen.queryByTestId('mcp-name-0')).toBeNull();
    expect(id('environment-reset')).toBeDisabled();
  });

  it.each(['lost', 'substitution'])(
    'recovers from %s only by a fresh read and ignores all unverified data',
    async (fault) => {
      const transport = runtime();
      const send = transport.offlineEnvironment
        .mockResolvedValueOnce(both)
        .mockResolvedValueOnce({
          ...both,
          pending: true,
          token: pending.token,
        });
      if (fault === 'lost') send.mockRejectedValueOnce(Error('private-canary'));
      else
        send.mockResolvedValueOnce({
          ...initial,
          revision: 3,
          token: saved.token,
        });
      send.mockResolvedValueOnce({ ...both, token: 'e'.repeat(32) });
      render(<OfflineEnvironmentEditor transport={transport} />);
      await state('ready');
      click('mcp-remove-0');
      click('environment-save');
      await state('pending');
      click('environment-confirm');
      await state('error');
      masked();
      expect(id('offline-environment').outerHTML).not.toContain(
        'private-canary',
      );
      expect(screen.queryByTestId('environment-save')).toBeNull();
      expect(send).toHaveBeenCalledTimes(3);
      click('environment-retry');
      await state('ready');
      expect(send).toHaveBeenLastCalledWith({ action: 'read' });
      expect(id('mcp-name-0')).toHaveValue('1');
      masked();
    },
  );

  it('retires late preparations on the original transport without overwriting a replacement session', async () => {
    const first = runtime(),
      second = runtime();
    const late = delay();
    first.offlineEnvironment
      .mockResolvedValueOnce(saved)
      .mockReturnValueOnce(late.promise);
    second.offlineEnvironment.mockResolvedValueOnce(initial);
    const panel = render(<OfflineEnvironmentEditor transport={first} />);
    await state('ready');
    click('environment-reset');
    panel.rerender(<OfflineEnvironmentEditor transport={second} />);
    await state('ready');
    await act(async () =>
      late.resolve({ ...saved, pending: true, token: pending.token }),
    );
    expect(first.offlineEnvironment).toHaveBeenLastCalledWith({
      action: 'cancel',
      revision: 1,
      token: pending.token,
    });
    expect(second.offlineEnvironment).toHaveBeenCalledExactlyOnceWith({
      action: 'read',
    });
    expect(screen.queryByTestId('env-key-0')).toBeNull();
  });
});

it('discards revealed drafts on idle sidecar loss until a fresh read', async () => {
  const signal = new AbortController();
  const transport = { ...runtime(), environmentLifetime: signal.signal };
  transport.offlineEnvironment
    .mockResolvedValueOnce(saved)
    .mockResolvedValueOnce({ ...saved, token: both.token });
  render(<OfflineEnvironmentEditor transport={transport} />);
  await state('ready');
  pick('env-value-0', 1);
  click('env-reveal-0');
  expect(id('env-sample-0')).not.toHaveTextContent('••••');
  act(() => signal.abort());
  await state('error');
  masked();
  expect(screen.queryByTestId('env-key-0')).toBeNull();
  expect(transport.offlineEnvironment).toHaveBeenCalledTimes(1);
  transport.environmentLifetime = new AbortController().signal;
  click('environment-retry');
  await state('ready');
  masked();
  expect(id('env-value-0')).toHaveValue('3');
});
