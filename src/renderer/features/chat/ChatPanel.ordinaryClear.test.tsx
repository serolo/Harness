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
import type { OrdinaryClearTarget } from '@renderer/ipc/ordinaryChatClear';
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
const offer = () => screen.getByRole('button', { name: 'Resume' });
function row(idx: number, contextId: string, text: string): TurnRecord {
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
const panel = <ChatPanel workspaceId={workspaceId} ordinaryChat />;
const composer = () => screen.getByRole('textbox', { name: 'Test message' });
const draft = (value: string) =>
  fireEvent.change(composer(), { target: { value } });
const control = (name: string) => screen.getByTestId('chat-clear-' + name);
const click = (name: string) => fireEvent.click(control(name));
const turnA = row(0, idA, 'Earlier A');
const turnB = row(2, idB, 'Earlier B');
type Fault =
  'replaced' | 'lost' | 'unchanged' | 'sibling' | 'membership' | 'orphan';
function setup(
  options: {
    empty?: boolean;
    detached?: boolean;
    full?: boolean;
    fault?: Fault;
    wait?: Promise<void>;
  } = {},
) {
  const tabs = [record(idA, 'Research', 0), record(idB, 'Delivery', 2)];
  if (options.full)
    for (let i = 2; i < 8; i++) tabs.push(record(id(i), 'Research', i + 1));
  const state = {
    turns: options.empty ? [] : [turnA, turnB],
    detached: options.detached ?? false,
  };
  const writes = vi.fn(async (target: OrdinaryClearTarget) => {
    await options.wait;
    if (options.fault === 'unchanged') return;
    if (target.scope === 'workspace') {
      state.turns = [];
      state.detached = options.fault === 'orphan';
    } else
      state.turns = state.turns.filter((t) => t.contextId !== target.contextId);
    if (options.fault === 'lost') throw Error('uncertain delivery');
    if (options.fault === 'sibling') state.turns = [row(2, idB, 'Substituted')];
    if (options.fault === 'membership')
      tabs.reverse().forEach((t, i) => (t.position = i));
  });
  const invoke = vi.fn(async (route: string) => {
    if (route === 'chat:contexts:list') return structuredClone(tabs);
    if (route === 'chat:history')
      return { turns: structuredClone(state.turns) };
    throw new Error('unexpected unbound command');
  });
  const stream = vi.fn(async () => new Promise<void>(() => {}));
  const resume = vi.fn();
  const edit = vi.fn();
  let current: ChatHistory | undefined;
  const ordinaryEditFor = vi.fn(
    (history: ChatHistory, original?: ChatHistory) => {
      if (original && options.fault === 'replaced') return;
      current = history;
      return edit;
    },
  );
  const ordinaryClearFor = vi.fn(
    (history: ChatHistory, target: OrdinaryClearTarget) => {
      if (history !== current) return;
      const eligible =
        target.scope === 'workspace'
          ? history.turns.length || state.detached
          : history.turns.some((t) => t.contextId === target.contextId);
      return eligible ? () => writes(target) : undefined;
    },
  );
  const client = {
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinaryClearFor,
    ordinaryEditFor,
    ordinaryResumeFor: () => resume,
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  return { writes, invoke, edit, stream, resume, ordinaryClearFor };
}
describe('ordinary offline history clearing', () => {
  it('offers both clear controls but disables empty scopes', async () => {
    setup({ empty: true });
    render(panel);
    await screen.findByText('Research');
    expect(control('context')).toBeDisabled();
    expect(control('workspace')).toBeDisabled();
  });
  it.each(['context', 'workspace'])(
    'focuses Cancel, restores the opener, blocks conflicting actions and rejects stale %s confirmation',
    async (scope) => {
      const { writes, edit, resume, stream } = setup();
      const view = render(panel);
      await screen.findByText('Earlier A');
      draft('unsent');
      const opener = control(scope);
      click(scope);
      await waitFor(() => expect(control('cancel')).toHaveFocus());
      expect(screen.getByRole('dialog')).toHaveTextContent(/storage limits/);
      expect(screen.getByRole('dialog')).toHaveTextContent(
        scope === 'context'
          ? /only in “Research”/
          : /every conversation.*closed tabs/,
      );
      fireEvent.keyDown(composer(), { key: 'Enter' });
      fireEvent.click(screen.getByTestId('chat-new'));
      expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
      fireEvent.keyDown(control('cancel'), { key: 'Escape' });
      await waitFor(() => expect(opener).toHaveFocus());
      expect(offer()).toBeEnabled();
      click(scope);
      click('cancel');
      expect(screen.queryByRole('dialog')).toBeNull();
      click(scope);
      fireEvent.click(screen.getByText('Delivery'));
      fireEvent.click(screen.getByText('Research'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(composer()).toHaveValue('unsent');
      click(scope);
      view.rerender(<ChatPanel workspaceId={null} ordinaryChat />);
      view.rerender(panel);
      await screen.findByText('Earlier A');
      expect(screen.queryByRole('dialog')).toBeNull();
      for (const fn of [writes, edit, resume, stream])
        expect(fn).not.toHaveBeenCalled();
    },
  );
  it('checks survivors and fresh reads, clears Resume and preserves tab selection, sibling interruption and independent drafts', async () => {
    const { writes, invoke, stream, resume } = setup();
    render(panel);
    await screen.findByText('Earlier A');
    expect(offer()).toBeEnabled();
    draft('draft A');
    fireEvent.click(screen.getByText('Delivery'));
    draft('draft B');
    fireEvent.click(screen.getByText('Research'));
    click('context');
    click('confirm');
    expect(await screen.findByTestId('chat-clear-notice')).toHaveTextContent(
      'Conversation history cleared.',
    );
    expect(control('context')).toBeDisabled();
    expect(control('workspace')).toBeEnabled();
    expect(composer()).toHaveValue('draft A');
    expect(screen.getByText('Research').closest('[role=tab]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByText('Earlier A')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    fireEvent.click(screen.getByText('Delivery'));
    expect(screen.getByText('Earlier B')).toBeVisible();
    expect(composer()).toHaveValue('draft B');
    expect(offer()).toBeEnabled();
    click('workspace');
    click('confirm');
    expect(await screen.findByText('Workspace history cleared.')).toBeVisible();
    expect(composer()).toHaveValue('draft B');
    expect(screen.queryByText('Earlier B')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect(control('workspace')).toBeDisabled();
    fireEvent.click(screen.getByText('Research'));
    expect(composer()).toHaveValue('draft A');
    expect(writes.mock.calls).toEqual([
      [{ scope: 'context', contextId: idA }],
      [{ scope: 'workspace' }],
    ]);
    expect(invoke.mock.calls.map(([route]) => route)).toEqual(
      Array(3).fill(['chat:contexts:list', 'chat:history']).flat(),
    );
    expect(stream).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });
  it('permits a workspace-only clear with no visible messages until the detached grant disappears', async () => {
    const { writes } = setup({ empty: true, detached: true });
    render(panel);
    await screen.findByText('Research');
    expect(control('context')).toBeDisabled();
    expect(control('workspace')).toBeEnabled();
    click('workspace');
    click('confirm');
    await screen.findByText('Workspace history cleared.');
    expect(control('workspace')).toBeDisabled();
    expect(writes).toHaveBeenCalledExactlyOnceWith({ scope: 'workspace' });
  });
  it('targets IDs despite duplicate labels and a full tab strip and suppresses consecutive confirmation clicks', async () => {
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { writes, stream, edit } = setup({ full: true, wait });
    render(panel);
    await screen.findByText('Earlier A');
    draft('draft A');
    click('context');
    const confirm = control('confirm');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.keyDown(composer(), { key: 'Enter' });
    fireEvent.click(screen.getByTestId('chat-new'));
    expect(writes).toHaveBeenCalledExactlyOnceWith({
      scope: 'context',
      contextId: idA,
    });
    expect(screen.queryByTestId('chat-clear-notice')).toBeNull();
    await act(async () => finish());
    await screen.findByText('Conversation history cleared.');
    expect(screen.getAllByRole('tab')).toHaveLength(8);
    expect(composer()).toHaveValue('draft A');
    expect(edit).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });
  it('disables both scopes during execution even from the idle sibling', async () => {
    const { writes, stream } = setup();
    const view = render(panel);
    await screen.findByText('Earlier A');
    draft('reply');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(stream).toHaveBeenCalledOnce());
    for (const label of ['Research', 'Delivery']) {
      fireEvent.click(screen.getByText(label));
      for (const scope of ['context', 'workspace']) {
        expect(control(scope)).toBeDisabled();
        click(scope);
      }
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes).not.toHaveBeenCalled();
    view.unmount();
  });
  it.each([
    'lost',
    'unchanged',
    'sibling',
    'membership',
    'replaced',
    'orphan',
  ] as const)(
    'hides uncertain history on %s and offers only a read refresh',
    async (fault) => {
      const { writes, invoke, resume, stream } = setup({ fault });
      render(panel);
      await screen.findByText('Earlier A');
      draft('preserve this');
      click(fault === 'orphan' ? 'workspace' : 'context');
      click('confirm');
      await screen.findByTestId('chat-fixture-refresh');
      expect(screen.queryByText('Earlier A')).toBeNull();
      expect(screen.queryByTestId('chat-clear-notice')).toBeNull();
      const count = invoke.mock.calls.length;
      fireEvent.click(screen.getByTestId('chat-fixture-refresh'));
      expect(
        await screen.findByRole('textbox', { name: 'Test message' }),
      ).toHaveValue('preserve this');
      expect(invoke.mock.calls.slice(count)).toEqual([
        ['chat:contexts:list', { workspaceId }],
        ['chat:history', { workspaceId }],
      ]);
      expect(writes).toHaveBeenCalledOnce();
      expect(resume).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
      expect(screen.queryByTestId('chat-clear-notice')).toBeNull();
    },
  );
  it('discards a late completion after unmount without issuing another read', async () => {
    let finish!: () => void;
    const { invoke, writes } = setup({
      wait: new Promise<void>((resolve) => {
        finish = resolve;
      }),
    });
    const view = render(panel);
    await screen.findByText('Earlier A');
    click('workspace');
    click('confirm');
    view.unmount();
    await act(async () => finish());
    expect(writes).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('ignores file inspection requests in the offline chat view and never transfers a confirmation to another workspace', async () => {
    const { invoke, writes } = setup();
    const view = render(panel);
    await screen.findByText('Earlier A');
    view.rerender(
      <ChatPanel
        workspaceId={workspaceId}
        ordinaryChat
        inspectFileRequest={{ id: 1, workspaceId, path: 'README.md' }}
      />,
    );
    expect(screen.queryByTestId('chat-file-viewer')).toBeNull();
    expect(screen.getByText('Research').closest('[role=tab]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    click('workspace');
    view.rerender(<ChatPanel workspaceId="other" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('chat-clear-workspace')).toBeNull();
    expect(invoke.mock.calls.map(([route]) => route)).toEqual([
      'chat:contexts:list',
      'chat:history',
    ]);
    expect(writes).not.toHaveBeenCalled();
  });
  it('uses the callback captured at opening even if a new binding is offered while confirming', async () => {
    const { ordinaryClearFor, writes } = setup();
    const view = render(panel);
    await screen.findByText('Earlier A');
    click('context');
    const replacement = vi.fn(async () => {});
    ordinaryClearFor.mockReturnValue(replacement);
    view.rerender(
      <ChatPanel
        workspaceId={workspaceId}
        ordinaryChat
        workspacePrRefreshing
      />,
    );
    click('confirm');
    await screen.findByText('Conversation history cleared.');
    expect(replacement).not.toHaveBeenCalled();
    expect(writes).toHaveBeenCalledOnce();
  });
});
