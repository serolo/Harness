import { afterEach, it, expect, vi } from 'vitest';
import * as transport from './transport';
import { ordinaryEditFor } from './ordinaryChatTabs';

afterEach(() => {
  vi.restoreAllMocks();
});
it('never grants ordinary editing from an unbound read or a fixture transport', () => {
  const history = { turns: [] };
  const invoke = vi.fn();
  const edit = vi.fn();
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
  expect(ordinaryEditFor(history)).toBeUndefined();
  const ordinary = {
    ...base,
    ordinaryEditFor: (input: unknown) => (input === history ? edit : undefined),
  };
  selected.mockReturnValue(ordinary);
  expect(ordinaryEditFor(structuredClone(history))).toBeUndefined();
  expect(ordinaryEditFor(history)).toBeDefined();
  selected.mockReturnValue({ ...ordinary, disposableFixtureChat: true });
  expect(ordinaryEditFor(history)).toBeUndefined();
  expect(invoke).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
});
