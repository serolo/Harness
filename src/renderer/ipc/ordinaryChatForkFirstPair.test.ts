import { afterEach, expect, it, vi } from 'vitest';
import type { ChatHistory } from '@shared/ipc';
import * as transport from './transport';
import {
  ordinaryChildFirstWithFirstFor,
  ordinaryChildFirstWithFirstAndEstablishedFor,
  ordinaryChildFirstWithEstablishedFor,
  ordinaryChildOrdinaryOnlyFor,
  ordinaryChildPairedFor,
} from './ordinaryChatForkExecution';

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([false, true])(
  'checks only a literal private first permission on the exact read, combined %s',
  (combined) => {
    const current: ChatHistory = { turns: [] };
    const invoke = vi.fn(),
      subscribeStream = vi.fn();
    const permit = (history: ChatHistory, id: string) =>
      history === current && id === 'A';
    const client = {
      invoke,
      subscribeStream,
      onEvent: vi.fn(),
      getPathForFile: vi.fn(),
      disposableWorkspaceReview: true,
      disposableSettings: true,
      ordinaryChildFirstWithFirstFor: combined ? undefined : permit,
      ordinaryChildFirstWithFirstAndEstablishedFor: combined
        ? permit
        : undefined,
    } as const;
    const selected = vi
      .spyOn(transport, 'getRendererTransport')
      .mockReturnValue(client);
    const check = combined
      ? ordinaryChildFirstWithFirstAndEstablishedFor
      : ordinaryChildFirstWithFirstFor;
    expect(check(current, 'A', 'first')).toBe(true);
    expect(check(current, 'A', 'send')).toBe(false);
    expect(check(current, 'A', 'resume')).toBe(false);
    expect(check(structuredClone(current), 'A', 'first')).toBe(false);
    expect(check(current, 'B', 'first')).toBe(false);
    for (const other of [
      combined
        ? ordinaryChildFirstWithFirstFor
        : ordinaryChildFirstWithFirstAndEstablishedFor,
      ordinaryChildFirstWithEstablishedFor,
      ordinaryChildOrdinaryOnlyFor,
      ordinaryChildPairedFor,
    ])
      expect(other(current, 'A', 'first')).toBe(false);
    for (const override of [
      { disposableWorkspaceReview: undefined },
      { disposableFixtureChat: true as const },
      {
        ordinaryChildFirstWithFirstFor: () => 1,
        ordinaryChildFirstWithFirstAndEstablishedFor: () => 1,
      },
      {
        ordinaryChildFirstWithFirstFor: undefined,
        ordinaryChildFirstWithFirstAndEstablishedFor: undefined,
        ordinaryChildFirstWithEstablishedFor: permit,
      },
    ]) {
      selected.mockReturnValue({ ...client, ...override });
      expect(check(current, 'A', 'first')).toBe(false);
    }
    expect(invoke).not.toHaveBeenCalled();
    expect(subscribeStream).not.toHaveBeenCalled();
  },
);
