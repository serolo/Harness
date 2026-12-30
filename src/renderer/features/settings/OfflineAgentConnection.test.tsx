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
  OfflineAgentState,
  OfflineAgentTransport,
} from '@renderer/ipc/offlineAgents';
import { OfflineAgentConnection } from './OfflineAgentConnection';

const initial: OfflineAgentState = {
  provider: 'claude_code',
  revision: 0,
  token: 'a'.repeat(32),
  installed: true,
  cli: false,
  configured: false,
  authenticated: false,
  authMethod: 'none',
  pending: false,
  error: false,
};
const pending = { ...initial, token: 'b'.repeat(32), pending: true };
const connected: OfflineAgentState = {
  ...initial,
  token: 'c'.repeat(32),
  revision: 1,
  cli: true,
  authenticated: true,
  authMethod: 'cli',
};
const configured: OfflineAgentState = {
  ...connected,
  token: 'd'.repeat(32),
  revision: 2,
  configured: true,
  authMethod: 'api_key',
};
const label = 'Offline simulation · No real account is connected';

function runtime() {
  return {
    disposableSettings: true,
    disposableWorkspaceReview: true,
    offlineAgents: vi.fn<NonNullable<OfflineAgentTransport['offlineAgents']>>(),
    invoke: vi.fn(),
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
    subscribeStream: vi.fn(),
  } satisfies OfflineAgentTransport;
}

function delayedState() {
  let resolve!: (value: OfflineAgentState) => void;
  const promise = new Promise<OfflineAgentState>((release) => {
    resolve = release;
  });
  return { promise, resolve };
}

