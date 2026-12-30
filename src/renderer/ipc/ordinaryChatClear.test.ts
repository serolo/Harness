import { afterEach, it, expect, vi } from 'vitest';
import * as transport from './transport';
import { ordinaryClearFor } from './ordinaryChatClear';

afterEach(() => {
  vi.restoreAllMocks();
});
it('only forwards a scoped ordinary binding for the original history, never falling back to a generic command', async () => {
  const history = { turns: [] };
  const invoke = vi.fn();
  const commit = vi.fn(async () => {});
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
  const target = {
    scope: 'context',
    contextId: '01923456-aaaa-7abc-8bcd-0123456789ab',
  } as const;
  expect(ordinaryClearFor(history, target)).toBeUndefined();
  const bind = vi.fn((value: unknown, requested: unknown) =>
    value === history && requested === target ? commit : undefined,
  );
  const ordinary = { ...base, ordinaryClearFor: bind };
  selected.mockReturnValue(ordinary);
  expect(ordinaryClearFor(structuredClone(history), target)).toBeUndefined();
  expect(ordinaryClearFor(history, { scope: 'workspace' })).toBeUndefined();
  expect(ordinaryClearFor(history, target)).toBe(commit);
  selected.mockReturnValue({ ...ordinary, disposableFixtureChat: true });
  expect(ordinaryClearFor(history, target)).toBeUndefined();
  selected.mockReturnValue({
    ...ordinary,
    disposableWorkspaceReview: undefined,
  } as transport.RendererTransport);
  expect(ordinaryClearFor(history, target)).toBeUndefined();
  expect(bind).toHaveBeenCalledTimes(3);
  expect(invoke).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});
