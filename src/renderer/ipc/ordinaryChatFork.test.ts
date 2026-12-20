import { afterEach, expect, it, vi } from 'vitest';
import * as transport from './transport';
import { ordinaryExampleFor, ordinaryForkFor } from './ordinaryChatFork';

afterEach(() => {
  vi.restoreAllMocks();
});
it('only forwards the original ordinary read and exact fork target, never falling back to unbound routes', () => {
  const history = { turns: [] };
  const contextId = '01923456-aaaa-7abc-8bcd-0123456789ab';
  const turnId = '01923456-aaaa-7abc-8bcd-0123456789ac';
  const invoke = vi.fn();
  const example = vi.fn();
  const fork = vi.fn();
  const base = {
    invoke,
    subscribeStream: vi.fn(),
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
  } as const;
  const selected = vi
    .spyOn(transport, 'getRendererTransport')
    .mockReturnValue(base);
  const unavailable = () => {
    expect(ordinaryExampleFor(history)).toBeUndefined();
    expect(ordinaryForkFor(history, contextId, turnId)).toBeUndefined();
  };
  unavailable();
  const bindExample = vi.fn((value: unknown) =>
    value === history ? example : undefined,
  );
  const bindFork = vi.fn((value: unknown, ctx: unknown, id: unknown) =>
    value === history && ctx === contextId && id === turnId ? fork : undefined,
  );
  const client = {
    ...base,
    ordinaryExampleFor: bindExample,
    ordinaryForkFor: bindFork,
  };
  selected.mockReturnValue({ ...client, disposableFixtureChat: true });
  unavailable();
  selected.mockReturnValue({
    ...client,
    disposableWorkspaceReview: undefined,
  } as transport.RendererTransport);
  unavailable();
  expect(bindExample).not.toHaveBeenCalled();
  expect(bindFork).not.toHaveBeenCalled();
  selected.mockReturnValue(client);
  expect(ordinaryExampleFor(structuredClone(history))).toBeUndefined();
  expect(ordinaryExampleFor(history)).toBe(example);
  expect(
    ordinaryForkFor(structuredClone(history), contextId, turnId),
  ).toBeUndefined();
  expect(ordinaryForkFor(history, turnId, contextId)).toBeUndefined();
  expect(ordinaryForkFor(history, contextId, turnId)).toBe(fork);
  for (const fn of [invoke, example, fork]) expect(fn).not.toHaveBeenCalled();
});
