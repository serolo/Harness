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
import type { ChatHistory } from '@shared/ipc';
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
type Fault =
  'lost' | 'substituted' | 'other-scope' | 'bad-ack' | 'source-changed';
function setup(seeded = false, fault?: Fault) {
  const tabs = [record(idA, 'Research', 0)];
  const turns: TurnRecord[] = [];
  if (seeded) {
    tabs.push({ ...example });
    turns.push(structuredClone(source));
  }
  const add = vi.fn(async () => {
    tabs.push({ ...example });
    turns.push(structuredClone(source));
    return structuredClone(example);
  });
  const fork = vi.fn(async () => {
    const child = {
      ...record(id(10 + tabs.length), 'Forked chat', tabs.length),
      initialSessionId: source.sessionId,
      initialHarness: source.harness,
      initialModel: source.model,
      forkSession: true,
    };

    tabs.push(child);
    if (fault === 'lost') throw Error('lost acknowledgement');
    if (fault === 'substituted') tabs[0] = { ...tabs[0], label: 'Changed' };
    if (fault === 'source-changed') turns[0] = { ...turns[0], endedAt: 121 };
    if (fault === 'bad-ack') return { ...child, id: id(55) };
    return structuredClone(child);
  });
  const invoke = vi.fn(async (route: string) => {
    if (route === 'chat:contexts:list') return structuredClone(tabs);
    if (route === 'chat:history') return { turns: structuredClone(turns) };
    throw Error('unexpected unbound command');
  });
  const edit = vi.fn(
    async (route: string, req: { contextId: string; label?: string }) => {
      const index = tabs.findIndex((tab) => tab.id === req.contextId);
      if (index < 0) throw Error('wrong tab');
      if (route === 'chat:contexts:rename')
        tabs[index] = { ...tabs[index], label: req.label! };
      else if (route === 'chat:contexts:close') tabs.splice(index, 1);
      else throw Error('unexpected edit');
    },
  );
  const stream = vi.fn();
  const client = {
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinaryEditFor: (_history: ChatHistory, previous?: ChatHistory) =>
      previous && fault === 'other-scope' ? undefined : edit,
    ordinaryExampleFor: (history: ChatHistory) =>
      history.turns.length ? undefined : add,
    ordinaryForkFor: (history: ChatHistory, ctx: string, turn: string) =>
      history.turns[0]?.id === turn && ctx === idB ? fork : undefined,
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  return { add, fork, stream, edit, invoke, tabs, turns };
}
describe('ordinary offline fork creation', () => {
  it('offers an explicit example beside ordinary New chat without seeding on load', async () => {
    const { add } = setup();
    render(panel);
    await screen.findByText('Research');
    expect(add).not.toHaveBeenCalled();
    expect(screen.getByTestId('chat-fork-example')).toBeEnabled();
  });
  it('offers Fork on the selected completed example after reload', async () => {
    const { fork } = setup(true);
    render(panel);
    fireEvent.click(await screen.findByText('Offline fork example'));
    expect(await screen.findByTestId('chat-fixture-fork')).toBeEnabled();
    expect(fork).not.toHaveBeenCalled();
  });
  const input = () => screen.getByRole('textbox', { name: 'Test message' });
  const draft = (value: string) =>
    fireEvent.change(input(), { target: { value } });
  const select = (label: string) => fireEvent.click(screen.getByText(label));
  const click = (label: string) =>
    fireEvent.click(screen.getByRole('button', { name: label }));
  const attemptSubmit = (value: string) => {
    expect(input()).toBeEnabled();
    expect(input()).not.toHaveAttribute('readonly');
    draft(value);
    expect(screen.getByTestId('chat-fixture-send')).toBeDisabled();
    fireEvent.keyDown(input(), { key: 'Enter' });
    fireEvent.submit(
      screen.getByRole('form', { name: 'Offline simulated chat' }),
    );
    expect(input()).toHaveValue(value);
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  };
  const openSource = async () =>
    fireEvent.click(await screen.findByText(example.label));
  const createFork = async () =>
    fireEvent.click(await screen.findByTestId('chat-fixture-fork'));
  const pending = async () => {
    expect(await screen.findByTestId('chat-fixture-pending')).toHaveTextContent(
      /pending offline fork.*execution unavailable/i,
    );
    expect(screen.queryByText(prompt)).toBeNull();
    expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
  };
  it('preserves drafts across creation, duplicate labels and cancel, then renames and closes only the intended child', async () => {
    const { add, fork, stream, edit } = setup();
    render(panel);
    await screen.findByText('Research');
    draft('ordinary');
    click('Add offline fork example');
    expect(await screen.findByText(prompt)).toBeVisible();
    expect(screen.getByTestId('chat-example-notice')).toBeVisible();
    expect(add.mock.calls).toEqual([[]]);
    expect(input()).toHaveValue('');
    attemptSubmit('parent draft');
    await createFork();
    await pending();
    expect(input()).toHaveValue('');
    attemptSubmit('first child draft');
    select(example.label);
    expect(input()).toHaveValue('parent draft');
    await createFork();
    await pending();
    expect(input()).toHaveValue('');
    attemptSubmit('second child draft');
    const children = screen.getAllByText('Forked chat');
    expect(children).toHaveLength(2);
    expect(children[1].closest('[role=tab]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.click(children[0]);
    expect(input()).toHaveValue('first child draft');
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Rename Forked chat' })[0],
    );
    const field = screen.getByTestId('chat-context-name-input');
    fireEvent.change(field, { target: { value: 'First pending' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await screen.findByText('First pending');
    click('Close First pending');
    fireEvent.click(screen.getByTestId('chat-close-cancel'));
    expect(input()).toHaveValue('first child draft');
    click('Close First pending');
    fireEvent.click(screen.getByTestId('chat-close-confirm'));
    await waitFor(() => expect(screen.queryByText('First pending')).toBeNull());
    expect(edit.mock.calls).toEqual([
      ['chat:contexts:rename', { contextId: id(12), label: 'First pending' }],
      ['chat:contexts:close', { contextId: id(12) }],
    ]);
    select('Forked chat');
    expect(input()).toHaveValue('second child draft');
    select(example.label);
    expect(screen.getByText(prompt)).toBeVisible();
    expect(input()).toHaveValue('parent draft');
    select('Research');
    expect(input()).toHaveValue('ordinary');
    expect(screen.getByTestId('chat-fixture-send')).toBeEnabled();
    expect(fork.mock.calls).toEqual([[], []]);
    expect(stream).not.toHaveBeenCalled();
  });
  it.each([
    'lost',
    'substituted',
    'other-scope',
    'bad-ack',
    'source-changed',
  ] as const)(
    'suppresses uncertain %s success and only refreshes on demand',
    async (fault) => {
      const { fork, stream, edit } = setup(true, fault);
      render(panel);
      await openSource();
      const action = screen.getByTestId('chat-fixture-fork');
      fireEvent.click(action);
      fireEvent.click(action);
      expect(await screen.findByTestId('chat-fixture-error')).toBeVisible();
      expect(screen.queryByTestId('chat-fixture-pending')).toBeNull();
      expect(screen.queryByText('Forked chat')).toBeNull();
      fireEvent.click(screen.getByTestId('chat-fixture-refresh'));
      await screen.findByText('Forked chat');
      expect(fork).toHaveBeenCalledOnce();
      expect(edit).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
    },
  );
  it('does not let old controls submit after A → B → A or while close awaits confirmation', async () => {
    const { fork } = setup(true);
    render(panel);
    await openSource();
    const action = screen.getByTestId('chat-fixture-fork');
    select('Research');
    expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
    select(example.label);
    fireEvent.click(action);
    click('Close Offline fork example');
    const stale = screen.queryByTestId('chat-fixture-fork');
    if (stale) fireEvent.click(stale);
    fireEvent.click(screen.getByTestId('chat-close-cancel'));
    await act(async () => {});
    expect(fork).not.toHaveBeenCalled();
  });
  it('never treats fixed words in a null-session response as authority to fork', async () => {
    const { turns, fork } = setup(true);
    turns[0] = { ...source, sessionId: null, harness: null, model: null };
    render(panel);
    await openSource();
    expect(screen.getByText(prompt)).toBeVisible();
    expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
    expect(fork).not.toHaveBeenCalled();
  });
  it('keeps children draft-only after the source disappears and drops drafts on reload', async () => {
    const { turns, tabs, stream, fork } = setup(true);
    const view = render(panel);
    await openSource();
    await createFork();
    await pending();
    draft('memory only');
    view.unmount();
    turns.length = 0;
    tabs.splice(1, 1);
    render(panel);
    fireEvent.click(await screen.findByText('Forked chat'));
    await pending();
    expect(input()).toHaveValue('');
    attemptSubmit('still pending');
    expect(stream).not.toHaveBeenCalled();
    expect(fork).toHaveBeenCalledOnce();
  });
});
