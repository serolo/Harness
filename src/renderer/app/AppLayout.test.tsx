// Renderer AppLayout structure and adjustable pane interactions.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import { AppLayout } from '@renderer/app/AppLayout';
import { Providers } from '@renderer/app/providers';
import * as transport from '@renderer/ipc/transport';

/** Minimal shape of the bits of `window.api` the renderer touches in Phase 1. */
interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

/**
 * Install a stubbed `window.api`.
 *
 * The `invoke` mock dispatches on channel so:
 *   - 'project:list'    → []     (Sidebar ProjectSwitcher)
 *   - 'workspace:list'  → []     (Sidebar workspace list)
 *
 * A custom override factory can be passed to make specific channels resolve
 * differently (used by the error-path tests).
 */
function installApi(
  invokeFactory: (channel: string) => unknown = () => undefined,
): ApiStub {
  const invoke = vi.fn((channel: string, _req?: unknown) => {
    if (channel === 'app:ping') return Promise.resolve('ok');
    if (channel === 'project:list') return Promise.resolve([]);
    if (channel === 'workspace:list') return Promise.resolve([]);
    return Promise.resolve(invokeFactory(channel));
  });
  const api: ApiStub = {
    invoke,
    on: vi.fn(() => () => {}),
    stream: vi.fn(() => Promise.resolve()),
  };
  // The renderer reads `window.api` (declared `readonly` in the ambient d.ts, so cast).
  (window as unknown as { api: ApiStub }).api = api;
  return api;
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  delete (window as unknown as { api?: unknown }).api;
});

