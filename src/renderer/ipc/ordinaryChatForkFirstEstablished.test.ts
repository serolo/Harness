import { afterEach, expect, it, vi } from 'vitest';
import * as transport from './transport';
import {
  ordinaryChildFor,
  ordinaryChildPairedFor,
  ordinaryChildOrdinaryOnlyFor,
} from './ordinaryChatForkExecution';
import { ordinarySendFor } from './ordinaryChatConcurrency';
import type { ChatHistory } from '@shared/ipc';

afterEach(() => {
  vi.restoreAllMocks();
});

it('keeps the new first action distinct from ordinary, legacy and paired actions', () => {
  const history: ChatHistory = { turns: [] };
  const start = vi.fn(),
    invoke = vi.fn(),
    subscribeStream = vi.fn();
  const permit = (read: ChatHistory, owner: string, intent: string) =>
    read === history && owner === 'F' && intent === 'first';
  const client = {
    invoke,
    subscribeStream,
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
    disposableWorkspaceReview: true,
    disposableSettings: true,
    ordinaryChildFirstWithEstablishedFor: permit,
    ordinaryChildFor: (read: ChatHistory, owner: string, intent: string) =>
      permit(read, owner, intent) ? start : undefined,
  } as const;
  const selected = vi
    .spyOn(transport, 'getRendererTransport')
    .mockReturnValue(client);
  expect(ordinaryChildFor(history, 'F', 'first')).toBe(start);
  expect(
    ordinaryChildFor(structuredClone(history), 'F', 'first'),
  ).toBeUndefined();
  expect(ordinaryChildFor(history, 'E', 'first')).toBeUndefined();
  expect(ordinaryChildPairedFor(history, 'F', 'first')).toBe(false);
  expect(ordinaryChildOrdinaryOnlyFor(history, 'F', 'first')).toBe(false);
  expect(ordinarySendFor(history, 'F')).toBeUndefined();
  for (const mode of [
    { disposableWorkspaceReview: undefined },
    { disposableFixtureChat: true as const },
  ]) {
    selected.mockReturnValue({ ...client, ...mode });
    expect(ordinaryChildFor(history, 'F', 'first')).toBeUndefined();
  }
  for (const fn of [start, invoke, subscribeStream])
    expect(fn).not.toHaveBeenCalled();
});
