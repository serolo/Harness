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
const alpha = id(1);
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
      owner === fork ? 'Branch' : owner === alpha ? 'Alpha' : 'Other',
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
    narrow?: boolean;
    delayChild?: boolean;
    legacy?: string;
    claimOnly?: boolean;
  } = {},
) {
  const source: Row = {
    ...row(parent, 0, sourceText, 'completed'),
    sessionId:
      'offline48-51ba594b47da2249723d50b357e3f5d10b28e0f78b13b8d3ad49c2b3a18230d0',
    harness: 'codex',
    model: 'offline-example-v1',
  };
  const tabs: ChatContextRecord[] = [alpha, parent, fork, third].map(
    (id, position) => ({
      id,
      workspaceId,
      position,
      createdAt: 1 + position,
      label: ['Alpha', 'Offline fork example', 'Branch', 'Other'][position],
      initialSessionId: null,
    }),
  );
  const seed = {
    initialSessionId: source.sessionId,
    initialHarness: source.harness,
    initialModel: source.model,
    forkSession: true,
  };
  for (const tab of tabs) if (tab.id !== parent) Object.assign(tab, seed);
  const rows = [source];
  if (!options.narrow) {
    const previous = id(5);
    tabs.push({
      id: previous,
      workspaceId,
      position: 4,
      createdAt: 5,
      label: 'Previous',
      initialSessionId: null,
    });
    rows.push(row(previous, 1, 'previous branch', 'completed'));
  }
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
        const target = tabs.find((t) => t.id === owner)!;
        if (kind === 'first') {
          if (!target.forkSession) throw Error('second claim');
          Object.assign(target, {
            initialSessionId: null,
            initialHarness: null,
            initialModel: null,
            forkSession: false,
          });
        }
        if (options.claimOnly && owner === fork) {
          jobs.set(owner, { record, push, end });
          return;
        }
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
      // A close shifts UI offsets while committed positions remain sparse.
      for (let i = rows.length - 1; i >= 0; i--)
        if (rows[i].contextId === contextId) rows.splice(i, 1);
    },
  );
  const available = (read: ChatHistory, owner: string) =>
    read === history && !jobs.has(owner) && jobs.size < 2;
  const canFirst = (read: ChatHistory, owner: string, intent: string) =>
    available(read, owner) &&
    intent === 'first' &&
    !!tabs.find((t) => t.id === owner)?.forkSession;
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
    ordinaryChildFirstWithEstablishedFor: (
      read: ChatHistory,
      owner: string,
      intent: string,
    ) => options.legacy === owner && canFirst(read, owner, intent),
    ordinaryChildFirstWithFirstFor: (
      read: ChatHistory,
      owner: string,
      intent: string,
    ) =>
      options.legacy !== owner &&
      options.narrow === true &&
      canFirst(read, owner, intent),
    ordinaryChildFirstWithFirstAndEstablishedFor: (
      read: ChatHistory,
      owner: string,
      intent: string,
    ) =>
      options.legacy !== owner &&
      !options.narrow &&
      canFirst(read, owner, intent),
    ordinaryChildPairedFor: (
      read: ChatHistory,
      owner: string,
      intent: string,
    ) =>
      available(read, owner) &&
      (intent === 'send' || intent === 'resume') &&
      owner !== parent &&
      !tabs.find((t) => t.id === owner)?.forkSession,
    ordinaryChildFor: (read: ChatHistory, owner: string, intent: string) => {
      if (!available(read, owner) || owner === parent) return;
      if (canFirst(read, owner, intent)) return start('first');
      if (tabs.find((t) => t.id === owner)?.forkSession) return;
      if (intent === 'send') return start('send');
      if (
        intent === 'resume' &&
        read.turns.filter((t) => t.contextId === owner).at(-1)?.status ===
          'interrupted'
      )
        return start('resume');
      return undefined;
    },
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  const panel = render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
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
    leave: () => panel.unmount(),
    reload: () => {
      panel.unmount();
      render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
    },
    invoke,
    finish,
    edit,
    fallback,
    deliverChildStart: (substituted = false) => {
      const { push, record } = jobs.get(fork)!;
      if (options.claimOnly) rows.push(record);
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
    restoreSeed: (owner: string) =>
      Object.assign(
        tabs.find((t) => t.id === owner)!,
        seed,
      ),
    changeClaimTitle: () => {
      tabs[2].label = 'invented';
    },
    replaceOther: () => {
      tabs[3].initialSessionId = null;
      tabs[3].initialHarness = null;
      tabs[3].initialModel = null;
      tabs[3].forkSession = false;
    },
  };
}

