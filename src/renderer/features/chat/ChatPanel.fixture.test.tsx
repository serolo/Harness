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

const saved: ChatHistory = {
  turns: [
    turn(0, 0, 'First answer'),
    turn(1, 1, 'Sibling answer'),
    turn(2, null, 'Task answer'),
    turn(3, 0, 'Interrupted answer'),
  ],
};

function fixture(
  history: (workspace: string) => Promise<ChatHistory> = async (id) =>
    id === empty ? { turns: [] } : saved,
  tabs: (workspace: string) => Promise<ChatContextRecord[]> = async (id) =>
    records(id),
) {
  const stream = vi.fn(async () => {});
  const invoke = vi.fn(
    async (channel: string, req?: { workspaceId: string }) => {
      if (channel === 'chat:contexts:list') return tabs(req!.workspaceId);
      if (channel === 'chat:history') return history(req!.workspaceId);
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
  });
  return { stream, invoke };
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

describe('disposable chat viewing', () => {
  it('switches between manual tabs, remembers selection on return and offers no execution or editing', async () => {
    const { stream, invoke } = fixture();
    const view = render(<ChatPanel workspaceId={workspaceId} />);
    expect(await screen.findByText('First answer')).toBeVisible();
    expect(screen.getByText('Interrupted answer')).toBeVisible();
    expect(screen.getByTestId('chat-fixture-interrupted')).toBeVisible();
    expect(screen.getByTestId('chat-fixture-notice')).toBeVisible();
    expect(screen.queryByText('Sibling answer')).toBeNull();
    expect(screen.queryByText('Task answer')).toBeNull();
    expect(screen.queryByTestId('composer-input')).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: /^(resume|new chat|rename |close |fork|send)/i,
      }),
    ).toBeNull();
    fireEvent.keyDown(document, { key: 'Enter', metaKey: true });
    fireEvent.doubleClick(screen.getByText('Research'));
    expect(screen.queryByTestId('chat-context-name-input')).toBeNull();
    fireEvent.click(screen.getByText('Delivery'));
    expect(await screen.findByText('Sibling answer')).toBeVisible();
    expect(screen.queryByText('First answer')).toBeNull();
    expect(screen.queryByText('Interrupted answer')).toBeNull();
    view.rerender(<ChatPanel workspaceId={empty} />);
    expect(screen.queryByText('Sibling answer')).toBeNull();
    expect(await screen.findByTestId('chat-fixture-empty')).toBeVisible();
    expect(screen.getByText('Untitled')).toBeVisible();
    view.rerender(<ChatPanel workspaceId={workspaceId} />);
    expect(await screen.findByText('Sibling answer')).toBeVisible();
    expect(screen.queryByText('First answer')).toBeNull();
    expect(stream).not.toHaveBeenCalled();
    expect(new Set(invoke.mock.calls.map(([route]) => route))).toEqual(
      new Set(['chat:contexts:list', 'chat:history']),
    );
  });

  it('ignores a late workspace result without disclosing cached or sibling turns', async () => {
    let resolve!: (history: ChatHistory) => void;
    const slow = new Promise<ChatHistory>((r) => {
      resolve = r;
    });
    const { invoke } = fixture(async (id) =>
      id === empty ? { turns: [] } : slow,
    );
    const view = render(<ChatPanel workspaceId={workspaceId} />);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('chat:history', { workspaceId }),
    );
    expect(screen.getByTestId('chat-fixture-loading')).toBeVisible();
    view.rerender(<ChatPanel workspaceId={empty} />);
    expect(await screen.findByTestId('chat-fixture-empty')).toBeVisible();
    await act(async () => resolve(saved));
    expect(screen.getByText('Untitled')).toBeVisible();
    expect(screen.queryByText('Research')).toBeNull();
    expect(screen.queryByText('First answer')).toBeNull();
    expect(useChatStore.getState().byWorkspace[workspaceId]).toBeUndefined();
  });

  it.each(['history', 'tabs'])(
    'retries a failed %s read without raw errors or partial content',
    async (source) => {
      let fail = true;
      const read = async <T,>(kind: string, data: T) => {
        if (source === kind && fail) throw new Error('DO_NOT_ECHO');
        return data;
      };
      const { stream } = fixture(
        () => read('history', saved),
        (id) => read('tabs', records(id)),
      );
      render(<ChatPanel workspaceId={workspaceId} />);
      expect(await screen.findByTestId('chat-fixture-error')).toBeVisible();
      expect(screen.queryByText(/DO_NOT_ECHO/)).toBeNull();
      expect(screen.queryByText('First answer')).toBeNull();
      fail = false;
      fireEvent.click(screen.getByRole('button', { name: /retry/i }));
      expect(await screen.findByText('First answer')).toBeVisible();
      expect(stream).not.toHaveBeenCalled();
    },
  );
});
