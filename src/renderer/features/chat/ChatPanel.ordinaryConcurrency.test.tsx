import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as transport from '@renderer/ipc/transport';
import type { ChildStart } from '@renderer/ipc/ordinaryChatForkExecution';
import { useChatStore } from '@renderer/stores/chat';
import { useComposerStore } from '@renderer/stores/composer';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import { RESUME_PROMPT } from '@shared/sessionRecovery';
import { ChatPanel } from './ChatPanel';

const workspaceId = 'dev-workspace';
const id = (i: number) => '01923456-aaaa-7abc-8bcd-0123456789a' + i;
const a = id(1);
const b = id(2);
const c = id(3);
const composer = () => screen.getByRole('textbox', { name: 'Test message' });
const draft = (value: string) =>
  fireEvent.change(composer(), { target: { value } });
const switchTo = (label: string) => fireEvent.click(screen.getByText(label));
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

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

function setup(history: ChatHistory = { turns: [] }) {
  const tabs = [a, b, c].map((contextId, position) => ({
    workspaceId,
    position,
    id: contextId,
    label: ['Alpha', 'Bravo', 'Charlie'][position],
    createdAt: 100 + position,
    initialSessionId: null,
  }));
  const invoke = vi.fn(async (route: string, _arg: unknown) => {
    if (route === 'chat:contexts:list') return tabs;
    if (route === 'chat:history') return history;
    if (['turn:interruptContext', 'turn:forceInterruptContext'].includes(route))
      return;
    throw new Error('unexpected operation');
  });
  const original = history;
  let replacementScope = false;
  const finished = new Map<string, () => void>();
  const started: string[] = [];
  const pushes = new Map<string, (chunk: TurnStreamChunk) => void>();
  const start: ChildStart = (arg, push) =>
    new Promise<void>((resolve) => {
      finished.set(arg.contextId!, resolve);
      started.push(arg.contextId!);
      pushes.set(arg.contextId!, push);
      push({
        kind: 'started',
        turnId: id(3 + started.length),
        mode: 'default',
        sessionId: '',
      });
    });
  const resume = vi.fn(
    (
      arg: Parameters<ChildStart>[0],
      _source: string,
      push: Parameters<ChildStart>[1],
    ) => start(arg, push),
  );
  const edit = vi.fn(
    async (_route: string, { contextId }: { contextId: string }) => {
      const index = tabs.findIndex((t) => t.id === contextId);
      if (index < 0) throw new Error('Unknown tab');
      tabs.splice(index, 1);
      history = {
        turns: history.turns.filter((t) => t.contextId !== contextId),
      };
    },
  );
  // Model the transport's identity check. A subsequent history read revokes
  // the previous callback even if the first owner's saved row is unchanged.
  const bindEdit = vi.fn((read: ChatHistory, previous?: ChatHistory) =>
    read === history &&
    !history.turns.some((row) => row.status === 'streaming') &&
    !(replacementScope && previous === original)
      ? edit
      : undefined,
  );
  async function complete(contextId: string, changedScope = false) {
    const parts = ['Development ', 'offline ', 'reply ', 'ready.'];
    await act(async () => {
      const push = pushes.get(contextId)!;
      for (const delta of parts)
        push({ kind: 'event', event: { kind: 'text', delta } });
      push({ kind: 'event', event: { kind: 'turn_end' } });
      replacementScope = changedScope;
      history = {
        turns: started.map<ChatHistory['turns'][number]>((owner, idx) => {
          const turnId = id(4 + idx);
          const completed = owner === contextId || !finished.has(owner);
          const text = owner === a ? 'first prompt' : 'second prompt';
          const events = completed ? parts : [];
          return {
            id: turnId,
            workspaceId,
            contextId: owner,
            idx,
            sessionId: null,
            mode: 'default',
            startedAt: 1,
            endedAt: completed ? 2 : null,
            status: completed ? 'completed' : 'streaming',
            inputTokens: null,
            outputTokens: null,
            events: [
              {
                id: id(6 + idx),
                turnId,
                ts: 1,
                kind: 'user_message',
                event: { kind: 'user_message', text },
              },
              ...events.map((delta, i) => ({
                id: '01923456-aaaa-7abc-8bcd-0123456789' + idx + i,
                turnId,
                ts: 2,
                kind: 'text' as const,
                event: { kind: 'text' as const, delta },
              })),
            ],
          };
        }),
      };
      finished.get(contextId)!();
      finished.delete(contextId);
    });
    return history;
  }
  const client = {
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: vi.fn((_route, arg, push) =>
      start(arg, push),
    ) as transport.RendererTransport['subscribeStream'],
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinaryEditFor: bindEdit,
    ordinaryResumeFor: (read: ChatHistory, context: string) =>
      read === history && context === b ? resume : undefined,
    ordinarySendFor: (read: ChatHistory, context: string) =>
      read === history && !started.includes(context) ? start : undefined,
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
  return {
    started,
    invoke,
    pushes,
    edit,
    resume,
    complete,
    bindEdit,
    original,
  };
}

async function overlap() {
  const result = setup();
  await screen.findByText('Alpha');
  draft('first prompt');
  click('Send');
  await waitFor(() => expect(result.started).toEqual([a]));
  switchTo('Bravo');
  draft('second prompt');
  expect(screen.getByTestId('chat-fixture-send')).toBeEnabled();
  fireEvent.keyDown(composer(), { key: 'Enter' });
  await waitFor(() => expect(result.started).toEqual([a, b]));
  return result;
}

describe('ordinary two-slot conversation streaming', () => {
  it('accepts an authorized sibling, blocks a third Enter, and targets Stop by context', async () => {
    const { started, invoke } = await overlap();
    switchTo('Charlie');
    draft('leave unsent');
    expect(screen.getByTestId('chat-fixture-send')).toBeDisabled();
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(started).toEqual([a, b]);
    expect(screen.getByTestId('chat-new')).toBeDisabled();
    switchTo('Alpha');
    vi.useFakeTimers();
    click('Stop');
    await act(async () => {});
    expect(invoke).toHaveBeenCalledWith('turn:interruptContext', {
      workspaceId,
      contextId: a,
    });
    switchTo('Bravo');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByTestId('chat-fixture-force')).toBeNull();
    switchTo('Alpha');
    click('Force stop');
    expect(
      invoke.mock.calls.filter(
        ([channel]) => channel === 'turn:forceInterruptContext',
      ),
    ).toEqual([['turn:forceInterruptContext', { workspaceId, contextId: a }]]);
    switchTo('Bravo');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
    switchTo('Charlie');
    expect(composer()).toHaveValue('leave unsent');
  });

  it('projects partial events by turn owner after switching rather than by active selection', async () => {
    const { pushes } = await overlap();
    const text = (key: string, delta: string) =>
      pushes.get(key)!({ kind: 'event', event: { kind: 'text', delta } });
    act(() => {
      text(a, 'Development ');
      text(b, 'Development ');
      text(a, 'offline ');
    });
    const transcript = () => screen.getByTestId('chat-fixture-transcript');
    expect(transcript()).toHaveTextContent('second prompt');
    expect(transcript()).not.toHaveTextContent('first prompt');
    expect(transcript()).not.toHaveTextContent('Development offline');
    switchTo('Alpha');
    expect(transcript()).toHaveTextContent('first prompt');
    expect(transcript()).toHaveTextContent('Development offline');
    expect(transcript()).not.toHaveTextContent('second prompt');
  });
  it.each([
    ['Alpha', a],
    ['Bravo', b],
  ])(
    'close %s captures its own running turn and waits for more than force acknowledgement',
    async (label, target) => {
      const { invoke, edit } = await overlap();
      click('Close ' + label);
      fireEvent.click(screen.getByTestId('chat-close-cancel'));
      expect(
        invoke.mock.calls.filter(([channel]) => channel.startsWith('turn:')),
      ).toEqual([]);
      click('Close ' + label);
      fireEvent.click(screen.getByTestId('chat-close-confirm'));
      await act(async () => {});
      expect(
        invoke.mock.calls.filter(([channel]) => channel.startsWith('turn:')),
      ).toEqual([
        ['turn:forceInterruptContext', { workspaceId, contextId: target }],
      ]);
      expect(edit).not.toHaveBeenCalled();
    },
  );
  it.each([false, true])(
    'revalidates a naturally completed close after both owners settle (scope changed=%s)',
    async (changedScope) => {
      const { invoke, edit, complete, bindEdit, original } = await overlap();
      click('Close Alpha');
      const confirm = screen.getByTestId('chat-close-confirm');
      await complete(a);
      const latest = await complete(b, changedScope);
      expect(
        invoke.mock.calls.filter(([channel]) => channel === 'chat:history'),
      ).toHaveLength(3);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(edit).not.toHaveBeenCalled();
      expect(confirm).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(confirm);
      });
      expect(
        invoke.mock.calls.filter(([channel]) => channel.startsWith('turn:')),
      ).toEqual([]);
      if (changedScope) {
        expect(edit).not.toHaveBeenCalled();
        return;
      }
      expect(edit.mock.calls).toEqual([
        ['chat:contexts:close', { contextId: a }],
      ]);
      expect(bindEdit).toHaveBeenCalledWith(latest, original);
      expect(screen.queryByText('Alpha')).toBeNull();
      expect(screen.getByText('Bravo').closest('[role=tab]')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const transcript = screen.getByTestId('chat-fixture-transcript');
      expect(transcript).toHaveTextContent('second prompt');
      expect(transcript).toHaveTextContent('Development offline reply ready.');
      expect(transcript).not.toHaveTextContent('first prompt');
    },
  );
  it('resumes the committed interruption in Bravo during Alpha and preserves the unsent draft', async () => {
    const { started, resume } = setup({
      turns: [
        {
          id: id(6),
          workspaceId,
          contextId: b,
          idx: 2,
          sessionId: null,
          status: 'interrupted',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          events: [
            {
              id: id(7),
              turnId: id(6),
              ts: 1,
              kind: 'user_message',
              event: { kind: 'user_message', text: 'earlier' },
            },
          ],
        },
      ],
    });
    await screen.findByText('Alpha');
    switchTo('Alpha');
    draft('first prompt');
    click('Send');
    await waitFor(() => expect(started).toEqual([a]));
    switchTo('Bravo');
    draft('do not submit');
    expect(resume).not.toHaveBeenCalled();
    click('Resume');
    expect(started).toEqual([a, b]);
    expect(resume.mock.calls[0].slice(0, 2)).toStrictEqual([
      {
        workspaceId,
        contextId: b,
        prompt: RESUME_PROMPT,
        attachments: [],
        sessionId: null,
      },
      id(6),
    ]);
    expect(composer()).toHaveValue('do not submit');
    draft('revised draft');
    switchTo('Alpha');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
    switchTo('Bravo');
    expect(composer()).toHaveValue('revised draft');
    expect(resume).toHaveBeenCalledOnce();
  });
});
