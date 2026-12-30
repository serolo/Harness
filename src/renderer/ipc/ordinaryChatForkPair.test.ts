import { afterEach, expect, it, vi } from 'vitest';
import * as transport from './transport';
import * as children from './ordinaryChatForkExecution';
import type { ChatHistory } from '@shared/ipc';
afterEach(() => {
  vi.restoreAllMocks();
});
it('distinguishes explicit per-read and per-intent pairing from the mere availability of a child action', () => {
  const current: ChatHistory = { turns: [] };
  const next: ChatHistory = { turns: [] };
  let latest = current;
  const invoke = vi.fn(),
    fallback = vi.fn(),
    start = vi.fn();
  const peer = vi.fn(
    (history: ChatHistory, id: string, intent: string) =>
      history === latest && id === 'established' && intent === 'send',
  );
  const client = {
    invoke,
    subscribeStream: fallback,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinarySendFor: vi.fn(),
    ordinaryChildFor: () => start,
    ordinaryChildPairedFor: peer,
  } as const;
  const selected = vi
    .spyOn(transport, 'getRendererTransport')
    .mockReturnValue(client);
  const paired = children.ordinaryChildPairedFor;
  expect(children.ordinaryChildFor(current, 'missing', 'send')).toBe(start);
  expect(paired(current, 'missing', 'send')).toBe(false);
  expect(paired(current, 'established', 'send')).toBe(true);
  expect(paired(current, 'established', 'resume')).toBe(false);
  expect(paired(structuredClone(current), 'established', 'send')).toBe(false);
  latest = next;
  expect(paired(current, 'established', 'send')).toBe(false);
  expect(paired(next, 'established', 'send')).toBe(true);
  for (const mode of [
    { disposableWorkspaceReview: undefined },
    { disposableFixtureChat: true as const },
    { ordinaryChildPairedFor: undefined },
  ]) {
    selected.mockReturnValue({ ...client, ...mode });
    expect(paired(next, 'established', 'send')).toBe(false);
  }
  for (const fn of [invoke, fallback, start]) expect(fn).not.toHaveBeenCalled();
});
