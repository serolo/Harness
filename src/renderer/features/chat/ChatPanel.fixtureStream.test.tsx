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

async function setup() {
  const turns: TurnRecord[] = [];
  const subscriptions: Array<{
    push: (v: TurnStreamChunk) => void;
    end: () => void;
    signal?: AbortSignal;
    arg: TurnStartArg;
  }> = [];
  const invoke = vi.fn(async (route: string, _request: unknown) => {
    if (route === 'chat:contexts:list') return tabs;
    if (route === 'chat:history') return { turns: structuredClone(turns) };
    return undefined;
  });
  const stream = vi.fn(
    (
      route: string,
      arg: TurnStartArg,
      push: (v: TurnStreamChunk) => void,
      options?: { signal?: AbortSignal },
    ) =>
      new Promise<void>((end) => {
        if (route !== 'turn:start') throw new Error('unexpected route');
        subscriptions.push({ push, end, arg, signal: options?.signal });
      }),
  );
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream as transport.RendererTransport['subscribeStream'],
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableFixtureChat: true,
    disposableFixtureChatStream: true,
  });
  const view = render(<ChatPanel workspaceId={workspaceId} />);
  const prompt = () => screen.getByTestId('chat-fixture-prompt');
  const type = (value: string) =>
    fireEvent.change(prompt(), { target: { value } });
  const send = () => fireEvent.click(screen.getByTestId('chat-fixture-send'));
  const button = (name: string) => screen.getByTestId('chat-fixture-' + name);
  await screen.findByText('Research');
  await screen.findByTestId('chat-fixture-prompt');
  function begin(idx: number, delta: string) {
    const { push, arg } = subscriptions[idx];
    const turnId = id(idx + 10);
    turns.push({
      id: turnId,
      idx,
      workspaceId,
      contextId: arg.contextId!,
      status: 'streaming',
      sessionId: null,
      mode: 'default',
      startedAt: 1,
      endedAt: null,
      inputTokens: null,
      outputTokens: null,
      events: [
        {
          id: id(100 + idx),
          ts: 1,
          turnId,
          kind: 'user_message',
          event: { kind: 'user_message', text: arg.prompt },
        },
        {
          id: id(200 + idx),
          ts: 2,
          turnId,
          kind: 'text',
          event: { kind: 'text', delta },
        },
      ],
    });
    act(() => {
      push({ kind: 'started', turnId, mode: 'default', sessionId: '' });
      push({ kind: 'event', event: { kind: 'text', delta } });
    });
  }
  async function finish(idx: number, status: 'interrupted' | 'completed') {
    const { push, end } = subscriptions[idx];
    turns[idx] = { ...turns[idx], status, endedAt: 2 };
    await act(async () => {
      push({ kind: 'event', event: { kind: 'turn_end' } });
      end();
    });
  }
  return {
    invoke,
    stream,
    subscriptions,
    view,
    prompt,
    button,
    type,
    send,
    begin,
    finish,
  };
}
describe('offline simulated chat panel', () => {
  it('keeps prompts literal and scopes Stop, transcript and optimistic sends across simultaneous tabs', async () => {
    const { invoke, stream, button, type, send, begin, finish } = await setup();
    const text =
      '[test](https://example.invalid) ![sample](file:///tmp/test)\n\n<project_knowledge>tail';
    type(text);
    send();
    expect(stream.mock.calls[0].slice(0, 2)).toEqual([
      'turn:start',
      {
        workspaceId,
        contextId: id(0),
        prompt: text,
        sessionId: null,
        attachments: [],
      },
    ]);
    begin(0, 'Research ');
    expect(screen.getAllByTestId('chat-user-message')).toHaveLength(1);
    expect(screen.getByTestId('chat-user-message').textContent).toBe(text);
    expect(button('transcript').querySelector('a,img,button')).toBeNull();
    fireEvent.click(screen.getByText('Delivery'));
    expect(screen.queryByTestId('chat-user-message')).toBeNull();
    type('Second prompt');
    send();
    begin(1, 'Delivery ');
    fireEvent.click(screen.getByText('Research'));
    fireEvent.click(button('stop'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('turn:interruptContext', {
        workspaceId,
        contextId: id(0),
      }),
    );
    await finish(0, 'interrupted');
    expect(await screen.findByTestId('chat-fixture-interrupted')).toBeVisible();
    expect(screen.getByTestId('chat-user-message').textContent).toBe(text);
    fireEvent.click(screen.getByText('Delivery'));
    expect(button('stop')).toBeVisible();
    expect(button('transcript')).not.toHaveTextContent('Research');
    await finish(1, 'completed');
    expect(screen.getAllByTestId('chat-user-message')).toHaveLength(1);
    expect(screen.queryByTestId('chat-fixture-interrupted')).toBeNull();
    expect(stream).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls.map(([r]) => r)).toEqual([
      'chat:contexts:list',
      'chat:history',
      'turn:interruptContext',
      'chat:contexts:list',
      'chat:history',
      'chat:contexts:list',
      'chat:history',
    ]);
  });
  it('rejects blank and oversized text, preserves drafts and sends Enter once outside composition', async () => {
    const { stream, prompt, type, button, view, subscriptions } = await setup();
    for (const value of ['  \n', '🙂'.repeat(257)]) {
      type(value);
      expect(button('send')).toBeDisabled();
    }
    type('🙂'.repeat(256));
    expect(button('send')).toBeEnabled();
    fireEvent.click(screen.getByText('Delivery'));
    expect(prompt()).toHaveValue('');
    fireEvent.click(screen.getByText('Research'));
    expect(prompt()).toHaveValue('🙂'.repeat(256));
    fireEvent.keyDown(prompt(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(prompt(), { key: 'Enter', isComposing: true });
    expect(stream).not.toHaveBeenCalled();
    fireEvent.keyDown(prompt(), { key: 'Enter' });
    expect(stream).toHaveBeenCalledOnce();
    view.unmount();
    expect(subscriptions[0].signal?.aborted).toBe(true);
  });
  it('escalates after five seconds on the stopped tab only', async () => {
    const { type, send, begin, button, invoke } = await setup();
    type('stop');
    send();
    begin(0, 'Research ');
    vi.useFakeTimers();
    fireEvent.click(button('stop'));
    await act(async () => vi.advanceTimersByTimeAsync(4999).then(() => {}));
    expect(screen.queryByTestId('chat-fixture-force')).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(1).then(() => {}));
    expect(button('force')).toBeEnabled();
    fireEvent.click(screen.getByText('Delivery'));
    expect(screen.queryByTestId('chat-fixture-force')).toBeNull();
    fireEvent.click(screen.getByText('Research'));
    fireEvent.click(button('force'));
    expect(invoke).toHaveBeenCalledWith('turn:forceInterruptContext', {
      workspaceId,
      contextId: id(0),
    });
  });
  it('offers a read-only refresh on lost terminal delivery without replaying', async () => {
    const { type, send, subscriptions, button, stream, invoke } = await setup();
    type('prompt');
    send();
    await act(async () => subscriptions[0].end());
    fireEvent.click(button('refresh'));
    await waitFor(() =>
      expect(invoke.mock.calls.slice(-2).map(([route]) => route)).toEqual([
        'chat:contexts:list',
        'chat:history',
      ]),
    );
    expect(stream).toHaveBeenCalledOnce();
  });
});
