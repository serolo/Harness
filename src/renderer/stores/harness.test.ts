// Harness store (Phase 7, Task 4): the single centralized read of per-harness
// capabilities, plus the acceptance proof that capability flags — not a hardcoded harness
// id — drive the composer's Plan-mode gate per SELECTED workspace. Runs under jsdom with a
// stubbed `window.api` (the only main-process access point), mirroring ChatPanel.test.tsx.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import React from 'react';

import type { HarnessId } from '@shared/harness';
import type { HarnessInfo } from '@shared/ipc';
import type { Workspace } from '@shared/models';
import { useHarnessStore } from './harness';
import { useWorkspacesStore } from './workspaces';
import { useComposerStore } from './composer';
import { Composer } from '@renderer/features/chat/Composer';
import {
  DEFAULT_MODEL_PREFERENCES,
  writeModelPreferences,
} from '@renderer/features/settings/modelPreferences';

/** All three Phase-7 harnesses with distinct plan-mode support. */
const HARNESS_LIST: HarnessInfo[] = [
  {
    id: 'claude_code',
    capabilities: {
      supportsResume: true,
      supportsMcp: true,
      supportsPlanMode: true,
      rawTerminalFallback: true,
    },
    detect: { installed: true, authenticated: true },
  },
  {
    id: 'codex',
    capabilities: {
      supportsResume: true,
      supportsMcp: false,
      supportsPlanMode: false,
      rawTerminalFallback: false,
    },
    detect: { installed: true, authenticated: true },
  },
  {
    id: 'cursor',
    capabilities: {
      supportsResume: false,
      supportsMcp: false,
      supportsPlanMode: false,
      rawTerminalFallback: true,
    },
    detect: { installed: true, authenticated: true },
  },
];

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
  getPathForFile: ReturnType<typeof vi.fn>;
}

/** Install a `window.api` whose `harness:list` resolves (or rejects, when `fail`). */
function installApi(
  opts: { fail?: boolean; pickFile?: string | null } = {},
): ApiStub {
  const invoke = vi.fn((channel: string) => {
    if (channel === 'harness:list') {
      return opts.fail
        ? Promise.reject(new Error('detect failed'))
        : Promise.resolve(HARNESS_LIST);
    }
    if (channel === 'slash:list') return Promise.resolve([]);
    if (channel === 'github:listIssues') {
      return Promise.resolve([
        {
          number: 7,
          title: 'Crash on boot',
          url: 'https://github.com/acme/repo/issues/7',
          state: 'open',
        },
      ]);
    }
    if (channel === 'linear:listIssues') return Promise.resolve([]);
    if (channel === 'workspace:pickFile') {
      return Promise.resolve(opts.pickFile ?? '/tmp/ws/src/app.ts');
    }
    return Promise.resolve(undefined);
  });
  const api: ApiStub = {
    invoke,
    on: vi.fn(() => () => {}),
    stream: vi.fn(() => Promise.resolve()),
    getPathForFile: vi.fn((file: File) => `/tmp/ws/${file.name}`),
  };
  (window as unknown as { api: ApiStub }).api = api;
  return api;
}

function makeWorkspace(harness: HarnessId): Workspace {
  return {
    id: 'ws1',
    projectId: 'p1',
    name: 'athens',
    branch: 'agent/athens',
    baseBranch: 'main',
    worktreePath: '/tmp/ws',
    status: 'idle',
    sourceKind: null,
    sourceRef: null,
    harness,
    port: null,
    createdAt: 0,
    archivedAt: null,
    prNumber: null,
  };
}

