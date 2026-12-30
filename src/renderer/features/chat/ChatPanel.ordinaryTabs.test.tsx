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
import type { ChatHistory, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { ChatPanel } from './ChatPanel';

const workspaceId = 'dev-workspace';
const idA = '01923456-aaaa-7abc-8bcd-0123456789ab';
const idB = '01923456-aaaa-7abc-8bcd-0123456789ac';
const idC = '01923456-aaaa-7abc-8bcd-0123456789ad';
const empty = 'dev-empty';

const create = 'chat:contexts:create';
const rename = 'chat:contexts:rename';
const close = 'chat:contexts:close';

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
type Request = { workspaceId?: string; contextId?: string; label?: string };
function setup(
  intercept?: (
    route: string,
    request: Request,
  ) => Promise<ChatContextRecord | void>,
) {
  const rows = [
    record(idA, 'Research', 0),
    record(idB, 'Delivery', 2),
    record('z', 'Empty tab', 0, empty),
  ];
  const stream = vi.fn(async () => new Promise<void>(() => {}));
  const invoke = vi.fn(async (route: string, request: Request) => {
    if (route === 'chat:contexts:list')
      return rows.filter((t) => t.workspaceId === request.workspaceId);
    if (route === 'chat:history') return { turns: [] };
    if (route === 'turn:forceInterruptContext') return;
    throw new Error('unexpected unbound command');
  });
  const edit = vi.fn(async (route: string, request: Request) => {
    if (intercept) return intercept(route, request);
    if (route === create) {
      const next = record(idC, 'Untitled', 3);
      rows.push(next);
      return next;
    }
    const index = rows.findIndex((t) => t.id === request.contextId);
    if (index < 0) throw new Error('bad target');
    if (route === rename)
      rows[index] = { ...rows[index], label: request.label! };
    if (route === close) {
      const [removed] = rows.splice(index, 1);
      if (!rows.some((t) => t.workspaceId === removed.workspaceId))
        rows.push(record(idC, 'Untitled', 0, removed.workspaceId));
    }
    return undefined;
  });
  const client = {
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableWorkspaceReview: true,
    ordinaryEditFor: () => edit,
  } as const;
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue(client);
  return {
    invoke,
    stream,
    rows,
    client,
    edit,
    writes: () =>
      edit.mock.calls.filter(([route]) =>
        [create, rename, close].includes(route),
      ),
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

describe('ordinary offline conversation tabs', () => {
  it('uses the bound New action, selects the new tab and keeps the composer', async () => {
    const { writes } = setup();
    render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
    await screen.findByText('Research');
    fireEvent.click(screen.getByTestId('chat-new'));
    expect(
      (await screen.findByText('Untitled')).closest('[role=tab]'),
    ).toHaveAttribute('aria-selected', 'true');
    expect(writes()).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: 'Test message' })).toBeVisible();
  });

  const composer = () => screen.getByRole('textbox', { name: 'Test message' });
  const draft = (value: string) =>
    fireEvent.change(composer(), { target: { value } });
  const click = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }));
  const confirm = () =>
    fireEvent.click(screen.getByTestId('chat-close-confirm'));
  it('switches locally while preserving drafts and commits a trimmed rename only once', async () => {
    const { writes, invoke } = setup();
    render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
    await screen.findByText('Research');
    draft('first draft');
    const count = invoke.mock.calls.length;
    fireEvent.click(screen.getByText('Delivery'));
    expect(composer()).toHaveValue('');
    draft('second draft');
    fireEvent.click(screen.getByText('Research'));
    expect(composer()).toHaveValue('first draft');
    expect(invoke).toHaveBeenCalledTimes(count);
    click('Rename Delivery');
    const input = screen.getByTestId('chat-context-name-input');
    fireEvent.change(input, { target: { value: '  Later  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    fireEvent.click(await screen.findByText('Later'));
    expect(composer()).toHaveValue('second draft');
    expect(writes()).toEqual([[rename, { contextId: idB, label: 'Later' }]]);
  });
  it('focuses Cancel and requires confirmation for each close including the final replacement', async () => {
    const { writes } = setup();
    render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
    await screen.findByText('Research');
    draft('unsent');
    click('Close Research');
    await waitFor(() =>
      expect(screen.getByTestId('chat-close-cancel')).toHaveFocus(),
    );
    fireEvent.click(screen.getByTestId('chat-close-cancel'));
    expect(writes()).toEqual([]);
    expect(composer()).toHaveValue('unsent');
    click('Close Research');
    confirm();
    await waitFor(() => expect(screen.queryByText('Research')).toBeNull());
    expect(screen.getByText('Delivery').closest('[role=tab]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    click('Close Delivery');
    confirm();
    expect(
      (await screen.findByText('Untitled')).closest('[role=tab]'),
    ).toHaveAttribute('aria-selected', 'true');
    expect(writes()).toEqual([
      [close, { contextId: idA }],
      [close, { contextId: idB }],
    ]);
    expect(composer()).toHaveValue('');
  });
  it('permits sibling drafting, blocks another Send, and never detaches after only a force acknowledgement', async () => {
    const { stream, writes, invoke } = setup();
    const view = render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
    await screen.findByText('Research');
    draft('first');
    click('Send');
    await waitFor(() => expect(stream).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByText('Delivery'));
    expect(composer()).not.toHaveAttribute('readonly');
    draft('second');
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(stream).toHaveBeenCalledOnce();
    expect(screen.getByTestId('chat-fixture-send')).toBeDisabled();
    click('Close Research');
    fireEvent.click(screen.getByTestId('chat-close-cancel'));
    expect(invoke).not.toHaveBeenCalledWith(
      'turn:forceInterruptContext',
      expect.anything(),
    );
    click('Close Research');
    confirm();
    await act(async () => {});
    expect(writes()).toHaveLength(0);
    expect(composer()).toHaveValue('second');
    view.unmount();
  });

  it.each([true, false])(
    'does not carry confirmed active close across scope changes (restarted=%s)',
    async (restarted) => {
      const { client, edit, rows, writes } = setup();
      const original: ChatHistory = { turns: [] };
      const committed: ChatHistory = {
        turns: [
          {
            id: idC,
            idx: 0,
            contextId: idA,
            workspaceId,
            status: 'interrupted',
            sessionId: null,
            mode: 'default',
            inputTokens: null,
            outputTokens: null,
            startedAt: 1,
            endedAt: 2,
            events: [
              {
                id: '01923456-aaaa-7abc-8bcd-0123456789ae',
                turnId: idC,
                kind: 'user_message',
                ts: 1,
                event: { kind: 'user_message', text: 'first' },
              },
            ],
          },
        ],
      };
      let history = original;
      const invoke = vi.fn(async (route: string) => {
        if (route === 'chat:contexts:list')
          return rows.filter((t) => t.workspaceId === workspaceId);
        if (route === 'chat:history') return history;
        if (route === 'turn:forceInterruptContext') return;
        throw new Error('unexpected command');
      });
      const bind = vi.fn((current: ChatHistory, previous?: ChatHistory) =>
        restarted && current === committed && previous === original
          ? undefined
          : edit,
      );
      let finish!: () => void;
      const stream = vi.fn(
        (
          _route: string,
          _arg: unknown,
          push: (chunk: TurnStreamChunk) => void,
        ) =>
          new Promise<void>((resolve) => {
            push({
              kind: 'started',
              turnId: idC,
              sessionId: '',
              mode: 'default',
            });
            finish = () => {
              push({ kind: 'event', event: { kind: 'turn_end' } });
              history = committed;
              resolve();
            };
          }),
      );
      const scoped = {
        ...client,
        ordinaryEditFor: bind,
        invoke: invoke as transport.RendererTransport['invoke'],
        subscribeStream:
          stream as transport.RendererTransport['subscribeStream'],
      };
      vi.mocked(transport.getRendererTransport).mockReturnValue(scoped);
      render(<ChatPanel workspaceId={workspaceId} ordinaryChat />);
      await screen.findByText('Research');
      draft('first');
      click('Send');
      await waitFor(() => expect(stream).toHaveBeenCalledOnce());
      click('Close Research');
      confirm();
      await waitFor(() =>
        expect(invoke).toHaveBeenCalledWith('turn:forceInterruptContext', {
          workspaceId,
          contextId: idA,
        }),
      );
      expect(writes()).toHaveLength(0);
      await act(async () => finish());
      expect(writes()).toEqual(restarted ? [] : [[close, { contextId: idA }]]);
      if (restarted) expect(bind).toHaveBeenCalledWith(committed, original);
    },
  );
});
