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
  OfflineIntegrationsState,
  OfflineIntegrationsTransport,
} from '@renderer/ipc/offlineIntegrations';
import {
  OfflineIntegrationsPanel,
  canSimulateIntegrations,
} from './OfflineIntegrationsPanel';

function state(
  key: string,
  revision = 0,
  status: OfflineIntegrationsState['status'] = 0,
  pending = false,
): OfflineIntegrationsState {
  return { version: 1, token: key.repeat(32), revision, status, pending };
}
function runtime(...responses: OfflineIntegrationsState[]) {
  const offlineIntegrations =
    vi.fn<NonNullable<OfflineIntegrationsTransport['offlineIntegrations']>>();
  for (const reply of responses)
    offlineIntegrations.mockResolvedValueOnce(reply);
  return {
    disposableSettings: true,
    disposableWorkspaceReview: true,
    offlineIntegrations,
    invoke: vi.fn(),
    onEvent: vi.fn(),
    subscribeStream: vi.fn(),
    getPathForFile: vi.fn(),
  } satisfies OfflineIntegrationsTransport;
}
function delay() {
  let resolve!: (value: OfflineIntegrationsState) => void;
  const promise = new Promise<OfflineIntegrationsState>((release) => {
    resolve = release;
  });
  return { resolve, promise };
}
const panel = () => screen.getByTestId('offline-integrations');
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name), { detail: 0 });
const ready = async (revision: number) => {
  await waitFor(() => expect(panel()).toHaveAttribute('data-state', 'ready'));
  expect(panel()).toHaveAttribute('data-revision', String(revision));
  expect(button('Refresh')).toBeEnabled();
  warning();
};
function warning() {
  expect(screen.getByText('Offline integration simulation')).toBeVisible();
  expect(
    screen.getByText(
      'No real account is connected. Samples are discarded on quit.',
    ),
  ).toBeVisible();
  expect(
    screen.getByText(
      'GitHub account management is unavailable in this test session.',
    ),
  ).toBeVisible();
  expect(
    panel().querySelector('a,input,textarea,[contenteditable],iframe,.xterm'),
  ).toBeNull();
  expect(panel().outerHTML).not.toMatch(
    /private-canary|https?:|@|[a-f0-9]{32}/,
  );
}
const signIn = 'Simulate Sign in';
const again = 'Simulate Sign in again';
const logout = 'Simulate Log out';

