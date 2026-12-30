import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as transport from '@renderer/ipc/transport';
import { useChatStore } from '@renderer/stores/chat';
import { useComposerStore } from '@renderer/stores/composer';
import type { TurnStartArg, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { RESUME_PROMPT } from '@shared/sessionRecovery';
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

async function setup(granted = true) {
  const tab: ChatContextRecord = {
    id: contextId,
    workspaceId,
    label: 'Sample',
    position: 0,
    initialSessionId: null,
    createdAt: 1,
  };
  const turns: TurnRecord[] = [row(0)];
  const resume = vi.fn(
    (
      arg: TurnStartArg,
      _source: string,
      push: (v: TurnStreamChunk) => void,
      options?: { signal?: AbortSignal },
    ) =>
      new Promise<void>((end) => {
        calls.push({ push, end, arg, signal: options?.signal });
      }),
  );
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
  const stream = vi.fn();
  const client = {
    ordinaryResumeFor: () => (granted ? resume : undefined),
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

  function begin() {
    const { push, arg } = calls.at(-1)!;
    const turn = row(turns.length, arg.prompt);
    turns.push(turn);
    act(() => {
      push({
        kind: 'started',
        turnId: turn.id,
        sessionId: '',
        mode: 'default',
      });
      push({ kind: 'event', event: { kind: 'text', delta: parts[0] } });
    });
  }
  async function finish(completed = false) {
    const { push, end } = calls.at(-1)!;
    const turn = turns.at(-1)!;
    await act(async () => {
      if (completed) {
        for (const delta of parts.slice(1)) {
          const event = { kind: 'text' as const, delta };
          turn.events.push({
            id: id(turn.idx * 10 + turn.events.length + 1),
            turnId: turn.id,
            kind: 'text',
            event,
            ts: 2,
          });
          push({ kind: 'event', event });
        }
        turn.status = 'completed';
      }
      push({ kind: 'event', event: { kind: 'turn_end' } });
      end();
    });
  }
  return {
    resume,
    calls,
    invoke,
    stream,
    input,
    type,
    view,
    turns,
    begin,
    finish,
  };
}

const parts = ['Development ', 'offline ', 'reply ', 'ready.'];
const id = (n: number) =>
  '01923456-aaaa-7abc-8bcd-' + String(100 + n).padStart(12, '0');
const offer = () => screen.getByRole('button', { name: 'Resume' });
function row(idx: number, text = 'Sample'): TurnRecord {
  const turnId = id(idx * 10);
  return {
    id: turnId,
    idx,
    workspaceId,
    contextId,
    status: 'interrupted',
    mode: 'default',
    sessionId: null,
    startedAt: 1,
    endedAt: 2,
    inputTokens: null,
    outputTokens: null,
    events: [
      {
        id: id(idx * 10 + 1),
        ts: 1,
        turnId,
        kind: 'user_message',
        event: { kind: 'user_message', text },
      },
      {
        id: id(idx * 10 + 2),
        ts: 2,
        turnId,
        kind: 'text',
        event: { kind: 'text', delta: parts[0] },
      },
    ],
  };
}
it('offers ordinary Resume only after reading a committed interruption without starting a stream', async () => {
  const { resume, stream } = await setup();
  expect(stream).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeEnabled();
});

it('requires the bound private action even for eligible history', async () => {
  const { resume, stream } = await setup(false);
  expect(screen.getByTestId('chat-fixture-interrupted')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  expect(resume).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
});

it('retains draft edits, scopes Stop and Force, then resumes only the new interruption', async () => {
  const { type, input, resume, stream, begin, finish, invoke, turns } =
    await setup();
  type('Not submitted');
  const button = offer();
  expect(button.closest('form')).toBeNull();
  expect(button).toHaveAttribute('type', 'button');
  button.focus();
  expect(button).toHaveFocus();
  // A native button keyboard activation generates a click without a pointer.
  fireEvent.click(button, { detail: 0 });
  fireEvent.click(button);
  expect(resume).toHaveBeenCalledOnce();
  expect(resume.mock.calls[0].slice(0, 2)).toStrictEqual([
    {
      workspaceId,
      contextId,
      attachments: [],
      prompt: RESUME_PROMPT,
      sessionId: null,
    },
    turns[0].id,
  ]);
  begin();
  expect(input).toHaveValue('Not submitted');
  type('Revised');
  vi.useFakeTimers();
  fireEvent.click(screen.getByTestId('chat-fixture-stop'));
  expect(invoke).toHaveBeenCalledWith('turn:interruptContext', {
    workspaceId,
    contextId,
  });
  act(() => {
    vi.advanceTimersByTime(4999);
  });
  expect(screen.queryByTestId('chat-fixture-force')).toBeNull();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  fireEvent.click(screen.getByTestId('chat-fixture-force'));
  expect(invoke).toHaveBeenCalledWith('turn:forceInterruptContext', {
    workspaceId,
    contextId,
  });
  vi.useRealTimers();
  await finish();
  expect(resume).toHaveBeenCalledOnce();
  fireEvent.click(offer());
  expect(resume.mock.calls[1][1]).toEqual(turns[1].id);
  begin();
  await finish(true);
  expect(input).toHaveValue('Revised');
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  const transcript = screen.getByTestId('chat-fixture-transcript');
  expect(transcript).toHaveTextContent('Sample');
  expect(transcript).toHaveTextContent(parts.join(''));
  expect(transcript).not.toHaveTextContent('Revised');
  expect(transcript).not.toHaveTextContent('recovered_conversation_json');
  expect(stream).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(stream).toHaveBeenCalledOnce();
  expect(stream.mock.calls[0][1].prompt).toBe('Revised');
});

it.each(['lost', 'predecessor', 'partial', 'successor'])(
  'requires a refresh on %s ambiguity, without replay or draft loss',
  async (fault) => {
    const { type, resume, stream, begin, finish, calls, turns } = await setup();
    type('Keep me');
    fireEvent.click(offer());
    if (fault === 'lost') await act(async () => calls[0].end());
    else {
      begin();
      if (fault === 'predecessor') turns[0].id = id(88);
      if (fault === 'partial') turns[0].events.pop();
      if (fault === 'successor') turns.push(row(2));
      await finish();
      turns[0] = row(0);
      turns.length = 2;
    }
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    fireEvent.click(await screen.findByTestId('chat-fixture-refresh'));
    expect(
      await screen.findByRole('textbox', { name: 'Test message' }),
    ).toHaveValue('Keep me');
    expect(resume).toHaveBeenCalledOnce();
    expect(stream).not.toHaveBeenCalled();
  },
);

it('retires the request on unmount and drops a stale completion without reading more history', async () => {
  const { calls, view, invoke, begin, stream } = await setup();
  fireEvent.click(offer());
  begin();
  view.unmount();
  expect(calls[0].signal?.aborted).toBe(true);
  invoke.mockClear();
  await act(async () => {
    calls[0].push({ kind: 'event', event: { kind: 'turn_end' } });
    calls[0].end();
  });
  expect(invoke).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
});
