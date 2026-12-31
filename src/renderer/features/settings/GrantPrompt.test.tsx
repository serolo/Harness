import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Events } from '@shared/ipc';
import { invoke, onEvent } from '@renderer/ipc';
import { GrantPrompt } from './GrantPrompt';

vi.mock('@renderer/ipc', () => ({
  invoke: vi.fn(async () => undefined),
  onEvent: vi.fn(() => () => {}),
}));

function openPair() {
  vi.clearAllMocks();
  render(<GrantPrompt />);
  const send = <K extends 'control:grantPrompt' | 'control:grantClosed'>(
    channel: K,
    payload: Events[K],
  ) => {
    const listener = vi
      .mocked(onEvent)
      .mock.calls.find(([name]) => name === channel)![1] as (
      value: Events[K],
    ) => void;
    act(() => listener(payload));
  };
  send('control:grantPrompt', {
    requestId: 'current',
    code: '123456',
    grant: {
      clientId: '',
      label: 'Test',
      projectIds: [],
      projectNames: {},
      scopes: [],
      availableActions: [],
      expiresAt: Date.now() + 60000,
      lifetime: 'finite',
      revision: 0,
      policy: { version: 1, mode: 'ask', actions: [] },
    },
  });
  return send;
}

it('keeps a new pairing open after an old close and submits only the current request', async () => {
  const send = openPair();
  send('control:grantClosed', { requestId: 'previous' });
  expect(screen.getByText('123456')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /approve pairing/i }));
  await waitFor(() => expect(screen.queryByText('123456')).toBeNull());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('control:resolvePair', {
    requestId: 'current',
    choices: { policy: { version: 1, mode: 'ask', actions: [] } },
  });
});

it('denies the pending pairing when dismissed by keyboard', () => {
  openPair();
  fireEvent.keyDown(screen.getByRole('button', { name: /deny/i }), {
    key: 'Escape',
  });
  expect(invoke).toHaveBeenCalledExactlyOnceWith('control:resolvePair', {
    requestId: 'current',
    choices: null,
  });
});