describe('User Integrations simulation', () => {
  it('requires each positive hint and excludes every conflicting fixture without probing it', () => {
    const transport = runtime();
    expect(canSimulateIntegrations(transport)).toBe(true);
    for (const missing of [
      'disposableSettings',
      'disposableWorkspaceReview',
      'offlineIntegrations',
    ])
      expect(
        canSimulateIntegrations({ ...transport, [missing]: undefined }),
      ).toBe(false);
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
        canSimulateIntegrations({
          ...transport,
          ['disposable' + fixture]: true,
        }),
      ).toBe(false);
    expect(transport.offlineIntegrations).not.toHaveBeenCalled();
  });
  it('offers only fixed samples with inert missing guidance and actionable inspection failures', async () => {
    const transport = runtime(
      state('a'),
      state('b', 1, 1),
      state('c', 2, 2),
      state('d', 3, 3),
      state('e', 4),
    );
    render(
      <StrictMode>
        <OfflineIntegrationsPanel transport={transport} />
      </StrictMode>,
    );
    warning();
    expect(button('Refresh')).toBeDisabled();
    await ready(0);
    const sample = screen.getByRole('combobox', { name: 'CLI sample' });
    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual([
      'Installed and signed out',
      'Missing',
      'Unsupported site',
      'Inspection failure',
    ]);
    for (const [value, revision, description] of [
      ['1', 1, /simulate installation/],
      ['2', 2, /unsupported/],
      ['3', 3, /inspection failed/],
      ['0', 4, /installed and signed out/],
    ] as const) {
      fireEvent.change(sample, { target: { value } });
      await ready(revision);
      expect(sample).toHaveValue(value);
      expect(screen.getByRole('status')).toHaveTextContent(description);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByText(logout)).toBeNull();
      if (value === '1') expect(screen.queryByText(signIn)).toBeNull();
      else expect(button(signIn)).toBeEnabled();
    }
    expect(transport.offlineIntegrations.mock.calls).toEqual([
      [{ action: 'read' }],
      ...[1, 2, 3, 0].map((sample, revision) => [
        {
          action: 'sample',
          sample,
          revision,
          token: 'abcd'[revision].repeat(32),
        },
      ]),
    ]);
  });

  it('waits for refresh, cancels reauthentication without losing the site, renews once and logs out', async () => {
    const check = delay();
    const transport = runtime(
      state('a'),
      state('b'),
      state('c', 0, 0, true),
      state('d', 1, 4),
    );
    const send = transport.offlineIntegrations.mockReturnValueOnce(
      check.promise,
    );
    for (const reply of [
      state('f', 1, 4, true),
      state('0', 1, 4),
      state('1', 1, 4, true),
      state('2', 2, 4),
      state('3', 2, 4),
      state('4', 3),
      state('5', 3),
    ])
      send.mockResolvedValueOnce(reply);
    render(<OfflineIntegrationsPanel transport={transport} />);
    await ready(0);
    button('Refresh').focus();
    expect(button('Refresh')).toHaveFocus();
    click('Refresh');
    await ready(0);
    click(signIn);
    await screen.findByText('Finish');
    warning();
    expect(button('Refresh')).toBeDisabled();
    expect(screen.getByRole('combobox')).toBeDisabled();
    click('Finish');
    await waitFor(() => expect(send).toHaveBeenCalledTimes(5));
    expect(screen.queryByText('Connected')).toBeNull();
    expect(screen.queryByText(logout)).toBeNull();
    await act(async () => check.resolve(state('e', 1, 4)));
    await ready(1);
    for (const [choice, revision] of [
      ['Cancel', 1],
      ['Finish', 2],
    ] as const) {
      click(again);
      await screen.findByText('Finish');
      expect(screen.queryByText(logout)).toBeNull();
      click(choice);
      await ready(revision);
      expect(screen.getByText('Connected')).toBeVisible();
      expect(screen.getByText('Sample site')).toBeVisible();
      expect(screen.getByText('Active site only')).toBeVisible();
      expect(screen.queryByRole('combobox')).toBeNull();
    }
    click(logout);
    await ready(3);
    expect(screen.getByText('Not connected')).toBeVisible();
    expect(screen.queryByText('Sample site')).toBeNull();
    expect(button(signIn)).toBeEnabled();
    expect(send.mock.calls).toEqual([
      [{ action: 'read' }],
      ...[
        'refresh',
        'begin',
        'complete',
        'refresh',
        'begin',
        'cancel',
        'begin',
        'complete',
        'refresh',
        'logout',
        'refresh',
      ].map((action, i) => [
        {
          action,
          revision: [0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 3][i],
          token: 'abcdef01234'[i].repeat(32),
        },
      ]),
    ]);
    for (const spy of [
      transport.invoke,
      transport.onEvent,
      transport.subscribeStream,
      transport.getPathForFile,
    ])
      expect(spy).not.toHaveBeenCalled();
  });

  it('interrupts a held completion and ignores the late success after cancellation', async () => {
    const held = delay();
    const transport = runtime(state('a'), state('b', 0, 0, true));
    const send = transport.offlineIntegrations
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce(state('c'));
    render(<OfflineIntegrationsPanel transport={transport} />);
    await ready(0);
    click(signIn);
    await screen.findByText('Finish');
    click('Finish');
    expect(button('Finish')).toBeDisabled();
    expect(button('Cancel')).toBeEnabled();
    click('Cancel');
    await ready(0);
    await act(async () => held.resolve(state('d', 1, 4)));
    expect(button(signIn)).toBeEnabled();
    expect(send.mock.calls.map(([request]) => request.action)).toEqual([
      'read',
      'begin',
      'complete',
      'cancel',
    ]);
  });
  it.each(['lost', 'substituted'])(
    'requires a fresh read after a %s logout refresh',
    async (fault) => {
      const transport = runtime(state('a', 1, 4), state('b', 2));
      const send = transport.offlineIntegrations;
      if (fault === 'lost') send.mockRejectedValueOnce(Error('private-canary'));
      else send.mockResolvedValueOnce(state('c', 2, 4));
      send.mockResolvedValueOnce(state('d', 2));
      render(<OfflineIntegrationsPanel transport={transport} />);
      await ready(1);
      click(logout);
      expect(await screen.findByRole('alert')).toHaveTextContent(/Retry/);
      warning();
      expect(screen.queryByText(logout)).toBeNull();
      expect(screen.queryByText(signIn)).toBeNull();
      click('Retry');
      await ready(2);
      expect(send.mock.calls.map(([request]) => request.action)).toEqual([
        'read',
        'logout',
        'refresh',
        'read',
      ]);
    },
  );
  it('retires late attempts only on the original transport and cancels pending work on unmount', async () => {
    const held = delay();
    const first = runtime(state('a'));
    first.offlineIntegrations.mockReturnValueOnce(held.promise);
    const second = runtime(state('c', 1, 4), state('d', 1, 4, true));
    const view = render(<OfflineIntegrationsPanel transport={first} />);
    await ready(0);
    click(signIn);
    view.rerender(<OfflineIntegrationsPanel transport={second} />);
    await ready(1);
    await act(async () => held.resolve(state('b', 0, 0, true)));
    expect(first.offlineIntegrations).toHaveBeenLastCalledWith({
      action: 'cancel',
      revision: 0,
      token: 'b'.repeat(32),
    });
    expect(second.offlineIntegrations).toHaveBeenCalledExactlyOnceWith({
      action: 'read',
    });
    click(again);
    await screen.findByText('Finish');
    view.unmount();
    expect(second.offlineIntegrations).toHaveBeenLastCalledWith({
      action: 'cancel',
      revision: 1,
      token: 'd'.repeat(32),
    });
  });
  it('clears a pending connection on idle loss and waits for explicit Retry', async () => {
    const source = new AbortController();
    const transport = {
      ...runtime(state('a', 1, 4), state('b', 1, 4, true), state('c', 1, 4)),
      integrationsLifetime: source.signal,
    };
    render(<OfflineIntegrationsPanel transport={transport} />);
    await ready(1);
    click(again);
    await screen.findByText('Finish');
    transport.integrationsLifetime = new AbortController().signal;
    act(() => source.abort());
    warning();
    expect(screen.getByRole('alert')).toBeVisible();
    expect(screen.queryByText('Finish')).toBeNull();
    expect(screen.queryByText('Sample site')).toBeNull();
    expect(transport.offlineIntegrations).toHaveBeenCalledTimes(2);
    click('Retry');
    await ready(1);
    expect(transport.offlineIntegrations).toHaveBeenLastCalledWith({
      action: 'read',
    });
  });
});
