import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as transport from '@renderer/ipc/transport';
import { useChatStore } from '@renderer/stores/chat';
import { useComposerStore } from '@renderer/stores/composer';
import type { TurnStartArg, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { ChatPanel } from './ChatPanel';

const workspaceId = 'dev-workspace';
const id = (n: number) =>
  '01923456-aaaa-7abc-8bcd-' + String(n).padStart(12, '0');
const tabs: ChatContextRecord[] = ['Research', 'Delivery'].map(
  (label, position) => ({
    id: id(position),
    workspaceId,
    label,
    position,
    initialSessionId: null,
    createdAt: 1,
  }),
);
beforeEach(() => {
  useChatStore.setState({
    byWorkspace: {},
    busyByWorkspace: {},
    taskTurnsByWorkspace: {},
  });
  useComposerStore.setState({
    activeContextByWorkspace: {},
    pendingPromptByContext: {},
    pendingPromptByWorkspace: {},
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const source = 'fixture-only-codex';
const child = 'fixture-child-' + id(2);
const fork = 'chat:contexts:fork';
const target = { workspaceId, turnId: id(11) };
const button = (name: string) => screen.getByTestId('chat-fixture-' + name);
const prompt = () => button('prompt');
const type = (value: string) =>
  fireEvent.change(prompt(), { target: { value } });
const send = () => fireEvent.click(button('send'));
function turn(
  idx: number,
  context: number,
  text: string,
  delta: string,
  sessionId: string | null,
): TurnRecord {
  const turnId = id(10 + idx);
  return {
    id: turnId,
    idx,
    workspaceId,
    contextId: id(context),
    status: 'completed',
    sessionId,
    mode: idx < 3 ? null : 'default',
    model: context ? 'fixture-model' : null,
    harness: context ? 'codex' : null,
    startedAt: 1,
    endedAt: 2,
    inputTokens: null,
    outputTokens: null,
    events: [
      {
        id: id(100 + idx),
        ts: 1,
        turnId,
        kind: 'user_message',
        event: { kind: 'user_message', text },
      },
      {
        id: id(200 + idx),
        ts: 2,
        turnId,
        kind: 'text',
        event: { kind: 'text', delta },
      },
    ],
  };
}
async function setup() {
  const rows = tabs.map((t) => ({
    ...t,
    forkSession: false,
    initialModel: null,
    initialHarness: null,
  })) as ChatContextRecord[];
  const turns: TurnRecord[] = [
    turn(0, 0, 'Review the design.', 'The queue is ready.', null),
    turn(1, 1, 'Check delivery.', 'Parcel dispatched.', source),
    {
      ...turn(2, 0, 'Inspect the retry.', 'Waiting for a reply.', null),
      status: 'interrupted',
    },
  ];
  const subscriptions: Array<{
    push: (v: TurnStreamChunk) => void;
    end: () => void;
    signal?: AbortSignal;
    arg: TurnStartArg;
  }> = [];
  let pendingHistory: Promise<void> | undefined;
  const holdHistory = () => {
    let release!: () => void;
    pendingHistory = new Promise<void>((resolve) => {
      release = resolve;
    });
    return async () =>
      act(async () => {
        release();
      });
  };
  const invoke = vi.fn(async (route: string, _request: unknown) => {
    if (route === 'chat:contexts:list') return structuredClone(rows);
    if (route === 'chat:history') {
      const result = { turns: structuredClone(turns) };
      const wait = pendingHistory;
      pendingHistory = undefined;
      if (wait) await wait;
      return result;
    }
    if (route === fork) {
      const row: ChatContextRecord = {
        ...rows[1],
        id: id(2),
        position: 2,
        label: 'Forked chat',
        initialSessionId: source,
        initialHarness: 'codex',
        initialModel: 'fixture-model',
        forkSession: true,
      };
      rows.push(row);
      return structuredClone(row);
    }
    return undefined;
  });
  const start = vi.fn(
    (
      arg: TurnStartArg,
      _intent: transport.FixtureForkStream,
      push: (v: TurnStreamChunk) => void,
      options?: { signal?: AbortSignal },
    ) =>
      new Promise<void>((end) =>
        subscriptions.push({ push, end, arg, signal: options?.signal }),
      ),
  );
  const generic = vi.fn();
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: generic,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableFixtureChat: true,
    disposableFixtureChatStream: true,
    disposableFixtureChatForkStream: true,
    startFixtureForkStream: start,
  });
  const view = render(<ChatPanel workspaceId={workspaceId} />);
  await screen.findByText('Research');
  expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
  fireEvent.click(screen.getByText('Delivery'));
  const forkButton = await screen.findByTestId('chat-fixture-fork');
  fireEvent.click(forkButton);
  fireEvent.click(forkButton);
  await screen.findByText('Forked chat');
  await waitFor(() =>
    expect(button('transcript')).not.toHaveTextContent('Parcel dispatched.'),
  );
  expect(invoke.mock.calls.filter(([r]) => r === fork)).toEqual([
    [fork, target],
  ]);
  expect(start).not.toHaveBeenCalled();
  expect(generic).not.toHaveBeenCalled();
  for (const name of [
    'chat-clear-context',
    'chat-clear-workspace',
    'chat-fixture-resume',
  ])
    expect(screen.queryByTestId(name)).toBeNull();
  const consume = () => {
    rows[2] = {
      ...rows[2],
      initialSessionId: null,
      initialHarness: null,
      initialModel: null,
      forkSession: false,
    };
  };
  const begin = (i: number, sessionId: string | null) => {
    const { arg, push } = subscriptions[i];
    const context = arg.contextId === id(2) ? 2 : 1;
    if (context === 2) consume();
    const delta = context === 2 ? 'Forked chat ' : 'Delivery ';
    const next = turn(i + 3, context, arg.prompt, delta, sessionId);
    turns.push({ ...next, status: 'streaming', endedAt: null });
    act(() => {
      push({
        kind: 'started',
        mode: 'default',
        turnId: next.id,
        sessionId: sessionId ?? '',
      });
      push({ kind: 'event', event: { kind: 'text', delta } });
    });
  };
  async function finish(i: number, status: 'interrupted' | 'completed') {
    const { push, end } = subscriptions[i];
    turns[i + 3] = { ...turns[i + 3], status, endedAt: 2 };
    await act(async () => {
      push({ kind: 'event', event: { kind: 'turn_end' } });
      end();
    });
  }
  return {
    view,
    invoke,
    start,
    generic,
    subscriptions,
    consume,
    begin,
    finish,
    holdHistory,
  };
}
describe('offline fork streaming panel', () => {
  it('consumes the pending badge only once, streams siblings independently and preserves the draft on explicit Resume', async () => {
    const { invoke, start, generic, subscriptions, begin, finish } =
      await setup();
    const text = '[private](https://invalid.example) child request';
    type(text);
    fireEvent.keyDown(prompt(), { key: 'Enter' });
    fireEvent.keyDown(prompt(), { key: 'Enter' });
    expect(start).toHaveBeenCalledOnce();
    expect(start.mock.calls[0].slice(0, 2)).toStrictEqual([
      {
        workspaceId,
        contextId: id(2),
        sessionId: null,
        attachments: [],
        prompt: text,
      },
      { intent: 'first', expectedLatestTurnId: null },
    ]);
    begin(0, child);
    expect(prompt()).toHaveValue('');
    expect(button('transcript')).toHaveTextContent(text);
    expect(button('transcript').querySelector('a')).toBeNull();
    fireEvent.click(screen.getByText('Delivery'));
    expect(button('transcript')).not.toHaveTextContent('child request');
    type('Parent only');
    send();
    expect(start.mock.calls[1].slice(0, 2)).toStrictEqual([
      {
        workspaceId,
        contextId: id(1),
        sessionId: source,
        attachments: [],
        prompt: 'Parent only',
      },
      { intent: 'send', expectedLatestTurnId: id(11) },
    ]);
    begin(1, source);
    fireEvent.click(screen.getByText('Forked chat'));
    fireEvent.click(button('stop'));
    expect(invoke).toHaveBeenCalledWith('turn:interruptContext', {
      workspaceId,
      contextId: id(2),
    });
    await finish(0, 'interrupted');
    expect(subscriptions[1].signal?.aborted).toBe(false);
    expect(button('transcript')).not.toHaveTextContent('Parent only');
    type('Draft for later');
    const resume = button('resume');
    expect(resume.closest('form')).toBeNull();
    fireEvent.click(resume);
    fireEvent.click(resume);
    expect(start).toHaveBeenCalledTimes(3);
    expect(start.mock.calls[2].slice(0, 2)).toStrictEqual([
      {
        workspaceId,
        contextId: id(2),
        sessionId: child,
        attachments: [],
        prompt:
          'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.',
      },
      { intent: 'resume', expectedLatestTurnId: id(13) },
    ]);
    begin(2, child);
    await finish(1, 'completed');
    await finish(2, 'completed');
    expect(prompt()).toHaveValue('Draft for later');
    send();
    expect(start.mock.calls[3][1]).toEqual({
      intent: 'send',
      expectedLatestTurnId: id(15),
    });
    expect(start.mock.calls[3][0].sessionId).toBe(child);
    expect(generic).not.toHaveBeenCalled();
  });
  it('serializes sibling confirmations and preserves the newer committed reply when an old history read arrives', async () => {
    const { invoke, begin, finish, holdHistory } = await setup();
    type('Child request');
    send();
    begin(0, child);
    fireEvent.click(screen.getByText('Delivery'));
    type('Parent request');
    send();
    begin(1, source);
    invoke.mockClear();
    const release = holdHistory();
    await finish(0, 'completed');
    await finish(1, 'interrupted');
    const calls = () => invoke.mock.calls.map(([route]) => route);
    const pair = ['chat:contexts:list', 'chat:history'];
    expect(calls()).toEqual(pair);
    await release();
    expect(calls()).toEqual([...pair, ...pair]);
    expect(button('resume')).toBeEnabled();
    expect(button('transcript')).toHaveTextContent('Parent request');
    fireEvent.click(screen.getByText('Forked chat'));
    expect(button('transcript')).toHaveTextContent('Child request');
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    expect(screen.queryByTestId('chat-fixture-resume')).toBeNull();
  });
  it.each([false, true])(
    'defers a sibling first Send behind confirmation without claiming a cancelled draft (cancel %s)',
    async (cancel) => {
      const { start, invoke, begin, finish, holdHistory } = await setup();
      fireEvent.click(screen.getByText('Delivery'));
      type('Parent request');
      send();
      begin(0, source);
      const release = holdHistory();
      await finish(0, 'completed');
      fireEvent.click(screen.getByText('Forked chat'));
      type('Queued child');
      send();
      expect(start).toHaveBeenCalledTimes(1);
      if (cancel) {
        fireEvent.click(button('stop'));
        expect(prompt()).toHaveValue('Queued child');
        expect(button('send')).toBeEnabled();
        expect(
          invoke.mock.calls.filter(([name]) => name.startsWith('turn:')),
        ).toEqual([]);
      }
      await release();
      if (cancel) {
        expect(start).toHaveBeenCalledTimes(1);
        expect(prompt()).toHaveValue('Queued child');
        send();
      }
      expect(start).toHaveBeenCalledTimes(2);
      expect(start.mock.calls[1].slice(0, 2)).toEqual([
        {
          workspaceId,
          contextId: id(2),
          sessionId: null,
          attachments: [],
          prompt: 'Queued child',
        },
        { intent: 'first', expectedLatestTurnId: null },
      ]);
      begin(1, child);
      await finish(1, 'completed');
      expect(prompt()).toHaveValue('');
    },
  );
  it('requires a fresh ordinary send when the first claim committed without a turn', async () => {
    const { start, subscriptions, consume } = await setup();
    type('No turn saved');
    send();
    consume();
    await act(async () => subscriptions[0].end());
    fireEvent.click(button('refresh'));
    await waitFor(() => expect(prompt()).toHaveValue('No turn saved'));
    expect(screen.queryByTestId('chat-fixture-resume')).toBeNull();
    expect(screen.queryByTestId('chat-fixture-pending')).toBeNull();
    expect(start).toHaveBeenCalledOnce();
    send();
    expect(start.mock.calls[1].slice(0, 2)).toEqual([
      {
        workspaceId,
        contextId: id(2),
        sessionId: null,
        prompt: 'No turn saved',
        attachments: [],
      },
      { intent: 'send', expectedLatestTurnId: null },
    ]);
  });
  it('allows explicit sessionless recovery without returning the parent handle', async () => {
    const { start, begin, finish } = await setup();
    type('Initial request');
    send();
    begin(0, null);
    await finish(0, 'interrupted');
    fireEvent.click(button('resume'));
    expect(start.mock.calls[1][0].sessionId).toBeNull();
    expect(start.mock.calls[1][1]).toEqual({
      intent: 'resume',
      expectedLatestTurnId: id(13),
    });
  });
  it('rejects the source session in a child frame and never replays after detach', async () => {
    const { start, subscriptions, view } = await setup();
    type('Prompt');
    send();
    await act(async () => {
      subscriptions[0].push({
        kind: 'started',
        mode: 'default',
        turnId: id(13),
        sessionId: source,
      });
      subscriptions[0].end();
    });
    expect(prompt()).toHaveValue('Prompt');
    expect(button('refresh')).toBeVisible();
    view.unmount();
    expect(start).toHaveBeenCalledOnce();
  });
});
