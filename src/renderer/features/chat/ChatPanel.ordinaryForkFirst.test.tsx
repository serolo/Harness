import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as transport from '@renderer/ipc/transport';
import type { ChildStart } from '@renderer/ipc/ordinaryChatForkExecution';
import { useChatStore } from '@renderer/stores/chat';
import { useComposerStore } from '@renderer/stores/composer';
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import { RESUME_PROMPT } from '@shared/sessionRecovery';
import type { ChatContextRecord } from '@shared/models';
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

const parent = id(4);
const sourceText = 'Show an offline fork example.';
const input = () => screen.getByTestId('chat-fixture-send');
const transcript = () => screen.getByTestId('chat-fixture-transcript');
function setup(
  options: {
    untitled?: boolean;
    interrupted?: boolean;
    delayChild?: boolean;
    exclusive?: boolean;
  } = {},
) {
  const source: Row = {
    ...row(parent, 0, sourceText, 'completed'),
    sessionId:
      'offline48-51ba594b47da2249723d50b357e3f5d10b28e0f78b13b8d3ad49c2b3a18230d0',
    harness: 'codex',
    model: 'offline-example-v1',
  };
  const tabs: ChatContextRecord[] = [ordinary, parent, fork, third].map(
    (id, position) => ({
      id,
      workspaceId,
      position,
      createdAt: 1 + position,
      label: [
        options.untitled ? 'Untitled' : 'Main',
        'Offline fork example',
        'Branch',
        'Other',
      ][position],
      initialSessionId: null,
    }),
  );
  const child = tabs[2];
  Object.assign(child, {
    initialSessionId: source.sessionId,
    initialHarness: source.harness,
    initialModel: source.model,
    forkSession: true,
  });
  const rows = [source];
  if (options.interrupted)
    rows.push(row(ordinary, 1, 'previous ordinary', 'interrupted'));
  let history: ChatHistory;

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
        if (owner === fork)
          Object.assign(child, {
            initialSessionId: null,
            initialHarness: null,
            initialModel: null,
            forkSession: false,
          });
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
    ordinaryEditFor: (read: ChatHistory) =>
      read === history && !jobs.size ? edit : undefined,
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
    ordinaryChildOrdinaryOnlyFor: (
      read: ChatHistory,
      owner: string,
      intent: string,
    ) =>
      !options.exclusive &&
      available(read, owner) &&
      owner === fork &&
      intent === 'first' &&
      !!child.forkSession,
    ordinaryChildFor: (read: ChatHistory, owner: string, intent: string) => {
      if (!available(read, owner) || owner !== fork) return;
      if (child.forkSession)
        return intent === 'first' ? start('first') : undefined;
      if (intent === 'send') return start('child send');
      if (
        intent === 'resume' &&
        read.turns.filter((t) => t.contextId === fork).at(-1)?.status ===
          'interrupted'
      )
        return start('child resume');
      return undefined;
    },
    ordinarySendFor: (read: ChatHistory, owner: string) =>
      available(read, owner) && owner !== fork && owner !== parent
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
  };
}

async function pair(first: string, options: Parameters<typeof setup>[0] = {}) {
  const state = setup(options);
  const second = first === ordinary ? fork : ordinary;
  await screen.findByText(options.untitled ? 'Untitled' : 'Main');
  for (const target of [first, second]) {
    if (target === ordinary && options.untitled)
      fireEvent.click(screen.getByText('Untitled'));
    else select(target);
    draft(target === fork ? 'child prompt' : 'ordinary prompt');
    expect(input()).toBeEnabled();
    if (target === fork) {
      expect(screen.getByTestId('chat-fixture-pending')).toHaveTextContent(
        /once/,
      );
      const before = state.calls.length;
      fireEvent.keyDown(composer(), { key: 'Enter' });
      fireEvent.submit(
        screen.getByRole('form', { name: 'Offline simulated chat' }),
      );
      expect(state.calls).toHaveLength(before);
      const button = screen.getByRole('button', { name: 'Send first message' });
      fireEvent.click(button);
      fireEvent.click(button);
    } else click('Send');
  }
  expect(state.calls).toStrictEqual(
    [first, second].map((contextId) => ({
      kind: contextId === fork ? 'first' : 'ordinary send',
      arg: {
        workspaceId,
        contextId,
        prompt: contextId === fork ? 'child prompt' : 'ordinary prompt',
        attachments: [],
        sessionId: null,
      },
    })),
  );
  return { ...state, second };
}

