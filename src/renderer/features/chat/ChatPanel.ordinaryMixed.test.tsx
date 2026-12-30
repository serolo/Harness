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
const id = (i: number) =>
  '01923456-aaaa-7abc-8bcd-' + String(i).padStart(12, '0');
const ordinary = id(1);
const fork = id(2);
const third = id(3);
const composer = () => screen.getByRole('textbox', { name: 'Test message' });
const draft = (value: string) =>
  fireEvent.change(composer(), { target: { value } });
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const select = (owner: string) =>
  fireEvent.click(
    screen.getByText(
      owner === fork ? 'Branch' : owner === ordinary ? 'Main' : 'Other',
    ),
  );
const parts = ['Development ', 'offline ', 'reply ', 'ready.'];
type Row = ChatHistory['turns'][number];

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

// The example was closed. The saved child is indistinguishable from an
// ordinary conversation except for its private start and Resume callbacks.
function row(
  contextId: string,
  idx: number,
  text: string,
  status: Row['status'],
): Row {
  const turnId = id(10 + idx);
  return {
    id: turnId,
    idx,
    workspaceId,
    contextId,
    mode: 'default',
    status,
    sessionId: null,
    startedAt: 100 + idx,
    endedAt: status === 'streaming' ? null : 200 + idx,
    inputTokens: null,
    outputTokens: null,
    events: [
      {
        id: id(100 + idx * 10),
        turnId,
        ts: 100 + idx,
        kind: 'user_message',
        event: { kind: 'user_message', text },
      },
      ...parts.slice(0, status === 'completed' ? 4 : 1).map((delta, i) => ({
        id: id(101 + idx * 10 + i),
        turnId,
        ts: 110 + idx + i,
        kind: 'text' as const,
        event: { kind: 'text' as const, delta },
      })),
    ],
  };
}
function setup(
  interrupted?: string,
  options: { untitled?: boolean; delayChild?: boolean } = {},
) {
  const tabs = [ordinary, fork, third].map((id, position) => ({
    id,
    workspaceId,
    position,
    label: [options.untitled ? 'Untitled' : 'Main', 'Branch', 'Other'][
      position
    ],
    createdAt: 1 + position,
    initialSessionId: null,
  }));
  const rows = [
    row(
      fork,
      1,
      'stored child',
      interrupted === fork ? 'interrupted' : 'completed',
    ),
  ];
  if (interrupted === ordinary)
    rows.push(row(ordinary, 2, 'stored ordinary', 'interrupted'));
  let history: ChatHistory;
  let replaced = false;
  const invoke = vi.fn(async (route: string, _arg: unknown) => {
    if (route === 'chat:contexts:list') return structuredClone(tabs);
    if (route === 'chat:history') {
      history = { turns: structuredClone(rows) };
      return history;
    }
    if (
      route === 'turn:interruptContext' ||
      route === 'turn:forceInterruptContext'
    )
      return;
    throw new Error('unexpected route');
  });
  const jobs = new Map<
    string,
    { record: Row; push: (chunk: TurnStreamChunk) => void; end: () => void }
  >();
  const calls: Array<{ kind: string; arg: Parameters<ChildStart>[0] }> = [];
  const start =
    (kind: string): ChildStart =>
    (arg, push) =>
      new Promise<void>((end) => {
        const owner = arg.contextId!;
        calls.push({ kind, arg });
        const record = row(
          owner,
          rows.at(-1)!.idx + 1,
          arg.prompt,
          'streaming',
        );
        if (owner === ordinary && tabs[0].label === 'Untitled')
          tabs[0].label = arg.prompt;
        rows.push(record);
        jobs.set(owner, { record, push, end });
        if (options.delayChild && owner === fork) {
          record.events.splice(1);
          return;
        }
        push({
          kind: 'started',
          turnId: record.id,
          mode: 'default',
          sessionId: '',
        });
        push({ kind: 'event', event: { kind: 'text', delta: parts[0] } });
      });
  const edit = vi.fn(
    async (route: string, { contextId }: { contextId: string }) => {
      if (route !== 'chat:contexts:close') throw Error('Unexpected edit');
      const index = tabs.findIndex((t) => t.id === contextId);
      if (index < 0) throw Error('Missing tab');
      tabs.splice(index, 1);
      for (let i = rows.length - 1; i >= 0; i--)
        if (rows[i].contextId === contextId) rows.splice(i, 1);
    },
  );
  const available = (read: ChatHistory, owner: string) =>
    read === history && !jobs.has(owner) && jobs.size < 2;
  const fallback = vi.fn();
  const client = {
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: fallback,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinaryEditFor: (read: ChatHistory, previous?: ChatHistory) =>
      read === history && !jobs.size && !(previous && replaced)
        ? edit
        : undefined,
    ordinaryCloseFor: (
      read: ChatHistory,
      _original: ChatHistory,
      target: string,
      turnId: string,
    ) =>
      read === history &&
      rows.some(
        (r) =>
          r.contextId === target && r.id === turnId && r.status !== 'streaming',
      )
        ? edit
        : undefined,
    ordinaryChildPairedFor: (
      read: ChatHistory,
      owner: string,
      intent: string,
    ) =>
      available(read, owner) &&
      owner === fork &&
      (intent === 'send' ||
        (intent === 'resume' &&
          read.turns.filter((row) => row.contextId === owner).at(-1)?.status ===
            'interrupted')),
    ordinaryChildFor: (read: ChatHistory, owner: string, intent: string) => {
      if (!available(read, owner) || owner !== fork || intent === 'first')
        return;
      if (
        intent === 'resume' &&
        read.turns.filter((t) => t.contextId === owner).at(-1)?.status !==
          'interrupted'
      )
        return;
      return start('child ' + intent);
    },
    ordinarySendFor: (read: ChatHistory, owner: string) =>
      available(read, owner) && owner !== fork
        ? start('ordinary send')
        : undefined,
    ordinaryResumeFor: (read: ChatHistory, owner: string) =>
      available(read, owner) &&
      owner === ordinary &&
      read.turns.filter((t) => t.contextId === owner).at(-1)?.status ===
        'interrupted'
        ? (
            arg: Parameters<ChildStart>[0],
            source: string,
            push: Parameters<ChildStart>[1],
          ) => start('ordinary resume ' + source)(arg, push)
        : undefined,
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
  async function finish(
    owner: string,
    status: 'interrupted' | 'completed' = 'completed',
  ) {
    const { push, record, end } = jobs.get(owner)!;
    const event = record.events[0].event;
    if (event.kind !== 'user_message') throw Error('lost prompt');
    const saved = row(owner, record.idx, event.text, status);
    await act(async () => {
      Object.assign(record, saved);
      if (status === 'completed')
        for (const delta of parts.slice(1))
          push({ kind: 'event', event: { kind: 'text', delta } });
      push({ kind: 'event', event: { kind: 'turn_end' } });
      jobs.delete(owner);
      end();
    });
  }
  return {
    calls,
    invoke,
    finish,
    edit,
    fallback,
    deliverChildStart: (substituted = false) => {
      const { push, record } = jobs.get(fork)!;
      const prompt = record.events[0].event;
      if (prompt.kind !== 'user_message') throw Error('lost prompt');
      act(() => {
        push({
          kind: 'started',
          turnId: substituted ? id(90) : record.id,
          mode: 'default',
          sessionId: '',
        });
        record.events = row(fork, record.idx, prompt.text, 'streaming').events;
        push({ kind: 'event', event: { kind: 'text', delta: parts[0] } });
      });
    },
    replaceTitle: (title: string) => {
      tabs[0].label = title;
    },
    replaceScope: () => {
      replaced = true;
    },
  };
}
async function pair(first: string, resume = false) {
  const second = first === fork ? ordinary : fork;
  const result = setup(resume ? second : undefined);
  await screen.findByText('Main');
  select(first);
  draft('first prompt');
  click('Send');
  await waitFor(() => expect(result.calls).toHaveLength(1));
  select(second);
  draft(resume ? 'unsent' : 'second prompt');
  if (resume) click('Resume');
  else {
    expect(screen.getByTestId('chat-fixture-send')).toBeEnabled();
    click('Send');
  }
  expect(result.calls).toStrictEqual(
    [first, second].map((contextId, i) => ({
      kind:
        (contextId === fork ? 'child ' : 'ordinary ') +
        (i && resume
          ? 'resume' + (contextId === ordinary ? ' ' + id(12) : '')
          : 'send'),
      arg: {
        workspaceId,
        contextId,
        prompt: !i ? 'first prompt' : resume ? RESUME_PROMPT : 'second prompt',
        attachments: [],
        sessionId: null,
      },
    })),
  );
  return { ...result, second };
}
describe('ordinary and established fork sharing the Development workspace', () => {
  it.each([ordinary, fork])(
    'streams in either order, confirms the child while its peer runs and blocks third Enter (first %s)',
    async (first) => {
      const { calls, finish, fallback } = await pair(first);
      select(third);
      draft('held draft');
      expect(screen.getByTestId('chat-fixture-send')).toBeDisabled();
      fireEvent.keyDown(composer(), { key: 'Enter' });
      expect(calls).toHaveLength(2);
      select(fork);
      expect(screen.getByTestId('chat-fixture-transcript')).toHaveTextContent(
        'stored child',
      );
      await finish(fork);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(screen.getByTestId('chat-fixture-transcript')).toHaveTextContent(
        first === fork ? 'first prompt' : 'second prompt',
      );
      select(ordinary);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      expect(
        screen.getByTestId('chat-fixture-transcript'),
      ).not.toHaveTextContent('stored child');
      await finish(ordinary);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(screen.getByTestId('chat-new')).toBeEnabled();
      select(third);
      expect(composer()).toHaveValue('held draft');
      expect(fallback).not.toHaveBeenCalled();
    },
  );
  it.each([ordinary, fork])(
    'targets explicit Resume and preserves edits with owner %s still running',
    async (first) => {
      const { second, finish } = await pair(first, true);
      expect(composer()).toHaveValue('unsent');
      draft('next draft');
      await finish(first);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(second);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(composer()).toHaveValue('next draft');
      expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    },
  );

  it.each([fork, ordinary])(
    'Stop and Force stop never retarget after switching away from %s',
    async (target) => {
      const { second, invoke, finish } = await pair(target);
      select(target);
      vi.useFakeTimers();
      click('Stop');
      await act(async () => {});
      select(second);
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(screen.queryByTestId('chat-fixture-force')).toBeNull();
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      select(target);
      click('Force stop');
      await act(async () => {});
      vi.useRealTimers();
      expect(
        invoke.mock.calls.filter(([key]) => key.startsWith('turn:')),
      ).toEqual([
        ['turn:interruptContext', { workspaceId, contextId: target }],
        ['turn:forceInterruptContext', { workspaceId, contextId: target }],
      ]);
      await finish(target, 'interrupted');
      expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled();
      select(second);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(second);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    },
  );
  it.each([fork, ordinary])(
    'cancels then confirms the exact active close and preserves the survivor of %s',
    async (target) => {
      const { second, finish, edit, invoke } = await pair(target);
      const label = target === fork ? 'Branch' : 'Main';
      const close = () => click('Close ' + label);
      close();
      fireEvent.click(screen.getByTestId('chat-close-cancel'));
      expect(
        invoke.mock.calls.filter(([key]) => key.startsWith('turn:')),
      ).toEqual([]);
      close();
      fireEvent.click(screen.getByTestId('chat-close-confirm'));
      await act(async () => {});
      expect(
        invoke.mock.calls.filter(([key]) => key.startsWith('turn:')),
      ).toEqual([
        ['turn:forceInterruptContext', { workspaceId, contextId: target }],
      ]);
      expect(edit).not.toHaveBeenCalled();
      await finish(target, 'interrupted');
      expect(edit.mock.calls).toEqual([
        ['chat:contexts:close', { contextId: target }],
      ]);
      expect(screen.queryByText(label)).toBeNull();
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(second);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(screen.getByTestId('chat-fixture-transcript')).toHaveTextContent(
        'second prompt',
      );
      expect(
        screen.getByTestId('chat-fixture-transcript'),
      ).not.toHaveTextContent('first prompt');
      expect(screen.getByTestId('chat-new')).toBeEnabled();
    },
  );
  it.each([true, false])(
    'checks scope again if both finish during child confirmation (replaced %s)',
    async (replaced) => {
      const { finish, edit, invoke, replaceScope } = await pair(fork);
      click('Close Branch');
      const button = screen.getByTestId('chat-close-confirm');
      await finish(fork);
      if (replaced) replaceScope();
      await finish(ordinary);
      expect(edit).not.toHaveBeenCalled();
      expect(button).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(button);
      });
      expect(
        invoke.mock.calls.filter(([key]) => key.startsWith('turn:')),
      ).toEqual([]);
      expect(edit.mock.calls).toEqual(
        replaced ? [] : [['chat:contexts:close', { contextId: fork }]],
      );
    },
  );

  it('keeps an automatic title when a child takes the slot freed by a second ordinary reply', async () => {
    const { finish, calls } = setup(undefined, { untitled: true });
    fireEvent.click(await screen.findByText('Untitled'));
    draft('Original title');
    click('Send');
    draft('ordinary unsent');
    select(third);
    draft('second ordinary');
    click('Send');
    click('Stop');
    await finish(third, 'interrupted');
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    select(fork);
    draft('child prompt');
    click('Send');
    draft('child unsent');
    expect(calls.map((c) => c.arg.contextId)).toEqual([ordinary, third, fork]);
    await finish(fork);
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    expect(composer()).toHaveValue('child unsent');
    await finish(ordinary);
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    expect(screen.getByTestId('chat-new')).toBeEnabled();
    fireEvent.click(screen.getByText('Original title'));
    expect(composer()).toHaveValue('ordinary unsent');
    expect(screen.getByTestId('chat-fixture-transcript')).not.toHaveTextContent(
      'child prompt',
    );
  });

  it.each(['Resume', 'Send', 'wrong title', 'rolled back title'])(
    'checks sibling automatic title across repeated child work while ordinary continues (%s)',
    async (action) => {
      const { finish, calls, replaceTitle } = setup(undefined, {
        untitled: true,
      });
      fireEvent.click(await screen.findByText('Untitled'));
      draft('Original title');
      click('Send');
      draft('ordinary unsent');
      select(fork);
      draft('child prompt');
      click('Send');
      click('Stop');
      await finish(fork, 'interrupted');
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      draft(action === 'Send' ? 'follow up' : 'child unsent');
      click(action === 'Send' ? 'Send' : 'Resume');
      expect(calls.map((c) => c.kind)).toEqual([
        'ordinary send',
        'child send',
        action === 'Send' ? 'child send' : 'child resume',
      ]);
      if (action === 'Send') draft('child unsent');
      if (action === 'wrong title') replaceTitle('Unrelated sibling');
      if (action === 'rolled back title') replaceTitle('Untitled');
      await finish(fork);
      if (action === 'wrong title' || action === 'rolled back title') {
        expect(screen.getByTestId('chat-fixture-refresh')).toBeInTheDocument();
        return;
      }
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(composer()).toHaveValue('child unsent');
      await finish(ordinary);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(screen.getByTestId('chat-new')).toBeEnabled();
      expect(composer()).toHaveValue('child unsent');
      expect(screen.getByTestId('chat-fixture-transcript')).toHaveTextContent(
        'child prompt',
      );
      expect(
        screen.getByTestId('chat-fixture-transcript'),
      ).not.toHaveTextContent('Original title');
      fireEvent.click(screen.getByText('Original title'));
      expect(composer()).toHaveValue('ordinary unsent');
      expect(
        screen.getByTestId('chat-fixture-transcript'),
      ).not.toHaveTextContent('child prompt');
    },
  );

  it.each([true, false])(
    'binds child started after ordinary confirmation witnesses its pre-capture row (substituted %s)',
    async (substituted) => {
      const { finish, deliverChildStart, calls } = setup(undefined, {
        delayChild: true,
      });
      await screen.findByText('Main');
      select(fork);
      draft('delayed capture');
      click('Send');
      select(ordinary);
      draft('sibling prompt');
      click('Send');
      expect(calls.map((c) => c.kind)).toEqual(['child send', 'ordinary send']);
      await finish(ordinary);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      select(fork);
      expect(composer()).toHaveValue('delayed capture');
      if (substituted) {
        expect(() => deliverChildStart(true)).toThrow();
        expect(composer()).toHaveValue('delayed capture');
        return;
      }
      deliverChildStart();
      expect(composer()).toHaveValue('');
      expect(() => deliverChildStart()).toThrow();
      await finish(fork);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(screen.getByTestId('chat-new')).toBeEnabled();
      expect(screen.getByTestId('chat-fixture-transcript')).toHaveTextContent(
        'delayed capture',
      );
      expect(
        screen.getByTestId('chat-fixture-transcript'),
      ).not.toHaveTextContent('sibling prompt');
    },
  );
});