async function pair(first: string, options: Parameters<typeof setup>[0] = {}) {
  const state = setup(options);
  await screen.findByText('Alpha');
  const second = first === fork ? alpha : fork;
  for (const owner of [first, second]) {
    select(owner);
    draft(owner === alpha ? 'second question' : 'new branch');
    expect(input()).toBeEnabled();
    expect(screen.getByTestId('chat-fixture-pending')).toHaveTextContent(
      /once/,
    );
    const count = state.calls.length;
    fireEvent.keyDown(composer(), { key: 'Enter' });
    fireEvent.submit(
      screen.getByRole('form', { name: 'Offline simulated chat' }),
    );
    expect(state.calls).toHaveLength(count);
    const action = input();
    fireEvent.click(action);
    fireEvent.click(action);
  }
  expect(state.calls).toStrictEqual(
    [first, second].map((contextId) => ({
      kind: 'first',
      arg: {
        workspaceId,
        contextId,
        prompt: contextId === fork ? 'new branch' : 'second question',
        sessionId: null,
        attachments: [],
      },
    })),
  );
  return { ...state, second };
}

describe('two independently admitted first Sends', () => {
  it.each([
    [fork, fork],
    [fork, alpha],
    [alpha, fork],
    [alpha, alpha],
  ])(
    'starts %s and settles %s first, preserving separate histories',
    async (first, settled) => {
      const { finish, calls, fallback } = await pair(first);
      expect(
        screen
          .getAllByRole('tab')
          .filter((t) => t.getAttribute('aria-busy') === 'true'),
      ).toHaveLength(2);
      select(third);
      draft('retained');
      expect(input()).toBeDisabled();
      expect(calls).toHaveLength(2);
      const survivor = settled === fork ? alpha : fork;
      select(settled);
      await finish(settled);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(transcript()).toHaveTextContent(
        settled === fork ? 'new branch' : 'second question',
      );
      expect(transcript()).not.toHaveTextContent(sourceText);
      select(survivor);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await finish(survivor);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      expect(transcript()).toHaveTextContent(
        survivor === fork ? 'new branch' : 'second question',
      );
      select(fork);
      expect(transcript()).not.toHaveTextContent('previous branch');
      expect(transcript()).not.toHaveTextContent('second question');
      draft('child followup');
      click('Send');
      expect(calls[2].kind).toBe('send');
      await finish(fork);
      select(third);
      expect(composer()).toHaveValue('retained');
      expect(fallback).not.toHaveBeenCalled();
    },
  );
  it.each(['claim', 'insertion'])(
    'settles the first job after sibling %s before the first frame',
    async (stage) => {
      const { finish, deliverChildStart } = await pair(alpha, {
        delayChild: true,
        claimOnly: stage === 'claim',
      });
      await finish(alpha);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      select(fork);
      expect(composer()).toHaveValue('new branch');
      deliverChildStart();
      expect(composer()).toHaveValue('');
      await finish(fork);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    },
  );
  it('rejects a consumed sibling seed restored after first settlement', async () => {
    const { finish, restoreSeed } = await pair(alpha);
    await finish(fork);
    restoreSeed(fork);
    await finish(alpha);
    expect(screen.getByTestId('chat-fixture-refresh')).toBeInTheDocument();
  });
  it('rejects an unrelated seed change even while an authorized seed changes', async () => {
    const { finish, replaceOther } = await pair(alpha);
    replaceOther();
    await finish(alpha);
    await finish(fork);
    expect(screen.getByTestId('chat-fixture-refresh')).toBeInTheDocument();
  });
  it.each([alpha, fork])(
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
  it.each([alpha, fork])(
    'requires confirmed terminal readback before detaching %s',
    async (target) => {
      const { finish, invoke, edit, second } = await pair(target);
      const close = () =>
        click(target === fork ? 'Close Branch' : 'Close Alpha');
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
        second === fork ? 'new branch' : 'second question',
      );
    },
  );
  it.each([fork, alpha])(
    'does not detach a naturally completed target %s via a stale confirmation',
    async (target) => {
      const { finish, invoke, edit, second } = await pair(target);
      click(target === fork ? 'Close Branch' : 'Close Alpha');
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

  it('rejects a mismatched first frame after the first owner verifies a provisional turn', async () => {
    const { finish, deliverChildStart } = await pair(alpha, {
      delayChild: true,
    });
    await finish(alpha);
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    select(fork);
    expect(() => deliverChildStart(true)).toThrow();
    expect(composer()).toHaveValue('new branch');
  });
  it('rejects a still pending sibling tuple on a read that already contains the first turn', async () => {
    const { finish, restoreSeed, calls } = await pair(alpha);
    restoreSeed(fork);
    await finish(alpha);
    select(alpha);
    expect(screen.getByTestId('chat-fixture-refresh')).toBeInTheDocument();
    await finish(fork);
    expect(calls).toHaveLength(2);
  });

  it.each([alpha, fork])(
    'requires both initial permissions even if %s has a legacy grant',
    async (legacy) => {
      const h = setup({ legacy });
      await screen.findByText('Alpha');
      draft('start');
      click('Send first message');
      select(fork);
      draft('not authorized');
      expect(input()).toBeDisabled();
      expect(h.calls).toHaveLength(1);
      await h.finish(alpha);
      expect(composer()).toHaveValue('not authorized');
    },
  );

  it('refuses an invented title on a claim without an insertion', async () => {
    const h = await pair(alpha, { delayChild: true, claimOnly: true });
    h.changeClaimTitle();
    await h.finish(alpha);
    select(alpha);
    expect(screen.getByTestId('chat-fixture-refresh')).toBeInTheDocument();
    expect(h.calls).toHaveLength(2);
  });

  it.each([alpha, fork])(
    'offers an explicit Resume for %s only after verified interruption under combined authority',
    async (target) => {
      const h = await pair(target);
      select(target);
      click('Stop');
      await h.finish(target, 'interrupted');
      draft('unsent draft');
      expect(h.calls).toHaveLength(2);
      click('Resume');
      expect(h.calls[2]).toStrictEqual({
        kind: 'resume',
        arg: {
          workspaceId,
          contextId: target,
          prompt: RESUME_PROMPT,
          sessionId: null,
          attachments: [],
        },
      });
      select(h.second);
      expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
      await h.finish(target);
      await h.finish(h.second);
      expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
      select(target);
      expect(composer()).toHaveValue('unsent draft');
    },
  );

  it('does not upgrade the surviving narrow first action after a verified interruption', async () => {
    const h = await pair(fork, { narrow: true });
    click('Stop');
    await h.finish(alpha, 'interrupted');
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    draft('unavailable');
    expect(input()).toBeDisabled();
    await h.finish(fork);
    expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled();
    expect(h.calls).toHaveLength(2);
  });

  it('reuses one released slot and restores separate histories on reload without spending another seed', async () => {
    const h = await pair(alpha);
    await h.finish(fork);
    select(third);
    draft('different child');
    click('Send first message');
    expect(h.calls[2]).toMatchObject({
      kind: 'first',
      arg: { contextId: third },
    });
    select(alpha);
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
    await h.finish(third);
    await h.finish(alpha);
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    h.reload();
    await screen.findByText('Alpha');
    for (const [owner, prompt] of [
      [alpha, 'second question'],
      [fork, 'new branch'],
      [third, 'different child'],
    ]) {
      select(owner);
      expect(transcript()).toHaveTextContent(prompt);
      expect(input()).toHaveTextContent(/^Send$/);
      expect(composer()).toHaveValue('');
    }
    expect(h.calls).toHaveLength(3);
  });

  it('retires a close confirmation on navigation without replaying the edit', async () => {
    const h = await pair(fork);
    click('Close Branch');
    const confirm = screen.getByTestId('chat-close-confirm');
    h.leave();
    fireEvent.click(confirm);
    await h.finish(fork);
    await h.finish(alpha);
    expect(h.edit).not.toHaveBeenCalled();
    expect(
      h.invoke.mock.calls.filter(([name]) => name.startsWith('turn:')),
    ).toEqual([]);
    expect(h.calls).toHaveLength(2);
  });
});