describe('pending first message alongside an ordinary conversation', () => {
  it.each([fork, ordinary])(
    'serializes ordinary title and seed changes when first admission is %s',
    async (first) => {
      const { finish, calls } = await pair(first, { untitled: true });
      await finish(fork);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      await finish(ordinary);
      expect(
        screen.getByRole('tab', { name: /ordinary prompt/ }),
      ).toBeInTheDocument();
      select(fork);
      draft('child followup');
      click('Send');
      expect(calls.map((call) => call.kind).slice(2)).toEqual(['child send']);
      await finish(fork);
      expect(transcript()).toHaveTextContent('child followup');
      expect(transcript()).not.toHaveTextContent('ordinary prompt');
    },
  );
  it('does not accept an unrelated tab label change during first Send', async () => {
    const { finish, replaceTitle } = await pair(fork, { untitled: true });
    replaceTitle('forged title');
    await finish(fork);
    await finish(ordinary);
    expect(screen.getByTestId('chat-fixture-refresh')).toBeInTheDocument();
  });
  it('rejects a stale first frame after the peer proves the exact provisional child id', async () => {
    const { finish, deliverChildStart } = await pair(fork, {
      delayChild: true,
    });
    await finish(ordinary);
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    select(fork);
    expect(() => deliverChildStart(true)).toThrow();
    expect(composer()).toHaveValue('child prompt');
  });
  it.each([ordinary, fork])(
    'keeps an exclusive grant exclusive when %s goes first',
    async (first) => {
      const { calls, finish } = setup({ exclusive: true });
      await screen.findByText('Main');
      select(first);
      draft('first');
      click(first === fork ? 'Send first message' : 'Send');
      select(first === fork ? ordinary : fork);
      draft('unsubmitted');
      expect(input()).toBeDisabled();
      expect(calls).toHaveLength(1);
      await finish(first);
      expect(input()).toBeEnabled();
      expect(composer()).toHaveValue('unsubmitted');
    },
  );

  it.each([ordinary, fork])(
    'interrupts %s alone across tab switches',
    async (target) => {
      const { finish, invoke, second } = await pair(target);
      select(target);
      vi.useFakeTimers();
      click('Stop');
      await act(async () => {});
      select(second);
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(screen.queryByTestId('chat-fixture-force')).toBeNull();
      select(target);
      click('Force stop');
      await act(async () => {});
      vi.useRealTimers();
      expect(
        invoke.mock.calls.filter(([route]) => route.startsWith('turn:')),
      ).toEqual([
        ['turn:interruptContext', { workspaceId, contextId: target }],
        ['turn:forceInterruptContext', { workspaceId, contextId: target }],
      ]);
      await finish(target, 'interrupted');
      select(second);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(second);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    },
  );
  it.each([ordinary, fork])(
    'requires confirmed terminal readback before detaching %s',
    async (target) => {
      const { finish, invoke, edit, second } = await pair(target);
      const close = () =>
        click(target === fork ? 'Close Branch' : 'Close Main');
      close();
      fireEvent.click(screen.getByTestId('chat-close-cancel'));
      expect(
        invoke.mock.calls.filter(([route]) => route.startsWith('turn:')),
      ).toEqual([]);
      close();
      fireEvent.click(screen.getByTestId('chat-close-confirm'));
      expect(invoke).toHaveBeenCalledWith('turn:forceInterruptContext', {
        workspaceId,
        contextId: target,
      });
      expect(edit).not.toHaveBeenCalled();
      await finish(target, 'interrupted');
      expect(edit.mock.calls).toEqual([
        ['chat:contexts:close', { contextId: target }],
      ]);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(second);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(transcript()).toHaveTextContent(
        second === fork ? 'child prompt' : 'ordinary prompt',
      );
    },
  );
  it.each([fork, ordinary])(
    'does not detach a naturally completed target %s via a stale confirmation',
    async (target) => {
      const { finish, invoke, edit, second } = await pair(target);
      click(target === fork ? 'Close Branch' : 'Close Main');
      const confirm = screen.getByTestId('chat-close-confirm');
      await finish(target);
      await act(async () => {
        fireEvent.click(confirm);
      });
      expect(edit).not.toHaveBeenCalled();
      expect(
        invoke.mock.calls.filter(([route]) => route.startsWith('turn:')),
      ).toEqual([]);
      await finish(second);
      expect(edit).not.toHaveBeenCalled();
    },
  );
  it('accepts the exact delayed first frame once after ordinary readback', async () => {
    const { finish, deliverChildStart } = await pair(fork, {
      delayChild: true,
    });
    await finish(ordinary);
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    select(fork);
    expect(composer()).toHaveValue('child prompt');
    deliverChildStart();
    expect(composer()).toHaveValue('');
    expect(() => deliverChildStart()).toThrow();
    await finish(fork);
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    expect(transcript()).toHaveTextContent('child prompt');
    expect(transcript()).not.toHaveTextContent('ordinary prompt');
  });
  it.each([ordinary, fork])(
    'admits both directions and blocks a third start, first %s',
    async (first) => {
      const { calls, finish, second, fallback } = await pair(first);
      select(third);
      draft('retained');
      expect(input()).toBeDisabled();
      fireEvent.keyDown(composer(), { key: 'Enter' });
      expect(calls).toHaveLength(2);
      select(first);
      await finish(first);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(transcript()).toHaveTextContent(
        first === fork ? 'child prompt' : 'ordinary prompt',
      );
      expect(transcript()).not.toHaveTextContent(sourceText);
      select(second);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(second);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(screen.getByTestId('chat-new')).toBeEnabled();
      select(third);
      expect(composer()).toHaveValue('retained');
      expect(fallback).not.toHaveBeenCalled();
    },
  );
  it('preserves the ordinary draft through explicit Resume beside first Send', async () => {
    const { calls, finish } = setup({ interrupted: true });
    await screen.findByText('Main');
    select(fork);
    draft('branch');
    click('Send first message');
    select(ordinary);
    draft('keep me');
    click('Resume');
    expect(calls[1]).toEqual({
      kind: 'ordinary resume ' + id(11),
      arg: {
        workspaceId,
        contextId: ordinary,
        prompt: RESUME_PROMPT,
        attachments: [],
        sessionId: null,
      },
    });
    await finish(fork);
    await finish(ordinary);
    expect(composer()).toHaveValue('keep me');
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
  });
});
