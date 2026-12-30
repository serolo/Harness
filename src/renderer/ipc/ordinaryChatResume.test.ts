import { afterEach, expect, it, vi } from 'vitest';
import * as transport from './transport';
import { ordinaryResumeFor } from './ordinaryChatResume';

afterEach(() => {
  vi.restoreAllMocks();
});

it('never substitutes a fixture or generic stream for a missing ordinary read grant', () => {
  const fallback = vi.fn();
  const base = {
    invoke: vi.fn(),
    subscribeStream: fallback,
    onEvent: vi.fn(),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    resumeFixtureChat: fallback,
  } as const;
  const selected = vi
    .spyOn(transport, 'getRendererTransport')
    .mockReturnValue(base);
  const history = { turns: [] };
  expect(ordinaryResumeFor(history)).toBeUndefined();
  const bound = vi.fn();
  const ordinary = {
    ...base,
    ordinaryResumeFor: (input: typeof history) =>
      input === history ? bound : undefined,
  };
  selected.mockReturnValue(ordinary);
  expect(ordinaryResumeFor(structuredClone(history))).toBeUndefined();
  expect(ordinaryResumeFor(history)).toBeDefined();
  expect(bound).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});
