import { afterEach, expect, it, vi } from 'vitest';
import * as transport from './transport';
import { ordinarySendFor } from './ordinaryChatConcurrency';

afterEach(() => {
  vi.restoreAllMocks();
});

it('only selects an exact ordinary read and target, never a fixture, child or generic Send fallback', () => {
  const history = { turns: [] };
  const context = '01923456-aaaa-7abc-8bcd-0123456789ab';
  const fallback = vi.fn();
  const base = {
    invoke: vi.fn(),
    subscribeStream: fallback,
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinaryChildFor: fallback,
  } as const;
  const selected = vi
    .spyOn(transport, 'getRendererTransport')
    .mockReturnValue(base);
  expect(ordinarySendFor(history, context)).toBeUndefined();
  const start = vi.fn();
  const lookup = vi.fn((read: unknown, id: string) =>
    read === history && id === context ? start : undefined,
  );
  const ordinary = { ...base, ordinarySendFor: lookup };
  const outsideReview = { ...ordinary, disposableWorkspaceReview: undefined };
  selected.mockReturnValue(outsideReview);
  expect(ordinarySendFor(history, context)).toBeUndefined();
  selected.mockReturnValue({ ...ordinary, disposableFixtureChat: true });
  expect(ordinarySendFor(history, context)).toBeUndefined();
  expect(lookup).not.toHaveBeenCalled();
  selected.mockReturnValue(ordinary);
  expect(ordinarySendFor(structuredClone(history), context)).toBeUndefined();
  expect(ordinarySendFor(history, 'other')).toBeUndefined();
  expect(ordinarySendFor(history, context)).toBe(start);
  expect(lookup).toHaveBeenLastCalledWith(history, context);
  expect(start).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});