beforeEach(() => {
  useHarnessStore.setState({ infoById: {}, loaded: false, loading: false });
  useWorkspacesStore.setState({
    projects: [],
    workspaces: [],
    selectedWorkspaceId: null,
    selectedProjectId: null,
  });
  useComposerStore.setState({ pendingPromptByWorkspace: {} });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('useHarnessStore', () => {
  it('capabilitiesFor is undefined before load', () => {
    expect(
      useHarnessStore.getState().capabilitiesFor('claude_code'),
    ).toBeUndefined();
  });

  it('capabilitiesFor returns the right flags per id after load', async () => {
    installApi();
    await useHarnessStore.getState().load();

    const capsFor = useHarnessStore.getState().capabilitiesFor;
    expect(capsFor('claude_code')?.supportsPlanMode).toBe(true);
    expect(capsFor('codex')?.supportsPlanMode).toBe(false);
    expect(capsFor('cursor')?.supportsPlanMode).toBe(false);
    expect(capsFor('cursor')?.rawTerminalFallback).toBe(true);
    expect(useHarnessStore.getState().loaded).toBe(true);
  });

  it('load fetches harness:list at most once (idempotent)', async () => {
    const api = installApi();
    await useHarnessStore.getState().load();
    await useHarnessStore.getState().load();
    const listCalls = api.invoke.mock.calls.filter(
      (c) => c[0] === 'harness:list',
    );
    expect(listCalls).toHaveLength(1);
  });

  it('degrades gracefully on error (stays unloaded + retryable)', async () => {
    installApi({ fail: true });
    await useHarnessStore.getState().load();

    const state = useHarnessStore.getState();
    expect(state.loaded).toBe(false);
    expect(state.loading).toBe(false);
    expect(state.capabilitiesFor('claude_code')).toBeUndefined();
  });
});

describe('Composer plan-mode gate (capability-driven, per selected workspace)', () => {
  /** Render the composer for a workspace on `harness`; returns its plan button. */
  async function renderComposerFor(
    harness: HarnessId,
    api: ApiStub = installApi(),
  ): Promise<HTMLElement> {
    void api;
    const defaultModel: Record<HarnessId, string> = {
      claude_code: 'claude-opus-5-5',
      codex: 'codex-gpt-5-6-sol',
      // Cursor is discovered dynamically rather than represented in the static
      // model catalogue, so an unmatched preference falls back to the workspace.
      cursor: 'cursor-default',
    };
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: defaultModel[harness],
    });
    useWorkspacesStore.setState({
      projects: [
        {
          id: 'p1',
          name: 'repo',
          originUrl: 'git@github.com:acme/repo.git',
          defaultBranch: 'main',
          repoPath: '/tmp/repo',
          createdAt: 0,
        },
      ],
      workspaces: [makeWorkspace(harness)],
      selectedWorkspaceId: 'ws1',
      selectedProjectId: 'p1',
    });
    render(
      React.createElement(
        'div',
        { 'data-testid': 'chat-panel' },
        React.createElement(Composer, {
          isBusy: false,
          onSend: () => {},
          onInterrupt: () => {},
        }),
      ),
    );
    return screen.findByTestId('composer-plan');
  }

  it('enables Plan when the selected harness supports it (claude_code)', async () => {
    const plan = await renderComposerFor('claude_code');
    await waitFor(() => expect(plan).not.toBeDisabled());
    fireEvent.click(plan);
    expect(plan).toHaveAttribute('aria-pressed', 'true');
  });

  it('disables Plan when the selected harness lacks it (codex)', async () => {
    const plan = await renderComposerFor('codex');
    await waitFor(() => expect(plan).toBeDisabled());
  });

  it('disables Plan for cursor (all structured flags false)', async () => {
    const plan = await renderComposerFor('cursor');
    await waitFor(() => expect(plan).toBeDisabled());
  });

  it('lists runnable models from harness:list', async () => {
    await renderComposerFor('claude_code');
    fireEvent.click(await screen.findByTestId('composer-model'));

    expect(
      await screen.findByTestId('composer-model-menu'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('composer-model-claude_code')).toHaveTextContent(
      'Claude Code',
    );
    expect(screen.getByTestId('composer-model-codex')).toHaveTextContent(
      'Codex',
    );
    expect(screen.getByTestId('composer-model-cursor')).toHaveTextContent(
      'Cursor',
    );
    expect(screen.getByTestId('composer-controls')).toHaveClass('min-w-0');
    expect(screen.getByTestId('composer-primary-controls')).toHaveClass(
      'min-w-0',
      'flex-1',
    );
    expect(screen.getByTestId('composer-primary-controls')).toContainElement(
      screen.getByTestId('composer-model'),
    );
    expect(screen.getByTestId('composer-primary-controls')).toContainElement(
      screen.getByTestId('composer-effort'),
    );
    expect(screen.getByTestId('composer-primary-controls')).toContainElement(
      screen.getByTestId('composer-plan'),
    );
    expect(screen.getByTestId('composer-secondary-controls')).toContainElement(
      screen.getByTestId('composer-send'),
    );
    expect(screen.getByTestId('composer-send')).toHaveClass('shrink-0');
  });

  it('closes the model menu when pressing outside it', async () => {
    await renderComposerFor('claude_code');
    fireEvent.click(await screen.findByTestId('composer-model'));

    expect(
      await screen.findByTestId('composer-model-menu'),
    ).toBeInTheDocument();

    fireEvent.pointerDown(document.body);

    await waitFor(() =>
      expect(
        screen.queryByTestId('composer-model-menu'),
      ).not.toBeInTheDocument(),
    );
  });

  it('lets Claude workspaces choose the full effort range', async () => {
    await renderComposerFor('claude_code');
    fireEvent.click(await screen.findByTestId('composer-effort'));

    expect(
      await screen.findByTestId('composer-effort-menu'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('composer-effort-low')).toHaveTextContent('Low');
    expect(screen.getByTestId('composer-effort-max')).toHaveTextContent('Max');

    fireEvent.click(screen.getByTestId('composer-effort-low'));

    expect(screen.getByTestId('composer-effort')).toHaveTextContent('Low');
  });

  it('uses Codex effort levels for Codex workspaces', async () => {
    await renderComposerFor('codex');
    fireEvent.click(await screen.findByTestId('composer-effort'));

    expect(
      await screen.findByTestId('composer-effort-menu'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('composer-effort-medium')).toHaveTextContent(
      'Medium',
    );
    expect(screen.getByTestId('composer-effort-xhigh')).toHaveTextContent(
      'Extra High',
    );
    expect(screen.queryByTestId('composer-effort-max')).not.toBeInTheDocument();
  });

  it('adds file attachments from the plus menu', async () => {
    const api = installApi({ pickFile: '/tmp/ws/src/app.ts' });
    await renderComposerFor('claude_code', api);
    fireEvent.click(await screen.findByTestId('composer-plus'));
    fireEvent.click(await screen.findByTestId('composer-plus-attachment'));

    expect(await screen.findByTestId('attachment-bar')).toHaveTextContent(
      'app.ts',
    );
    expect(screen.getByTestId('attachment-bar')).not.toHaveTextContent(
      '/tmp/ws/src',
    );
    expect(api.invoke).toHaveBeenCalledWith('workspace:pickFile', undefined);
  });

  it('keeps separate cached drafts and attachments for each workspace', async () => {
    const api = installApi({ pickFile: '/tmp/ws/src/app.ts' });
    const first = makeWorkspace('claude_code');
    const second = {
      ...first,
      id: 'ws2',
      name: 'berlin',
      branch: 'agent/berlin',
      worktreePath: '/tmp/ws2',
    };
    useWorkspacesStore.setState({
      workspaces: [first, second],
      selectedWorkspaceId: 'ws1',
    });
    const props = {
      isBusy: false,
      workspaceId: 'ws1',
      onSend: () => {},
      onInterrupt: () => {},
    };
    const view = render(React.createElement(Composer, props));

    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'workspace one draft' },
    });
    fireEvent.click(screen.getByTestId('composer-plus'));
    fireEvent.click(screen.getByTestId('composer-plus-attachment'));
    expect(await screen.findByTestId('attachment-bar')).toHaveTextContent(
      'app.ts',
    );

    view.rerender(
      React.createElement(Composer, { ...props, workspaceId: 'ws2' }),
    );

    await waitFor(() =>
      expect(
        (screen.getByTestId('composer-input') as HTMLTextAreaElement).value,
      ).toBe(''),
    );
    expect(screen.queryByTestId('attachment-bar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('composer-plus-menu')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'workspace two draft' },
    });
    view.rerender(
      React.createElement(Composer, { ...props, workspaceId: 'ws1' }),
    );

    await waitFor(() =>
      expect(
        (screen.getByTestId('composer-input') as HTMLTextAreaElement).value,
      ).toBe('workspace one draft'),
    );
    expect(screen.getByTestId('attachment-bar')).toHaveTextContent('app.ts');

    view.rerender(
      React.createElement(Composer, { ...props, workspaceId: 'ws2' }),
    );
    await waitFor(() =>
      expect(
        (screen.getByTestId('composer-input') as HTMLTextAreaElement).value,
      ).toBe('workspace two draft'),
    );
    expect(screen.queryByTestId('attachment-bar')).not.toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith('workspace:pickFile', undefined);
  });

  it('accepts a cross-feature prompt for the workspace already on screen', async () => {
    await renderComposerFor('claude_code');
    const input = (await screen.findByTestId(
      'composer-input',
    )) as HTMLTextAreaElement;
    expect(input.value).toBe('');

    act(() => {
      useComposerStore
        .getState()
        .setPendingPrompt('ws1', 'Create the release-checklist skill.');
    });

    await waitFor(() =>
      expect(input.value).toBe('Create the release-checklist skill.'),
    );
    expect(
      useComposerStore.getState().pendingPromptByWorkspace.ws1,
    ).toBeUndefined();
  });

  it('adds multiple dropped files and ignores duplicate paths', async () => {
    const api = installApi();
    await renderComposerFor('claude_code', api);
    const chatPanel = await screen.findByTestId('chat-panel');
    const first = new File(['one'], 'one.ts');
    const duplicate = new File(['again'], 'one.ts');
    const second = new File(['two'], 'two.md');
    const dataTransfer = {
      files: [first, duplicate, second],
      types: ['Files'],
      dropEffect: 'none',
    };

    fireEvent.dragOver(chatPanel, { dataTransfer });
    expect(screen.getByTestId('composer-drop-target')).toHaveTextContent(
      'Drop files to attach',
    );
    fireEvent.drop(chatPanel, { dataTransfer });

    const bar = await screen.findByTestId('attachment-bar');
    expect(bar).toHaveTextContent('one.ts');
    expect(bar).toHaveTextContent('two.md');
    expect(bar).not.toHaveTextContent('/tmp/ws');
    expect(
      screen.queryByTestId('composer-drop-target'),
    ).not.toBeInTheDocument();
    expect(api.getPathForFile).toHaveBeenCalledTimes(3);
    expect(screen.getAllByLabelText('Remove attachment')).toHaveLength(2);
  });

  it('links issues from the plus menu into the draft', async () => {
    await renderComposerFor('claude_code');
    fireEvent.click(await screen.findByTestId('composer-plus'));
    fireEvent.click(await screen.findByTestId('composer-plus-issue'));
    fireEvent.click(await screen.findByTestId('composer-issue-github-7'));

    expect(
      (screen.getByTestId('composer-input') as HTMLTextAreaElement).value,
    ).toContain('GitHub issue #7 - Crash on boot');
  });

  it('links workspaces from the plus menu into the draft', async () => {
    await renderComposerFor('claude_code');
    fireEvent.click(await screen.findByTestId('composer-plus'));
    fireEvent.click(await screen.findByTestId('composer-plus-workspaces'));
    fireEvent.click(await screen.findByTestId('composer-workspace-ws1'));

    expect(
      (screen.getByTestId('composer-input') as HTMLTextAreaElement).value,
    ).toContain('Context: workspace athens');
  });
});
