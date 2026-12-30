import { afterEach, expect, it, vi } from 'vitest';
import * as transport from './transport';
import { ordinaryChildFor } from './ordinaryChatForkExecution';

afterEach(() => {
  vi.restoreAllMocks();
});

const context = '01923456-aaaa-7abc-8bcd-0123456789ab';
it.each(['first', 'send', 'resume'] as const)(
  'looks up the exact read, target and %s intent only on ordinary Development',
  (intent) => {
    const fallback = vi.fn();
    const base = {
      invoke: vi.fn(),
      subscribeStream: fallback,
      onEvent: vi.fn(),
      getPathForFile: vi.fn(),
      disposableSettings: true,
      disposableWorkspaceReview: true,
      resumeFixtureChat: fallback,
      startFixtureForkStream: fallback,
    } as const;
    const selected = vi
      .spyOn(transport, 'getRendererTransport')
      .mockReturnValue(base);
    const history = { turns: [] };
    expect(ordinaryChildFor(history, context, intent)).toBeUndefined();
    const bound = vi.fn();
    const lookup = vi.fn((read: unknown, id: string, operation: string) =>
      read === history && id === context && operation === intent
        ? bound
        : undefined,
    );
    const ordinary = { ...base, ordinaryChildFor: lookup };
    const outside = { ...ordinary, disposableWorkspaceReview: undefined };
    selected.mockReturnValue(outside);
    expect(ordinaryChildFor(history, context, intent)).toBeUndefined();
    selected.mockReturnValue({ ...ordinary, disposableFixtureChat: true });
    expect(ordinaryChildFor(history, context, intent)).toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
    selected.mockReturnValue(ordinary);
    expect(
      ordinaryChildFor(structuredClone(history), context, intent),
    ).toBeUndefined();
    expect(ordinaryChildFor(history, context, intent)).toBeDefined();
    expect(lookup).toHaveBeenLastCalledWith(history, context, intent);
    expect(fallback).not.toHaveBeenCalled();
    expect(bound).not.toHaveBeenCalled();
  },
);
