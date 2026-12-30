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
import { RESUME_PROMPT } from '@shared/sessionRecovery';
import type { ChatHistory, TurnStartArg, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { ChatPanel } from './ChatPanel';

const workspaceId = 'dev-workspace';
const idA = '01923456-aaaa-7abc-8bcd-0123456789ab';
const idB = '01923456-aaaa-7abc-8bcd-0123456789ac';
function record(
  id: string,
  label: string,
  position: number,
  workspace = workspaceId,
): ChatContextRecord {
  return {
    id,
    label,
    workspaceId: workspace,
    position,
    initialSessionId: null,
    createdAt: 100 + position,
  };
}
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

const parts = ['Development ', 'offline ', 'reply ', 'ready.'];
const id = (n: number) =>
  '01923456-aaaa-7abc-8bcd-' + String(100 + n).padStart(12, '0');
const turnId = '01923456-aaaa-7abc-8bcd-0123456789ad';
const prompt = 'Show an offline fork example.';
const example = record(idB, 'Offline fork example', 1);
const source: TurnRecord = {
  id: turnId,
  workspaceId,
  contextId: idB,
  idx: 0,
  status: 'completed',
  mode: 'default',
  sessionId:
    'offline48-51ba594b47da2249723d50b357e3f5d10b28e0f78b13b8d3ad49c2b3a18230d0',
  harness: 'codex',
  model: 'offline-example-v1',
  startedAt: 110,
  endedAt: 120,
  inputTokens: null,
  outputTokens: null,
  events: [
    {
      id: id(0),
      turnId,
      ts: 110,
      kind: 'user_message',
      event: { kind: 'user_message', text: prompt },
    },
    ...parts.map((delta, i) => ({
      id: id(i + 1),
      turnId,
      ts: 111 + i,
      kind: 'text' as const,
      event: { kind: 'text' as const, delta },
    })),
  ],
};
const panel = <ChatPanel workspaceId={workspaceId} ordinaryChat />;
const childId = id(12);
const siblingId = id(15);
const readInput = () => screen.getByRole('textbox', { name: 'Test message' });
const type = (value: string) =>
  fireEvent.change(readInput(), { target: { value } });
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const choose = async () =>
  fireEvent.click(await screen.findByText('Forked chat'));
type Fault =
  | 'scope'
  | 'send'
  | 'resume'
  | 'parent'
  | 'sibling'
  | 'new-first'
  | 'ordinary-resume'
  | 'prompt';
function setup(fault?: Fault, fresh = false) {
  const child: ChatContextRecord = {
    ...record(childId, 'Forked chat', 2),
    initialSessionId: source.sessionId,
    initialHarness: source.harness,
    initialModel: source.model,
    forkSession: true,
  };
  const sibling = { ...child, id: siblingId, label: 'Sibling', position: 3 };
  const tabs = fresh
    ? [record(idA, 'Untitled', 0)]
    : [record(idA, 'Research', 0), example, child, sibling];
  const turns = fresh ? [] : [structuredClone(source)];
  const reads: ChatHistory[] = [];
  const invoke = vi.fn(async (route: string, _request: unknown) => {
    if (route === 'chat:contexts:list') return structuredClone(tabs);
    if (route === 'chat:history') {
      const result = { turns: structuredClone(turns) };
      reads.push(result);
      return result;
    }
    if (
      route === 'turn:interruptContext' ||
      route === 'turn:forceInterruptContext'
    )
      return;
    throw Error('unexpected command');
  });
  const jobs: Array<{
    arg: TurnStartArg;
    push: (chunk: TurnStreamChunk) => void;
    signal?: AbortSignal;
    end: () => void;
  }> = [];
  let spentRead: ChatHistory | undefined;
  const start = (
    arg: TurnStartArg,
    push: (chunk: TurnStreamChunk) => void,
    opts?: { signal?: AbortSignal },
  ) =>
    new Promise<void>((end) => {
      // A reservation consumes every sibling grant until the next history.
      spentRead = reads.at(-1);
      jobs.push({ arg, push, end, signal: opts?.signal });
    });
  const first = vi.fn(start);
  const send = vi.fn(start);
  const resume = vi.fn(start);
  const other = vi.fn(start);
  const stream = vi.fn();
  const edit = vi.fn(async (route: string, request: { contextId: string }) => {
    if (route !== 'chat:contexts:close' || request.contextId !== childId)
      throw Error('wrong edit');
    tabs.splice(tabs.indexOf(child), 1);
    turns.splice(1);
  });
  const bind = vi.fn((current: ChatHistory, previous?: ChatHistory) => {
    if (
      current !== reads.at(-1) ||
      (previous && (fault === 'scope' || previous !== reads.at(-2)))
    )
      return;
    return edit;
  });
  const client = {
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinaryEditFor: bind,
    ordinaryForkFor: (_history: ChatHistory, ctx: string, turn: string) =>
      ctx === idB && turn === turnId ? vi.fn() : undefined,
    ordinaryResumeFor: () =>
      fault === 'ordinary-resume' ? vi.fn() : undefined,
    ordinaryChildFor: (history: ChatHistory, ctx: string, intent: string) => {
      if (history === spentRead || history !== reads.at(-1)) return;
      if (ctx === siblingId && intent === 'first') return other;
      if (ctx !== childId) return;
      if (intent === 'first' && (child.forkSession || fault === 'new-first'))
        return first;
      const latest = history.turns
        .filter((row) => row.contextId === childId)
        .at(-1);
      if (!latest) return;
      if (intent === 'send' && fault !== 'send') return send;
      if (
        intent === 'resume' &&
        latest.status === 'interrupted' &&
        fault !== 'resume'
      )
        return resume;
      return undefined;
    },
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  function spend() {
    child.forkSession = false;
    child.initialHarness = null;
    child.initialModel = null;
    child.initialSessionId = null;
  }
  function begin() {
    const { arg, push } = jobs.at(-1)!;
    if (child.forkSession && child.label === 'Untitled')
      child.label = arg.prompt;
    spend();
    const idx = turns.length;
    const turnId = id(20 + idx * 10);
    turns.push({
      ...source,
      id: turnId,
      idx,
      contextId: childId,
      harness: null,
      model: null,
      sessionId: null,
      status: 'interrupted',
      events: [
        {
          id: id(idx * 10 + 21),
          turnId,
          ts: 110,
          kind: 'user_message',
          event: {
            kind: 'user_message',
            text: fault === 'prompt' ? 'substituted' : arg.prompt,
          },
        },
        {
          id: id(idx * 10 + 22),
          turnId,
          ts: 111,
          kind: 'text',
          event: { kind: 'text', delta: parts[0] },
        },
      ],
    });
    act(() => {
      push({ kind: 'started', turnId, mode: 'default', sessionId: '' });
      push({ kind: 'event', event: { kind: 'text', delta: parts[0] } });
    });
  }
  async function finish(completed = false) {
    const { push, end } = jobs.at(-1)!;
    const turn = turns.at(-1)!;
    if (fault === 'parent') turns[0].endedAt = 121;
    if (fault === 'sibling') sibling.position++;
    await act(async () => {
      if (completed) {
        for (const delta of parts.slice(1)) {
          const event = { kind: 'text' as const, delta };
          turn.events.push({
            id: id(turn.idx * 10 + 21 + turn.events.length),
            turnId: turn.id,
            ts: 110 + turn.events.length,
            kind: 'text',
            event,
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
    first,
    stream,
    resume,
    send,
    begin,
    finish,
    jobs,
    invoke,
    edit,
    bind,
    reads,
    child,
    sibling,
    spend,
    other,
  };
}
describe('ordinary offline fork execution', () => {
  it('keeps the fresh Untitled empty state free of fork warnings', async () => {
    setup(undefined, true);
    render(panel);
    await screen.findByText('Untitled');
    expect(screen.getByTestId('chat-fixture-empty').textContent).toBe(
      'No messages in this conversation.',
    );
  });
  it('explains the temporary wait on a live pending sibling while another child streams', async () => {
    const { begin, finish, other } = setup();
    render(panel);
    await choose();
    type('first');
    click('Send first message');
    begin();
    fireEvent.click(screen.getByText('Sibling'));
    type('waiting draft');
    expect(screen.getByTestId('chat-fixture-send')).toBeDisabled();
    expect(screen.getByTestId('chat-fixture-pending')).toHaveTextContent(
      /wait|finish/i,
    );
    expect(
      screen.queryByText(
        /execution unavailable|draft only|this tab cannot send/i,
      ),
    ).toBeNull();
    await finish(true);
    expect(
      screen.getByRole('button', { name: 'Send first message' }),
    ).toBeEnabled();
    expect(other).not.toHaveBeenCalled();
  });
  it('requires deliberate activation of the eligible first message instead of Enter or form submit', async () => {
    const { first, stream } = setup();
    render(panel);
    fireEvent.click(await screen.findByText('Forked chat'));
    const input = screen.getByRole('textbox', { name: 'Test message' });
    const button = screen.getByTestId('chat-fixture-send');
    expect(button).toBeDisabled();
    fireEvent.change(input, { target: { value: 'child text' } });
    expect(button).toBeEnabled();
    expect(button).toHaveAccessibleName('Send first message');
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.submit(
      screen.getByRole('form', { name: 'Offline simulated chat' }),
    );
    expect(first).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(first).toHaveBeenCalledTimes(1));
    expect(stream).not.toHaveBeenCalled();
  });
  it('checks UTF-8 boundaries and accepts one keyboard activation, keeping siblings blocked until settlement', async () => {
    const { first, stream, begin, finish, other, reads, bind, send } = setup();
    render(panel);
    fireEvent.click(await screen.findByText(example.label));
    type('parent draft');
    fireEvent.click(screen.getByText('Sibling'));
    type('other draft');
    await choose();
    const button = screen.getByRole('button', { name: 'Send first message' });
    for (const invalid of ['   ', '😀'.repeat(257), 'bad\u0000']) {
      type(invalid);
      expect(button).toBeDisabled();
    }
    const text = '😀'.repeat(256);
    type(text);
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button, { detail: 0 });
    fireEvent.click(button);
    expect(first).toHaveBeenCalledOnce();
    expect(first.mock.calls[0][0]).toStrictEqual({
      workspaceId,
      contextId: childId,
      prompt: text,
      sessionId: null,
      attachments: [],
    });
    begin();
    fireEvent.click(screen.getByText('Sibling'));
    expect(readInput()).toHaveValue('other draft');
    expect(screen.getByTestId('chat-fixture-send')).toBeDisabled();
    expect(screen.queryByText(text)).toBeNull();
    await finish(true);
    expect(readInput()).toHaveValue('other draft');
    expect(
      screen.getByRole('button', { name: 'Send first message' }),
    ).toBeEnabled();
    expect(bind).toHaveBeenCalledWith(reads[1], reads[0]);
    fireEvent.click(screen.getByText(example.label));
    expect(readInput()).toHaveValue('parent draft');
    expect(screen.getByText(prompt)).toBeVisible();
    await choose();
    expect(readInput()).toHaveValue('');
    expect(screen.queryByText(prompt)).toBeNull();
    expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
    type('second');
    click('Send');
    expect(send).toHaveBeenCalledOnce();
    begin();
    await finish(true);
    expect(screen.getByText('second')).toBeVisible();
    expect(stream).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });
  it('scopes Stop and Force to the child, then explicitly resumes using the new binding without erasing draft edits', async () => {
    const { first, invoke, begin, finish, resume, stream } = setup();
    render(panel);
    await choose();
    type('first');
    click('Send first message');
    begin();
    vi.useFakeTimers();
    click('Stop');
    expect(invoke).toHaveBeenCalledWith('turn:interruptContext', {
      workspaceId,
      contextId: childId,
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    click('Force stop');
    expect(invoke).toHaveBeenCalledWith('turn:forceInterruptContext', {
      workspaceId,
      contextId: childId,
    });
    vi.useRealTimers();
    await finish();
    type('next message');
    click('Resume');
    expect(resume).toHaveBeenCalledOnce();
    expect(resume.mock.calls[0][0]).toStrictEqual({
      workspaceId,
      contextId: childId,
      prompt: RESUME_PROMPT,
      sessionId: null,
      attachments: [],
    });
    begin();
    expect(readInput()).toHaveValue('next message');
    type('edited');
    await finish(true);
    expect(readInput()).toHaveValue('edited');
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect(first).toHaveBeenCalledOnce();
    expect(stream).not.toHaveBeenCalled();
  });
  it.each([
    'scope',
    'send',
    'resume',
    'sibling',
    'parent',
    'prompt',
    'new-first',
    'ordinary-resume',
  ] as const)(
    'requires Refresh if child settlement has a mismatched %s',
    async (fault) => {
      const { first, begin, finish, stream, resume } = setup(fault);
      render(panel);
      await choose();
      type('first');
      click('Send first message');
      begin();
      await finish();
      expect(screen.getByTestId('chat-fixture-refresh')).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
      expect(first).toHaveBeenCalledOnce();
      expect(resume).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
    },
  );
  it('keeps an unacknowledged draft, explains the consumed empty state on Refresh and never retries', async () => {
    const { first, spend, jobs, stream, send } = setup();
    render(panel);
    await choose();
    type('explicit');
    click('Send first message');
    spend();
    await act(async () => jobs[0].end());
    click('Refresh');
    expect(await screen.findByText(/branch point was used/i)).toBeVisible();
    expect(readInput()).toHaveValue('explicit');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    expect(first).toHaveBeenCalledOnce();
    expect(stream).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('waits for the exact committed interruption before allowing confirmed active close', async () => {
    const { first, invoke, begin, finish, edit } = setup();
    render(panel);
    await choose();
    type('message');
    click('Send first message');
    begin();
    click('Close Forked chat');
    fireEvent.click(screen.getByTestId('chat-close-cancel'));
    expect(invoke).not.toHaveBeenCalledWith(
      'turn:forceInterruptContext',
      expect.anything(),
    );
    click('Close Forked chat');
    fireEvent.click(screen.getByTestId('chat-close-confirm'));
    expect(invoke).toHaveBeenCalledWith('turn:forceInterruptContext', {
      workspaceId,
      contextId: childId,
    });
    expect(edit).not.toHaveBeenCalled();
    await finish();
    expect(edit.mock.calls).toStrictEqual([
      ['chat:contexts:close', { contextId: childId }],
    ]);
    expect(first).toHaveBeenCalledOnce();
  });
  it('retires pending execution on unmount and ignores late results after reload', async () => {
    const { first, jobs, begin, finish, send } = setup();
    const view = render(panel);
    await choose();
    type('message');
    click('Send first message');
    begin();
    view.unmount();
    expect(jobs[0].signal?.aborted).toBe(true);
    await finish(true);
    render(panel);
    await choose();
    expect(readInput()).toHaveValue('');
    expect(screen.getByText('message')).toBeVisible();
    expect(first).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });
  it('accepts the committed Untitled first-message title without an extra rename or nested fork', async () => {
    const { child, begin, finish, edit } = setup();
    child.label = 'Untitled';
    render(panel);
    fireEvent.click(await screen.findByText('Untitled'));
    type('Title');
    click('Send first message');
    begin();
    await finish(true);
    expect(screen.getByRole('tab', { name: /Title/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
    expect(screen.queryByTestId('chat-fixture-refresh')).toBeNull();
    expect(edit).not.toHaveBeenCalled();
  });
  it('keeps duplicate labels distinct after A → B → A and dispatches only the selected draft', async () => {
    const { child, sibling, first, other, begin, finish } = setup();
    sibling.label = child.label;
    render(panel);
    const children = await screen.findAllByText('Forked chat');
    fireEvent.click(children[0]);
    type('selected draft');
    fireEvent.click(children[1]);
    type('other draft');
    fireEvent.click(children[0]);
    expect(readInput()).toHaveValue('selected draft');
    click('Send first message');
    expect(first.mock.calls[0][0]).toMatchObject({
      contextId: childId,
      prompt: 'selected draft',
    });
    begin();
    await finish(true);
    fireEvent.click(screen.getAllByText('Forked chat')[1]);
    expect(readInput()).toHaveValue('other draft');
    expect(other).not.toHaveBeenCalled();
    expect(screen.queryByText('selected draft')).toBeNull();
  });
});
