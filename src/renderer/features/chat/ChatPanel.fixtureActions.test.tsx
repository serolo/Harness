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
import type { ChatContextRecord, TurnRecord } from '@shared/models';
import { ChatPanel } from './ChatPanel';

const workspaceId = 'dev-workspace';
const empty = 'dev-empty';

function records(workspace: string): ChatContextRecord[] {
  const labels = workspace === empty ? ['Untitled'] : ['Research', 'Delivery'];
  return labels.map((label, position) => ({
    id: workspace + position,
    workspaceId: workspace,
    label,
    position,
    initialSessionId: null,
    createdAt: 1,
  }));
}

function turn(idx: number, context: number | null, text: string): TurnRecord {
  const id = 'turn-' + idx;
  return {
    id,
    idx,
    workspaceId,
    contextId: context === null ? null : workspaceId + context,
    status: idx === 3 ? 'interrupted' : 'completed',
    sessionId: null,
    mode: null,
    startedAt: 1,
    endedAt: 2,
    inputTokens: null,
    outputTokens: null,
    events: [
      {
        id: id + '-a',
        ts: 1,
        turnId: id,
        kind: 'user_message',
        event: { kind: 'user_message', text: 'Request ' + idx },
      },
      {
        id: id + '-b',
        ts: 2,
        turnId: id,
        kind: 'text',
        event: { kind: 'text', delta: text },
      },
    ],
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

const fork = 'chat:contexts:fork';
const clear = 'chat:clear';
const clearContext = 'chat:clearContext';
const delivery = workspaceId + '1';
function setup(onWrite?: () => Promise<void>) {
  const rows = records(workspaceId);
  const source: TurnRecord = {
    ...turn(1, 1, 'Answer B'),
    sessionId: 'fixture-only-codex',
    harness: 'codex',
    model: 'fixture-model',
  };
  let turns = [turn(0, 0, 'Answer A'), source, turn(3, 0, 'Interrupted')];
  const stream = vi.fn(async () => {});
  const invoke = vi.fn(
    async (route: string, p: { workspaceId: string; contextId?: string }) => {
      if (route === 'chat:contexts:list')
        return p.workspaceId === empty ? records(empty) : rows;
      if (route === 'chat:history')
        return { turns: p.workspaceId === empty ? [] : turns };
      if (route === fork) {
        const child = {
          ...rows[1],
          id: 'child',
          label: 'Forked chat',
          position: 2,
          initialSessionId: source.sessionId,
          initialHarness: source.harness,
          initialModel: source.model,
          forkSession: true,
        };
        rows.push(child);
        await onWrite?.();
        return child;
      }
      if (route === clearContext)
        turns = turns.filter((t) => t.contextId !== p.contextId);
      if (route === clear) turns = [];
      await onWrite?.();
      return undefined;
    },
  );
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableFixtureChat: true,
    disposableFixtureChatEdit: true,
    disposableFixtureChatActions: true,
  });
  return {
    invoke,
    stream,
    source,
    rows,
    writes: () =>
      invoke.mock.calls.filter(([r]) =>
        [fork, clear, clearContext].includes(r),
      ),
  };
}
describe('offline conversation actions', () => {
  it.each(['viewer', 'edit', 'incomplete'])(
    'keeps action controls unavailable for %s even on eligible data',
    async (mode) => {
      const { writes } = setup();
      const current = transport.getRendererTransport();
      vi.mocked(transport.getRendererTransport).mockReturnValue({
        ...current,
        disposableFixtureChatEdit: mode === 'edit' ? true : undefined,
        disposableFixtureChatActions: mode === 'incomplete' ? true : undefined,
      });
      render(<ChatPanel workspaceId={workspaceId} />);
      fireEvent.click(await screen.findByText('Delivery'));
      expect(await screen.findByText('Answer B')).toBeVisible();
      for (const id of [
        'chat-fixture-fork',
        'chat-clear-context',
        'chat-clear-workspace',
      ])
        expect(screen.queryByTestId(id)).toBeNull();
      expect(writes()).toEqual([]);
    },
  );

  it('does not announce a successful clear on an unchanged tab list and stale history', async () => {
    const { invoke, rows, writes } = setup();
    render(<ChatPanel workspaceId={workspaceId} />);
    fireEvent.click(await screen.findByTestId('chat-clear-context'));
    let release!: (history: { turns: TurnRecord[] }) => void;
    const delayed = new Promise<{ turns: TurnRecord[] }>((r) => {
      release = r;
    });
    invoke
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(rows)
      .mockReturnValueOnce(delayed);
    fireEvent.click(screen.getByTestId('chat-clear-confirm'));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(5));
    expect(screen.queryByText('Conversation history cleared.')).toBeNull();
    await act(async () => release({ turns: [turn(0, 0, 'Stale')] }));
    expect(await screen.findByTestId('chat-fixture-error')).toBeVisible();
    expect(screen.queryByText('Stale')).toBeNull();
    expect(screen.queryByText('Conversation history cleared.')).toBeNull();
    expect(writes()).toHaveLength(1);
  });
  it('forks only the final eligible response with IDs and selects its empty pending tab', async () => {
    const { invoke, stream, writes } = setup();
    render(<ChatPanel workspaceId={workspaceId} />);
    fireEvent.click(await screen.findByText('Delivery'));
    fireEvent.click(screen.getByTestId('chat-fixture-fork'));
    expect(await screen.findByTestId('chat-fixture-pending')).toBeVisible();
    expect(
      screen.getByText('Forked chat').closest('[role=tab]'),
    ).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Answer B')).toBeNull();
    expect(writes()).toEqual([[fork, { workspaceId, turnId: 'turn-1' }]]);
    expect(stream).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map(([route]) => route)).toEqual([
      'chat:contexts:list',
      'chat:history',
      fork,
      'chat:contexts:list',
      'chat:history',
    ]);
  });

  it('keeps sibling history and tab selection when clearing the active context, then clears all explicitly', async () => {
    const { writes, stream } = setup();
    render(<ChatPanel workspaceId={workspaceId} />);
    expect(await screen.findByText('Answer A')).toBeVisible();
    expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
    fireEvent.click(screen.getByText('Delivery'));
    fireEvent.click(screen.getByTestId('chat-clear-context'));
    expect(screen.getByRole('dialog')).toHaveTextContent(/only in “Delivery”/);
    fireEvent.click(screen.getByTestId('chat-clear-confirm'));
    expect(
      await screen.findByText('Conversation history cleared.'),
    ).toBeVisible();
    expect(screen.getByTestId('chat-clear-context')).toBeDisabled();
    expect(screen.getByTestId('chat-clear-workspace')).toBeEnabled();
    expect(screen.getByText('Delivery').closest('[role=tab]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByText('Answer B')).toBeNull();
    fireEvent.click(screen.getByText('Research'));
    expect(await screen.findByText('Answer A')).toBeVisible();
    expect(screen.getByTestId('chat-fixture-interrupted')).toBeVisible();
    fireEvent.click(screen.getByTestId('chat-clear-workspace'));
    expect(screen.getByRole('dialog')).toHaveTextContent(/every conversation/);
    fireEvent.click(screen.getByTestId('chat-clear-confirm'));
    expect(await screen.findByText('Workspace history cleared.')).toBeVisible();
    expect(screen.getByText('Research').closest('[role=tab]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('chat-clear-context')).toBeDisabled();
    expect(screen.getByTestId('chat-clear-workspace')).toBeDisabled();
    expect(screen.queryByText('Answer A')).toBeNull();
    expect(screen.queryByTestId('chat-fixture-interrupted')).toBeNull();
    expect(writes()).toEqual([
      [clearContext, { workspaceId, contextId: delivery }],
      [clear, { workspaceId }],
    ]);
    expect(stream).not.toHaveBeenCalled();
  });

  it.each(['context', 'workspace'])(
    'focuses Cancel and dismisses stale %s confirmation without writing',
    async (scope) => {
      const { writes } = setup();
      const view = render(<ChatPanel workspaceId={workspaceId} />);
      const opener = await screen.findByTestId('chat-clear-' + scope);
      fireEvent.click(opener);
      const cancel = screen.getByTestId('chat-clear-cancel');
      await waitFor(() => expect(cancel).toHaveFocus());
      fireEvent.keyDown(cancel, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(opener).toHaveFocus());
      fireEvent.click(opener);
      fireEvent.click(screen.getByTestId('chat-clear-cancel'));
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.click(opener);
      fireEvent.click(screen.getByText('Delivery'));
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.click(opener);
      view.rerender(<ChatPanel workspaceId={empty} />);
      await screen.findByText('Untitled');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByTestId('chat-clear-workspace')).toBeDisabled();
      expect(writes()).toEqual([]);
    },
  );

  it('does not expose a plan, interrupted answer or unavailable execution as a fork', async () => {
    const { source, invoke, stream } = setup();
    source.mode = 'plan';
    source.events = turn(
      1,
      1,
      '# Implementation plan\n\n1. Create a fixture.',
    ).events;
    render(<ChatPanel workspaceId={workspaceId} />);
    await screen.findByTestId('chat-fixture-interrupted');
    expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
    fireEvent.click(screen.getByText('Delivery'));
    expect(await screen.findByText('Implementation plan')).toBeVisible();
    expect(screen.queryByTestId('chat-fixture-fork')).toBeNull();
    expect(screen.queryByTestId('composer-input')).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: /^(resume|send|read aloud|copy response|approve plan)$/i,
      }),
    ).toBeNull();
    fireEvent.keyDown(document, { key: 'Enter', metaKey: true });
    expect(stream).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map(([r]) => r)).toEqual([
      'chat:contexts:list',
      'chat:history',
    ]);
  });

  it('disables fork at eight tabs even for an eligible answer', async () => {
    const { rows, writes } = setup();
    for (let i = 2; i < 8; i++)
      rows.push({ ...rows[0], id: 'duplicate-' + i, position: i });
    render(<ChatPanel workspaceId={workspaceId} />);
    fireEvent.click(await screen.findByText('Delivery'));
    const button = screen.getByTestId('chat-fixture-fork');
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(writes()).toEqual([]);
  });

  it('hides uncertain history until an explicit refresh and never repeats a committed clear', async () => {
    const { writes } = setup(async () => {
      throw new Error('private error');
    });
    render(<ChatPanel workspaceId={workspaceId} />);
    fireEvent.click(await screen.findByTestId('chat-clear-context'));
    fireEvent.click(screen.getByTestId('chat-clear-confirm'));
    expect(await screen.findByTestId('chat-fixture-error')).toBeVisible();
    expect(screen.queryByText('Answer A')).toBeNull();
    expect(screen.queryByText(/private error/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('chat-fixture-empty')).toBeVisible();
    expect(writes()).toEqual([
      [clearContext, { workspaceId, contextId: workspaceId + '0' }],
    ]);
  });

  it.each(['unmount', 'navigation'])(
    'ignores late fork replies after %s without accidental double submit',
    async (change) => {
      let resolve!: () => void;
      const pending = new Promise<void>((r) => {
        resolve = r;
      });
      const { writes } = setup(() => pending);
      const view = render(<ChatPanel workspaceId={workspaceId} />);
      fireEvent.click(await screen.findByText('Delivery'));
      const button = screen.getByTestId('chat-fixture-fork');
      fireEvent.click(button);
      fireEvent.click(button);
      expect(writes()).toHaveLength(1);
      expect(screen.queryByText('Forked chat opened.')).toBeNull();
      if (change === 'navigation') {
        view.rerender(<ChatPanel workspaceId={empty} />);
        await screen.findByText('Untitled');
        view.rerender(<ChatPanel workspaceId={workspaceId} />);
        fireEvent.click(await screen.findByText('Research'));
      } else view.unmount();
      await act(async () => resolve());
      expect(screen.queryByText('Forked chat opened.')).toBeNull();
      if (change === 'navigation')
        expect(screen.getByText('Answer A')).toBeVisible();
      expect(writes()).toHaveLength(1);
    },
  );
});