describe('offline Agents panel', () => {
  it('never starts a simulation without the ordinary grant or alongside an exclusive hint', async () => {
    const transport = runtime();
    for (const change of [
      { disposableSettings: undefined },
      { disposableWorkspaceReview: undefined },
      { offlineAgents: undefined },
      { disposableAgentConnections: true },
      { disposableGithubReads: true },
      { disposableFixtureRuns: true },
      { disposableFixtureKnowledge: true },
      { disposableFixtureChat: true },
      { disposableFixtureGitStaging: true },
    ] as const) {
      const panel = render(
        <OfflineAgentConnection
          selected="codex"
          transport={{ ...transport, ...change }}
        />,
      );
      await act(async () => {});
      expect(panel.container).toBeEmptyDOMElement();
      panel.unmount();
    }
    expect(transport.offlineAgents).not.toHaveBeenCalled();
    expect(transport.invoke).not.toHaveBeenCalled();
  });

  it('keeps both native method buttons keyboard focusable and accepts keyboard-generated clicks', async () => {
    const transport = runtime();
    transport.offlineAgents.mockResolvedValueOnce(initial);
    render(
      <OfflineAgentConnection selected="claude_code" transport={transport} />,
    );
    await screen.findByText('Disconnected');
    for (const [name, key] of [
      [/^API Key/, 'Enter'],
      [/^CLI /, ' '],
    ] as const) {
      const card = screen.getByRole('button', { name });
      expect(card).toBeInstanceOf(HTMLButtonElement);
      expect(card.tabIndex).toBe(0);
      card.focus();
      expect(card).toHaveFocus();
      expect(fireEvent.keyDown(card, { key })).toBe(true);
      expect(fireEvent.keyUp(card, { key })).toBe(true);
      // jsdom leaves native key activation to the test. A keyboard click has detail zero.
      fireEvent.click(card, { detail: 0 });
      expect(card).toHaveAttribute('aria-pressed', 'true');
    }
    expect(transport.offlineAgents).toHaveBeenCalledOnce();
    expect(transport.subscribeStream).not.toHaveBeenCalled();
  });

  it('keeps manual selection across refresh, restores the retained CLI on key removal and then disconnects', async () => {
    const transport = runtime();
    const { offlineAgents } = transport;
    offlineAgents
      .mockResolvedValueOnce(connected)
      .mockResolvedValueOnce({ ...connected, token: 'e'.repeat(32) })
      .mockResolvedValueOnce(configured)
      .mockResolvedValueOnce({
        ...connected,
        token: 'f'.repeat(32),
        revision: 3,
      })
      .mockResolvedValueOnce({
        ...connected,
        token: '1'.repeat(32),
        revision: 3,
      })
      .mockResolvedValueOnce({
        ...initial,
        token: '2'.repeat(32),
        revision: 4,
      });
    const { container } = render(
      <StrictMode>
        <OfflineAgentConnection selected="claude_code" transport={transport} />
      </StrictMode>,
    );
    await screen.findByText('Connected · CLI');
    expect(offlineAgents).toHaveBeenCalledExactlyOnceWith({
      action: 'read',
      provider: 'claude_code',
    });
    const cli = screen.getByTestId('agent-auth-cli');
    const key = screen.getByTestId('agent-auth-api_key');
    fireEvent.click(key);
    expect(cli).toHaveTextContent('Current');
    expect(cli).toHaveAttribute('aria-pressed', 'false');
    expect(key).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByText('Refresh'));
    await screen.findByText('Connected · CLI');
    fireEvent.click(screen.getByText('Apply sample key'));
    await screen.findByText('Connected · API key');
    expect(offlineAgents).toHaveBeenLastCalledWith({
      provider: 'claude_code',
      action: 'configure',
      token: 'e'.repeat(32),
      revision: 1,
    });
    expect(cli).toHaveTextContent('Retained CLI session');
    expect(key).toHaveTextContent('Current');
    expect(screen.getByText(label)).toBeVisible();
    expect(
      container.querySelector('input,textarea,[contenteditable],a,iframe'),
    ).toBeNull();
    fireEvent.click(screen.getByText('Remove sample key'));
    await screen.findByText('Connected · CLI');
    expect(cli).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByText('Refresh'));
    await screen.findByText('Connected · CLI');
    fireEvent.click(screen.getByText('Disconnect simulated CLI'));
    await screen.findByText('Disconnected');
    expect(offlineAgents).toHaveBeenLastCalledWith({
      provider: 'claude_code',
      action: 'disconnect',
      token: '1'.repeat(32),
      revision: 3,
    });
    expect(transport.invoke).not.toHaveBeenCalled();
    expect(transport.subscribeStream).not.toHaveBeenCalled();
  });

  it('keeps both cards available for a missing CLI and recovers a failed sample on Retry', async () => {
    const transport = runtime();
    const codex = { ...initial, provider: 'codex' } as const;
    transport.offlineAgents
      .mockResolvedValueOnce(codex)
      .mockResolvedValueOnce({
        ...codex,
        installed: false,
        token: 'b'.repeat(32),
        revision: 1,
      })
      .mockResolvedValueOnce({
        ...codex,
        error: true,
        token: 'c'.repeat(32),
        revision: 2,
      })
      .mockResolvedValueOnce({ ...codex, token: 'd'.repeat(32), revision: 3 });
    render(<OfflineAgentConnection selected="codex" transport={transport} />);
    fireEvent.click(await screen.findByText('Missing CLI'));
    await screen.findByText(/CLI missing\. Select/);
    expect(screen.getByTestId('agent-auth-cli')).toBeEnabled();
    expect(screen.getByTestId('agent-auth-api_key')).toBeEnabled();
    expect(screen.queryByText('Start simulated CLI setup')).toBeNull();
    fireEvent.click(screen.getByText('Simulate error'));
    await screen.findByText(/Simulation error/);
    expect(screen.getByText(label)).toBeVisible();
    fireEvent.click(screen.getByText('Retry'));
    await screen.findByText('Disconnected');
    expect(transport.offlineAgents).toHaveBeenLastCalledWith({
      provider: 'codex',
      action: 'installed',
      revision: 2,
      token: 'c'.repeat(32),
    });
  });

  it('discards an obsolete read and never attempts Cursor login', async () => {
    const transport = runtime();
    const delayed = delayedState();
    transport.offlineAgents
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValueOnce({ ...initial, provider: 'codex' });
    const { rerender } = render(
      <OfflineAgentConnection selected="claude_code" transport={transport} />,
    );
    await waitFor(() => expect(transport.offlineAgents).toHaveBeenCalledOnce());
    expect(screen.getByTestId('offline-agent-panel')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    rerender(<OfflineAgentConnection selected="codex" transport={transport} />);
    await screen.findByText('Disconnected');
    await act(async () => delayed.resolve(configured));
    expect(screen.getByRole('status')).toHaveTextContent('Disconnected');
    expect(screen.queryByText('Remove sample key')).toBeNull();
    rerender(
      <OfflineAgentConnection selected="cursor" transport={transport} />,
    );
    expect(screen.getByTestId('agent-auth-api_key')).toBeDisabled();
    expect(screen.queryByText('Start simulated CLI setup')).toBeNull();
    expect(transport.offlineAgents).toHaveBeenCalledTimes(2);
  });

  it.each(['unmount', 'method switch', 'provider switch'])(
    'cancels a delayed begin once on %s',
    async (mode) => {
      const transport = runtime();
      const delayed = delayedState();
      transport.offlineAgents
        .mockResolvedValueOnce(initial)
        .mockReturnValueOnce(delayed.promise)
        .mockResolvedValueOnce({ ...initial, token: 'f'.repeat(32) });
      const panel = render(
        <OfflineAgentConnection selected="claude_code" transport={transport} />,
      );
      const begin = await screen.findByText('Start simulated CLI setup');
      fireEvent.click(begin);
      fireEvent.click(begin);
      if (mode === 'unmount') panel.unmount();
      else if (mode === 'method switch')
        fireEvent.click(screen.getByTestId('agent-auth-api_key'));
      else
        panel.rerender(
          <OfflineAgentConnection selected="cursor" transport={transport} />,
        );
      await act(async () => delayed.resolve(pending));
      expect(
        transport.offlineAgents.mock.calls.map(([req]) => req.action),
      ).toEqual(['read', 'begin', 'cancel']);
      expect(transport.offlineAgents).toHaveBeenLastCalledWith({
        provider: 'claude_code',
        action: 'cancel',
        revision: 0,
        token: pending.token,
      });
      expect(screen.queryByText('Complete simulated CLI setup')).toBeNull();
    },
  );

  it('allows cancel while completing and never paints a late confirmation', async () => {
    const transport = runtime();
    const delayed = delayedState();
    transport.offlineAgents
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(pending)
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValueOnce({ ...initial, token: 'd'.repeat(32) });
    render(
      <OfflineAgentConnection selected="claude_code" transport={transport} />,
    );
    fireEvent.click(await screen.findByText('Start simulated CLI setup'));
    const confirm = await screen.findByText('Complete simulated CLI setup');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.click(screen.getByText('Cancel'));
    await screen.findByText('Disconnected');
    await act(async () => delayed.resolve(connected));
    expect(screen.getByRole('status')).toHaveTextContent('Disconnected');
    expect(
      transport.offlineAgents.mock.calls.map(([req]) => req.action),
    ).toEqual(['read', 'begin', 'complete', 'cancel']);
  });

  it('requires fresh reads after a malformed response or lost completion and never retries the write', async () => {
    const transport = runtime();
    transport.offlineAgents
      .mockResolvedValueOnce({ ...connected, provider: 'codex' })
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(pending)
      .mockRejectedValueOnce(Error('private-canary'))
      .mockResolvedValueOnce(connected);
    render(
      <OfflineAgentConnection selected="claude_code" transport={transport} />,
    );
    fireEvent.click(await screen.findByText('Retry'));
    fireEvent.click(await screen.findByText('Start simulated CLI setup'));
    fireEvent.click(await screen.findByText('Complete simulated CLI setup'));
    await screen.findByText(/Status unavailable/);
    expect(document.body).not.toHaveTextContent(
      /private-canary|Disconnected|Connected · CLI/,
    );
    expect(screen.getByText(label)).toBeVisible();
    fireEvent.click(screen.getByText('Retry'));
    await screen.findByText('Connected · CLI');
    expect(
      transport.offlineAgents.mock.calls.map(([req]) => req.action),
    ).toEqual(['read', 'read', 'begin', 'complete', 'read']);
  });
});
