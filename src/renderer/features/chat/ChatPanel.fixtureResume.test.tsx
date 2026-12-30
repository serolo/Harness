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
  const resume = vi.fn(
    (
      arg: TurnStartArg,
      _source: string,
      push: (v: TurnStreamChunk) => void,
      options?: { signal?: AbortSignal },
    ) =>
      new Promise<void>((end) => {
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
    disposableFixtureChatResume: true,
    resumeFixtureChat: resume,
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
    resume,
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
describe('offline Resume panel', () => {
  it('offers explicit Resume only after an interruption', async () => {
    const { resume, type, send, begin, finish } = await setup();
    expect(screen.queryByRole('button', { name: /Resume/i })).toBeNull();
    type('First prompt');
    send();
    begin(0, 'First answer');
    await finish(0, 'interrupted');
    expect(resume).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Resume/i })).toBeEnabled();
  });

  it('pins each click to the latest turn without sending or clearing the draft, even on repeated interruption', async () => {
    const { resume, stream, type, send, prompt, button, begin, finish } =
      await setup();
    const click = () => screen.getByRole('button', { name: /Resume/i });
    type('First prompt');
    send();
    begin(0, 'First answer');
    await finish(0, 'interrupted');
    type('pending words');
    expect(click()).toHaveAttribute('type', 'button');
    expect(click().closest('form')).toBeNull();
    fireEvent.click(click());
    expect(resume.mock.calls[0].slice(0, 2)).toStrictEqual([
      {
        workspaceId,
        contextId: id(0),
        prompt:
          'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.',
        attachments: [],
        sessionId: null,
      },
      id(10),
    ]);
    begin(1, 'Next reply');
    expect(prompt()).toHaveValue('pending words');
    fireEvent.click(screen.getByText('Delivery'));
    expect(prompt()).toHaveValue('');
    expect(screen.queryByRole('button', { name: /Resume/i })).toBeNull();
    type('sibling');
    fireEvent.keyDown(prompt(), { key: 'Enter' });
    begin(2, 'Delivery reply');
    fireEvent.click(screen.getByText('Research'));
    fireEvent.click(button('stop'));
    await finish(1, 'interrupted');
    fireEvent.click(click());
    expect(resume.mock.calls[1][1]).toBe(id(11));
    begin(3, 'Final answer');
    await finish(2, 'completed');
    await finish(3, 'completed');
    expect(prompt()).toHaveValue('pending words');
    expect(stream).toHaveBeenCalledTimes(2);
    expect(resume).toHaveBeenCalledTimes(2);
    expect(button('transcript')).not.toHaveTextContent(
      'recovered_conversation_json',
    );
    expect(button('transcript')).not.toHaveTextContent('Delivery reply');
    expect(screen.queryByRole('button', { name: /Resume/i })).toBeNull();
  });
  it('refreshes a lost reply without replaying Resume or resetting the draft', async () => {
    const { resume, type, send, prompt, button, begin, finish, subscriptions } =
      await setup();
    type('First prompt');
    send();
    begin(0, 'First answer');
    await finish(0, 'interrupted');
    type('unsent');
    fireEvent.click(screen.getByRole('button', { name: /Resume/i }));
    await act(async () => subscriptions[1].end());
    fireEvent.click(button('refresh'));
    await waitFor(() =>
      expect(screen.getByTestId('chat-fixture-prompt')).toHaveValue('unsent'),
    );
    expect(prompt()).toHaveValue('unsent');
    expect(resume).toHaveBeenCalledOnce();
  });
});
