import { afterEach, expect, it, vi } from 'vitest';
import * as transport from './transport';
import {
  ordinaryChildFor,
  ordinaryChildPairedFor,
} from './ordinaryChatForkExecution';
import { ordinarySendFor } from './ordinaryChatConcurrency';
import type { ChatHistory } from '@shared/ipc';

afterEach(() => {
  vi.restoreAllMocks();
});

it('separates the first action from ordinary and established-child grants without a generic dispatch', () => {
  const read: ChatHistory = { turns: [] };
  const replacement: ChatHistory = { turns: [] };
  const start = vi.fn(),
    invoke = vi.fn(),
    subscribeStream = vi.fn();
  let active = read;
  const permission = (history: ChatHistory, id: string, intent: string) =>
    history === active && id === 'pending' && intent === 'first';
  const client = {
    invoke,
    subscribeStream,
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
    disposableWorkspaceReview: true,
    disposableSettings: true,
    ordinaryChildFor: (history: ChatHistory, id: string, intent: string) =>
      permission(history, id, intent) ? start : undefined,
    ordinaryChildOrdinaryOnlyFor: permission,
    ordinaryChildPairedFor: () => true,
  } as const;
  const selected = vi
    .spyOn(transport, 'getRendererTransport')
    .mockReturnValue(client);
  expect(ordinaryChildFor(read, 'pending', 'first')).toBe(start);
  expect(ordinaryChildFor(read, 'pending', 'send')).toBeUndefined();
  expect(ordinaryChildPairedFor(read, 'pending', 'first')).toBe(false);
  expect(ordinarySendFor(read, 'pending')).toBeUndefined();
  active = replacement;
  expect(ordinaryChildFor(read, 'pending', 'first')).toBeUndefined();
  for (const mode of [
    { disposableWorkspaceReview: undefined },
    { disposableFixtureChat: true as const },
  ]) {
    selected.mockReturnValue({ ...client, ...mode });
    expect(ordinaryChildFor(replacement, 'pending', 'first')).toBeUndefined();
  }
  for (const fn of [start, invoke, subscribeStream])
    expect(fn).not.toHaveBeenCalled();
});