describe('AppLayout structure', () => {
  beforeEach(() => {
    installApi();
  });

  it.each([
    'disposableFixtureDiff',
    'disposableFixtureGitWorkbench',
    'disposableFixtureGitStaging',
  ] as const)(
    'leaves saved tools, chat, keyboard actions and event effects dormant in %s',
    async (flag) => {
      window.localStorage.setItem('harness.layout.rightPaneOpen', 'true');
      const api = installApi();
      const { invoke, onEvent, subscribeStream, getPathForFile } =
        transport.getRendererTransport();
      vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
        invoke,
        onEvent,
        subscribeStream,
        getPathForFile,
        [flag]: true,
      });
      render(
        <Providers loadRuntimeTheme={false}>
          <AppLayout />
        </Providers>,
      );
      await screen.findByText('Select a workspace to review changes.');
      fireEvent.keyDown(window, { key: 'k', metaKey: true });
      fireEvent.keyDown(window, { key: 't', metaKey: true });
      for (const name of [
        'right-pane',
        'right-tool-git',
        'right-tool-terminal',
        'open-app-menu',
        'chat-panel',
        'command-palette',
      ]) {
        expect(screen.queryByTestId(name)).not.toBeInTheDocument();
      }
      expect(window.localStorage.getItem('harness.layout.rightPaneOpen')).toBe(
        'true',
      );
      expect(api.invoke.mock.calls.map(([channel]) => channel)).toEqual([
        'project:list',
      ]);
      expect(api.on).not.toHaveBeenCalled();
      expect(api.stream).not.toHaveBeenCalled();
    },
  );

  it('does not reopen workspace tools from saved layout in the viewing-only chat fixture', () => {
    window.localStorage.setItem('harness.layout.rightPaneOpen', 'true');
    const api = installApi();
    const { invoke, onEvent, subscribeStream, getPathForFile } =
      transport.getRendererTransport();
    vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
      invoke,
      onEvent,
      subscribeStream,
      getPathForFile,
      disposableSettings: true,
      disposableFixtureChat: true,
    });
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );
    for (const tool of ['terminal', 'git', 'browser', 'files', 'activity']) {
      expect(
        screen.queryByTestId(`right-tool-${tool}`),
      ).not.toBeInTheDocument();
    }
    expect(screen.queryByTestId('right-pane')).not.toBeInTheDocument();
    expect(api.stream).not.toHaveBeenCalled();
  });

  it('keeps the Electron browser out of the disposable workspace tools and event feed', () => {
    const api = installApi();
    const { invoke, onEvent, subscribeStream, getPathForFile } =
      transport.getRendererTransport();
    vi.spyOn(transport, 'getRendererTransport').mockReturnValue({
      invoke,
      onEvent,
      subscribeStream,
      getPathForFile,
      disposableSettings: true,
    });
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );
    expect(screen.queryByTestId('right-tool-browser')).not.toBeInTheDocument();
    expect(screen.getByTestId('right-tool-terminal')).toBeInTheDocument();
    expect(api.on).not.toHaveBeenCalledWith(
      'browser:reveal',
      expect.any(Function),
    );
  });

  it('renders Open in first, distinct live and metrics actions, and keeps Tasks in More', () => {
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );
    expect(screen.getByTestId('app-layout')).toBeInTheDocument();
    expect(screen.getByTestId('center-pane')).toContainElement(
      screen.getByTestId('workspace-title'),
    );
    expect(screen.getByTestId('center-pane')).toHaveClass('min-w-[560px]');
    expect(screen.getByTestId('left-pane')).toHaveClass(
      'min-w-[240px]',
      'shrink-0',
    );
    expect(screen.getByTestId('left-pane')).not.toHaveClass('border-r');
    expect(screen.queryByTestId('right-pane')).not.toBeInTheDocument();
    expect(screen.getByTestId('left-resize-handle')).toHaveClass(
      'w-px',
      'bg-border-2',
    );
    expect(screen.queryByTestId('right-resize-handle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('left-divider-line')).not.toBeInTheDocument();
    expect(screen.queryByTestId('right-divider-line')).not.toBeInTheDocument();
    expect(
      screen.getByText('Select a workspace to begin.'),
    ).toBeInTheDocument();
    for (const tool of ['activity', 'git', 'terminal', 'files']) {
      expect(screen.getByTestId(`right-tool-${tool}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('right-tool-jira')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('right-tool-pull-request'),
    ).not.toBeInTheDocument();
    const openIn = screen.getByTestId('open-app-menu');
    const liveSession = screen.getByTestId('right-tool-activity');
    const metrics = screen.getByTestId('open-workspace-metrics');
    const actionGroup = openIn.parentElement?.parentElement;
    expect(actionGroup?.querySelector('button')).toBe(openIn);
    expect(
      openIn.compareDocumentPosition(liveSession) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(liveSession.querySelector('svg')).toHaveClass('lucide-activity');
    expect(metrics.querySelector('svg')).toHaveClass(
      'lucide-chart-no-axes-combined',
    );
    expect(screen.queryByTestId('right-tool-tasks')).not.toBeInTheDocument();
    expect(screen.getByTestId('right-tool-more')).toBeInTheDocument();
    expect(screen.getByTestId('open-workspace-metrics')).toBeDisabled();

    fireEvent.click(screen.getByTestId('right-tool-more'));
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Tasks', 'Agents', 'Skills', 'Knowledge']);
    expect(screen.queryByText('Context panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ipc-health')).not.toBeInTheDocument();
  });

  it('shows stable workspace-action tooltips on keyboard focus and pointer hover', async () => {
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    const focusTooltips = [
      ['right-tool-activity', 'Live Session'],
      ['right-tool-git', 'GitHub'],
      ['right-tool-terminal', 'Terminal'],
      ['right-tool-files', 'Files'],
      ['right-tool-more', 'More'],
    ] as const;

    for (const [testId, label] of focusTooltips) {
      const trigger = screen.getByTestId(testId);
      expect(trigger).not.toHaveAttribute('title');
      act(() => trigger.focus());
      expect(await screen.findByRole('tooltip')).toHaveTextContent(label);
      expect(document.activeElement).toBe(trigger);
      act(() => trigger.blur());
      await waitFor(() =>
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument(),
      );
    }

    const metrics = screen.getByTestId('open-workspace-metrics');
    expect(metrics).toBeDisabled();
    expect(metrics).not.toHaveAttribute('title');
    fireEvent.pointerMove(metrics.parentElement as HTMLElement, {
      pointerType: 'mouse',
    });
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Workspace Metrics',
    );
  });

  it('keeps the tooltip name stable while the active tool action changes from open to close', async () => {
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    const liveSession = screen.getByTestId('right-tool-activity');
    expect(liveSession).toHaveAccessibleName('Open Live session');

    fireEvent.click(liveSession);
    expect(liveSession).toHaveAccessibleName('Close Live session');
    expect(liveSession).toHaveAttribute('aria-pressed', 'true');

    act(() => liveSession.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Live Session',
    );
    expect(document.activeElement).toBe(liveSession);
  });

  it('toggles the left pane and opens or closes a selected right tool', () => {
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    expect(screen.getByTestId('left-pane')).toBeInTheDocument();
    expect(screen.queryByTestId('right-pane')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('toggle-left-pane'));
    expect(screen.queryByTestId('left-pane')).not.toBeInTheDocument();
    expect(screen.queryByTestId('right-pane')).not.toBeInTheDocument();
    expect(screen.getByTestId('center-pane')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('right-tool-terminal'));
    expect(screen.getByTestId('right-pane')).toHaveClass('flex');
    expect(screen.getByTestId('center-pane')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('toggle-left-pane'));
    fireEvent.click(screen.getByTestId('right-tool-terminal'));
    expect(screen.getByTestId('left-pane')).toBeInTheDocument();
    expect(screen.getByTestId('right-pane')).toHaveClass('hidden');
  });

  it('resizes both side panes by drag or accessible keyboard dividers', () => {
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    fireEvent.click(screen.getByTestId('right-tool-git'));

    expect(screen.getByTestId('left-pane')).toHaveStyle({ width: '280px' });
    fireEvent.keyDown(screen.getByTestId('left-resize-handle'), {
      key: 'ArrowRight',
    });
    expect(screen.getByTestId('left-pane')).toHaveStyle({ width: '296px' });
    fireEvent.mouseDown(screen.getByTestId('left-resize-handle'), {
      clientX: 296,
    });
    fireEvent.mouseMove(window, { clientX: 340 });
    fireEvent.mouseUp(window);
    expect(screen.getByTestId('left-pane')).toHaveStyle({ width: '340px' });
    fireEvent.mouseDown(screen.getByTestId('left-resize-handle'), {
      clientX: 340,
    });
    fireEvent.mouseMove(window, { clientX: 700 });
    fireEvent.mouseUp(window);
    expect(screen.getByTestId('left-pane')).toHaveStyle({ width: '700px' });

    expect(screen.getByTestId('right-pane')).toHaveStyle({ width: '360px' });
    fireEvent.keyDown(screen.getByTestId('right-resize-handle'), {
      key: 'ArrowLeft',
    });
    expect(screen.getByTestId('right-pane')).toHaveStyle({ width: '376px' });
  });

  it('stops a side-pane resize when the center reaches its minimum width', () => {
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    vi.spyOn(
      screen.getByTestId('left-pane'),
      'getBoundingClientRect',
    ).mockReturnValue({ width: 280 } as DOMRect);
    vi.spyOn(
      screen.getByTestId('center-pane'),
      'getBoundingClientRect',
    ).mockReturnValue({ width: 600 } as DOMRect);

    fireEvent.mouseDown(screen.getByTestId('left-resize-handle'), {
      clientX: 280,
    });
    fireEvent.mouseMove(window, { clientX: 500 });
    fireEvent.mouseUp(window);

    expect(screen.getByTestId('left-pane')).toHaveStyle({ width: '320px' });
    expect(screen.getByTestId('center-pane')).toHaveClass('min-w-[560px]');
    expect(screen.queryByTestId('right-pane')).not.toBeInTheDocument();
  });

  it('keeps the complete layout but unmounts ordinary review while its tool is hidden', async () => {
    const { invoke, onEvent, subscribeStream, getPathForFile } =
      transport.getRendererTransport();
    const review = {
      invoke,
      onEvent,
      subscribeStream,
      getPathForFile,
      disposableWorkspaceReview: true as const,
    };
    vi.spyOn(transport, 'getRendererTransport').mockReturnValue(review);
    render(
      <Providers loadRuntimeTheme={false}>
        <AppLayout />
      </Providers>,
    );
    fireEvent.click(screen.getByTestId('right-tool-files'));
    expect(screen.getByTestId('right-panel-header')).toHaveTextContent('Files');
    await screen.findByTestId('diff-panel');
    fireEvent.click(screen.getByTestId('right-tool-more'));
    fireEvent.click(screen.getByTestId('right-tool-tasks'));
    expect(screen.queryByTestId('diff-panel')).toBeNull();
    expect(screen.getByTestId('right-tasks-pane')).toBeInTheDocument();
  });
  it('shows one full-height right tool at a time and routes Files to All Files', async () => {
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    fireEvent.click(screen.getByTestId('right-tool-files'));
    expect(screen.getByTestId('right-git-pane')).toHaveClass('h-full');
    expect(screen.queryByTestId('right-tasks-pane')).not.toBeInTheDocument();
    expect(screen.getByTestId('right-panel-header')).toHaveTextContent('Files');
    expect(screen.getByTestId('right-pane')).toHaveClass(
      'max-[1199px]:absolute',
      'max-[1199px]:right-0',
    );

    fireEvent.click(screen.getByTestId('right-tool-more'));
    fireEvent.click(screen.getByTestId('right-tool-tasks'));
    expect(screen.getByTestId('right-git-pane')).toHaveClass('hidden');
    expect(screen.getByTestId('right-tasks-pane')).toHaveClass('h-full');
    expect(screen.getByTestId('right-panel-header')).toHaveTextContent('Tasks');
    expect(
      await screen.findByTestId('tasks-empty-workspace'),
    ).toBeInTheDocument();
  });

  it('opens overflow tools and returns focus to More when the panel closes', async () => {
    render(
      <Providers>
        <AppLayout />
      </Providers>,
    );

    const moreButton = screen.getByTestId('right-tool-more');
    fireEvent.click(moreButton);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      screen.queryByTestId('right-tool-more-menu'),
    ).not.toBeInTheDocument();
    expect(moreButton).toHaveFocus();

    fireEvent.click(moreButton);
    fireEvent.mouseDown(document.body);
    expect(
      screen.queryByTestId('right-tool-more-menu'),
    ).not.toBeInTheDocument();

    fireEvent.click(moreButton);
    fireEvent.click(screen.getByTestId('right-tool-tasks'));

    expect(screen.getByTestId('right-panel-header')).toHaveTextContent('Tasks');
    expect(moreButton).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.queryByTestId('right-tool-more-menu'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('close-right-pane'));
    await waitFor(() => expect(moreButton).toHaveFocus());
  });
});
