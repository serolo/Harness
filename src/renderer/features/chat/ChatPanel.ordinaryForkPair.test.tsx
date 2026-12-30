import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
const a = id(1),
  b = id(2),
  c = id(3);
const parts = ['Development ', 'offline ', 'reply ', 'ready.'];
const composer = () => screen.getByRole('textbox', { name: 'Test message' });
const draft = (value: string) =>
  fireEvent.change(composer(), { target: { value } });
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const transcript = () => screen.getByTestId('chat-fixture-transcript');
const confirmed = () =>
  expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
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

// The original example has been detached. Sparse global indices, identical
// labels and masked sessions leave only context IDs to distinguish the tabs.
function turn(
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

async function setup({
  children = [a, b, c],
  interrupted = false,
  delayed = '',
  exclusive = '',
} = {}) {
  const tabs = [a, b, c].map((id, position) => ({
    id,
    workspaceId,
    position,
    createdAt: 1 + position,
    label: children.includes(id) ? 'Forked chat' : 'Untitled',
    initialSessionId: null,
  }));
  const rows = children.map((owner, i) =>
    turn(
      owner,
      2 * i + 1,
      'stored ' + owner.slice(-1),
      interrupted ? 'interrupted' : 'completed',
    ),
  );
  let next = 8;
  let current: ChatHistory;
  let retired = false;
  const jobs = new Map<
    string,
    {
      record: Row;
      push: (chunk: TurnStreamChunk) => void;
      end: () => void;
      prompt: string;
    }
  >();
  const calls: Array<{ kind: string; arg: Parameters<ChildStart>[0] }> = [];
  const invoke = vi.fn(async (route: string, _arg: unknown) => {
    if (route === 'chat:contexts:list') return structuredClone(tabs);
    if (route === 'chat:history') {
      current = { turns: structuredClone(rows) };
      return current;
    }
    if (
      route === 'turn:interruptContext' ||
      route === 'turn:forceInterruptContext'
    )
      return;
    throw Error('Unexpected route');
  });
  const edit = vi.fn(
    async (route: string, { contextId }: { contextId: string }) => {
      const index = tabs.findIndex((t) => t.id === contextId);
      if (route !== 'chat:contexts:close' || index < 0 || jobs.has(contextId))
        throw Error('Unexpected close');
      tabs.splice(index, 1);
      for (let i = rows.length - 1; i >= 0; i--)
        if (rows[i].contextId === contextId) rows.splice(i, 1);
    },
  );
  function publish(owner: string, substitute?: string) {
    const { push, record, prompt } = jobs.get(owner)!;
    push({
      kind: 'started',
      turnId: substitute ?? record.id,
      mode: 'default',
      sessionId: '',
    });
    record.events = turn(owner, record.idx, prompt, 'streaming').events;
    push({ kind: 'event', event: { kind: 'text', delta: parts[0] } });
  }
  const start =
    (kind: string): ChildStart =>
    (arg, push) =>
      new Promise<void>((end) => {
        const owner = arg.contextId!;
        calls.push({ kind, arg });
        const tab = tabs.find((t) => t.id === owner)!;
        if (tab.label === 'Untitled') tab.label = arg.prompt;
        const record = turn(owner, next++, arg.prompt, 'streaming');
        rows.push(record);
        jobs.set(owner, { record, push, end, prompt: arg.prompt });
        if (owner === delayed) record.events.splice(1);
        else publish(owner);
      });
  const available = (history: ChatHistory, owner: string) =>
    history === current && !jobs.has(owner) && jobs.size < 2;
  const eligible = (history: ChatHistory, owner: string, intent: string) =>
    available(history, owner) &&
    children.includes(owner) &&
    (intent === 'send' ||
      (intent === 'resume' &&
        history.turns.filter((t) => t.contextId === owner).at(-1)?.status ===
          'interrupted'));
  const fallback = vi.fn();
  const client = {
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: fallback,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinaryEditFor: (history: ChatHistory, previous?: ChatHistory) =>
      history === current && !jobs.size && !(previous && retired)
        ? edit
        : undefined,
    ordinaryCloseFor: (
      history: ChatHistory,
      _prior: ChatHistory,
      owner: string,
      turnId: string,
    ) =>
      history === current &&
      !retired &&
      rows.some(
        (t) =>
          t.contextId === owner && t.id === turnId && t.status !== 'streaming',
      )
        ? edit
        : undefined,
    ordinarySendFor: (history: ChatHistory, owner: string) =>
      available(history, owner) && !children.includes(owner)
        ? start('ordinary')
        : undefined,
    ordinaryChildFor: (history: ChatHistory, owner: string, intent: string) =>
      eligible(history, owner, intent) ? start(intent) : undefined,
    ordinaryChildPairedFor: (
      history: ChatHistory,
      owner: string,
      intent: string,
    ) => owner !== exclusive && eligible(history, owner, intent),
    ordinaryScopeChanged: () => retired,
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
  await screen.findByTestId('chat-fixture-prompt');
  const index = (owner: string) => tabs.findIndex((t) => t.id === owner);
  const tab = (owner: string) => screen.getAllByRole('tab')[index(owner)];
  const select = (owner: string) =>
    fireEvent.click(within(tab(owner)).getByRole('button'));
  function send(owner: string, prompt: string, resume = false) {
    select(owner);
    draft(prompt);
    click(resume ? 'Resume' : 'Send');
    expect(calls.at(-1)).toEqual({
      kind: children.includes(owner)
        ? resume
          ? 'resume'
          : 'send'
        : 'ordinary',
      arg: {
        workspaceId,
        contextId: owner,
        prompt: resume ? RESUME_PROMPT : prompt,
        sessionId: null,
        attachments: [],
      },
    });
    expect(tab(owner)).toHaveAttribute('aria-busy', 'true');
  }
  function settle(
    owner: string,
    status: 'completed' | 'interrupted' = 'completed',
  ) {
    const { record, push, end, prompt } = jobs.get(owner)!;
    Object.assign(record, turn(owner, record.idx, prompt, status));
    if (status === 'completed')
      for (const delta of parts.slice(1))
        push({ kind: 'event', event: { kind: 'text', delta } });
    push({ kind: 'event', event: { kind: 'turn_end' } });
    jobs.delete(owner);
    end();
  }
  const finish = async (
    owner: string,
    status?: 'completed' | 'interrupted',
  ) => {
    await act(async () => settle(owner, status));
  };
  return {
    tab,
    select,
    send,
    calls,
    finish,
    settle,
    publish,
    edit,
    fallback,
    retire: () => {
      retired = true;
    },
    close: (owner: string) =>
      fireEvent.click(screen.getByTestId('chat-context-close-' + index(owner))),
    interruptions: () =>
      invoke.mock.calls.filter(([route]) => route.startsWith('turn:')),
  };
}
describe('two established children', () => {
  it.each([
    [a, b],
    [b, a],
  ])(
    'starts %s first and keeps separate previews despite identical labels',
    async (first, second) => {
      const { send, tab, select, calls, finish, fallback } = await setup();
      send(first, 'first prompt');
      send(second, 'second prompt');
      expect(tab(first)).toHaveAttribute('aria-busy', 'true');
      expect(transcript()).toHaveTextContent('second prompt');
      expect(transcript()).not.toHaveTextContent('first prompt');
      select(c);
      draft('held');
      expect(screen.getByTestId('chat-fixture-send')).toBeDisabled();
      fireEvent.keyDown(composer(), { key: 'Enter' });
      expect(calls).toHaveLength(2);
      await finish(second);
      confirmed();
      select(first);
      expect(transcript()).toHaveTextContent('first prompt');
      expect(transcript()).not.toHaveTextContent('second prompt');
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(first);
      confirmed();
      select(c);
      expect(composer()).toHaveValue('held');
      expect(screen.getByTestId('chat-new')).toBeEnabled();
      expect(fallback).not.toHaveBeenCalled();
    },
  );
  it.each([
    [a, b],
    [b, a],
  ])(
    'preserves both drafts and targets only %s for Stop, Force and a fresh Resume',
    async (owner, peer) => {
      const { select, send, finish, interruptions, calls } = await setup({
        interrupted: true,
      });
      send(owner, 'left draft', true);
      send(peer, 'right draft', true);
      draft('right edit');
      select(owner);
      expect(composer()).toHaveValue('left draft');
      draft('left edit');
      vi.useFakeTimers();
      click('Stop');
      await act(async () => {});
      select(peer);
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(screen.queryByTestId('chat-fixture-force')).toBeNull();
      expect(composer()).toHaveValue('right edit');
      select(owner);
      click('Force stop');
      await act(async () => {});
      vi.useRealTimers();
      expect(interruptions()).toEqual(
        ['turn:interruptContext', 'turn:forceInterruptContext'].map((route) => [
          route,
          { workspaceId, contextId: owner },
        ]),
      );
      await finish(owner, 'interrupted');
      confirmed();
      expect(composer()).toHaveValue('left edit');
      click('Resume');
      expect(calls.map((call) => call.arg.contextId)).toEqual([
        owner,
        peer,
        owner,
      ]);
      select(peer);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(peer);
      await finish(owner);
      confirmed();
      expect(composer()).toHaveValue('right edit');
      select(owner);
      expect(composer()).toHaveValue('left edit');
      expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    },
  );
  it.each([
    [a, b],
    [b, a],
  ])(
    'cancels and confirms only the active close for %s',
    async (owner, peer) => {
      const { send, close, finish, interruptions, edit, select } =
        await setup();
      send(owner, 'closing');
      send(peer, 'survivor');
      expect(screen.getByTestId('chat-context-close-2')).toBeDisabled();
      close(owner);
      fireEvent.click(screen.getByTestId('chat-close-cancel'));
      expect(interruptions()).toEqual([]);
      expect(edit).not.toHaveBeenCalled();
      close(owner);
      fireEvent.click(screen.getByTestId('chat-close-confirm'));
      await act(async () => {});
      expect(interruptions()).toEqual([
        ['turn:forceInterruptContext', { workspaceId, contextId: owner }],
      ]);
      expect(edit).not.toHaveBeenCalled();
      await finish(owner, 'interrupted');
      expect(edit.mock.calls).toEqual([
        ['chat:contexts:close', { contextId: owner }],
      ]);
      select(peer);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      expect(transcript()).not.toHaveTextContent('closing');
      await finish(peer);
      confirmed();
      expect(transcript()).toHaveTextContent('survivor');
    },
  );
  it.each([true, false])(
    'revalidates a close if both replies finished naturally (retired %s)',
    async (retired) => {
      const { send, close, finish, interruptions, edit, retire } =
        await setup();
      send(a, 'first');
      send(b, 'second');
      close(a);
      const confirm = screen.getByTestId('chat-close-confirm');
      await finish(a);
      await finish(b);
      if (retired) retire();
      await act(async () => {
        fireEvent.click(confirm);
      });
      expect(interruptions()).toEqual([]);
      expect(edit.mock.calls).toEqual(
        retired ? [] : [['chat:contexts:close', { contextId: a }]],
      );
    },
  );
  it.each([true, false])(
    'witnesses a sibling before started, even through replacement (exchanged ID %s)',
    async (crossed) => {
      const { send, finish, publish, select } = await setup({
        delayed: a,
        interrupted: true,
      });
      send(a, 'retained A', true);
      send(b, 'retained B', true);
      await finish(b);
      confirmed();
      send(c, 'third reply');
      await finish(c);
      confirmed();
      select(a);
      if (crossed) {
        expect(() => act(() => publish(a, id(19)))).toThrow();
        return;
      }
      act(() => publish(a));
      await finish(a);
      confirmed();
      expect(composer()).toHaveValue('retained A');
      expect(transcript()).toHaveTextContent('stored 1');
      expect(transcript()).not.toHaveTextContent('stored 2');
      expect(transcript()).not.toHaveTextContent('third reply');
    },
  );
  it.each([a, b])(
    'refuses to overlap unpaired reconstruction in either order (exclusive %s)',
    async (exclusive) => {
      const { send, select, calls, finish } = await setup({ exclusive });
      send(a, 'first');
      select(b);
      draft('hold');
      expect(screen.getByTestId('chat-fixture-send')).toBeDisabled();
      fireEvent.keyDown(composer(), { key: 'Enter' });
      expect(calls).toHaveLength(1);
      await finish(a);
      confirmed();
      expect(composer()).toHaveValue('hold');
      expect(screen.getByTestId('chat-fixture-send')).toBeEnabled();
    },
  );
  it.each(
    Array.from({ length: 8 }, (_, mask) => ({
      mask,
      children: [a, b, c].filter((_, i) => mask & (1 << i)),
    })),
  )(
    'retains the survivor and titles through fresh slot reuse (child mask $mask)',
    async ({ children }) => {
      const { send, select, tab, finish, calls } = await setup({ children });
      send(a, 'surviving');
      send(b, 'released');
      await finish(b);
      confirmed();
      send(c, 'replacement');
      expect(tab(a)).toHaveAttribute('aria-busy', 'true');
      await finish(c);
      confirmed();
      await finish(a);
      confirmed();
      expect(calls.map((call) => call.arg.contextId)).toEqual([a, b, c]);
      for (const [owner, prompt] of [
        [a, 'surviving'],
        [b, 'released'],
        [c, 'replacement'],
      ]) {
        select(owner);
        expect(tab(owner)).toHaveTextContent(
          children.includes(owner) ? 'Forked chat' : prompt,
        );
        expect(transcript()).toHaveTextContent(prompt);
      }
    },
  );
  it('accepts joint release with both committed before either read', async () => {
    const { send, settle, tab } = await setup();
    send(a, 'first');
    send(b, 'second');
    await act(async () => {
      settle(b);
      settle(a);
    });
    confirmed();
    for (const owner of [a, b])
      expect(tab(owner)).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByTestId('chat-new')).toBeEnabled();
  });
});
