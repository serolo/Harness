import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as transport from '@renderer/ipc/transport';
import { useChatStore } from '@renderer/stores/chat';
import { useComposerStore } from '@renderer/stores/composer';
import type { TurnStartArg, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { ChatPanel } from './ChatPanel';

const workspaceId = 'dev-workspace';
const contextId = '01923456-aaaa-7abc-8bcd-0123456789ab';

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
  const tab: ChatContextRecord = {
    id: contextId,
    workspaceId,
    label: 'Untitled',
    position: 0,
    initialSessionId: null,
    createdAt: 1,
  };
  const turns: TurnRecord[] = [];
  const calls: Array<{
    arg: TurnStartArg;
    push: (v: TurnStreamChunk) => void;
    end: () => void;
    signal?: AbortSignal;
  }> = [];
  const invoke = vi.fn(async (route: string, _request: unknown) => {
    if (route === 'chat:contexts:list') return [structuredClone(tab)];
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
        calls.push({ push, end, arg, signal: options?.signal });
      }),
  );
  const client = {
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream as transport.RendererTransport['subscribeStream'],
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  const panel = (selected = workspaceId) => {
    const props = {
      workspaceId: selected,
      ordinaryChat: selected === workspaceId,
    };
    return <ChatPanel {...props} />;
  };
  const view = render(panel());
  const input = await screen.findByRole('textbox', { name: 'Test message' });
  const type = (value: string) =>
    fireEvent.change(input, { target: { value } });
  const send = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  return { calls, invoke, stream, input, type, send, view, panel, turns, tab };
}

describe('ordinary disposable Development chat', () => {
  it('requires saved history before allowing another message, including after a refresh', async () => {
    const { calls, send, type, invoke, stream } = await setup();
    type('🙂'.repeat(257));
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    type('🙂'.repeat(256));
    send();
    await act(async () => {
      const { push, end } = calls[0];
      push({
        kind: 'started',
        turnId: '01923456-aaaa-7abc-8bcd-0123456789ac',
        sessionId: '',
        mode: 'default',
      });
      for (const delta of ['Development ', 'offline ', 'reply ', 'ready.'])
        push({ kind: 'event', event: { kind: 'text', delta } });
      push({ kind: 'event', event: { kind: 'turn_end' } });
      end();
    });
    expect(screen.queryByTestId('chat-fixture-send')).toBeNull();
    const refresh = await screen.findByTestId('chat-fixture-refresh');
    fireEvent.click(refresh);
    await screen.findByTestId('chat-fixture-send');
    expect(invoke.mock.calls.slice(-2)).toEqual([
      ['chat:contexts:list', { workspaceId }],
      ['chat:history', { workspaceId }],
    ]);
    expect(stream).toHaveBeenCalledOnce();
  });
  it('requires the offline form and opens only one literal manual stream on rapid submit', async () => {
    const { invoke, stream, input, type, calls, view } = await setup();
    expect(screen.getByText('Offline simulated chat')).toBeVisible();
    expect(screen.queryByTestId('composer-model')).toBeNull();
    expect(invoke.mock.calls).toEqual([
      ['chat:contexts:list', { workspaceId }],
      ['chat:history', { workspaceId }],
    ]);
    const prompt = '/help [literal](https://example.invalid)';
    type(prompt);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(stream).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(stream).toHaveBeenCalledOnce();
    expect(calls[0].arg).toStrictEqual({
      workspaceId,
      contextId,
      prompt,
      attachments: [],
      sessionId: null,
    });
    view.unmount();
    expect(calls[0].signal?.aborted).toBe(true);
  });
});
