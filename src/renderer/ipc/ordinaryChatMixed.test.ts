import { afterEach, expect, it, vi } from 'vitest';
import * as transport from './transport';
import { ordinarySendFor, ordinaryCloseFor } from './ordinaryChatConcurrency';
import { ordinaryChildFor } from './ordinaryChatForkExecution';

afterEach(() => {
  vi.restoreAllMocks();
});
it('keeps mixed decisions private to the original review read and never tries a generic fallback', () => {
  const old = { turns: [] };
  const current = { turns: [] };
  const send = vi.fn();
  const branch = vi.fn();
  const close = vi.fn();
  const fallback = vi.fn();
  const client = {
    invoke: vi.fn(),
    subscribeStream: fallback,
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
    disposableWorkspaceReview: true,
    disposableSettings: true,
    ordinarySendFor: vi.fn((read: unknown, id: string) =>
      read === current && id === 'ordinary' ? send : undefined,
    ),
    ordinaryChildFor: vi.fn((read: unknown, id: string, intent: string) =>
      read === current && id === 'child' && intent === 'resume'
        ? branch
        : undefined,
    ),
    ordinaryCloseFor: vi.fn(
      (read: unknown, original: unknown, id: string, turn: string) =>
        read === current &&
        original === old &&
        id === 'child' &&
        turn === 'latest'
          ? close
          : undefined,
    ),
  } as const;
  const selected = vi
    .spyOn(transport, 'getRendererTransport')
    .mockReturnValue(client);
  expect(ordinaryChildFor(current, 'child', 'resume')).toBe(branch);
  expect(ordinarySendFor(current, 'ordinary')).toBe(send);
  expect(ordinaryCloseFor(current, old, 'child', 'latest')).toBe(close);
  expect(ordinaryChildFor(old, 'child', 'resume')).toBeUndefined();
  expect(ordinaryChildFor(current, 'ordinary', 'resume')).toBeUndefined();
  expect(ordinarySendFor(current, 'child')).toBeUndefined();
  expect(ordinaryCloseFor(current, old, 'ordinary', 'latest')).toBeUndefined();
  expect(ordinaryCloseFor(current, old, 'child', 'stale')).toBeUndefined();
  for (const mode of [
    { disposableWorkspaceReview: undefined },
    { disposableFixtureChat: true as const },
  ]) {
    selected.mockReturnValue({ ...client, ...mode });
    expect(ordinaryChildFor(current, 'child', 'resume')).toBeUndefined();
    expect(ordinarySendFor(current, 'ordinary')).toBeUndefined();
    expect(ordinaryCloseFor(current, old, 'child', 'latest')).toBeUndefined();
  }
  for (const operation of [send, branch, close, fallback])
    expect(operation).not.toHaveBeenCalled();
});
