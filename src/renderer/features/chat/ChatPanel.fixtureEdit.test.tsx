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
import type { ChatContextRecord } from '@shared/models';
import { ChatPanel } from './ChatPanel';

const workspaceId = 'dev-workspace';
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
    record('a', 'Research', 0),
    record('c', 'Delivery', 2),
    record('z', 'Empty tab', 0, empty),
  ];
  const stream = vi.fn(async () => {});
  const invoke = vi.fn(async (route: string, request: Request) => {
    if (route === 'chat:contexts:list')
      return rows.filter((t) => t.workspaceId === request.workspaceId);
    if (route === 'chat:history') return { turns: [] };
    if (intercept) return intercept(route, request);
    if (route === create) {
      const next = record('d', 'Untitled', 3);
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
        rows.push(record('replacement', 'Untitled', 0, removed.workspaceId));
    }
    return undefined;
  });
  vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
    invoke: invoke as transport.RendererTransport['invoke'],
    subscribeStream: stream,
    onEvent: vi.fn(() => () => {}),
    getPathForFile: vi.fn(),
    disposableSettings: true,
    disposableFixtureChat: true,
    disposableFixtureChatEdit: true,
  });
  return {
    invoke,
    stream,
    rows,
    writes: () =>
      invoke.mock.calls.filter(([route]) =>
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

describe('offline conversational tab controls', () => {
  it('creates a selected manual tab while keeping execution controls unavailable', async () => {
    const { invoke, stream } = setup();
    render(<ChatPanel workspaceId={workspaceId} />);
    await screen.findByText('Research');
    fireEvent.click(screen.getByTestId('chat-new'));
    expect(
      (await screen.findByText('Untitled')).closest('[role=tab]'),
    ).toHaveAttribute('aria-selected', 'true');
    expect(invoke).toHaveBeenCalledWith(create, {
      workspaceId,
      label: 'Untitled',
      initialSessionId: null,
    });
    expect(
      screen.queryByRole('button', {
        name: /^(resume|send|fork|chat history)$/i,
      }),
    ).toBeNull();
    expect(screen.queryByTestId('composer-input')).toBeNull();
    expect(stream).not.toHaveBeenCalled();
  });
  it('supports inline rename with a single Enter/blur write and Escape cancellation', async () => {
    const { writes } = setup();
    render(<ChatPanel workspaceId={workspaceId} />);
    fireEvent.doubleClick(await screen.findByText('Delivery'));
    const input = screen.getByTestId('chat-context-name-input');
    fireEvent.change(input, { target: { value: '  e\u0301 🧪  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(await screen.findByText('e\u0301 🧪')).toBeVisible();
    expect(writes()).toEqual([
      [rename, { contextId: 'c', label: 'e\u0301 🧪' }],
    ]);
    expect(screen.getByText('Research').closest('[role=tab]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rename Research' }));
    const next = screen.getByTestId('chat-context-name-input');
    fireEvent.change(next, { target: { value: 'Discarded' } });
    fireEvent.keyDown(next, { key: 'Escape' });
    fireEvent.blur(next);
    expect(screen.getByText('Research')).toBeVisible();
    expect(writes()).toHaveLength(1);
  });
  it('validates raw label bytes before trimming and maps blank editor drafts to Untitled', async () => {
    const { writes } = setup();
    render(<ChatPanel workspaceId={workspaceId} />);
    fireEvent.doubleClick(await screen.findByText('Research'));
    const input = screen.getByTestId('chat-context-name-input');
    fireEvent.change(input, { target: { value: ' ' + '🙂'.repeat(64) } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('alert')).toHaveTextContent('256');
    expect(writes()).toHaveLength(0);
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.blur(input);
    expect(await screen.findByText('Untitled')).toBeVisible();
    expect(writes()).toEqual([[rename, { contextId: 'a', label: 'Untitled' }]]);
  });
  it('confirms closes with Cancel focused, falls back to the next tab and adopts exactly one server replacement', async () => {
    const { writes } = setup();
    const native = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ChatPanel workspaceId={workspaceId} />);
    const closeA = await screen.findByRole('button', {
      name: 'Close Research',
    });
    fireEvent.click(closeA);
    expect(screen.getByRole('dialog')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByTestId('chat-close-cancel')).toHaveFocus(),
    );
    fireEvent.keyDown(screen.getByTestId('chat-close-cancel'), {
      key: 'Escape',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(closeA);
    fireEvent.click(screen.getByTestId('chat-close-cancel'));
    expect(writes()).toHaveLength(0);
    fireEvent.click(closeA);
    fireEvent.click(screen.getByTestId('chat-close-confirm'));
    await waitFor(() => expect(screen.queryByText('Research')).toBeNull());
    expect(
      (await screen.findByText('Delivery')).closest('[role=tab]'),
    ).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Close Delivery' }));
    fireEvent.click(screen.getByTestId('chat-close-confirm'));
    expect(
      (await screen.findByText('Untitled')).closest('[role=tab]'),
    ).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(writes()).toEqual([
      [close, { contextId: 'a' }],
      [close, { contextId: 'c' }],
    ]);
    expect(native).not.toHaveBeenCalled();
  });
  it('preserves selection on inactive close and invalidates open confirmation on workspace navigation', async () => {
    const { writes } = setup();
    const view = render(<ChatPanel workspaceId={workspaceId} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Close Delivery' }),
    );
    fireEvent.click(screen.getByTestId('chat-close-confirm'));
    await waitFor(() => expect(screen.queryByText('Delivery')).toBeNull());
    expect(
      (await screen.findByText('Research')).closest('[role=tab]'),
    ).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Close Research' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    view.rerender(<ChatPanel workspaceId={empty} />);
    expect(await screen.findByText('Empty tab')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes()).toEqual([[close, { contextId: 'c' }]]);
  });
  it('prevents double submit and drops a late A → B → A mutation reply', async () => {
    let reject!: (reason: Error) => void;
    const pending = new Promise<never>((_, fail) => {
      reject = fail;
    });
    const { writes } = setup(() => pending);
    const view = render(<ChatPanel workspaceId={workspaceId} />);
    const button = await screen.findByTestId('chat-new');
    fireEvent.click(button);
    fireEvent.click(button);
    expect(writes()).toHaveLength(1);
    view.rerender(<ChatPanel workspaceId={empty} />);
    await screen.findByText('Empty tab');
    view.rerender(<ChatPanel workspaceId={workspaceId} />);
    await screen.findByText('Research');
    fireEvent.click(screen.getByText('Delivery'));
    await act(async () => reject(new Error('private error')));
    expect(screen.queryByTestId('chat-fixture-error')).toBeNull();
    expect(screen.getByText('Delivery').closest('[role=tab]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(writes()).toHaveLength(1);
  });
  it('refreshes authoritative data after a lost acknowledgement without retrying the write', async () => {
    const { writes, rows } = setup(async () => {
      rows.push(record('new', 'Committed', 3));
      throw new Error('private failure');
    });
    render(<ChatPanel workspaceId={workspaceId} />);
    fireEvent.click(await screen.findByTestId('chat-new'));
    expect(await screen.findByTestId('chat-fixture-error')).toBeVisible();
    expect(screen.queryByText('Research')).toBeNull();
    expect(screen.queryByText(/private failure/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Committed')).toBeVisible();
    expect(writes()).toHaveLength(1);
  });
});
