// ChatPanel: reconstruction from chat:history, live streaming over turn:start, and
// interrupt (Phase 2, Task 9). Runs under jsdom with a stubbed `window.api` — the ONLY
// main-process access point — so the real @renderer/ipc funnel + real components run.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from '@testing-library/react';

import { ChatPanel } from './ChatPanel';
import { useChatStore } from '@renderer/stores/chat';
import { useComposerStore } from '@renderer/stores/composer';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { useWorkspaceArchiveStore } from '@renderer/stores/workspaceArchive';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useHarnessStore } from '@renderer/stores/harness';
import {
  DEFAULT_MODEL_PREFERENCES,
  writeModelPreferences,
} from '../settings/modelPreferences';
import type {
  ChatHistory,
  HarnessInfo,
  TurnStreamChunk,
  WorkspaceDirectoryEntry,
} from '@shared/ipc';
import type { SlashCommand } from '@shared/slash';
import type { Usage } from '@shared/harness';
import type { FileDiff } from '@shared/review';
import type { ScheduledTask } from '@shared/tasks';
import type { ChatContextRecord, Workspace } from '@shared/models';
import type { PrSummary } from '@shared/github';
import { calculateTurnBilling, formatUsdMicros } from '@shared/billing';

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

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
];

const DEFAULT_NAVIGATOR_PLATFORM = navigator.platform;

const CURSOR_HARNESS: HarnessInfo = {
  id: 'cursor',
  capabilities: {
    supportsResume: false,
    supportsMcp: false,
    supportsPlanMode: false,
    rawTerminalFallback: true,
  },
  detect: { installed: true, authenticated: true },
};

function installApi(opts: {
  /**
   * Fixed history, or a per-call function keyed by the request (lets a test build a
   * tiny fake backend where `chat:history` reflects turns a custom `stream` stub has
   * persisted — see the manual-tab-persistence regression tests below).
   */
  history?: ChatHistory | ((req: { workspaceId: string }) => ChatHistory);
  harnesses?: HarnessInfo[];
  stream?: ApiStub['stream'];
  slashCommands?: SlashCommand[] | (() => SlashCommand[]);
  slashError?: Error;
  files?: Record<string, string>;
  plans?: Record<string, string>;
  fileDiffs?: Record<string, FileDiff>;
  tasks?: ScheduledTask[];
  revealError?: Error;
  imagePreviews?: Record<string, string>;
  pickedFile?: string;
  directories?: Record<string, WorkspaceDirectoryEntry[]>;
  upstream?: string | null;
  /** Simulate main's durable one-shot claim when a forked turn starts. */
  persistForkConsumption?: boolean;
}): ApiStub {
  // Fake `chat_contexts` persistence, keyed by workspace — mirrors main's
  // `ChatContextsRepo`: `list` bootstraps a single 'Untitled' tab the first time a
  // workspace is asked for, and stays populated across calls within the same test
  // (real persistence), so a simulated remount (rerender with a different then the
  // same workspaceId) sees whatever `create`/`rename`/`close` already did.
  const contextsByWorkspace = new Map<string, ChatContextRecord[]>();
  let nextContextSeq = 1;

  function contextsFor(workspaceId: string): ChatContextRecord[] {
    let list = contextsByWorkspace.get(workspaceId);
    if (!list) {
      list = [];
      contextsByWorkspace.set(workspaceId, list);
    }
    return list;
  }

  const invoke = vi.fn((channel: string, req?: unknown) => {
    if (channel === 'chat:history') {
      const historyReq = req as { workspaceId: string };
      const history =
        typeof opts.history === 'function'
          ? opts.history(historyReq)
          : (opts.history ?? { turns: [] });
      return Promise.resolve(history);
    }
    if (channel === 'chat:contexts:list') {
      const { workspaceId } = req as { workspaceId: string };
      const list = contextsFor(workspaceId);
      if (list.length === 0) {
        list.push({
          id: `ctx-${workspaceId}-${nextContextSeq++}`,
          workspaceId,
          label: 'Untitled',
          initialSessionId: null,
          position: 0,
          createdAt: 0,
        });
      }
      return Promise.resolve(list.map((context) => ({ ...context })));
    }
    if (channel === 'chat:contexts:create') {
      const { workspaceId, label, initialSessionId } = req as {
        workspaceId: string;
        label?: string;
        initialSessionId?: string | null;
      };
      const list = contextsFor(workspaceId);
      const created: ChatContextRecord = {
        id: `ctx-${workspaceId}-${nextContextSeq++}`,
        workspaceId,
        label: label?.trim() ? label.trim() : 'Untitled',
        initialSessionId: initialSessionId ?? null,
        position: list.length,
        createdAt: 0,
      };
      list.push(created);
      return Promise.resolve({ ...created });
    }
    if (channel === 'chat:contexts:fork') {
      const { workspaceId, turnId } = req as {
        workspaceId: string;
        turnId: string;
      };
      const history =
        typeof opts.history === 'function'
          ? opts.history({ workspaceId })
          : (opts.history ?? { turns: [] });
      const source = history.turns.find((turn) => turn.id === turnId);
      if (!source?.sessionId || !source.harness) {
        return Promise.reject(new Error('turn cannot be forked'));
      }
      const list = contextsFor(workspaceId);
      const created = {
        id: `ctx-${workspaceId}-${nextContextSeq++}`,
        workspaceId,
        label: 'Forked chat',
        initialSessionId: source.sessionId,
        forkSession: true,
        initialHarness: source.harness,
        initialModel: source.model ?? null,
        position: list.length,
        createdAt: 0,
      } as unknown as ChatContextRecord;
      list.push(created);
      return Promise.resolve({ ...created });
    }
    if (channel === 'chat:contexts:rename') {
      const { contextId, label } = req as {
        contextId: string;
        label: string;
      };
      for (const list of contextsByWorkspace.values()) {
        const match = list.find((context) => context.id === contextId);
        if (match) {
          match.label = label;
          return Promise.resolve(undefined);
        }
      }
      return Promise.reject(new Error('chat context not found'));
    }
    if (channel === 'chat:contexts:close') {
      const { contextId } = req as { contextId: string };
      for (const list of contextsByWorkspace.values()) {
        const index = list.findIndex((context) => context.id === contextId);
        if (index >= 0) {
          list.splice(index, 1);
          break;
        }
      }
      return Promise.resolve(undefined);
    }
    if (channel === 'harness:list')
      return Promise.resolve(opts.harnesses ?? HARNESS_LIST);
    if (
      channel === 'turn:finishContext' ||
      channel === 'turn:interrupt' ||
      channel === 'turn:interruptContext'
    ) {
      return Promise.resolve(undefined);
    }
    if (channel === 'git:getUpstream') {
      return Promise.resolve({ upstream: opts.upstream ?? null });
    }
    if (channel === 'chat:clear') return Promise.resolve(undefined);
    if (channel === 'task:list') return Promise.resolve(opts.tasks ?? []);
    if (channel === 'workspace:readFile') {
      const path = (req as { path?: string } | undefined)?.path ?? '';
      return Promise.resolve({
        path,
        content: opts.files?.[path] ?? '',
      });
    }
    if (channel === 'plan:read') {
      const path = (req as { path?: string } | undefined)?.path ?? '';
      return Promise.resolve({
        path,
        content: opts.plans?.[path] ?? '',
      });
    }
    if (channel === 'diff:file' || channel === 'diff:fileQuery') {
      const path = (req as { path?: string } | undefined)?.path ?? '';
      return Promise.resolve(
        opts.fileDiffs?.[path] ?? {
          path,
          oldContent: opts.files?.[path] ?? '',
          newContent: opts.files?.[path] ?? '',
          hunks: [],
        },
      );
    }
    if (channel === 'workspace:pickFile') {
      return Promise.resolve(opts.pickedFile ?? '/tmp/ws/src/app.ts');
    }
    if (channel === 'workspace:listDirectory') {
      const path = (req as { path?: string } | undefined)?.path ?? '';
      return Promise.resolve(opts.directories?.[path] ?? []);
    }
    if (channel === 'file:revealInFinder') {
      return opts.revealError
        ? Promise.reject(opts.revealError)
        : Promise.resolve(undefined);
    }
    if (channel === 'file:copyPath') return Promise.resolve(undefined);
    if (channel === 'attachment:imagePreview') {
      const { turnId, attachmentIndex } = req as {
        turnId: string;
        attachmentIndex: number;
      };
      const dataUrl = opts.imagePreviews?.[`${turnId}:${attachmentIndex}`];
      return dataUrl
        ? Promise.resolve({ dataUrl })
        : Promise.reject(new Error('preview unavailable'));
    }
    if (channel === 'slash:list') {
      if (opts.slashError) return Promise.reject(opts.slashError);
      return Promise.resolve(
        (typeof opts.slashCommands === 'function'
          ? opts.slashCommands()
          : opts.slashCommands) ?? [
          {
            name: 'review',
            template: 'Review the current changes.',
            description: 'Review current changes',
          },
          {
            name: 'fix-checks',
            template: 'Fix checks\n\n$ARGS',
            description: 'Investigate failing checks',
          },
        ],
      );
    }
    return Promise.resolve(undefined);
  });
  const downstreamStream = opts.stream ?? vi.fn(() => Promise.resolve());
  const stream = vi.fn(
    (
      channel: string,
      arg: unknown,
      onChunk: (chunk: TurnStreamChunk) => void,
      options?: unknown,
    ) => {
      if (opts.persistForkConsumption && channel === 'turn:start') {
        const { workspaceId, contextId, forkSession } = arg as {
          workspaceId?: string;
          contextId?: string;
          forkSession?: boolean;
        };
        if (workspaceId && contextId && forkSession === true) {
          const context = contextsFor(workspaceId).find(
            (candidate) => candidate.id === contextId,
          );
          if (context) {
            context.forkSession = false;
            context.initialSessionId = null;
          }
        }
      }
      return downstreamStream(channel, arg, onChunk, options);
    },
  );
  const api: ApiStub = {
    invoke,
    on: vi.fn(() => () => {}),
    stream,
  };
  (window as unknown as { api: ApiStub }).api = api;
  return api;
}

beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  window.localStorage.clear();
  useChatStore.setState({
    byWorkspace: {},
    busyByWorkspace: {},
    taskTurnsByWorkspace: {},
  });
  useWorkspaceCreationStore.setState({ current: null });
  useWorkspaceArchiveStore.setState({ current: null });
  useHarnessStore.setState({ infoById: {}, loaded: false, loading: false });
  useComposerStore.setState({
    pendingPromptByWorkspace: {},
    pendingPromptByContext: {},
    pendingModelTrialByWorkspace: {},
    activeContextByWorkspace: {},
  });
  useWorkspacesStore.setState({
    projects: [],
    workspaces: [],
    selectedWorkspaceId: null,
    selectedProjectId: null,
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'platform', {
    configurable: true,
    value: DEFAULT_NAVIGATOR_PLATFORM,
  });
  delete (window as unknown as { api?: unknown }).api;
});

vi.mock('../onboarding/OnboardingLoginTerminal', () => ({
  OnboardingLoginTerminal: ({
    provider,
    method,
    force,
    onFinished,
    onClose,
  }: {
    provider: string;
    method: string;
    force: boolean;
    onFinished: (ok: boolean) => void;
    onClose: () => void;
  }) => (
    <div>
      <button onClick={() => onFinished(true)}>
        {provider}-{method}-{String(force)}
      </button>
      <button onClick={() => onFinished(false)}>Fail login</button>
      <button onClick={onClose}>Cancel login</button>
    </div>
  ),
}));

describe('ChatPanel interrupted work', () => {
  const interrupted: ChatHistory['turns'][number] = {
    id: 'interrupted-turn',
    workspaceId: 'ws1',
    idx: 0,
    status: 'interrupted',
    sessionId: 'original-session',
    mode: 'plan',
    harness: 'claude_code',
    model: 'sonnet',
    startedAt: 1,
    endedAt: 2,
    inputTokens: null,
    outputTokens: null,
    contextId: 'ctx-ws1-1',
    events: [
      {
        id: 'original-request',
        turnId: 'interrupted-turn',
        kind: 'user_message',
        ts: 1,
        event: { kind: 'user_message', text: 'Inspect the workspace' },
      },
      {
        id: 'saved-progress',
        turnId: 'interrupted-turn',
        kind: 'text',
        ts: 2,
        event: { kind: 'text', delta: 'I checked the files' },
      },
    ],
  };

  const expired: typeof interrupted = {
    ...interrupted,
    status: 'error',
    events: [
      interrupted.events[0]!,
      {
        ...interrupted.events[1]!,
        kind: 'error',
        event: {
          kind: 'error',
          message:
            'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again.',
        },
      },
    ],
  };
  it.each([
    ['codex', 'gpt-5.6-terra', 'claude-fable-5-2'],
    ['claude_code', 'claude-fable-5-2', 'codex-gpt-5-6-terra'],
  ] as const)(
    'resumes an unseeded CLI chat with its %s session owner despite a different default',
    async (harness, model, defaultModel) => {
      writeModelPreferences({ ...DEFAULT_MODEL_PREFERENCES, defaultModel });
      const api = installApi({
        harnesses: [...HARNESS_LIST, { ...HARNESS_LIST[0]!, id: 'codex' }],
        history: {
          turns: [{ ...interrupted, status: 'completed', harness, model }],
        },
      });
      render(<ChatPanel workspaceId="ws1" />);
      await screen.findByText('I checked the files');
      fireEvent.change(screen.getByTestId('composer-input'), {
        target: { value: 'Continue review' },
      });
      fireEvent.click(screen.getByTestId('composer-send'));
      await waitFor(() => expect(api.stream).toHaveBeenCalledTimes(1));
      expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
        harness,
        sessionId: interrupted.sessionId,
        contextId: interrupted.contextId,
      });
    },
  );
  it('drops the previous session when explicitly switching to a different provider', async () => {
    const api = installApi({
      harnesses: [...HARNESS_LIST, { ...HARNESS_LIST[0]!, id: 'codex' }],
      history: {
        turns: [
          { ...interrupted, status: 'completed', model: 'claude-fable-5-2' },
        ],
      },
    });
    render(<ChatPanel workspaceId="ws1" />);
    await screen.findByText('I checked the files');
    fireEvent.click(screen.getByTestId('composer-model'));
    fireEvent.click(
      await screen.findByTestId('composer-model-option-codex-gpt-5-6-sol'),
    );
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Use Codex' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(api.stream).toHaveBeenCalledTimes(1));
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      harness: 'codex',
      prompt: expect.stringContaining('I checked the files'),
      displayPrompt: 'Use Codex',
      sessionId: null,
      contextId: interrupted.contextId,
    });
  });
  it('reauthenticates Claude inline and retries only on request in the original tab', async () => {
    const api = installApi({ history: { turns: [expired] } });
    render(<ChatPanel workspaceId="ws1" />);
    const login = () =>
      screen.findByRole('button', { name: 'Sign in to Claude Code' });
    fireEvent.click(await login());
    fireEvent.click(screen.getByText('Cancel login'));
    fireEvent.click(await login());
    fireEvent.click(screen.getByText('Fail login'));
    expect(screen.queryByText('Retry message')).toBeNull();
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'My draft' },
    });
    fireEvent.click(await login());
    fireEvent.click(screen.getByText('claude-cli-true'));
    expect(api.stream).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Retry message'));
    await waitFor(() => expect(api.stream).toHaveBeenCalledTimes(1));
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      contextId: expired.contextId,
      sessionId: expired.sessionId,
      mode: 'plan',
      harness: 'claude_code',
      model: 'sonnet',
      prompt: 'Inspect the workspace',
    });
    expect(screen.getByTestId('composer-input')).toHaveValue('My draft');
  });
  it('does not offer Claude sign-in for another provider', async () => {
    installApi({ history: { turns: [{ ...expired, harness: 'codex' }] } });
    render(<ChatPanel workspaceId="ws1" />);
    await screen.findByTestId('error-card');
    expect(screen.queryByText('Sign in to Claude Code')).toBeNull();
  });

  it('waits for Resume and continues in the original chat without clearing the draft', async () => {
    const api = installApi({ history: { turns: [interrupted] } });
    render(<ChatPanel workspaceId="ws1" />);
    expect(await screen.findByText('I checked the files')).toBeInTheDocument();
    expect(api.stream).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'A separate thought' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(api.stream).toHaveBeenCalledTimes(1));
    expect(api.stream.mock.calls[0]?.[0]).toBe('turn:start');
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      workspaceId: 'ws1',
      contextId: interrupted.contextId,
      sessionId: interrupted.sessionId,
      harness: interrupted.harness,
      mode: interrupted.mode,
      model: interrupted.model,
      attachments: [],
      prompt: expect.stringMatching(/continue|resume/i),
    });
    expect(screen.getByTestId('composer-input')).toHaveValue(
      'A separate thought',
    );
    expect(
      screen.queryByRole('button', { name: 'Resume' }),
    ).not.toBeInTheDocument();
  });

  it('marks the interrupted tab and recovers only its text when no session was saved', async () => {
    const api = installApi({
      history: {
        turns: [
          {
            ...interrupted,
            id: 'other',
            status: 'completed',
            events: [
              {
                id: 'another-request',
                turnId: 'other',
                kind: 'user_message',
                ts: 1,
                event: { kind: 'user_message', text: 'Unrelated task' },
              },
            ],
          },
          {
            ...interrupted,
            idx: 1,
            contextId: 'ctx-ws1-2',
            sessionId: null,
            events: [
              ...interrupted.events,
              {
                id: 'private-attachment',
                turnId: interrupted.id,
                kind: 'user_attachments',
                ts: 2,
                event: {
                  kind: 'user_attachments',
                  attachments: [{ type: 'image', path: '/private/screen.png' }],
                },
              },
            ],
          },
        ],
      },
    });
    await api.invoke('chat:contexts:list', { workspaceId: 'ws1' });
    await api.invoke('chat:contexts:create', {
      workspaceId: 'ws1',
      label: 'Research',
    });
    render(<ChatPanel workspaceId="ws1" />);
    const tab = await screen.findByRole('tab', {
      name: /Research.*interrupted/i,
    });
    expect(
      screen.queryByRole('button', { name: 'Resume' }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(tab).getByRole('button', { name: 'Research' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(api.stream).toHaveBeenCalledTimes(1));
    const args = api.stream.mock.calls[0]?.[1] as { prompt: string };
    expect(args).toMatchObject({
      contextId: 'ctx-ws1-2',
      sessionId: null,
      displayPrompt: expect.stringMatching(/continue|resume/i),
      attachments: [],
    });
    expect(args.prompt).toContain('Inspect the workspace');
    expect(args.prompt).toContain('I checked the files');
    expect(args.prompt).not.toContain('Unrelated task');
    expect(args.prompt).not.toContain('screen.png');
  });

  it.each(['completed', 'streaming'] as const)(
    'hides Resume after a newer %s turn',
    async (status) => {
      const api = installApi({
        history: {
          turns: [
            interrupted,
            { ...interrupted, id: 'newer', idx: 1, status, events: [] },
          ],
        },
      });
      render(<ChatPanel workspaceId="ws1" />);
      expect(
        await screen.findByText('I checked the files'),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Resume' }),
      ).not.toBeInTheDocument();
      expect(api.stream).not.toHaveBeenCalled();
    },
  );

  it('does not offer to continue a turn with no saved request', async () => {
    installApi({
      history: {
        turns: [{ ...interrupted, events: interrupted.events.slice(1) }],
      },
    });
    render(<ChatPanel workspaceId="ws1" />);
    expect(await screen.findByText('I checked the files')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Resume' }),
    ).not.toBeInTheDocument();
  });

  it('leaves interrupted scheduled tasks to the scheduler', async () => {
    installApi({
      tasks: [
        {
          id: 'task-1',
          workspaceId: 'ws1',
          prompt: 'Inspect the workspace',
          model: null,
          mode: null,
          scheduledAt: null,
          state: 'done',
          origin: 'user',
          turnId: interrupted.id,
          errorMessage: null,
          createdAt: 1,
          updatedAt: 2,
          harnessOverride: null,
          attachments: [],
        },
      ],
      history: { turns: [{ ...interrupted, contextId: null }] },
    });
    render(<ChatPanel workspaceId="ws1" />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Task: Inspect the workspace',
      }),
    );
    expect(await screen.findByText('I checked the files')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Resume' }),
    ).not.toBeInTheDocument();
  });
});

describe('ChatPanel reconstruction', () => {
  it('shows live pull request context and opens the internal PR workspace', async () => {
    const api = installApi({});
    const onOpenWorkspacePr = vi.fn();
    const pullRequest: PrSummary = {
      number: 42,
      url: 'https://github.com/acme/repo/pull/42',
      title: 'Improve workspace context',
      draft: false,
      mergeableState: 'clean',
      state: 'open',
      author: 'octocat',
      updatedAt: '2026-10-28T20:00:00Z',
    };

    render(
      <ChatPanel
        workspaceId="ws1"
        workspacePr={pullRequest}
        onOpenWorkspacePr={onOpenWorkspacePr}
      />,
    );

    const banner = await screen.findByTestId('chat-pr-banner');
    expect(banner).toHaveTextContent('#42');
    expect(banner).toHaveTextContent('Improve workspace context');
    expect(banner).toHaveTextContent('@octocat');
    expect(banner).toHaveTextContent('Open');
    expect(banner).toHaveTextContent('Mergeable');
    expect(within(banner).queryByText('Open PR')).not.toBeInTheDocument();
    expect(banner).toHaveClass('border-border-1', 'bg-surface-panel');
    expect(screen.getByText('Open')).toHaveClass('text-pr-open');

    fireEvent.click(banner);
    expect(onOpenWorkspacePr).toHaveBeenCalledOnce();
    expect(api.invoke).not.toHaveBeenCalledWith(
      'github:openPrUrl',
      expect.anything(),
    );
  });

  it('uses the linked Jira workflow color in the chat header', async () => {
    const api = installApi({});
    const onOpenWorkspaceJira = vi.fn();
    const jiraWorkspace = {
      id: 'ws1',
      projectId: 'project-1',
      name: 'QA workspace',
      branch: 'agent/qa-workspace',
      baseBranch: 'main',
      worktreePath: '/tmp/qa-workspace',
      status: 'idle',
      sourceKind: 'none',
      sourceRef: null,
      harness: 'claude_code',
      port: null,
      createdAt: 1,
      archivedAt: null,
      prNumber: null,
      location: 'worktree',
      jiraIssue: {
        site: 'https://example.atlassian.net',
        key: 'W2BT-18107',
        title: 'Verify shared trip behavior',
        status: 'Ready For QA',
        url: 'https://example.atlassian.net/browse/W2BT-18107',
        attachedAt: 1,
        refreshedAt: 1,
      },
    } satisfies Workspace;
    useWorkspacesStore.setState({ workspaces: [jiraWorkspace] });

    render(
      <ChatPanel workspaceId="ws1" onOpenWorkspaceJira={onOpenWorkspaceJira} />,
    );

    const banner = await screen.findByTestId('chat-jira-banner');
    expect(banner).toHaveClass('border-border-1', 'bg-surface-panel');
    expect(within(banner).getByText('Ready For QA')).toHaveClass(
      'text-jira-orange',
    );

    fireEvent.click(banner);
    expect(onOpenWorkspaceJira).toHaveBeenCalledOnce();
    expect(api.invoke).not.toHaveBeenCalledWith(
      'jira:openIssue',
      expect.anything(),
    );
  });

  it('places PR and Jira context above the segmented workspace chat tabs', async () => {
    installApi({});
    const workspace = {
      id: 'ws1',
      projectId: 'project-1',
      name: 'QA workspace',
      branch: 'agent/qa-workspace',
      baseBranch: 'main',
      worktreePath: '/tmp/qa-workspace',
      status: 'idle',
      sourceKind: 'none',
      sourceRef: null,
      harness: 'claude_code',
      port: null,
      createdAt: 1,
      archivedAt: null,
      prNumber: 42,
      location: 'worktree',
      jiraIssue: {
        site: 'https://example.atlassian.net',
        key: 'W2BT-18107',
        title: 'Verify shared trip behavior',
        status: 'Ready For QA',
        url: 'https://example.atlassian.net/browse/W2BT-18107',
        attachedAt: 1,
        refreshedAt: 1,
      },
    } satisfies Workspace;
    useWorkspacesStore.setState({ workspaces: [workspace] });

    render(
      <ChatPanel
        workspaceId="ws1"
        workspacePr={{
          number: 42,
          url: 'https://github.com/acme/repo/pull/42',
          title: 'Improve workspace context',
          draft: false,
          mergeableState: 'clean',
          state: 'open',
        }}
      />,
    );

    const pr = await screen.findByTestId('chat-pr-banner');
    const jira = screen.getByTestId('chat-jira-banner');
    const tabs = await screen.findByTestId('center-tabs');
    const initialTab = await screen.findByTestId('chat-tab');

    expect(
      pr.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      jira.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(tabs).toHaveClass('h-10', 'bg-surface-panel');
    expect(within(tabs).getByRole('tablist')).toHaveClass(
      'rounded-full',
      'bg-bg-3',
    );
    expect(initialTab).toHaveClass(
      'min-w-40',
      'flex-1',
      'rounded-full',
      'bg-surface-card',
    );

    fireEvent.click(screen.getByTestId('chat-new'));

    const nextTab = await screen.findByTestId('chat-context-tab');
    expect(nextTab).toHaveClass('flex-1', 'rounded-full', 'bg-surface-card');
    expect(initialTab).not.toHaveClass('bg-surface-card');
    expect(within(initialTab).getByTestId('chat-tab-status')).toHaveClass(
      'rounded-full',
      'bg-fg-3',
    );
  });

  it.each([
    ['merged', false, 'Merged', 'text-pr-merged'],
    ['closed', false, 'Closed', 'text-pr-closed'],
    ['open', true, 'Draft', 'text-pr-draft'],
    ['queued', false, 'Queued', 'text-pr-queued'],
  ])(
    'uses the %s PR lifecycle color inside the neutral chat header',
    async (state, draft, statusLabel, statusClass) => {
      installApi({});
      render(
        <ChatPanel
          workspaceId="ws1"
          workspacePr={{
            number: 44,
            url: 'https://github.com/acme/repo/pull/44',
            title: 'Lifecycle colors',
            draft,
            mergeableState: 'clean',
            state,
          }}
        />,
      );

      expect(await screen.findByTestId('chat-pr-banner')).toHaveClass(
        'border-border-1',
        'bg-surface-panel',
      );
      expect(screen.getByText(statusLabel)).toHaveClass(statusClass);
    },
  );

  it('surfaces draft and merge-queue status in the PR context banner', async () => {
    installApi({});
    const { rerender } = render(
      <ChatPanel
        workspaceId="ws1"
        workspacePr={{
          number: 43,
          url: 'https://github.com/acme/repo/pull/43',
          title: 'Draft changes',
          draft: true,
          mergeableState: 'blocked',
          state: 'open',
        }}
      />,
    );
    expect(await screen.findByTestId('chat-pr-banner')).toHaveTextContent(
      'Draft',
    );

    rerender(
      <ChatPanel
        workspaceId="ws1"
        workspacePr={{
          number: 43,
          url: 'https://github.com/acme/repo/pull/43',
          title: 'Queued changes',
          draft: false,
          mergeableState: 'clean',
          state: 'open',
          mergeQueueState: 'AWAITING_CHECKS',
        }}
      />,
    );
    expect(screen.getByTestId('chat-pr-banner')).toHaveTextContent(
      'Queue: Awaiting Checks',
    );
  });

  it('shows a GitHub PR refresh error in chat and offers an explicit retry', async () => {
    installApi({});
    const retry = vi.fn();

    render(
      <ChatPanel
        workspaceId="ws1"
        workspacePrError={new Error('Connect Timeout Error')}
        onRetryWorkspacePr={retry}
      />,
    );

    const alert = await screen.findByTestId('github-pr-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent(
      'Could not refresh the GitHub pull request: Connect Timeout Error',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('opens and selects a dedicated tab when a scheduled task starts', async () => {
    const api = installApi({});
    render(<ChatPanel workspaceId="ws1" />);

    await waitFor(() =>
      expect(
        api.on.mock.calls.some(([event]) => event === 'task:turnStarted'),
      ).toBe(true),
    );
    const listener = api.on.mock.calls.find(
      ([event]) => event === 'task:turnStarted',
    )?.[1] as
      | ((payload: {
          workspaceId: string;
          taskId: string;
          turnId: string;
          sessionId: string;
          prompt: string;
        }) => void)
      | undefined;

    act(() => {
      listener?.({
        workspaceId: 'ws1',
        taskId: 'task-1',
        turnId: 'turn-task-1',
        sessionId: 'session-task-1',
        prompt: 'Audit the release workflow',
      });
    });

    const taskTab = screen.getByRole('tab', {
      name: /Task: Audit the release workflow/i,
    });
    expect(taskTab).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps a scheduled turn out of the current chat context', async () => {
    const api = installApi({
      history: {
        turns: [
          {
            id: 'turn-chat-1',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'session-chat-1',
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            cachedInputTokens: null,
            harness: 'claude_code',
            model: null,
            costMicros: null,
            contextId: 'ctx-ws1-1',
            pricingKey: null,
            events: [
              {
                id: 'event-chat-1',
                turnId: 'turn-chat-1',
                kind: 'text',
                ts: 2,
                event: { kind: 'text', delta: 'Current chat response' },
              },
            ],
          },
        ],
      },
    });
    render(<ChatPanel workspaceId="ws1" />);

    expect(
      await screen.findByText('Current chat response'),
    ).toBeInTheDocument();
    const listener = api.on.mock.calls.find(
      ([event]) => event === 'task:turnStarted',
    )?.[1] as
      | ((payload: {
          workspaceId: string;
          taskId: string;
          turnId: string;
          sessionId: string;
          prompt: string;
        }) => void)
      | undefined;

    act(() => {
      useChatStore
        .getState()
        .startTaskTurn(
          'ws1',
          'task-1',
          'turn-task-1',
          'session-task-1',
          'Scheduled prompt',
        );
      useChatStore
        .getState()
        .appendEvent(
          'ws1',
          { kind: 'text', delta: 'Scheduled response' },
          'turn-task-1',
        );
      listener?.({
        workspaceId: 'ws1',
        taskId: 'task-1',
        turnId: 'turn-task-1',
        sessionId: 'session-task-1',
        prompt: 'Scheduled prompt',
      });
    });

    expect(await screen.findByText('Scheduled response')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Untitled — double-click to rename'));
    expect(screen.getByText('Current chat response')).toBeInTheDocument();
    expect(screen.queryByText('Scheduled response')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByTitle('Task: Scheduled prompt — double-click to rename'),
    );
    expect(screen.getByText('Scheduled response')).toBeInTheDocument();
    expect(screen.queryByText('Current chat response')).not.toBeInTheDocument();
  });

  it('restores a completed task in its own tab from persisted history', async () => {
    installApi({
      tasks: [
        {
          id: 'task-1',
          workspaceId: 'ws1',
          prompt: 'Audit the release workflow',
          model: null,
          mode: null,
          scheduledAt: null,
          state: 'done',
          origin: 'user',
          turnId: 'turn-task-1',
          errorMessage: null,
          createdAt: 1,
          updatedAt: 2,
          harnessOverride: null,
          attachments: [],
        },
      ],
      history: {
        turns: [
          {
            id: 'turn-task-1',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'session-task-1',
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            cachedInputTokens: null,
            harness: 'claude_code',
            model: null,
            costMicros: null,
            pricingKey: null,
            events: [
              {
                id: 'event-1',
                turnId: 'turn-task-1',
                kind: 'user_message',
                ts: 1,
                event: {
                  kind: 'user_message',
                  text: 'Audit the release workflow',
                },
              },
              {
                id: 'event-2',
                turnId: 'turn-task-1',
                kind: 'text',
                ts: 2,
                event: { kind: 'text', delta: 'Audit complete.' },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    const taskTab = await screen.findByRole('tab', {
      name: /Task: Audit the release workflow/i,
    });
    fireEvent.click(
      screen.getByTitle(
        'Task: Audit the release workflow — double-click to rename',
      ),
    );
    expect(taskTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Audit complete.')).toBeInTheDocument();
  });

  it('shows workspace context at the start of a new chat', async () => {
    const api = installApi({ upstream: 'origin/qa/147' });
    useWorkspacesStore.setState({
      projects: [
        {
          id: 'project-1',
          name: 'w2-platform',
          originUrl: 'git@github.com:acme/w2-platform.git',
          defaultBranch: 'main',
          repoPath: '/src/w2-platform',
          createdAt: 1,
        },
      ],
      workspaces: [
        {
          id: 'ws1',
          projectId: 'project-1',
          name: 'FeatureFlag Context',
          branch: 'feature/featureflag-context',
          baseBranch: 'main',
          worktreePath: '/src/worktrees/featureflag-context',
          status: 'idle',
          sourceKind: 'pr',
          sourceRef: '42',
          harness: 'claude_code',
          port: 3001,
          createdAt: 1,
          archivedAt: null,
          prNumber: 42,
          location: 'worktree',
          jiraIssue: {
            site: 'https://example.atlassian.net',
            key: 'W2BT-24758',
            title: 'Sync supplier calls outside DB transaction',
            status: 'Ready For QA',
            url: 'https://example.atlassian.net/browse/W2BT-24758',
            attachedAt: 1,
            refreshedAt: 1,
          },
        },
      ],
      selectedWorkspaceId: 'ws1',
      selectedProjectId: 'project-1',
    });

    render(
      <ChatPanel
        workspaceId="ws1"
        workspacePr={{
          number: 42,
          url: 'https://github.com/acme/w2-platform/pull/42',
          title: 'Move supplier calls outside transaction',
          draft: false,
          mergeableState: 'clean',
          state: 'open',
          author: 'octocat',
        }}
      />,
    );

    const chatScroll = screen.getByTestId('chat-scroll');
    expect(chatScroll).toHaveClass('flex-1', 'overflow-y-auto');
    expect(screen.getByTestId('transcript')).toHaveClass('pb-8');
    expect(screen.getByTestId('transcript')).not.toHaveClass('overflow-y-auto');
    expect(screen.getByTestId('composer')).toHaveClass(
      'sticky',
      'bottom-0',
      'pt-4',
      'px-6',
    );
    expect(chatScroll).toContainElement(screen.getByTestId('composer'));
    const context = await screen.findByTestId('new-chat-workspace-context');
    expect(context).toHaveTextContent('FeatureFlag Context');
    expect(context).toHaveTextContent('feature/featureflag-context');
    expect(context).toHaveTextContent('Base branchorigin/qa/147');
    expect(api.invoke).toHaveBeenCalledWith('git:getUpstream', {
      workspaceId: 'ws1',
    });
    expect(context).toHaveTextContent('w2-platform');
    expect(context).toHaveTextContent('Worktreefeatureflag-context');
    expect(context).not.toHaveTextContent('/src/worktrees/featureflag-context');
    const pr = within(context).getByTestId('new-chat-pr-context');
    expect(pr).toHaveTextContent(
      'Pull request#42OpenMove supplier calls outside transaction · @octocatMergeable',
    );
    expect(within(pr).getByText('Open')).toHaveClass('text-pr-open');
    const jira = within(context).getByTestId('new-chat-jira-context');
    expect(jira).toHaveTextContent(
      'Jira issueW2BT-24758Ready For QASync supplier calls outside DB transaction',
    );
    expect(within(jira).getByText('Ready For QA')).toHaveClass(
      'text-jira-orange',
    );
  });

  it('shows workspace creation progress in a chat terminal', async () => {
    installApi({});
    useWorkspaceCreationStore.setState({
      current: {
        runId: 'create-1',
        projectId: 'project-1',
        workspaceId: 'ws1',
        phase: 'Running setup…',
        lines: ['Installing dependencies', 'Ready'],
        status: 'creating',
        error: null,
      },
    });

    const { rerender } = render(<ChatPanel workspaceId="ws1" />);

    expect(
      await screen.findByTestId('workspace-creation-terminal'),
    ).toHaveTextContent('Running setup…');
    expect(screen.getByText('Installing dependencies')).toBeInTheDocument();

    rerender(<ChatPanel workspaceId="ws2" />);
    expect(
      screen.queryByTestId('workspace-creation-terminal'),
    ).not.toBeInTheDocument();
  });

  it('dismisses completed workspace creation output after five seconds', async () => {
    vi.useFakeTimers();
    installApi({});
    useWorkspaceCreationStore.setState({
      current: {
        runId: 'create-complete',
        projectId: 'project-1',
        workspaceId: 'ws1',
        phase: 'Workspace ready',
        lines: ['Workspace ready'],
        status: 'complete',
        error: null,
      },
    });

    render(<ChatPanel workspaceId="ws1" />);
    expect(
      screen.getByTestId('workspace-creation-terminal'),
    ).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(4_999));
    expect(
      screen.getByTestId('workspace-creation-terminal'),
    ).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(1));
    expect(
      screen.queryByTestId('workspace-creation-terminal'),
    ).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('shows workspace archive progress and script output in chat', async () => {
    installApi({});
    useWorkspaceArchiveStore.setState({
      current: {
        workspaceId: 'ws1',
        workspaceName: 'paris',
        phase: 'Running archive script…',
        lines: ['Stopping server', 'Cleanup complete'],
        status: 'running',
        error: null,
      },
    });

    const { rerender } = render(<ChatPanel workspaceId="ws1" />);

    expect(
      await screen.findByTestId('workspace-archive-terminal'),
    ).toHaveTextContent('Archiving paris');
    expect(screen.getByText('Stopping server')).toBeInTheDocument();

    rerender(<ChatPanel workspaceId="ws2" />);
    expect(
      screen.queryByTestId('workspace-archive-terminal'),
    ).not.toBeInTheDocument();
  });

  it('rebuilds a completed transcript without retaining its transient task checklist', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't1',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-1',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: 10,
          outputTokens: 20,
          costMicros: 123_400,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'e0',
              turnId: 't1',
              kind: 'user_message',
              ts: 0,
              event: { kind: 'user_message', text: 'Please inspect this' },
            },
            {
              id: 'e1',
              turnId: 't1',
              kind: 'text',
              ts: 1,
              event: { kind: 'text', delta: 'Hello **world**' },
            },
            {
              id: 'e2',
              turnId: 't1',
              kind: 'tool_use',
              ts: 2,
              event: { kind: 'tool_use', name: 'Bash', input: { cmd: 'ls' } },
            },
            {
              id: 'e3',
              turnId: 't1',
              kind: 'todo_update',
              ts: 3,
              event: {
                kind: 'todo_update',
                todos: [
                  { id: '1', body: 'do it', done: false, source: 'agent' },
                ],
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByText('world')).toBeInTheDocument();
    const userMessage = screen.getByTestId('chat-user-message');
    expect(userMessage).toHaveTextContent('Please inspect this');
    expect(userMessage).toHaveClass('min-w-0', 'justify-end');
    expect(screen.getByTestId('chat-user-message-bubble')).toHaveClass(
      'min-w-0',
      'max-w-[82%]',
      '[overflow-wrap:anywhere]',
    );
    expect(screen.getByTestId('model-activity')).toHaveTextContent(
      '1 tool call, 0 messages',
    );
    expect(screen.queryByTestId('tool-card')).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /1 tool call, 0 messages/i }),
    );
    expect(screen.getByTestId('tool-card')).toBeInTheDocument();
    expect(screen.queryByTestId('todo-list')).not.toBeInTheDocument();
    const divider = screen.getByTestId('turn-divider');
    expect(divider).toHaveAttribute('data-status', 'completed');

    fireEvent.mouseEnter(screen.getByTestId('composer-context'));
    const contextPopover = screen.getByTestId('composer-context-popover');
    expect(contextPopover).toHaveTextContent('Context30Capacity unknown');
    expect(contextPopover).not.toHaveTextContent('/200.0k');
    expect(contextPopover).not.toHaveTextContent('Free space');
    fireEvent.mouseEnter(contextPopover);
    fireEvent.mouseLeave(contextPopover);
    expect(
      screen.queryByTestId('composer-context-popover'),
    ).not.toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByTestId('composer-cost'));
    const costPopover = screen.getByTestId('composer-cost-popover');
    expect(costPopover).toHaveTextContent('$0.1234');
    expect(costPopover).toHaveTextContent('Priced turns1');
    fireEvent.mouseEnter(costPopover);
    fireEvent.mouseLeave(costPopover);
    expect(
      screen.queryByTestId('composer-cost-popover'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('composer-model'));
    fireEvent.click(
      await screen.findByTestId('composer-model-option-claude-sonnet-5-5'),
    );
    expect(
      screen.getByTestId('composer-model-switch-notice'),
    ).toHaveTextContent(
      'When you switch models mid-chat, your next response may be slower and use more tokens.',
    );
    fireEvent.click(screen.getByTestId('composer-model-switch-notice-dismiss'));
    expect(
      screen.queryByTestId('composer-model-switch-notice'),
    ).not.toBeInTheDocument();
  });

  it('pins only the latest task snapshot immediately before the active turn timer', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-todos',
          workspaceId: 'ws1',
          idx: 0,
          status: 'streaming',
          sessionId: 'sess-todos',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: 0,
          outputTokens: 0,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'e-todos-text-1',
              turnId: 't-todos',
              kind: 'text',
              ts: 1,
              event: { kind: 'text', delta: 'I will work through this.' },
            },
            {
              id: 'e-todos-1',
              turnId: 't-todos',
              kind: 'todo_update',
              ts: 2,
              event: {
                kind: 'todo_update',
                todos: [
                  {
                    id: 'old',
                    body: 'Old task snapshot',
                    done: false,
                    source: 'agent',
                    status: 'in_progress',
                  },
                ],
              },
            },
            {
              id: 'e-todos-text-2',
              turnId: 't-todos',
              kind: 'text',
              ts: 3,
              event: { kind: 'text', delta: 'The first step is complete.' },
            },
            {
              id: 'e-todos-2',
              turnId: 't-todos',
              kind: 'todo_update',
              ts: 4,
              event: {
                kind: 'todo_update',
                todos: [
                  {
                    id: 'read',
                    body: 'Read the ticket',
                    done: true,
                    source: 'agent',
                    status: 'completed',
                  },
                  {
                    id: 'run',
                    body: 'Run the checklist',
                    done: false,
                    source: 'agent',
                    status: 'in_progress',
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByText('Run the checklist')).toBeInTheDocument();
    expect(screen.getAllByTestId('todo-list')).toHaveLength(1);
    expect(screen.queryByText('Old task snapshot')).not.toBeInTheDocument();
    expect(screen.getByTestId('todo-list')).toHaveTextContent(
      '1 of 2 complete',
    );
    const todoList = screen.getByTestId('todo-list');
    const elapsed = screen.getByTestId('turn-elapsed');
    expect(
      todoList.compareDocumentPosition(elapsed) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(todoList.nextElementSibling).toBe(elapsed);
  });

  it('removes the task checklist when the turn completes', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-completed-todos',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-completed-todos',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: 0,
          outputTokens: 0,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'e-completed-todos',
              turnId: 't-completed-todos',
              kind: 'todo_update',
              ts: 1,
              event: {
                kind: 'todo_update',
                todos: [
                  {
                    id: 'done',
                    body: 'Finish the work',
                    done: true,
                    source: 'agent',
                    status: 'completed',
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('turn-divider')).toHaveAttribute(
      'data-status',
      'completed',
    );
    expect(screen.queryByTestId('todo-list')).not.toBeInTheDocument();
  });

  it('renders a persisted user image attachment when history is rebuilt', async () => {
    const dataUrl = 'data:image/png;base64,cHJldmlldw==';
    const history: ChatHistory = {
      turns: [
        {
          id: 't-image',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-image',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: 1,
          outputTokens: 1,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'e-image-message',
              turnId: 't-image',
              kind: 'user_message',
              ts: 1,
              event: { kind: 'user_message', text: 'Use this screenshot' },
            },
            {
              id: 'e-image-attachment',
              turnId: 't-image',
              kind: 'user_attachments',
              ts: 2,
              event: {
                kind: 'user_attachments',
                attachments: [{ type: 'image', path: '/private/a/screen.png' }],
              },
            },
          ],
        },
      ],
    };
    const api = installApi({
      history,
      imagePreviews: { 't-image:0': dataUrl },
    });

    render(<ChatPanel workspaceId="ws1" />);

    const image = await screen.findByRole('img', { name: 'screen.png' });
    expect(image).toHaveAttribute('src', dataUrl);
    expect(screen.getByTestId('chat-user-attachments')).toHaveTextContent(
      'screen.png',
    );
    expect(screen.queryByText('/private/a/screen.png')).not.toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith('attachment:imagePreview', {
      workspaceId: 'ws1',
      turnId: 't-image',
      attachmentIndex: 0,
    });
  });

  it('recovers conversational text when persisted turns have no session id', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 'recovered-turn',
          sessionId: 'new-session',
          mode: 'default',
        });
        onChunk({ kind: 'event', event: { kind: 'turn_end' } });
        return Promise.resolve();
      },
    );
    installApi({
      stream,
      history: {
        turns: [
          {
            id: 'missing-session-turn',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: null,
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'missing-session-user',
                turnId: 'missing-session-turn',
                kind: 'user_message',
                ts: 1,
                event: { kind: 'user_message', text: 'Original requirement' },
              },
              {
                id: 'missing-session-assistant',
                turnId: 'missing-session-turn',
                kind: 'text',
                ts: 2,
                event: { kind: 'text', delta: 'Earlier analysis' },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByText('Earlier analysis')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Continue from there' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(stream).toHaveBeenCalledTimes(1));
    const turnArg = stream.mock.calls[0]?.[1] as {
      prompt: string;
      displayPrompt?: string;
      sessionId?: string | null;
    };
    // Explicit null prevents main from picking a different tab’s latest session.
    expect(turnArg.sessionId).toBeNull();
    expect(turnArg.displayPrompt).toBe('Continue from there');
    expect(turnArg.prompt).toContain('Original requirement');
    expect(turnArg.prompt).toContain('Earlier analysis');
    expect(turnArg.prompt).toContain(
      'Current user message:\nContinue from there',
    );
    const latestUserMessage = screen.getAllByTestId('chat-user-message').at(-1);
    expect(latestUserMessage).toBeDefined();
    expect(latestUserMessage!).toHaveTextContent('Continue from there');
    expect(latestUserMessage!).not.toHaveTextContent(
      'recovered_conversation_json',
    );
  });

  it('reveals qualified skill details from chat history by hover and keyboard focus while preserving Markdown', async () => {
    const fullDescription =
      'Verify whether any Jira ticket is actually satisfied on a live environment by driving the application and comparing the result with every acceptance criterion. '.repeat(
        8,
      );
    const api = installApi({
      history: {
        turns: [
          {
            id: 'history-skill-turn',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'history-skill-session',
            mode: 'default',
            harness: 'claude_code',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'history-skill-user',
                turnId: 'history-skill-turn',
                kind: 'user_message',
                ts: 1,
                event: {
                  kind: 'user_message',
                  text: '/qa:ticket-verification W2BT-22250 on [ctdemo](https://ctdemo.example)',
                },
              },
            ],
          },
        ],
      },
      slashCommands: [
        {
          name: 'qa:ticket-verification',
          template: '/qa:ticket-verification $ARGS',
          description: fullDescription,
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'workspace',
          invocation: 'slash',
          argumentHint: '<TICKET-KEY> on <env-url>',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);

    const userMessage = await screen.findByTestId('chat-user-message');
    const invocation = within(userMessage).getByRole('button', {
      name: /qa:ticket-verification/i,
    });
    expect(invocation).toHaveTextContent('/qa:ticket-verification');
    expect(invocation).not.toHaveTextContent('W2BT-22250');
    expect(userMessage).toHaveTextContent(
      '/qa:ticket-verification W2BT-22250 on ctdemo',
    );
    expect(
      within(userMessage).getByRole('link', { name: 'ctdemo' }),
    ).toHaveAttribute('href', 'https://ctdemo.example');

    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(([channel]) => channel === 'slash:list')
          .length,
      ).toBeGreaterThan(0),
    );
    const requestsBeforeExploration = api.invoke.mock.calls.filter(
      ([channel]) => channel === 'slash:list',
    ).length;

    fireEvent.pointerMove(invocation, { pointerType: 'mouse' });
    let details = await screen.findByRole('tooltip');
    expect(details).toHaveTextContent('/qa:ticket-verification');
    expect(details).toHaveTextContent(fullDescription);
    expect(details).toHaveTextContent('Claude · skill · workspace');
    expect(details).toHaveTextContent(
      'Usage: /qa:ticket-verification <TICKET-KEY> on <env-url>',
    );
    expect(details.firstElementChild).toHaveClass(
      'max-h-[min(70vh,560px)]',
      'overflow-y-auto',
    );
    expect(invocation).toHaveAttribute('aria-describedby', details.id);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument(),
    );
    fireEvent.focus(invocation);
    details = await screen.findByRole('tooltip');
    expect(details).toHaveTextContent(fullDescription);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument(),
    );

    expect(
      api.invoke.mock.calls.filter(([channel]) => channel === 'slash:list'),
    ).toHaveLength(requestsBeforeExploration);
  });

  it('keeps Markdown-significant arguments inline after skill details from chat history', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 'history-skill-markdown-argument',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'history-skill-markdown-argument-session',
            mode: 'default',
            harness: 'claude_code',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'history-skill-markdown-argument-user',
                turnId: 'history-skill-markdown-argument',
                kind: 'user_message',
                ts: 1,
                event: {
                  kind: 'user_message',
                  text: '/qa:ticket-verification # release',
                },
              },
            ],
          },
        ],
      },
      slashCommands: [
        {
          name: 'qa:ticket-verification',
          template: '/qa:ticket-verification $ARGS',
          description: 'Verify a release ticket',
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'workspace',
          invocation: 'slash',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);

    const userMessage = await screen.findByTestId('chat-user-message');
    expect(
      within(userMessage).getByRole('button', {
        name: /qa:ticket-verification/i,
      }),
    ).toHaveTextContent('/qa:ticket-verification');
    expect(userMessage).toHaveTextContent('/qa:ticket-verification # release');
    expect(
      within(userMessage).queryByRole('heading', { name: 'release' }),
    ).not.toBeInTheDocument();
    expect(userMessage.querySelector('p')).toHaveTextContent('# release');
  });

  it('resolves Codex skill details from chat history but leaves non-skills and ambiguous history plain', async () => {
    const historyText = [
      '$deploy staging',
      '/review this change',
      '/duplicate investigate',
      'Please run /qa:ticket-verification W2BT-22250',
      '/missing arguments',
    ];
    const history: ChatHistory = {
      turns: historyText.map((text, index) => ({
        id: `history-skill-fallback-${index}`,
        workspaceId: 'ws1',
        idx: index,
        status: 'completed',
        sessionId: 'history-skill-fallback-session',
        mode: 'default',
        harness: index === 0 ? 'codex' : 'claude_code',
        startedAt: index * 2 + 1,
        endedAt: index * 2 + 2,
        inputTokens: null,
        outputTokens: null,
        contextId: 'ctx-ws1-1',
        events: [
          {
            id: `history-skill-fallback-user-${index}`,
            turnId: `history-skill-fallback-${index}`,
            kind: 'user_message',
            ts: index * 2 + 1,
            event: { kind: 'user_message', text },
          },
        ],
      })),
    };
    const api = installApi({
      history,
      slashCommands: [
        {
          name: 'deploy',
          template: '$deploy $ARGS',
          description: 'Deploy through the Codex workflow',
          source: 'native_skill',
          provider: 'codex',
          provenance: 'user',
          invocation: 'dollar',
        },
        {
          name: 'review',
          template: '/review $ARGS',
          description: 'Review command, not a skill',
          source: 'native_command',
          provider: 'claude_code',
          provenance: 'user',
          invocation: 'slash',
        },
        {
          name: 'duplicate',
          template: '/duplicate $ARGS',
          description: 'Workspace duplicate',
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'workspace',
          invocation: 'slash',
        },
        {
          name: 'duplicate',
          template: '/duplicate $ARGS',
          description: 'User duplicate',
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'user',
          invocation: 'slash',
        },
        {
          name: 'qa:ticket-verification',
          template: '/qa:ticket-verification $ARGS',
          description: 'Non-leading references must remain prose',
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'workspace',
          invocation: 'slash',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);

    const messages = await screen.findAllByTestId('chat-user-message');
    const codexInvocation = within(messages[0]).getByRole('button', {
      name: /\$deploy/i,
    });
    expect(codexInvocation).toHaveTextContent('$deploy');
    expect(within(messages[1]).queryByRole('button')).not.toBeInTheDocument();
    expect(within(messages[2]).queryByRole('button')).not.toBeInTheDocument();
    expect(within(messages[3]).queryByRole('button')).not.toBeInTheDocument();
    expect(within(messages[4]).queryByRole('button')).not.toBeInTheDocument();

    fireEvent.focus(codexInvocation);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Deploy through the Codex workflow',
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Codex · skill · user',
    );

    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(([channel]) => channel === 'slash:list')
          .length,
      ).toBeLessThanOrEqual(3),
    );
  });

  it('keeps skill details from chat history readable when the current catalog lookup fails', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 'history-skill-error',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'history-skill-error-session',
            mode: 'default',
            harness: 'claude_code',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'history-skill-error-user',
                turnId: 'history-skill-error',
                kind: 'user_message',
                ts: 1,
                event: {
                  kind: 'user_message',
                  text: '/qa:ticket-verification W2BT-22250',
                },
              },
            ],
          },
        ],
      },
      slashError: new Error('catalog unavailable'),
    });

    render(<ChatPanel workspaceId="ws1" />);

    const userMessage = await screen.findByTestId('chat-user-message');
    expect(userMessage).toHaveTextContent('/qa:ticket-verification W2BT-22250');
    expect(within(userMessage).queryByRole('button')).not.toBeInTheDocument();
  });

  it('uses the latest provider usage snapshot instead of summing resumed contexts', async () => {
    const turn = (
      id: string,
      idx: number,
      inputTokens: number,
      outputTokens: number,
    ): ChatHistory['turns'][number] => ({
      id,
      workspaceId: 'ws1',
      idx,
      status: 'completed',
      sessionId: 'sess-shared',
      mode: 'default',
      startedAt: idx + 1,
      endedAt: idx + 2,
      inputTokens,
      outputTokens,
      contextId: 'ctx-ws1-1',
      events: [],
    });
    installApi({
      history: {
        turns: [
          turn('t-context-1', 0, 100, 10),
          turn('t-context-2', 1, 150, 20),
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(popover).toHaveTextContent('Context170Capacity unknown');
    expect(popover).not.toHaveTextContent('/200.0k');
    expect(popover).not.toHaveTextContent('280');
  });

  it('keeps measured input without inventing output for an interrupted Claude request', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 't-interrupted',
            sessionId: 'sess-interrupted',
            inputTokens: null,
            outputTokens: null,
            workspaceId: 'ws1',
            contextId: 'ctx-ws1-1',
            idx: 0,
            status: 'interrupted',
            harness: 'claude_code',
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            events: [
              {
                id: 'start',
                turnId: 't-interrupted',
                kind: 'context_usage',
                ts: 1,
                event: {
                  kind: 'context_usage',
                  usage: { inputTokens: 12_000, inputOnly: true },
                },
              },
            ],
          },
        ],
      },
    });
    render(<ChatPanel workspaceId="ws1" />);
    const divider = await screen.findByTestId('turn-divider');
    expect(divider).toHaveTextContent('12k in');
    expect(divider).not.toHaveTextContent('0 out');
    fireEvent.click(screen.getByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(popover).toHaveTextContent('Output tokens—');
    expect(popover).toHaveTextContent('First request input');
  });

  it('uses the latest per-call context snapshot instead of cumulative Claude turn usage', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 't-context',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-context',
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            inputTokens: 317_297,
            outputTokens: 1_297,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'context-usage',
                turnId: 't-context',
                kind: 'context_usage',
                ts: 1,
                event: {
                  kind: 'context_usage',
                  usage: { inputTokens: 107_000, outputTokens: 500 },
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(popover).toHaveTextContent('Context107.5kCapacity unknown');
    expect(popover).not.toHaveTextContent('/200.0k');
    expect(screen.getByTestId('turn-divider')).toHaveTextContent(
      '107k in / 500 out',
    );
  });

  it('accounts Fable context against 1M and renders message and tool totals as counts', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-fable-5-2',
    });
    installApi({
      history: {
        turns: [
          {
            id: 't-fable-context',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-fable-context',
            mode: 'default',
            model: 'claude-fable-5-2',
            startedAt: 1,
            endedAt: 2,
            inputTokens: 999_999,
            outputTokens: 123,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'fable-user',
                turnId: 't-fable-context',
                kind: 'user_message',
                ts: 1,
                event: { kind: 'user_message', text: 'Inspect the context' },
              },
              {
                id: 'fable-text',
                turnId: 't-fable-context',
                kind: 'text',
                ts: 2,
                event: { kind: 'text', delta: 'I will inspect it.' },
              },
              {
                id: 'fable-tool-use',
                turnId: 't-fable-context',
                kind: 'tool_use',
                ts: 3,
                event: {
                  kind: 'tool_use',
                  name: 'Read',
                  input: { path: 'src/context.ts' },
                },
              },
              {
                id: 'fable-tool-result',
                turnId: 't-fable-context',
                kind: 'tool_result',
                ts: 4,
                event: { kind: 'tool_result', output: 'context source' },
              },
              {
                id: 'fable-context-usage',
                turnId: 't-fable-context',
                kind: 'context_usage',
                ts: 5,
                event: {
                  kind: 'context_usage',
                  usage: { inputTokens: 436_600, outputTokens: 0 },
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(popover).toHaveTextContent('436.6k/1.0M');
    expect(
      within(popover).getByText('Free space').parentElement,
    ).toHaveTextContent('56.3%');
    expect(
      within(popover).getByText('Input tokens').parentElement,
    ).toHaveTextContent('43.7%');
    const messages = within(popover).getByText('Messages').parentElement;
    const tools = within(popover).getByText('Tool events').parentElement;
    expect(messages).toHaveTextContent('2');
    expect(messages).not.toHaveTextContent('%');
    expect(tools).toHaveTextContent('2');
    expect(tools).not.toHaveTextContent('%');
  });

  it('uses the model from the turn supplying the latest context snapshot', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-haiku-5-5',
    });
    installApi({
      history: {
        turns: [
          {
            id: 't-codex-context',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-codex-context',
            mode: 'default',
            model: 'gpt-6.1-sol',
            startedAt: 1,
            endedAt: 2,
            inputTokens: 100_000,
            outputTokens: 0,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'codex-context-usage',
                turnId: 't-codex-context',
                kind: 'context_usage',
                ts: 1,
                event: {
                  kind: 'context_usage',
                  usage: { inputTokens: 100_000, outputTokens: 0 },
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('composer-model')).toHaveTextContent(
      'Haiku 5.5',
    );
    fireEvent.click(screen.getByTestId('composer-context'));
    expect(screen.getByTestId('composer-context-popover')).toHaveTextContent(
      '100.0k/500.0k',
    );
  });

  it('keeps usage above a known capacity visible while only the bar is capped', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 't-over-capacity',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-over-capacity',
            mode: 'default',
            model: 'claude-fable-5-2',
            startedAt: 1,
            endedAt: 2,
            inputTokens: 1_100_000,
            outputTokens: 0,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'over-capacity-usage',
                turnId: 't-over-capacity',
                kind: 'context_usage',
                ts: 1,
                event: {
                  kind: 'context_usage',
                  usage: { inputTokens: 1_100_000, outputTokens: 0 },
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(popover).toHaveTextContent('1.1M/1.0M');
    expect(
      within(popover).getByText('Input tokens').parentElement,
    ).toHaveTextContent('110.0%');
  });

  it('shows usage without a fabricated capacity for an unknown model', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 't-custom-context',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-custom-context',
            mode: 'default',
            model: 'vendor/custom-model',
            startedAt: 1,
            endedAt: 2,
            inputTokens: 88_000,
            outputTokens: 0,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'custom-context-usage',
                turnId: 't-custom-context',
                kind: 'context_usage',
                ts: 1,
                event: {
                  kind: 'context_usage',
                  usage: { inputTokens: 88_000, outputTokens: 0 },
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(popover).toHaveTextContent('88.0k');
    expect(popover).toHaveTextContent('Capacity unknown');
    expect(popover).not.toHaveTextContent('/200.0k');
  });

  it('reconstructs compaction as a transcript marker and context-popover summary', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 't-reconstructed-compaction',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-reconstructed-compaction',
            mode: 'default',
            model: 'claude-fable-5',
            startedAt: 1,
            endedAt: 2,
            inputTokens: 23_170,
            outputTokens: 0,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'reconstructed-compaction',
                turnId: 't-reconstructed-compaction',
                kind: 'context_compaction',
                ts: 1,
                event: {
                  kind: 'context_compaction',
                  trigger: 'auto',
                  preTokens: 167_166,
                  postTokens: 23_170,
                  cumulativeDroppedTokens: 143_996,
                  durationMs: 88_049,
                },
              },
              {
                id: 'reconstructed-compaction-usage',
                turnId: 't-reconstructed-compaction',
                kind: 'context_usage',
                ts: 2,
                event: {
                  kind: 'context_usage',
                  usage: { inputTokens: 23_170, outputTokens: 0 },
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    expect(
      await screen.findByTestId('context-compaction-event'),
    ).toHaveTextContent('Context compacted automatically · 167.2k → 23.2k');
    fireEvent.click(screen.getByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(
      within(popover).getByText('Compactions').parentElement,
    ).toHaveTextContent('1');
    expect(popover).toHaveTextContent('167.2k → 23.2k');
  });

  it('restores a completed plan from history and approves it into a default turn', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 'plan-turn',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'plan-session',
          mode: 'plan',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'plan-text',
              turnId: 'plan-turn',
              kind: 'text',
              ts: 1,
              event: {
                kind: 'text',
                delta: '## Implementation plan\n\n1. Update the parser.',
              },
            },
          ],
        },
      ],
    };
    let streamedTurns = 0;
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (c: TurnStreamChunk) => void,
      ) => {
        streamedTurns += 1;
        onChunk({
          kind: 'started',
          turnId: `implementation-turn-${streamedTurns}`,
          sessionId: 'plan-session',
          mode: 'default',
        });
        onChunk({ kind: 'event', event: { kind: 'turn_end' } });
        return Promise.resolve();
      },
    );
    installApi({ history, stream });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByText('Implementation plan')).toBeInTheDocument();
    const planButton = await screen.findByTestId('composer-plan');
    fireEvent.click(planButton);
    expect(planButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(await screen.findByTestId('plan-approve'));

    await waitFor(() =>
      expect(stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({
          workspaceId: 'ws1',
          prompt: 'The plan is approved. Start implementing it now.',
          mode: 'default',
          sessionId: 'plan-session',
        }),
        expect.any(Function),
        expect.anything(),
      ),
    );

    await waitFor(() =>
      expect(screen.getByTestId('composer-plan')).toHaveAttribute(
        'aria-pressed',
        'false',
      ),
    );

    fireEvent.click(screen.getByTestId('chat-new'));
    const secondContext = await screen.findByTestId('chat-context-tab');
    fireEvent.click(screen.getByTestId('composer-plan'));
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(
      within(screen.getByTestId('chat-tab')).getByRole('button', {
        name: 'Untitled',
      }),
    );
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(
      within(secondContext).getByRole('button', { name: 'Untitled' }),
    );
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(
      within(screen.getByTestId('chat-tab')).getByRole('button', {
        name: 'Untitled',
      }),
    );
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Continue with the approved implementation' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(stream).toHaveBeenCalledTimes(2));
    expect(stream.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({
        prompt: 'Continue with the approved implementation',
        mode: 'default',
        sessionId: 'plan-session',
      }),
    );
  });

  it('renders semantic tool summaries with expandable command output', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-tool-detail',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-1',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'tool-use',
              turnId: 't-tool-detail',
              kind: 'tool_use',
              ts: 1,
              event: {
                kind: 'tool_use',
                name: 'Bash',
                input: {
                  command: 'git status --short',
                  description: 'Check repository status',
                },
              },
            },
            {
              id: 'tool-result',
              turnId: 't-tool-detail',
              kind: 'tool_result',
              ts: 2,
              event: {
                kind: 'tool_result',
                output: 'M src/renderer/features/chat/ToolCard.tsx',
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('model-activity')).toHaveTextContent(
      '1 tool call, 0 messages',
    );
    fireEvent.click(
      screen.getByRole('button', { name: /1 tool call, 0 messages/i }),
    );
    const tool = screen.getByTestId('tool-card');
    expect(tool).toHaveAttribute('data-tool-kind', 'command');
    expect(tool).toHaveTextContent('Check repository status');
    expect(tool).toHaveTextContent('git status --short');
    expect(
      screen.queryByText('M src/renderer/features/chat/ToolCard.tsx'),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /check repository status/i }),
    );
    expect(screen.getByTestId('tool-card-detail')).toHaveTextContent(
      'M src/renderer/features/chat/ToolCard.tsx',
    );
  });

  it('renders model questions and permission prompts as different UI', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-interactions',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-1',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'q1',
              turnId: 't-interactions',
              kind: 'question_request',
              ts: 1,
              event: {
                kind: 'question_request',
                questions: [
                  {
                    header: 'Framework',
                    question: 'Which framework should I use?',
                    options: [
                      { label: 'React', description: 'Use components' },
                    ],
                  },
                ],
              },
            },
            {
              id: 'p1',
              turnId: 't-interactions',
              kind: 'permission_request',
              ts: 2,
              event: {
                kind: 'permission_request',
                title: 'Allow package publishing?',
                description: 'This writes to an external registry.',
                toolName: 'command_execution',
                input: { command: 'npm publish' },
              },
            },
          ],
        },
      ],
    };
    const api = installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('question-card')).toHaveTextContent(
      'Which framework should I use?',
    );
    expect(screen.getByTestId('question-card')).toHaveTextContent('React');
    expect(screen.getByTestId('permission-card')).toHaveTextContent(
      'Allow package publishing?',
    );
    expect(screen.queryAllByTestId('tool-card')).toHaveLength(0);

    fireEvent.click(screen.getByText('Review requested action'));
    expect(screen.getByText(/npm publish/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /React/ }));
    fireEvent.click(screen.getByTestId('question-submit'));
    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      workspaceId: 'ws1',
      prompt: 'React',
      sessionId: 'sess-1',
    });
  });

  it('turns a plan-mode unavailable-tool fallback into a resumable chat question', async () => {
    const api = installApi({
      history: {
        turns: [
          {
            id: 't-direct-question',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-question',
            mode: 'plan',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'q-fallback',
                turnId: 't-direct-question',
                kind: 'text',
                ts: 1,
                event: {
                  kind: 'text',
                  delta:
                    "The comparison is above. Since AskUserQuestion isn't available here, I'll just ask directly — which database should I use?",
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('question-card')).toHaveTextContent(
      'which database should I use?',
    );
    expect(screen.queryByText(/isn't available here/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Approve plan & start/i }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('which database should I use?'), {
      target: { value: 'PostgreSQL' },
    });
    fireEvent.click(screen.getByTestId('question-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      prompt: 'PostgreSQL',
      questionSourceTurnId: 't-direct-question',
      sessionId: 'sess-question',
      mode: 'plan',
    });
  });

  it('recovers the structured-question-disabled fallback without leaking the notice', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 't-disabled-question',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-disabled-question',
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'disabled-question',
                turnId: 't-disabled-question',
                kind: 'text',
                ts: 1,
                event: {
                  kind: 'text',
                  delta:
                    "The structured-question tool is disabled this session, so I'll ask in text. Which database should I use?",
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('question-card')).toHaveTextContent(
      'Which database should I use?',
    );
    expect(
      screen.queryByText(/structured-question tool is disabled/i),
    ).not.toBeInTheDocument();
  });

  function renderDecisionReply(delta: string, native = false) {
    const turn: ChatHistory['turns'][number] = {
      id: 'decision-turn',
      workspaceId: 'ws1',
      idx: 0,
      status: 'completed',
      sessionId: 'decision-session',
      mode: 'default',
      startedAt: 1,
      endedAt: 2,
      inputTokens: null,
      outputTokens: null,
      contextId: 'ctx-ws1-1',
      events: [
        {
          id: 'decision-text',
          turnId: 'decision-turn',
          kind: 'text',
          ts: 1,
          event: { kind: 'text', delta },
        },
      ],
    };
    if (native)
      turn.events.push({
        id: 'native',
        turnId: 'decision-turn',
        kind: 'question_request',
        ts: 2,
        event: {
          kind: 'question_request',
          questions: [{ question: 'Which release?' }],
        },
      });
    const api = installApi({ history: { turns: [turn] } });
    render(<ChatPanel workspaceId="ws1" />);
    return api;
  }

  it('recovers four decisions without turning Phase 1 and plan steps into questions', async () => {
    const api = renderDecisionReply(
      [
        'I checked Phase 1. I need four answers from you.',
        '## What Phase 1 changes',
        '1. Resolve the group IDs once.',
        '2. Call getBearerConfig once.',
        '3. Run all requests in parallel.',
        '4. Return one result per spec.',
        '- Test cases and implementation notes.',
        '## Decisions I need from you',
        '1. **Base branch.** Which branch should I use? This affects Phase 1.',
        '2. **Logging.** Choose the logging policy.',
        '- **(a) Recommended:** Skip the body.',
        '- (b) Log only status.',
        '3. Which error should take precedence?',
        '- **(a) Recommended:** Prefer token error.',
        '- (b) First error.',
        '4. Change the method signatures.',
        '- **(a) Recommended:** Make them private.',
        '- (b) Keep public wrappers.',
        '## Plan checks',
        '- **Execution**: Reply with your choices or "recommended".',
      ].join('\n'),
    );
    const card = await screen.findByTestId('question-card');
    expect(card).toHaveTextContent('Question 1 of 4');
    expect(card).toHaveTextContent('Which branch should I use?');
    expect(card).not.toHaveTextContent('Resolve the group');
    expect(
      screen.getByRole('heading', { name: 'What Phase 1 changes' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Plan checks' }),
    ).toBeInTheDocument();
    fireEvent.change(within(card).getByRole('textbox'), {
      target: { value: 'qa/155' },
    });
    for (const choice of [
      'Skip the body.',
      'Prefer token error.',
      'Make them private.',
    ]) {
      fireEvent.click(screen.getByTestId('question-next'));
      expect(within(card).getAllByText('Recommended')).toHaveLength(1);
      expect(card).not.toHaveTextContent('Plan checks');
      fireEvent.click(within(card).getByText(choice));
    }
    fireEvent.click(screen.getByTestId('question-submit'));
    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      prompt:
        'Decision 1: qa/155\nDecision 2: Skip the body.\nDecision 3: Prefer token error.\nDecision 4: Make them private.',
    });
  });

  it('leaves ambiguous numbered analysis with lettered examples as ordinary text', async () => {
    renderDecisionReply(
      '1. Call the API.\n2. Compare (a) local and (b) remote results.',
    );
    expect(await screen.findByText(/Call the API/)).toBeInTheDocument();
    expect(screen.queryByTestId('question-card')).toBeNull();
  });

  it('prioritizes native questions over prose in the same turn', async () => {
    renderDecisionReply('Would you prefer:\n- (a) Local\n- (b) Remote', true);
    expect(await screen.findByText('Which release?')).toBeInTheDocument();
    expect(screen.getAllByTestId('question-card')).toHaveLength(1);
  });

  it('turns an inline numbered fallback into mouse-selectable decisions', async () => {
    const api = installApi({
      history: {
        turns: [
          {
            id: 't-inline-decisions',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-inline-decisions',
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'inline-decisions',
                turnId: 't-inline-decisions',
                kind: 'text',
                ts: 1,
                event: {
                  kind: 'text',
                  delta:
                    "The structured-question tool is disabled this session, so I'll ask in text. Here are the choices. **1. Data store** Pick the persistence layer. - **(a) PostgreSQL** — durable and scalable *(recommended)* - (b) SQLite — simple local storage. **2. Deployment** Where should it run? - (a) Local process - **(b) Kubernetes** — matches production *(recommended)*",
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    const card = await screen.findByTestId('question-card');
    expect(card).toHaveTextContent('Question 1 of 2');
    expect(card).toHaveTextContent('Data store');
    expect(card).not.toHaveTextContent('Kubernetes');
    expect(
      screen.queryByText(/structured-question tool is disabled/i),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /PostgreSQL/i }));
    fireEvent.click(screen.getByTestId('question-next'));
    expect(card).toHaveTextContent('Question 2 of 2');
    expect(card).not.toHaveTextContent('Data store');
    expect(card).toHaveTextContent('Kubernetes');
    fireEvent.click(screen.getByRole('button', { name: /Kubernetes/i }));
    fireEvent.click(screen.getByTestId('question-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      prompt: expect.stringContaining('Decision 1: PostgreSQL'),
      sessionId: 'sess-inline-decisions',
    });
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      prompt: expect.stringContaining('Decision 2: Kubernetes'),
    });
  });

  it('prioritizes a trailing A/B choice over earlier numbered analysis', async () => {
    const api = installApi({
      history: {
        turns: [
          {
            id: 't-trailing-choice',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-trailing-choice',
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'trailing-choice',
                turnId: 't-trailing-choice',
                kind: 'text',
                ts: 1,
                event: {
                  kind: 'text',
                  delta: [
                    '**Two ways to get the clean value:**',
                    '',
                    '1. **Re-fetch search info** -- one extra network call.',
                    '2. **Save the pre-invite value** -- unavailable at boot.',
                    '',
                    'The cleanest frontend-only approach is a refresh.',
                    '',
                    'Would you prefer:',
                    '- **(A)** Refetch search-info when leaving the invite flow (one extra API call, reliable)',
                    '- **(B)** The original backend fix (no extra calls, but touches backend + frontend)',
                  ].join('\n'),
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    const card = await screen.findByTestId('question-card');
    expect(card).not.toHaveTextContent('Question 1 of 2');
    expect(card).toHaveTextContent('Which option do you prefer?');
    expect(screen.queryByText('Would you prefer:')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Refetch search-info when leaving/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /The original backend fix/i }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /The original backend fix/i }),
    );
    fireEvent.click(screen.getByTestId('question-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      prompt:
        'The original backend fix (no extra calls, but touches backend + frontend)',
      sessionId: 'sess-trailing-choice',
    });
  });

  it('does not offer plan approval when plan-mode prose asks for clarification', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 't-prose-question',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-prose-question',
            mode: 'plan',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'prose-question',
                turnId: 't-prose-question',
                kind: 'text',
                ts: 1,
                event: {
                  kind: 'text',
                  delta:
                    'I need to know what outcome you want. Tell me (a/b/c/d) and the scope answer, and I’ll take it from there.',
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    expect(
      await screen.findByText(/Tell me \(a\/b\/c\/d\)/),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('plan-approval')).not.toBeInTheDocument();
  });

  it('does not offer plan approval when the final plan-mode response says work is still pending', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 't-pending-agent',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-pending-agent',
            mode: 'plan',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'partial-plan-file',
                turnId: 't-pending-agent',
                kind: 'file_edit',
                ts: 1,
                event: {
                  kind: 'file_edit',
                  path: '/Users/test/.claude/plans/partial.md',
                  op: 'create',
                },
              },
              {
                id: 'draft-plan',
                turnId: 't-pending-agent',
                kind: 'text',
                ts: 2,
                event: {
                  kind: 'text',
                  delta: '## Backend plan\n\n1. Investigate the slow query.',
                },
              },
              {
                id: 'pending-status',
                turnId: 't-pending-agent',
                kind: 'text',
                ts: 3,
                event: {
                  kind: 'text',
                  delta:
                    'Mobile-specific plan is in too. One more agent (observability) still running.',
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByText(/One more agent/)).toBeInTheDocument();
    expect(screen.queryByTestId('plan-approval')).not.toBeInTheDocument();
  });

  it('shows a saved plan inline and opens its path in a file tab', async () => {
    const planPath = '/Users/test/.claude/plans/reconciliation.md';
    const api = installApi({
      plans: {
        [planPath]: '# Reconciliation plan\n\n1. Merge the persistence fix.',
      },
      history: {
        turns: [
          {
            id: 't-saved-plan',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-saved-plan',
            mode: 'plan',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'saved-plan-text',
                turnId: 't-saved-plan',
                kind: 'text',
                ts: 1,
                event: {
                  kind: 'text',
                  delta: `The plan is saved at \`${planPath}\`. Ready for review.`,
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    const preview = await screen.findByTestId('plan-preview');
    expect(preview).toHaveTextContent('Reconciliation plan');
    expect(screen.getByTestId('plan-preview')).not.toHaveTextContent(
      'reconciliation.md',
    );
    fireEvent.click(screen.getByRole('button', { name: `Open ${planPath}` }));

    expect(await screen.findByTestId('chat-file-tab')).toHaveTextContent(
      'reconciliation.md',
    );
    expect(api.invoke).toHaveBeenCalledWith('plan:read', { path: planPath });
  });

  it('copies a tool-written plan into a fresh session without starting it', async () => {
    const planPath = '/Users/test/.claude/plans/tool-written.md';
    const plan = '# Tool-written plan\n\n1. Fix plan rendering.';
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 'fresh-implementation-turn',
          sessionId: 'fresh-session',
          mode: 'default',
        });
        onChunk({ kind: 'event', event: { kind: 'turn_end' } });
        return Promise.resolve();
      },
    );
    installApi({
      plans: { [planPath]: plan },
      stream,
      history: {
        turns: [
          {
            id: 't-tool-written-plan',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'old-plan-session',
            mode: 'plan',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'plan-write',
                turnId: 't-tool-written-plan',
                kind: 'file_edit',
                ts: 1,
                event: { kind: 'file_edit', path: planPath, op: 'create' },
              },
              {
                id: 'plan-ready-text',
                turnId: 't-tool-written-plan',
                kind: 'text',
                ts: 2,
                event: {
                  kind: 'text',
                  delta: 'Plan is ready for your review.',
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    const preview = await screen.findByTestId('plan-preview');
    expect(preview).toHaveTextContent('Tool-written plan');
    const approval = screen.getByTestId('plan-approval');
    const actions = within(approval).getByTestId('turn-actions');
    fireEvent.click(
      within(actions).getByRole('button', { name: 'Copy response' }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(plan));
    fireEvent.click(
      within(actions).getByRole('button', { name: 'Select response text' }),
    );
    expect(window.getSelection()?.toString()).toContain('Tool-written plan');
    expect(window.getSelection()?.toString()).not.toContain(
      'Plan is ready for your review.',
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Copy to new session' }),
    );

    await waitFor(() =>
      expect(
        (screen.getByTestId('composer-input') as HTMLTextAreaElement).value,
      ).toContain(plan),
    );
    expect(stream).not.toHaveBeenCalled();
    expect(
      screen.getByRole('tab', { name: /Plan implementation/i }),
    ).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByTestId('composer-model'));
    fireEvent.click(
      await screen.findByTestId('composer-model-option-claude-fable-5-2'),
    );
    expect(stream).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() =>
      expect(stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({
          workspaceId: 'ws1',
          prompt: expect.stringContaining(plan),
          harness: 'claude_code',
          model: 'claude-fable-5-2',
          mode: 'default',
          sessionId: null,
        }),
        expect.any(Function),
        expect.anything(),
      ),
    );
  });

  it('keeps a tool-written plan visible in history after implementation begins', async () => {
    const planPath = '/Users/test/.claude/plans/approved-plan.md';
    const plan = '# Approved plan\n\n1. Preserve this plan in history.';
    installApi({
      plans: { [planPath]: plan },
      history: {
        turns: [
          {
            id: 'approved-plan-turn',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'approved-plan-session',
            mode: 'plan',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'approved-plan-write',
                turnId: 'approved-plan-turn',
                kind: 'file_edit',
                ts: 1,
                event: { kind: 'file_edit', path: planPath, op: 'create' },
              },
              {
                id: 'approved-plan-ready',
                turnId: 'approved-plan-turn',
                kind: 'text',
                ts: 2,
                event: { kind: 'text', delta: 'Plan is ready for review.' },
              },
            ],
          },
          {
            id: 'implementation-turn',
            workspaceId: 'ws1',
            idx: 1,
            status: 'streaming',
            sessionId: 'approved-plan-session',
            mode: 'default',
            startedAt: 3,
            endedAt: null,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'approval-message',
                turnId: 'implementation-turn',
                kind: 'user_message',
                ts: 3,
                event: {
                  kind: 'user_message',
                  text: 'The plan is approved. Start implementing it now.',
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('plan-preview')).toHaveTextContent(
      'Preserve this plan in history.',
    );
    expect(screen.queryByTestId('plan-approval')).not.toBeInTheDocument();
    expect(screen.queryByTestId('turn-actions')).not.toBeInTheDocument();
  });

  it('turns lettered prose choices into clickable answers', async () => {
    const api = installApi({
      history: {
        turns: [
          {
            id: 't-lettered-options',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'sess-lettered-options',
            mode: 'plan',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            contextId: 'ctx-ws1-1',
            events: [
              {
                id: 'lettered-options',
                turnId: 't-lettered-options',
                kind: 'text',
                ts: 1,
                event: {
                  kind: 'text',
                  delta: [
                    'A couple of questions:',
                    '',
                    '1. **What outcome do you want?**',
                    '2. (a) Just the comparison',
                    '3. (b) A plan to reconcile both into one branch',
                    '4. (c) Pick one approach',
                    '5. (d) Deep-dive a specific gap',
                    '',
                    '1. **Scope check:** Should the email reflect invite-level auto-action?',
                    '',
                    'Tell me (a/b/c/d) and the scope answer.',
                  ].join('\n'),
                },
              },
            ],
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    const card = await screen.findByTestId('question-card');
    fireEvent.click(
      screen.getByRole('button', { name: /b - A plan to reconcile/i }),
    );
    fireEvent.click(screen.getByTestId('question-next'));
    fireEvent.change(
      screen.getByLabelText(
        'Should the email reflect invite-level auto-action?',
      ),
      { target: { value: 'Yes, include email.' } },
    );
    fireEvent.click(screen.getByTestId('question-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(api.stream.mock.calls[0]?.[1]).toMatchObject({
      prompt: 'Outcome: b\nScope: Yes, include email.',
      sessionId: 'sess-lettered-options',
      mode: 'plan',
    });
    expect(card).toBeInTheDocument();
    expect(screen.queryByTestId('plan-approval')).not.toBeInTheDocument();
  });

  it('hides tool results and turns blocked results into permission UI', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-results',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-1',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'result-success',
              turnId: 't-results',
              kind: 'tool_result',
              ts: 1,
              event: {
                kind: 'tool_result',
                output: 'internal command output that should stay hidden',
              },
            },
            {
              id: 'result-blocked',
              turnId: 't-results',
              kind: 'tool_result',
              ts: 2,
              event: {
                kind: 'tool_result',
                output:
                  "cat in '/Users/me/.claude/plans/example.md' was blocked. For security, Claude Code requires approval before reading this file.",
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    const permission = await screen.findByTestId('permission-card');
    expect(permission).toHaveTextContent('File access requires approval');
    expect(permission).toHaveTextContent(
      "cat in '/Users/me/.claude/plans/example.md'",
    );
    expect(screen.queryByText('tool result')).not.toBeInTheDocument();
    expect(
      screen.queryByText('internal command output that should stay hidden'),
    ).not.toBeInTheDocument();
  });

  it('collapses earlier model messages and activity while keeping the latest response visible', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-model-activity',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-1',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'm1',
              turnId: 't-model-activity',
              kind: 'text',
              ts: 1,
              event: { kind: 'text', delta: 'I will inspect the renderer.' },
            },
            {
              id: 'usage-1',
              turnId: 't-model-activity',
              kind: 'context_usage',
              ts: 1,
              event: {
                kind: 'context_usage',
                usage: { inputTokens: 100, outputTokens: 10 },
              },
            },
            {
              id: 'tool-1',
              turnId: 't-model-activity',
              kind: 'tool_use',
              ts: 2,
              event: {
                kind: 'tool_use',
                name: 'Read',
                input: { path: 'Transcript.tsx' },
              },
            },
            {
              id: 'model-1',
              turnId: 't-model-activity',
              kind: 'model_info',
              ts: 2,
              event: { kind: 'model_info', model: 'claude-sonnet-5' },
            },
            {
              id: 'm2',
              turnId: 't-model-activity',
              kind: 'text',
              ts: 3,
              event: { kind: 'text', delta: 'The renderer is now updated.' },
            },
            {
              id: 'tool-2',
              turnId: 't-model-activity',
              kind: 'tool_use',
              ts: 4,
              event: {
                kind: 'tool_use',
                name: 'Bash',
                input: { command: 'npm test' },
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    const activity = await screen.findByTestId('model-activity');
    expect(activity).toHaveTextContent('2 tool calls, 1 message');
    expect(
      screen.queryByText('I will inspect the renderer.'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('npm test')).not.toBeInTheDocument();
    expect(
      screen.getByText('The renderer is now updated.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('100')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /2 tool calls, 1 message/i }),
    );
    expect(
      screen.getByText('I will inspect the renderer.'),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('tool-card')).toHaveLength(2);
    expect(screen.getByText('npm test')).toBeInTheDocument();
  });

  it('collapses tool-heavy activity with one final response', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-tool-heavy',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-tool-heavy',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'activity-1',
              turnId: 't-tool-heavy',
              kind: 'activity',
              ts: 1,
              event: { kind: 'activity', title: 'Thinking' },
            },
            {
              id: 'tool-1',
              turnId: 't-tool-heavy',
              kind: 'tool_use',
              ts: 2,
              event: {
                kind: 'tool_use',
                name: 'Bash',
                input: { command: 'npm test' },
              },
            },
            {
              id: 'edit-1',
              turnId: 't-tool-heavy',
              kind: 'file_edit',
              ts: 3,
              event: {
                kind: 'file_edit',
                path: 'src/renderer/features/chat/Transcript.tsx',
                op: 'modify',
              },
            },
            {
              id: 'tool-2',
              turnId: 't-tool-heavy',
              kind: 'tool_use',
              ts: 4,
              event: {
                kind: 'tool_use',
                name: 'Bash',
                input: { command: 'npm run typecheck' },
              },
            },
            {
              id: 'final-1',
              turnId: 't-tool-heavy',
              kind: 'text',
              ts: 5,
              event: { kind: 'text', delta: 'All checks pass.' },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    const activity = await screen.findByTestId('model-activity');
    expect(activity).toHaveTextContent('3 tool calls, 0 messages');
    expect(activity).toHaveTextContent('Thinking, Bash, Edit');
    expect(screen.getByText('All checks pass.')).toBeInTheDocument();
    expect(screen.queryByText('npm test')).not.toBeInTheDocument();
    expect(screen.queryByTestId('file-edit-chip')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /3 tool calls, 0 messages/i }),
    );
    expect(screen.getByTestId('activity-chip')).toHaveTextContent('Thinking');
    expect(screen.getAllByTestId('tool-card')).toHaveLength(2);
    expect(screen.getByTestId('file-edit-chip')).toHaveTextContent(
      'Transcript.tsx',
    );
    expect(
      screen
        .getByText('npm test')
        .compareDocumentPosition(screen.getByTestId('file-edit-chip')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen
        .getByTestId('file-edit-chip')
        .compareDocumentPosition(screen.getByText('npm run typecheck')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('collapses tool-only activity while a turn is streaming', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-tool-only',
          workspaceId: 'ws1',
          idx: 0,
          status: 'streaming',
          sessionId: 'sess-tool-only',
          mode: 'default',
          startedAt: 1,
          endedAt: null,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'tool-only-1',
              turnId: 't-tool-only',
              kind: 'tool_use',
              ts: 1,
              event: {
                kind: 'tool_use',
                name: 'Read',
                input: { path: 'Transcript.tsx' },
              },
            },
            {
              id: 'tool-only-2',
              turnId: 't-tool-only',
              kind: 'tool_use',
              ts: 2,
              event: {
                kind: 'tool_use',
                name: 'Bash',
                input: { command: 'npm test' },
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('model-activity')).toHaveTextContent(
      '2 tool calls, 0 messages',
    );
    expect(screen.queryByTestId('tool-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('turn-elapsed')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /2 tool calls, 0 messages/i }),
    );
    expect(screen.getAllByTestId('tool-card')).toHaveLength(2);
  });

  it('keeps permission requests outside adjacent activity disclosures', async () => {
    const blockedOutput =
      "cat in '/Users/me/.claude/plans/example.md' was blocked. For security, Claude Code requires approval before reading this file.";
    const history: ChatHistory = {
      turns: [
        {
          id: 't-activity-boundary',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-activity-boundary',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'tool-before-permission',
              turnId: 't-activity-boundary',
              kind: 'tool_use',
              ts: 1,
              event: {
                kind: 'tool_use',
                name: 'Read',
                input: { path: '/Users/me/.claude/plans/example.md' },
              },
            },
            {
              id: 'permission-result',
              turnId: 't-activity-boundary',
              kind: 'tool_result',
              ts: 2,
              event: { kind: 'tool_result', output: blockedOutput },
            },
            {
              id: 'tool-after-permission',
              turnId: 't-activity-boundary',
              kind: 'tool_use',
              ts: 3,
              event: {
                kind: 'tool_use',
                name: 'Bash',
                input: { command: 'pwd' },
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('permission-card')).toHaveTextContent(
      'File access requires approval',
    );
    expect(screen.getAllByTestId('model-activity')).toHaveLength(2);
    expect(screen.queryByTestId('tool-card')).not.toBeInTheDocument();
  });

  it('keeps questions, errors, user messages, and active tasks outside tool activity', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-activity-boundaries',
          workspaceId: 'ws1',
          idx: 0,
          status: 'streaming',
          sessionId: 'sess-activity-boundaries',
          mode: 'default',
          startedAt: 1,
          endedAt: null,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'tool-before-question',
              turnId: 't-activity-boundaries',
              kind: 'tool_use',
              ts: 1,
              event: {
                kind: 'tool_use',
                name: 'Read',
                input: { path: 'before-question.ts' },
              },
            },
            {
              id: 'question-boundary',
              turnId: 't-activity-boundaries',
              kind: 'question_request',
              ts: 2,
              event: {
                kind: 'question_request',
                questions: [
                  {
                    header: 'Choice',
                    question: 'Continue with the change?',
                    options: [
                      { label: 'Continue', description: 'Keep working' },
                    ],
                  },
                ],
              },
            },
            {
              id: 'tool-before-error',
              turnId: 't-activity-boundaries',
              kind: 'tool_use',
              ts: 3,
              event: {
                kind: 'tool_use',
                name: 'Bash',
                input: { command: 'npm test' },
              },
            },
            {
              id: 'error-boundary',
              turnId: 't-activity-boundaries',
              kind: 'error',
              ts: 4,
              event: { kind: 'error', message: 'The command failed safely.' },
            },
            {
              id: 'tool-before-user',
              turnId: 't-activity-boundaries',
              kind: 'tool_use',
              ts: 5,
              event: {
                kind: 'tool_use',
                name: 'Read',
                input: { path: 'before-user.ts' },
              },
            },
            {
              id: 'user-boundary',
              turnId: 't-activity-boundaries',
              kind: 'user_message',
              ts: 6,
              event: {
                kind: 'user_message',
                text: 'Please keep this visible.',
              },
            },
            {
              id: 'tool-before-todo',
              turnId: 't-activity-boundaries',
              kind: 'tool_use',
              ts: 7,
              event: {
                kind: 'tool_use',
                name: 'Bash',
                input: { command: 'npm run typecheck' },
              },
            },
            {
              id: 'todo-boundary',
              turnId: 't-activity-boundaries',
              kind: 'todo_update',
              ts: 8,
              event: {
                kind: 'todo_update',
                todos: [
                  {
                    id: 'verify',
                    body: 'Verify the activity boundaries',
                    done: false,
                    source: 'agent',
                    status: 'in_progress',
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('question-card')).toHaveTextContent(
      'Continue with the change?',
    );
    expect(screen.getByTestId('error-card')).toHaveTextContent(
      'The command failed safely.',
    );
    expect(screen.getByTestId('chat-user-message')).toHaveTextContent(
      'Please keep this visible.',
    );
    expect(screen.getByTestId('todo-list')).toHaveTextContent(
      'Verify the activity boundaries',
    );
    expect(screen.getAllByTestId('model-activity')).toHaveLength(4);
    expect(screen.queryByTestId('tool-card')).not.toBeInTheDocument();
  });

  it('does not add a disclosure around a single model message', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-single-message',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-1',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'm1',
              turnId: 't-single-message',
              kind: 'text',
              ts: 1,
              event: { kind: 'text', delta: 'Only one response.' },
            },
          ],
        },
      ],
    };
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    const response = await screen.findByText('Only one response.');
    expect(response).toBeInTheDocument();
    expect(response).toHaveClass('text-md');
    expect(screen.queryByTestId('model-activity')).not.toBeInTheDocument();
  });

  it('opens mentioned files in a compact chat tab', async () => {
    const history: ChatHistory = {
      turns: [
        {
          id: 't-file-link',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-1',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'm1',
              turnId: 't-file-link',
              kind: 'text',
              ts: 1,
              event: {
                kind: 'text',
                delta: 'Updated `src/renderer/features/chat/ChatPanel.tsx`.',
              },
            },
          ],
        },
      ],
    };
    const api = installApi({
      history,
      files: {
        'src/renderer/features/chat/ChatPanel.tsx':
          'export function ChatPanel() {}',
      },
    });

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open src/renderer/features/chat/ChatPanel.tsx',
      }),
    );

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('workspace:readFile', {
        workspaceId: 'ws1',
        path: 'src/renderer/features/chat/ChatPanel.tsx',
      }),
    );
    expect(await screen.findByTestId('chat-file-viewer')).toHaveTextContent(
      'export function ChatPanel() {}',
    );
    expect(screen.getByTestId('chat-file-tab')).toHaveTextContent(
      'ChatPanel.tsx',
    );
  });

  it('reveals the displayed workspace file in Finder from its header pill', async () => {
    const path = 'src/renderer/features/chat/ChatPanel.tsx';
    const api = installApi({ files: { [path]: 'export const file = true;' } });
    render(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{ id: 71, workspaceId: 'ws1', path }}
      />,
    );

    const reveal = await screen.findByRole('button', {
      name: `Reveal ${path} in file manager`,
    });
    fireEvent.click(reveal);

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('file:revealInFinder', {
        source: 'workspace',
        workspaceId: 'ws1',
        path,
      }),
    );
    expect(screen.getByTestId('chat-file-viewer')).toHaveTextContent(
      'export const file = true;',
    );
  });

  it('selects file text and reads it aloud from the file-view header', async () => {
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      value: 'MacIntel',
    });
    const path = 'src/example.ts';
    const content = 'export const answer = 42;';
    const api = installApi({ files: { [path]: content } });
    render(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{ id: 72, workspaceId: 'ws1', path }}
      />,
    );

    await screen.findByTestId('chat-file-viewer');
    fireEvent.click(screen.getByRole('button', { name: 'Select file text' }));
    expect(window.getSelection()?.toString()).toBe(content);

    fireEvent.click(screen.getByRole('button', { name: 'Read file aloud' }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('speech:control', {
        action: 'start',
      }),
    );
    expect(
      screen.getByRole('button', { name: 'Stop reading file' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: `Close ${path}` }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('speech:control', {
        action: 'stop',
      }),
    );
  });

  it('offers Finder and absolute/relative path actions beside the displayed file name', async () => {
    const path = 'src/renderer/features/chat/ChatPanel.tsx';
    const api = installApi({ files: { [path]: 'export const file = true;' } });
    render(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{ id: 75, workspaceId: 'ws1', path }}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: `File actions for ${path}`,
      }),
    );
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: 'Open in Finder' }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Copy absolute path' }),
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('file:copyPath', {
        source: 'workspace',
        workspaceId: 'ws1',
        path,
        format: 'absolute',
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Copied absolute path',
    );

    fireEvent.click(
      screen.getByRole('button', { name: `File actions for ${path}` }),
    );
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Copy relative path' }),
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('file:copyPath', {
        source: 'workspace',
        workspaceId: 'ws1',
        path,
        format: 'relative',
      }),
    );
  });

  it('uses the Git panel comparison when opening a file in diff mode', async () => {
    const path = 'src/pending.ts';
    const api = installApi({
      files: { [path]: 'new value\n' },
      fileDiffs: {
        [path]: {
          path,
          oldContent: 'old value\n',
          newContent: 'new value\n',
          hunks: [
            {
              oldStart: 1,
              oldLines: 1,
              newStart: 1,
              newLines: 1,
              lines: ['-old value', '+new value'],
            },
          ],
        },
      },
    });

    render(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{
          id: 74,
          workspaceId: 'ws1',
          path,
          mode: 'diff',
          diffQuery: {
            targetRef: 'origin/main',
            scope: { kind: 'uncommitted' },
          },
        }}
      />,
    );

    await screen.findByTestId('chat-file-viewer');
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('diff:fileQuery', {
        workspaceId: 'ws1',
        targetRef: 'origin/main',
        scope: { kind: 'uncommitted' },
        path,
      }),
    );
    expect(api.invoke).not.toHaveBeenCalledWith('diff:file', {
      workspaceId: 'ws1',
      path,
    });
  });

  it('keeps the preview open and shows a non-blocking Finder error', async () => {
    const path = 'src/deleted.ts';
    installApi({
      files: { [path]: 'cached preview' },
      revealError: new Error('file no longer exists'),
    });
    render(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{ id: 72, workspaceId: 'ws1', path }}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: `Reveal ${path} in file manager`,
      }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'file no longer exists',
    );
    expect(screen.getByTestId('chat-file-viewer')).toHaveTextContent(
      'cached preview',
    );
  });

  it('routes displayed Claude plans through the confined plan reveal source', async () => {
    const path = '/Users/test/.claude/plans/release.md';
    const api = installApi({ plans: { [path]: '# Release plan' } });
    render(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{ id: 73, workspaceId: 'ws1', path }}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: `Reveal ${path} in file manager`,
      }),
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('file:revealInFinder', {
        source: 'plan',
        path,
      }),
    );

    fireEvent.click(
      screen.getByRole('button', { name: `File actions for ${path}` }),
    );
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Copy relative path' }),
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('file:copyPath', {
        source: 'plan',
        path,
        format: 'relative',
      }),
    );
  });

  it('resolves a summary basename from the full path used earlier in the turn', async () => {
    const fullPath = 'apps/backend/src/app/booking/approvals/Base.spec.ts';
    const history: ChatHistory = {
      turns: [
        {
          id: 't-summary-file-link',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'sess-1',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'edit-1',
              turnId: 't-summary-file-link',
              kind: 'file_edit',
              ts: 1,
              event: { kind: 'file_edit', path: fullPath, op: 'modify' },
            },
            {
              id: 'summary-1',
              turnId: 't-summary-file-link',
              kind: 'text',
              ts: 2,
              event: {
                kind: 'text',
                delta: 'Updated `Base.spec.ts` and verified the change.',
              },
            },
          ],
        },
      ],
    };
    const api = installApi({
      history,
      files: { [fullPath]: 'describe("approval", () => {});' },
    });

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Open Base.spec.ts' }),
    );

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('workspace:readFile', {
        workspaceId: 'ws1',
        path: fullPath,
      }),
    );
    expect(await screen.findByTestId('chat-file-viewer')).toHaveTextContent(
      'describe("approval", () => {});',
    );
  });

  it('does not replay an old file request after switching workspaces', async () => {
    const api = installApi({
      files: { 'src/old.ts': 'old workspace file' },
    });
    const request = {
      id: 1,
      workspaceId: 'ws1',
      path: 'src/old.ts',
      mode: 'edit' as const,
    };
    const { rerender } = render(
      <ChatPanel workspaceId="ws1" inspectFileRequest={request} />,
    );

    expect(await screen.findByTestId('chat-file-tab')).toHaveTextContent(
      'old.ts',
    );
    rerender(<ChatPanel workspaceId="ws2" inspectFileRequest={request} />);

    await waitFor(() =>
      expect(screen.queryByTestId('chat-file-tab')).not.toBeInTheDocument(),
    );
    expect(api.invoke).not.toHaveBeenCalledWith('workspace:readFile', {
      workspaceId: 'ws2',
      path: 'src/old.ts',
    });
  });

  it('renders Markdown files as human-readable documents', async () => {
    installApi({
      files: {
        'docs/README.md':
          '# Getting started\n\nThis is **important**.\n\n- First step\n- Second step',
      },
    });
    const request = {
      id: 3,
      workspaceId: 'ws1',
      path: 'docs/README.md',
      mode: 'edit' as const,
    };

    render(<ChatPanel workspaceId="ws1" inspectFileRequest={request} />);

    const document = await screen.findByTestId('chat-markdown-viewer');
    expect(document).toHaveTextContent('Getting started');
    expect(document).toHaveTextContent('This is important.');
    expect(document.querySelector('h1')).toHaveTextContent('Getting started');
    expect(document.querySelectorAll('li')).toHaveLength(2);
  });

  it('lets Markdown previews grow to the full file-viewer width', async () => {
    installApi({ files: { 'reports/review.md': '# Review\n\nWide content' } });

    render(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{
          id: 4,
          workspaceId: 'ws1',
          path: 'reports/review.md',
          mode: 'edit',
        }}
      />,
    );

    const viewer = await screen.findByTestId('chat-file-viewer');
    const document = screen.getByTestId('chat-markdown-viewer');
    const content = screen.getByTestId('chat-markdown-content');

    expect(viewer).toHaveClass('min-w-0');
    expect(document).toHaveClass('min-w-0');
    expect(content).toHaveClass('w-full', 'min-w-0');
    expect(content).not.toHaveClass('max-w-3xl');
  });

  it('restores the selected chat context after closing a file preview', async () => {
    installApi({ files: { 'src/context.ts': 'export const context = true;' } });
    const { rerender } = render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('chat-new'));
    const selectedContext = await screen.findByTestId('chat-context-tab');
    expect(selectedContext).toHaveAttribute('aria-selected', 'true');

    rerender(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{
          id: 5,
          workspaceId: 'ws1',
          path: 'src/context.ts',
          mode: 'edit',
        }}
      />,
    );
    await screen.findByTestId('chat-file-viewer');

    fireEvent.click(
      screen.getByRole('button', { name: 'Close src/context.ts' }),
    );

    expect(screen.getByTestId('chat-context-tab')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('chat-tab')).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('does not reopen a closed file when returning to its workspace', async () => {
    const api = installApi({
      files: { 'src/closed.ts': 'closed workspace file' },
    });
    const request = {
      id: 2,
      workspaceId: 'ws1',
      path: 'src/closed.ts',
      mode: 'edit' as const,
    };
    const { rerender } = render(
      <ChatPanel workspaceId="ws1" inspectFileRequest={request} />,
    );

    await screen.findByTestId('chat-file-tab');
    fireEvent.click(
      screen.getByRole('button', { name: 'Close src/closed.ts' }),
    );
    expect(screen.queryByTestId('chat-file-tab')).not.toBeInTheDocument();

    rerender(<ChatPanel workspaceId="ws2" inspectFileRequest={request} />);
    rerender(<ChatPanel workspaceId="ws1" inspectFileRequest={request} />);

    await waitFor(() =>
      expect(screen.queryByTestId('chat-file-tab')).not.toBeInTheDocument(),
    );
    expect(
      api.invoke.mock.calls.filter(
        ([channel]) => channel === 'workspace:readFile',
      ),
    ).toHaveLength(1);
  });

  it('uses the plus button to open a new context without clearing the current one', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'codex-gpt-5-6-terra',
      defaultEffort: 'medium',
    });
    const api = installApi({});

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('chat-new'));

    expect(await screen.findByTestId('chat-context-tab')).toHaveTextContent(
      'Untitled',
    );
    expect(screen.getByTestId('chat-context-tab')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(api.invoke).not.toHaveBeenCalledWith('chat:clear', {
      workspaceId: 'ws1',
    });

    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Start a separate task' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({
          workspaceId: 'ws1',
          prompt: 'Start a separate task',
          sessionId: null,
          harness: 'codex',
          model: 'gpt-5.6-terra',
        }),
        expect.any(Function),
        expect.objectContaining({ id: expect.any(String) }),
      ),
    );
  });

  it('names an Untitled tab from its first message and restores the persisted label', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 'first-message-turn',
          sessionId: 'first-message-session',
          mode: 'default',
        });
        onChunk({ kind: 'event', event: { kind: 'turn_end' } });
        return Promise.resolve();
      },
    );
    const api = installApi({ stream });
    const { rerender } = render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('chat-tab')).toHaveTextContent('Untitled');
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: {
        value: 'Investigate mobile trips performance across backend services',
      },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() =>
      expect(screen.getByTestId('chat-tab')).toHaveTextContent(
        'Investigate mobile trips performance…',
      ),
    );
    expect(api.invoke).toHaveBeenCalledWith('chat:contexts:rename', {
      contextId: expect.any(String),
      label: 'Investigate mobile trips performance…',
    });

    rerender(<ChatPanel workspaceId="ws2" />);
    await waitFor(() =>
      expect(screen.getByTestId('chat-tab')).toHaveTextContent('Untitled'),
    );
    rerender(<ChatPanel workspaceId="ws1" />);
    await waitFor(() =>
      expect(screen.getByTestId('chat-tab')).toHaveTextContent(
        'Investigate mobile trips performance…',
      ),
    );
  });

  it('does not replace an explicit tab name when the first message is sent', async () => {
    const api = installApi({});
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Rename Untitled' }),
    );
    const nameInput = screen.getByTestId('chat-context-name-input');
    fireEvent.change(nameInput, { target: { value: 'API cleanup' } });
    fireEvent.keyDown(nameInput, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('chat-tab')).toHaveTextContent('API cleanup'),
    );

    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Investigate mobile trips performance' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(screen.getByTestId('chat-tab')).toHaveTextContent('API cleanup');
    expect(
      api.invoke.mock.calls.filter(
        ([channel]) => channel === 'chat:contexts:rename',
      ),
    ).toEqual([
      [
        'chat:contexts:rename',
        { contextId: expect.any(String), label: 'API cleanup' },
      ],
    ]);
  });

  it('preserves a separate unsent draft for each manual chat context', async () => {
    installApi({});
    render(<ChatPanel workspaceId="ws1" />);

    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'draft for first tab' } });

    fireEvent.click(screen.getByTestId('chat-new'));
    await screen.findByTestId('chat-context-tab');
    expect(screen.getByTestId('composer-input')).toHaveValue('');
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'draft for second tab' },
    });

    fireEvent.click(
      within(screen.getByTestId('chat-tab')).getByRole('button', {
        name: 'Untitled',
      }),
    );
    expect(screen.getByTestId('composer-input')).toHaveValue(
      'draft for first tab',
    );

    fireEvent.click(
      within(screen.getByTestId('chat-context-tab')).getByRole('button', {
        name: 'Untitled',
      }),
    );
    expect(screen.getByTestId('composer-input')).toHaveValue(
      'draft for second tab',
    );
  });

  it('defaults every new context to regular mode while preserving explicit context-local plan mode', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      planMode: true,
    });
    installApi({});

    render(<ChatPanel workspaceId="ws1" />);

    const initialPlanButton = await screen.findByTestId('composer-plan');
    expect(initialPlanButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(initialPlanButton);
    expect(initialPlanButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('chat-new'));
    expect(await screen.findByTestId('chat-context-tab')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(
      within(screen.getByTestId('chat-tab')).getByRole('button', {
        name: 'Untitled',
      }),
    );
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(
      within(screen.getByTestId('chat-context-tab')).getByRole('button', {
        name: 'Untitled',
      }),
    );
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('isolates and restores explicit plan mode when switching workspaces', async () => {
    installApi({});
    const { rerender } = render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-plan'));
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    rerender(<ChatPanel workspaceId="ws2" />);
    await waitFor(() =>
      expect(screen.getByTestId('composer-plan')).toHaveAttribute(
        'aria-pressed',
        'false',
      ),
    );

    rerender(<ChatPanel workspaceId="ws1" />);
    await waitFor(() =>
      expect(screen.getByTestId('composer-plan')).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
  });

  it('starts the replacement for a closed final context with plan mode off', async () => {
    installApi({});
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-plan'));
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(screen.getByTestId('chat-context-close-0'));

    await waitFor(() =>
      expect(screen.getByTestId('composer-plan')).toHaveAttribute(
        'aria-pressed',
        'false',
      ),
    );
  });

  it('clears cached plan mode when switching to a harness without plan support', async () => {
    const stream = vi.fn(() => Promise.resolve());
    const api = installApi({ stream });
    useHarnessStore.setState({
      infoById: {
        claude_code: HARNESS_LIST[0],
        cursor: CURSOR_HARNESS,
      },
      loaded: true,
      loading: false,
    });
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-plan'));
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(screen.getByTestId('composer-model'));
    fireEvent.click(
      await screen.findByTestId('composer-model-option-cursor-default'),
    );
    await waitFor(() => {
      expect(screen.getByTestId('composer-plan')).toBeDisabled();
      expect(screen.getByTestId('composer-plan')).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });

    fireEvent.click(screen.getByTestId('composer-model'));
    fireEvent.click(
      await screen.findByTestId('composer-model-option-claude-opus-5-5'),
    );
    expect(screen.getByTestId('composer-plan')).not.toBeDisabled();
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(screen.getByTestId('composer-model'));
    fireEvent.click(
      await screen.findByTestId('composer-model-option-cursor-default'),
    );
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Continue without plan mode' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({
          harness: 'cursor',
          mode: 'default',
          prompt: 'Continue without plan mode',
        }),
        expect.any(Function),
        expect.anything(),
      ),
    );
  });

  it('closes a chat context and selects a remaining context', async () => {
    installApi({});
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('chat-new'));
    expect(await screen.findByTestId('chat-context-tab')).toHaveTextContent(
      'Untitled',
    );

    fireEvent.click(screen.getByTestId('chat-context-close-1'));

    await waitFor(() =>
      expect(screen.queryByTestId('chat-context-tab')).toBeNull(),
    );
    expect(screen.getByTestId('chat-tab')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.click(screen.getByTestId('chat-context-close-0'));

    expect(screen.getByTestId('chat-tab')).toHaveTextContent('Untitled');
    expect(screen.getByTestId('chat-tab')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(
      screen.getByRole('button', { name: 'Close Untitled' }),
    ).toBeInTheDocument();
  });

  it('warns that session work will be lost and keeps the tab when close is cancelled', async () => {
    const api = installApi({});
    vi.mocked(window.confirm).mockReturnValue(false);
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('chat-context-close-0'));

    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringContaining('All work in this session will be lost'),
    );
    expect(api.invoke).not.toHaveBeenCalledWith('chat:contexts:close', {
      contextId: 'ctx-ws1-1',
    });
    expect(screen.getByTestId('chat-tab')).toBeInTheDocument();
  });

  it('renames a chat context inline', async () => {
    installApi({});
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Rename Untitled' }),
    );
    const input = screen.getByTestId('chat-context-name-input');
    fireEvent.change(input, { target: { value: 'API cleanup' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    // `finishRenameContext` is async (it round-trips `chat:contexts:rename` before
    // adopting the new label locally) — wait for that to settle rather than asserting
    // synchronously right after the keydown.
    await waitFor(() =>
      expect(screen.getByTestId('chat-tab')).toHaveTextContent('API cleanup'),
    );
    expect(
      screen.getByRole('button', { name: 'Rename API cleanup' }),
    ).toBeInTheDocument();
  });
});

describe('turn footer actions', () => {
  function twoTurnHistory(): ChatHistory {
    return {
      turns: [
        {
          id: 'turn-old',
          workspaceId: 'ws1',
          idx: 0,
          status: 'completed',
          sessionId: 'session-old',
          mode: 'default',
          startedAt: 1,
          endedAt: 2,
          inputTokens: null,
          outputTokens: null,
          harness: 'claude_code',
          model: 'claude-fable-5',
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'old-user',
              turnId: 'turn-old',
              kind: 'user_message',
              ts: 1,
              event: { kind: 'user_message', text: 'private user prompt' },
            },
            {
              id: 'old-text',
              turnId: 'turn-old',
              kind: 'text',
              ts: 2,
              event: {
                kind: 'text',
                delta:
                  '**Older answer**\n\nVisible only.<harness_knowledge_proposal>secret</harness_knowledge_proposal>',
              },
            },
          ],
        },
        {
          id: 'turn-latest',
          workspaceId: 'ws1',
          idx: 1,
          status: 'completed',
          sessionId: 'session-latest',
          mode: 'default',
          startedAt: 3,
          endedAt: 4,
          inputTokens: null,
          outputTokens: null,
          harness: 'claude_code',
          model: 'claude-fable-5',
          contextId: 'ctx-ws1-1',
          events: [
            {
              id: 'latest-text',
              turnId: 'turn-latest',
              kind: 'text',
              ts: 4,
              event: { kind: 'text', delta: 'Latest answer.' },
            },
          ],
        },
      ],
    };
  }

  it('keeps copy and read aloud on history but offers fork only on the latest resumable turn', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    installApi({ history: twoTurnHistory() });

    render(<ChatPanel workspaceId="ws1" />);

    expect(
      await screen.findAllByRole('button', { name: 'Copy response' }),
    ).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Read aloud' })).toHaveLength(
      2,
    );
    expect(
      screen.getAllByRole('button', { name: 'Fork from here' }),
    ).toHaveLength(1);

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Copy response' })[0],
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        '**Older answer**\n\nVisible only.',
      ),
    );
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('selects only the rendered assistant response from its dedicated action', async () => {
    installApi({ history: twoTurnHistory() });
    render(<ChatPanel workspaceId="ws1" />);

    const selectButtons = await screen.findAllByRole('button', {
      name: 'Select response text',
    });
    fireEvent.click(selectButtons[0]);

    expect(window.getSelection()?.toString()).toContain('Older answer');
    expect(window.getSelection()?.toString()).toContain('Visible only.');
    expect(window.getSelection()?.toString()).not.toContain(
      'private user prompt',
    );
    expect(window.getSelection()?.toString()).not.toContain('secret');
    expect(
      await screen.findByText('Response text selected'),
    ).toBeInTheDocument();
  });

  it('creates and selects a durable fork without starting a model turn', async () => {
    const api = installApi({ history: twoTurnHistory() });
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Fork from here' }),
    );

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('chat:contexts:fork', {
        workspaceId: 'ws1',
        turnId: 'turn-latest',
      }),
    );
    expect(
      await screen.findByRole('tab', { name: /Forked chat/i }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(api.stream).not.toHaveBeenCalled();
  });

  it('consumes the local fork flag after first send and keeps it consumed after clear and remount', async () => {
    let turnSequence = 0;
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        const turnId = `fork-turn-${++turnSequence}`;
        onChunk({
          kind: 'started',
          turnId,
          sessionId: `fork-session-${turnSequence}`,
          mode: 'default',
        });
        onChunk({ kind: 'event', event: { kind: 'turn_end' } });
        return Promise.resolve();
      },
    );
    const api = installApi({
      history: twoTurnHistory(),
      stream,
      persistForkConsumption: true,
      slashCommands: [
        {
          name: 'clear',
          template: 'Clear the current chat transcript and context.',
          description: 'Clear chat history and context',
        },
      ],
    });
    const { rerender } = render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Fork from here' }),
    );
    const send = async (prompt: string, expectedCalls: number) => {
      fireEvent.change(await screen.findByTestId('composer-input'), {
        target: { value: prompt },
      });
      fireEvent.click(screen.getByTestId('composer-send'));
      await waitFor(() =>
        expect(api.stream).toHaveBeenCalledTimes(expectedCalls),
      );
    };

    await send('First fork attempt', 1);
    expect(api.stream.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        sessionId: 'session-latest',
        forkSession: true,
      }),
    );

    const input = screen.getByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/clear' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', shiftKey: false });
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('chat:clearContext', {
        workspaceId: 'ws1',
        contextId: 'ctx-ws1-2',
      }),
    );

    await send('Retry after clear', 2);
    expect(api.stream.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({ forkSession: false }),
    );
    expect(api.stream.mock.calls[1]?.[1]).not.toEqual(
      expect.objectContaining({ sessionId: 'session-latest' }),
    );

    rerender(<ChatPanel workspaceId="ws2" />);
    await screen.findByTestId('chat-tab');
    rerender(<ChatPanel workspaceId="ws1" />);
    await send('After remount', 3);
    expect(api.stream.mock.calls[2]?.[1]).toEqual(
      expect.objectContaining({ forkSession: false }),
    );
    expect(api.stream.mock.calls[2]?.[1]).not.toEqual(
      expect.objectContaining({ sessionId: 'session-latest' }),
    );
  });

  it('does not store or resume the source when a fork starts without a child session id', async () => {
    const history = twoTurnHistory();
    history.turns[1]!.sessionId = 'source-session';
    let turnSequence = 0;
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        turnSequence += 1;
        onChunk({
          kind: 'started',
          turnId: `fork-no-child-${turnSequence}`,
          // IPC must sanitize a provider handle that merely echoed source-session.
          sessionId: turnSequence === 1 ? '' : 'new-normal-session',
          mode: 'default',
        });
        onChunk({ kind: 'event', event: { kind: 'turn_end' } });
        return Promise.resolve();
      },
    );
    const api = installApi({
      history,
      stream,
      persistForkConsumption: true,
    });
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Fork from here' }),
    );
    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'Attempt child fork' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(api.stream).toHaveBeenCalledTimes(1));

    const forkTurn = useChatStore
      .getState()
      .byWorkspace.ws1?.find((turn) => turn.turnId === 'fork-no-child-1');
    expect(forkTurn?.sessionId).not.toBe('source-session');

    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Continue without resuming the branch point' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(api.stream).toHaveBeenCalledTimes(2));

    expect(api.stream.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({ forkSession: false }),
    );
    expect(api.stream.mock.calls[1]?.[1]).not.toEqual(
      expect.objectContaining({ sessionId: 'source-session' }),
    );
  });

  it('moves response actions into Plan Ready and omits fork', async () => {
    const history = twoTurnHistory();
    history.turns = [
      {
        ...history.turns[1],
        id: 'turn-plan',
        mode: 'plan',
        events: [
          {
            id: 'plan-text',
            turnId: 'turn-plan',
            kind: 'text',
            ts: 4,
            event: {
              kind: 'text',
              delta: '# Implementation plan\n\n1. Add the footer.',
            },
          },
        ],
      },
    ];
    installApi({ history });

    render(<ChatPanel workspaceId="ws1" />);

    const approval = await screen.findByTestId('plan-approval');
    const actions = await screen.findByTestId('turn-actions');
    expect(approval).toContainElement(actions);
    expect(
      within(actions).getByRole('button', { name: 'Copy response' }),
    ).toBeInTheDocument();
    expect(
      within(actions).getByRole('button', { name: 'Read aloud' }),
    ).toBeInTheDocument();
    expect(
      within(actions).getByRole('button', { name: 'Select response text' }),
    ).toBeInTheDocument();
    expect(
      within(approval).queryByRole('button', { name: 'Fork from here' }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByTestId('turn-actions')).toHaveLength(1);
  });
});

/**
 * A tiny fake backend for the two regression tests below: `stream` (the `turn:start`
 * mock) persists each sent turn — tagged with whatever `contextId` the call carried —
 * into an in-memory per-workspace history, and `chat:history` reads it back. This is
 * what makes a simulated remount (rerender with a different, then the original,
 * `workspaceId`) meaningfully exercise the fix: `useChat`'s hydrate effect re-fetches
 * `chat:history` on every workspace change and overwrites the in-store transcript, so
 * unless the "backend" actually remembers each turn's `contextId`, returning to the
 * original tab bar would have nothing to prove was preserved.
 */
function createBackendChatMock(): {
  stream: ApiStub['stream'];
  history: (req: { workspaceId: string }) => ChatHistory;
} {
  const turnsByWorkspace: Record<string, ChatHistory['turns']> = {};
  let seq = 0;

  const stream = vi.fn(
    (
      _channel: string,
      arg: unknown,
      onChunk: (chunk: TurnStreamChunk) => void,
    ) => {
      const { workspaceId, prompt, contextId } = arg as {
        workspaceId: string;
        prompt: string;
        contextId?: string;
      };
      const turnId = `turn-${seq++}`;
      const replyText = `Reply to ${prompt}`;
      onChunk({
        kind: 'started',
        turnId,
        sessionId: `sess-${turnId}`,
        mode: 'default',
      });
      onChunk({ kind: 'event', event: { kind: 'text', delta: replyText } });
      onChunk({ kind: 'event', event: { kind: 'turn_end', usage: {} } });

      const list = (turnsByWorkspace[workspaceId] ??= []);
      list.push({
        id: turnId,
        workspaceId,
        idx: list.length,
        status: 'completed',
        sessionId: `sess-${turnId}`,
        mode: 'default',
        startedAt: 0,
        endedAt: 1,
        inputTokens: null,
        outputTokens: null,
        contextId,
        events: [
          {
            id: `${turnId}-u`,
            turnId,
            kind: 'user_message',
            ts: 0,
            event: { kind: 'user_message', text: prompt },
          },
          {
            id: `${turnId}-t`,
            turnId,
            kind: 'text',
            ts: 1,
            event: { kind: 'text', delta: replyText },
          },
        ],
      });
      return Promise.resolve();
    },
  );

  return {
    stream,
    history: (req) => ({ turns: turnsByWorkspace[req.workspaceId] ?? [] }),
  };
}

describe('ChatPanel manual tab persistence (regression)', () => {
  it('keeps two manual tabs and their distinct turn histories un-merged across a workspace switch and back', async () => {
    const backend = createBackendChatMock();
    const api = installApi({
      stream: backend.stream,
      history: backend.history,
    });

    const { rerender } = render(<ChatPanel workspaceId="ws1" />);

    // Send in the default tab.
    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'First tab message' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    expect(
      await screen.findByText('Reply to First tab message'),
    ).toBeInTheDocument();

    // Open a second tab and send a different message in it.
    fireEvent.click(await screen.findByTestId('chat-new'));
    await screen.findByTestId('chat-context-tab');
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Second tab message' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    expect(
      await screen.findByText('Reply to Second tab message'),
    ).toBeInTheDocument();

    // The two sends must have been filed under two DIFFERENT persisted contexts — the
    // actual mechanism the fix relies on.
    const startCalls = api.stream.mock.calls;
    expect(startCalls).toHaveLength(2);
    const contextIds = startCalls.map(
      ([, arg]) => (arg as { contextId?: string }).contextId,
    );
    expect(contextIds[0]).toBeTruthy();
    expect(contextIds[1]).toBeTruthy();
    expect(contextIds[0]).not.toBe(contextIds[1]);

    // Simulate switching away and back to the SAME workspace (the reported bug: this
    // used to reset the tab bar to a single default tab and dump every turn into it).
    rerender(<ChatPanel workspaceId="ws2" />);
    rerender(<ChatPanel workspaceId="ws1" />);

    // Both tabs must still exist.
    const tab1 = await screen.findByTestId('chat-tab');
    const tab2 = await screen.findByTestId('chat-context-tab');

    // Returning to a workspace restores the last selected context, not the first tab.
    expect(tab2).toHaveAttribute('aria-selected', 'true');
    expect(tab1).toHaveAttribute('aria-selected', 'false');

    // Tab 1's history is intact and NOT merged with tab 2's.
    fireEvent.click(
      within(tab1).getByRole('button', { name: 'First tab message' }),
    );
    expect(
      await screen.findByText('Reply to First tab message'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Reply to Second tab message'),
    ).not.toBeInTheDocument();

    // Tab 2's history is intact and NOT merged with tab 1's.
    fireEvent.click(
      within(tab2).getByRole('button', { name: 'Second tab message' }),
    );
    expect(
      await screen.findByText('Reply to Second tab message'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Reply to First tab message'),
    ).not.toBeInTheDocument();
  });

  it('closing one tab removes only that tab from the bar and only its turns from history', async () => {
    const backend = createBackendChatMock();
    installApi({ stream: backend.stream, history: backend.history });

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'First tab message' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    expect(
      await screen.findByText('Reply to First tab message'),
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('chat-new'));
    await screen.findByTestId('chat-context-tab');
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Second tab message' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    expect(
      await screen.findByText('Reply to Second tab message'),
    ).toBeInTheDocument();

    // Close the second tab.
    fireEvent.click(screen.getByTestId('chat-context-close-1'));
    await waitFor(() =>
      expect(screen.queryByTestId('chat-context-tab')).toBeNull(),
    );

    // The remaining (first) tab is selected and shows only its own history.
    expect(screen.getByTestId('chat-tab')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(
      await screen.findByText('Reply to First tab message'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Reply to Second tab message'),
    ).not.toBeInTheDocument();

    // Closing the last remaining tab replaces it with a fresh, empty 'Untitled' tab —
    // no leftover messages from either closed tab.
    fireEvent.click(screen.getByTestId('chat-context-close-0'));
    await waitFor(() =>
      expect(screen.getByTestId('chat-tab')).toHaveTextContent('Untitled'),
    );
    expect(
      screen.queryByText('Reply to First tab message'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Reply to Second tab message'),
    ).not.toBeInTheDocument();
  });

  it('disables the composer instead of sending an unowned, permanently-invisible turn when bootstrapping tabs fails', async () => {
    const api = installApi({});
    const original = api.invoke.getMockImplementation();
    if (!original)
      throw new Error('installApi must provide a default invoke impl');
    api.invoke.mockImplementation((channel: string, req?: unknown) =>
      channel === 'chat:contexts:list'
        ? Promise.reject(new Error('list failed'))
        : original(channel, req),
    );

    render(<ChatPanel workspaceId="ws1" />);

    // No tab ever loads, so there is no `contextId` a sent turn could be filed under —
    // sending here would persist a turn with `context_id = NULL`, which (per migration
    // 0016's invariant) is indistinguishable from "its tab was explicitly closed" and so
    // would never be shown in any tab again. The composer must refuse to send instead.
    const input = await screen.findByTestId('composer-input');
    expect(input).toBeDisabled();
    expect(screen.getByTestId('composer-send')).toBeDisabled();
    expect(api.stream).not.toHaveBeenCalled();
  });
});

describe('ChatPanel streaming', () => {
  it('navigates all sent text with ArrowUp and ArrowDown', async () => {
    installApi({});
    render(<ChatPanel workspaceId="ws1" />);

    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'First request' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(useChatStore.getState().busyByWorkspace['ws1']).toBe(false),
    );
    fireEvent.change(input, { target: { value: 'Second request' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input).toHaveValue('Second request');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input).toHaveValue('First request');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input).toHaveValue('First request');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveValue('Second request');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveValue('');
  });

  it('updates estimated context usage while the model is still streaming', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (c: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 't-live-usage',
          sessionId: 'sess-live-usage',
          mode: 'default',
        });
        onChunk({
          kind: 'event',
          event: {
            kind: 'text',
            delta: 'This response is arriving incrementally from the model.',
          },
        });
        return Promise.resolve();
      },
    );
    installApi({ stream });
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'Explain this code' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() =>
      expect(screen.getByTestId('composer-context')).toHaveTextContent(
        /^≈[1-9]\d*$/,
      ),
    );
    fireEvent.click(screen.getByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(popover).not.toHaveTextContent('0/1.0M');
    expect(popover).toHaveTextContent(/estimated/i);
  });

  it('keeps the first Claude input without double charging and replaces stale usage at compaction', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-opus-5-5',
    });
    let finish!: () => void;
    let emit!: (chunk: TurnStreamChunk) => void;
    const checkpoint = (usage: Usage) =>
      act(() =>
        emit({ kind: 'event', event: { kind: 'context_usage', usage } }),
      );
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        emit = onChunk;
        onChunk({
          kind: 'started',
          turnId: 'startup',
          sessionId: 'startup',
          mode: 'default',
        });
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
    );
    installApi({ stream });
    render(<ChatPanel workspaceId="ws1" />);
    const context = await screen.findByTestId('composer-context');
    expect(context).toHaveTextContent('—');
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Hello' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(emit).toBeDefined());
    const cost = () => screen.getByTestId('composer-cost').textContent;
    const before = cost();
    checkpoint({ inputTokens: 12_000, inputOnly: true });
    await waitFor(() => expect(context).toHaveTextContent('12.0k'));
    expect(cost()).toBe(before);
    const completed = { inputTokens: 12_000, outputTokens: 500 };
    checkpoint(completed);
    await waitFor(() => expect(context).toHaveTextContent('12.5k'));
    const price = calculateTurnBilling(
      'claude_code',
      'claude-opus-5-5',
      completed,
    )!;
    await waitFor(() => expect(cost()).toBe(formatUsdMicros(price.costMicros)));

    act(() =>
      emit({ kind: 'event', event: { kind: 'text', delta: 'a'.repeat(800) } }),
    );
    checkpoint({ inputTokens: 367_000, inputOnly: true });
    await waitFor(() => expect(context).toHaveTextContent('367.0k'));
    checkpoint({ inputTokens: 367_000, outputTokens: 200 });
    act(() =>
      emit({
        kind: 'event',
        event: {
          kind: 'context_compaction',
          trigger: 'auto',
          preTokens: 367_200,
          postTokens: 23_100,
          cumulativeDroppedTokens: 344_100,
        },
      }),
    );
    await waitFor(() => expect(context).toHaveTextContent('23.1k'));
    fireEvent.click(context);
    const popover = screen.getByTestId('composer-context-popover');
    expect(
      within(popover).getByText('First request input').parentElement,
    ).toHaveTextContent((12_000).toLocaleString());
    checkpoint({ inputTokens: 24_000, outputTokens: 100 });
    await waitFor(() => expect(context).toHaveTextContent('24.1k'));
    // Claude can emit an empty usage record for a local command such as /context.
    checkpoint({ inputTokens: 0, outputTokens: 0 });
    expect(context).toHaveTextContent('24.1k');
    await act(async () => {
      emit({ kind: 'event', event: { kind: 'turn_end' } });
      finish();
    });
  });

  it('renders live compaction identically and updates the context popover', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-fable-5',
    });
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (c: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 't-live-compaction',
          sessionId: 'sess-live-compaction',
          mode: 'default',
        });
        onChunk({
          kind: 'event',
          event: {
            kind: 'context_compaction',
            trigger: 'auto',
            preTokens: 167_166,
            postTokens: 23_170,
            cumulativeDroppedTokens: 143_996,
            durationMs: 88_049,
          },
        });
        onChunk({
          kind: 'event',
          event: {
            kind: 'context_usage',
            usage: { inputTokens: 23_170, outputTokens: 0 },
          },
        });
        onChunk({ kind: 'event', event: { kind: 'turn_end' } });
        return Promise.resolve();
      },
    );
    installApi({ stream });
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'Continue after compaction' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    expect(
      await screen.findByTestId('context-compaction-event'),
    ).toHaveTextContent('Context compacted automatically · 167.2k → 23.2k');
    fireEvent.click(screen.getByTestId('composer-context'));
    const popover = screen.getByTestId('composer-context-popover');
    expect(
      within(popover).getByText('Compactions').parentElement,
    ).toHaveTextContent('1');
    expect(popover).toHaveTextContent('167.2k → 23.2k');
  });

  it('streams a turn: started + text + turn_end render, then completes', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (c: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 't1',
          sessionId: 'sess-1',
          mode: 'default',
        });
        onChunk({
          kind: 'event',
          event: { kind: 'text', delta: 'Streaming ' },
        });
        onChunk({ kind: 'event', event: { kind: 'text', delta: 'reply' } });
        onChunk({ kind: 'event', event: { kind: 'turn_end', usage: {} } });
        return Promise.resolve();
      },
    );
    installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);

    // Wait for hydration (harness:list + empty history) to settle, then send.
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'hi there' } });
    fireEvent.click(screen.getByTestId('composer-send'));

    expect(await screen.findByTestId('chat-user-message')).toHaveTextContent(
      'hi there',
    );
    expect(await screen.findByText('Streaming reply')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('turn-divider')).toHaveAttribute(
        'data-status',
        'completed',
      ),
    );
  });

  it('updates the API cost progressively from live usage checkpoints', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-opus-5-5',
    });
    let emit: ((chunk: TurnStreamChunk) => void) | undefined;
    let finish: (() => void) | undefined;
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        emit = onChunk;
        onChunk({
          kind: 'started',
          turnId: 'progressive-cost-turn',
          sessionId: 'progressive-cost-session',
          mode: 'default',
        });
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
    );
    installApi({ stream });
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'Track this turn cost' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    expect(screen.getByTestId('composer-cost')).toHaveTextContent('$0');
    act(() => {
      emit?.({
        kind: 'event',
        event: {
          kind: 'context_usage',
          usage: { inputTokens: 1_000, outputTokens: 100 },
        },
      });
    });
    await waitFor(() =>
      expect(screen.getByTestId('composer-cost')).toHaveTextContent(
        formatUsdMicros(
          calculateTurnBilling('claude_code', 'claude-opus-5-5', {
            inputTokens: 1_000,
            outputTokens: 100,
          })!.costMicros,
        ),
      ),
    );
    const firstEstimate = screen.getByTestId('composer-cost').textContent;

    act(() => {
      emit?.({
        kind: 'event',
        event: {
          kind: 'context_usage',
          usage: { inputTokens: 2_000, outputTokens: 200 },
        },
      });
    });
    await waitFor(() =>
      expect(screen.getByTestId('composer-cost').textContent).not.toBe(
        firstEstimate,
      ),
    );

    act(() => {
      emit?.({
        kind: 'event',
        event: {
          kind: 'turn_end',
          usage: { inputTokens: 3_500, outputTokens: 350 },
        },
      });
      finish?.();
    });
    await waitFor(() =>
      expect(screen.getByTestId('turn-divider')).toHaveAttribute(
        'data-status',
        'completed',
      ),
    );
    expect(screen.getByTestId('composer-cost')).toHaveTextContent(
      formatUsdMicros(
        calculateTurnBilling('claude_code', 'claude-opus-5-5', {
          inputTokens: 3_500,
          outputTokens: 350,
        })!.costMicros,
      ),
    );
  });

  it.each(['queue', 'stop and send', 'cancel', 'edit', 'finish'] as const)(
    'handles a feedback request during an active turn (%s)',
    async (action) => {
      let finish!: () => void;
      const stream = vi.fn(
        (
          _channel: string,
          _arg: unknown,
          emit: (chunk: TurnStreamChunk) => void,
        ) => {
          emit({
            kind: 'started',
            turnId: 'waiting',
            sessionId: 'same-session',
            mode: 'default',
          });
          emit({
            kind: 'event',
            event: {
              kind: 'text',
              delta: 'Reply "ready" when you are at your browser.',
            },
          });
          return new Promise<void>((resolve) => {
            finish = () => {
              emit({ kind: 'event', event: { kind: 'turn_end' } });
              resolve();
            };
          });
        },
      );
      const api = installApi({ stream });
      render(<ChatPanel workspaceId="ws1" />);
      const input = await screen.findByTestId('composer-input');
      fireEvent.change(input, { target: { value: 'work' } });
      fireEvent.click(screen.getByTestId('composer-send'));
      await screen.findByTestId('composer-interrupt');
      fireEvent.change(input, { target: { value: 'ready' } });
      if (action === 'finish') {
        const confirm = vi
          .spyOn(window, 'confirm')
          .mockReturnValueOnce(false)
          .mockReturnValueOnce(true);
        try {
          const button = await screen.findByRole('button', {
            name: 'Finish turn',
          });
          fireEvent.click(button);
          expect(api.invoke).not.toHaveBeenCalledWith(
            'turn:finishContext',
            expect.anything(),
          );
          fireEvent.click(button);
          expect(api.invoke).toHaveBeenCalledWith('turn:finishContext', {
            workspaceId: 'ws1',
            contextId: 'ctx-ws1-1',
            turnId: 'waiting',
          });
          await act(async () => finish());
          expect(
            screen.queryByRole('button', { name: 'Finish turn' }),
          ).not.toBeInTheDocument();
          expect(screen.getByTestId('composer-send')).toBeEnabled();
          expect(input).toHaveValue('ready');
          expect(stream).toHaveBeenCalledTimes(1);
        } finally {
          confirm.mockRestore();
        }
        return;
      }
      if (action === 'stop and send') {
        fireEvent.click(
          await screen.findByRole('button', { name: 'Stop & send' }),
        );
        expect(api.invoke).toHaveBeenCalledWith('turn:interruptContext', {
          workspaceId: 'ws1',
          contextId: 'ctx-ws1-1',
        });
      } else {
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(api.invoke).not.toHaveBeenCalledWith(
          'turn:interruptContext',
          expect.anything(),
        );
      }
      expect(stream).toHaveBeenCalledTimes(1);
      const cancel = await screen.findByText('Cancel reply');
      if (action === 'cancel') fireEvent.click(cancel);
      if (action === 'edit')
        fireEvent.change(input, { target: { value: 'not ready' } });
      await act(async () => finish());
      if (action === 'cancel' || action === 'edit') {
        expect(stream).toHaveBeenCalledTimes(1);
        expect(input).toHaveValue(action === 'edit' ? 'not ready' : 'ready');
      } else {
        expect(stream).toHaveBeenCalledTimes(2);
        expect(stream.mock.calls[1]?.[1]).toMatchObject({
          workspaceId: 'ws1',
          contextId: 'ctx-ws1-1',
          sessionId: 'same-session',
          prompt: 'ready',
        });
        await act(async () => finish());
      }
    },
  );

  it('shows Stop while busy and interrupts the active manual context', async () => {
    // A stream that emits `started` then never resolves → stays busy.
    let capturedResolve: (() => void) | undefined;
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (c: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 't1',
          sessionId: 's',
          mode: 'default',
        });
        onChunk({
          kind: 'event',
          event: { kind: 'text', delta: 'thinking…' },
        });
        return new Promise<void>((resolve) => {
          capturedResolve = resolve;
        });
      },
    );
    const api = installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'work' } });
    fireEvent.click(screen.getByTestId('composer-send'));

    // Busy → Stop button shows; clicking it interrupts only this durable chat context.
    const stop = await screen.findByTestId('composer-interrupt');
    expect(await screen.findByTestId('turn-elapsed')).toHaveTextContent(
      /\d+\.\ds/,
    );
    expect(screen.queryByText('streaming…')).not.toBeInTheDocument();
    vi.useFakeTimers();
    fireEvent.click(stop);
    expect(api.invoke).toHaveBeenCalledWith('turn:interruptContext', {
      workspaceId: 'ws1',
      contextId: 'ctx-ws1-1',
    });
    expect(screen.getByRole('button', { name: 'Stopping' })).toHaveTextContent(
      'Stopping…',
    );
    act(() => vi.advanceTimersByTime(5_000));
    const forceStop = screen.getByTestId('composer-force-interrupt');
    expect(forceStop).toHaveTextContent('Force stop');
    fireEvent.click(forceStop);
    expect(api.invoke).toHaveBeenCalledWith('turn:forceInterruptContext', {
      workspaceId: 'ws1',
      contextId: 'ctx-ws1-1',
    });
    vi.useRealTimers();

    // Clean up the pending stream promise.
    await act(async () => {
      capturedResolve?.();
    });
  });

  it('restores Send on a terminal event even when the stream transport stays open', async () => {
    let capturedResolve: (() => void) | undefined;
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 'terminal-open-stream',
          sessionId: 'session-1',
          mode: 'default',
        });
        onChunk({
          kind: 'event',
          event: { kind: 'turn_end', usage: {} },
        });
        return new Promise<void>((resolve) => {
          capturedResolve = resolve;
        });
      },
    );
    installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'finish cleanly' } });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() =>
      expect(screen.getByTestId('composer-send')).toBeInTheDocument(),
    );
    expect(useChatStore.getState().busyByWorkspace.ws1).toBe(false);

    await act(async () => capturedResolve?.());
  });

  it('confirms and closes a busy tab instead of blocking its close action', async () => {
    let resolveStream: (() => void) | undefined;
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 'closing-turn',
          sessionId: 'closing-session',
          mode: 'default',
        });
        return new Promise<void>((resolve) => {
          resolveStream = resolve;
        });
      },
    );
    const api = installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'keep working' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await screen.findByTestId('composer-interrupt');

    const close = screen.getByTestId('chat-context-close-0');
    expect(close).toBeEnabled();
    fireEvent.click(close);

    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringContaining(
        'The running agent and any model interaction will be stopped',
      ),
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('chat:contexts:close', {
        contextId: 'ctx-ws1-1',
      }),
    );

    await act(async () => resolveStream?.());
  });

  it('lets a second manual chat tab send while the first tab is streaming', async () => {
    const capturedResolves: (() => void)[] = [];
    const stream = vi.fn(
      (
        _channel: string,
        arg: { contextId?: string },
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: `running-${arg.contextId ?? 'unowned'}`,
          sessionId: `session-${arg.contextId ?? 'unowned'}`,
          mode: 'default',
        });
        return new Promise<void>((resolve) => {
          capturedResolves.push(resolve);
        });
      },
    );
    installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'long task' } });
    fireEvent.click(screen.getByTestId('composer-send'));
    await screen.findByTestId('composer-interrupt');

    const newChat = screen.getByTestId('chat-new');
    expect(newChat).toBeEnabled();
    fireEvent.click(newChat);
    await screen.findByTestId('chat-context-tab');

    expect(screen.queryByTestId('composer-interrupt')).not.toBeInTheDocument();
    expect(screen.getByTestId('composer-input')).toBeEnabled();
    expect(screen.getByTestId('chat-context-close-0')).toBeEnabled();
    expect(screen.getByTestId('chat-context-close-1')).toBeEnabled();
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'run independently' },
    });
    expect(screen.getByTestId('composer-send')).toBeEnabled();
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(stream).toHaveBeenCalledTimes(2));
    expect(stream.mock.calls.map((call) => call[1])).toEqual([
      expect.objectContaining({ contextId: 'ctx-ws1-1' }),
      expect.objectContaining({ contextId: 'ctx-ws1-2' }),
    ]);

    await act(async () => {
      for (const resolve of capturedResolves) resolve();
    });
  });

  it('keeps interleaved stream chunks in their originating manual chat tabs', async () => {
    const streams = new Map<
      string,
      {
        onChunk: (chunk: TurnStreamChunk) => void;
        resolve: () => void;
      }
    >();
    const stream = vi.fn(
      (
        _channel: string,
        arg: { contextId?: string },
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        const contextId = arg.contextId ?? 'unowned';
        onChunk({
          kind: 'started',
          turnId: `turn-${contextId}`,
          sessionId: `session-${contextId}`,
          mode: 'default',
        });
        return new Promise<void>((resolve) => {
          streams.set(contextId, { onChunk, resolve });
        });
      },
    );
    installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'first request' } });
    fireEvent.click(screen.getByTestId('composer-send'));

    fireEvent.click(screen.getByTestId('chat-new'));
    await screen.findByTestId('chat-context-tab');
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'second request' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(streams.size).toBe(2));

    await act(async () => {
      streams.get('ctx-ws1-2')?.onChunk({
        kind: 'event',
        event: { kind: 'text', delta: 'reply from second' },
      });
      streams.get('ctx-ws1-1')?.onChunk({
        kind: 'event',
        event: { kind: 'text', delta: 'reply from first' },
      });
    });

    expect(screen.getByText('reply from second')).toBeInTheDocument();
    expect(screen.queryByText('reply from first')).not.toBeInTheDocument();

    fireEvent.click(
      within(screen.getByTestId('chat-tab')).getByRole('button', {
        name: 'first request',
      }),
    );
    expect(await screen.findByText('reply from first')).toBeInTheDocument();
    expect(screen.queryByText('reply from second')).not.toBeInTheDocument();

    await act(async () => {
      for (const active of streams.values()) {
        active.onChunk({
          kind: 'event',
          event: { kind: 'turn_end', usage: {} },
        });
        active.resolve();
      }
    });
  });

  it('interrupts only the active turn in the selected manual chat context', async () => {
    const streamCallbacks = new Map<string, (chunk: TurnStreamChunk) => void>();
    const streamResolves: (() => void)[] = [];
    const stream = vi.fn(
      (
        _channel: string,
        arg: { contextId?: string },
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        const contextId = arg.contextId ?? 'unowned';
        streamCallbacks.set(contextId, onChunk);
        onChunk({
          kind: 'started',
          turnId: `turn-${contextId}`,
          sessionId: `session-${contextId}`,
          mode: 'default',
        });
        return new Promise<void>((resolve) => streamResolves.push(resolve));
      },
    );
    const api = installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'first request' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    fireEvent.click(screen.getByTestId('chat-new'));
    await screen.findByTestId('chat-context-tab');
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'second request' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(streamCallbacks.size).toBe(2));

    fireEvent.click(
      within(screen.getByTestId('chat-tab')).getByRole('button', {
        name: 'first request',
      }),
    );
    fireEvent.click(await screen.findByTestId('composer-interrupt'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('turn:interruptContext', {
        workspaceId: 'ws1',
        contextId: 'ctx-ws1-1',
      }),
    );
    expect(api.invoke).not.toHaveBeenCalledWith('turn:interrupt', {
      workspaceId: 'ws1',
    });

    fireEvent.click(
      within(screen.getByTestId('chat-context-tab')).getByRole('button', {
        name: 'second request',
      }),
    );
    expect(screen.getByTestId('composer-interrupt')).toBeInTheDocument();

    await act(async () => {
      for (const [contextId, onChunk] of streamCallbacks) {
        onChunk({
          kind: 'event',
          event: { kind: 'turn_end', usage: {} },
        });
        expect(contextId).toMatch(/^ctx-ws1-/);
      }
      for (const resolve of streamResolves) resolve();
    });
  });

  it('renders live model activity before the final answer', async () => {
    let capturedResolve: (() => void) | undefined;
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (c: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 't1',
          sessionId: 's',
          mode: 'default',
        });
        onChunk({
          kind: 'event',
          event: { kind: 'activity', title: 'Thinking' },
        });
        return new Promise<void>((resolve) => {
          capturedResolve = resolve;
        });
      },
    );
    installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'work' } });
    fireEvent.click(screen.getByTestId('composer-send'));

    expect(await screen.findByTestId('activity-chip')).toHaveTextContent(
      'Thinking',
    );

    await act(async () => {
      capturedResolve?.();
    });
  });

  it('shows a pre-start stream error instead of dropping it', async () => {
    const stream = vi.fn(() =>
      Promise.reject(new Error('claude not available')),
    );
    installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'work' } });
    fireEvent.click(screen.getByTestId('composer-send'));

    expect(await screen.findByText('claude not available')).toBeInTheDocument();
    expect(screen.getByTestId('turn-divider')).toHaveAttribute(
      'data-status',
      'error',
    );
  });

  it('shows configured skills when typing slash and inserts the selected command', async () => {
    installApi({});

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/' } });

    expect(await screen.findByTestId('slash-menu')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('slash-command-review'));

    expect(input).toHaveValue('/review ');
  });

  it('reveals the full native skill description when its autocomplete row receives focus', async () => {
    const fullDescription =
      'Verify every acceptance criterion against the live environment and return a complete evidence-backed verdict.';
    installApi({
      slashCommands: [
        {
          name: 'ticket-verification',
          template: '/ticket-verification $ARGS',
          description: fullDescription,
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'user',
          invocation: 'slash',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/ticket' } });
    const skill = await screen.findByTestId(
      'slash-command-ticket-verification',
    );

    fireEvent.focus(skill);

    const details = await screen.findByRole('tooltip');
    expect(details).toHaveTextContent('/ticket-verification');
    expect(details).toHaveTextContent(fullDescription);
    expect(details).toHaveTextContent('Claude · skill · user');
  });

  it('moves keyboard focus through skill details and restores the unchanged composer draft', async () => {
    const alphaDescription = 'Alpha skill full details';
    const betaDescription = 'Beta skill full details';
    installApi({
      slashCommands: [
        {
          name: 'alpha-skill',
          template: '/alpha-skill $ARGS',
          description: alphaDescription,
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'workspace',
          invocation: 'slash',
        },
        {
          name: 'beta-skill',
          template: '/beta-skill $ARGS',
          description: betaDescription,
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'user',
          invocation: 'slash',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '/' } });
    const alpha = await screen.findByTestId('slash-command-alpha-skill');
    const beta = await screen.findByTestId('slash-command-beta-skill');

    expect(input).toHaveAttribute('aria-activedescendant', alpha.id);
    fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
    expect(input).toHaveFocus();
    expect(alpha).not.toHaveFocus();

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveAttribute('aria-activedescendant', beta.id);
    expect(beta).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(input, { key: 'Tab' });
    expect(beta).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      betaDescription,
    );

    fireEvent.keyDown(beta, { key: 'ArrowUp' });
    expect(alpha).toHaveFocus();
    await waitFor(() =>
      expect(screen.getByRole('tooltip')).toHaveTextContent(alphaDescription),
    );
    fireEvent.keyDown(alpha, { key: 'ArrowDown' });
    expect(beta).toHaveFocus();

    fireEvent.keyDown(beta, { key: 'Escape' });
    expect(input).toHaveFocus();
    expect(input).toHaveValue('/');

    fireEvent.keyDown(input, { key: 'Tab' });
    expect(beta).toHaveFocus();
    fireEvent.keyDown(beta, { key: 'Enter' });
    expect(input).toHaveFocus();
    expect(input).toHaveValue('/beta-skill ');

    fireEvent.change(input, { target: { value: '/' } });
    const reopenedAlpha = await screen.findByTestId(
      'slash-command-alpha-skill',
    );
    await waitFor(() =>
      expect(input).toHaveAttribute('aria-activedescendant', reopenedAlpha.id),
    );
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(reopenedAlpha).toHaveFocus();
    fireEvent.keyDown(reopenedAlpha, { key: ' ' });
    expect(input).toHaveFocus();
    expect(input).toHaveValue('/alpha-skill ');
  });

  it('shows a selected skill argument hint without adding or submitting it as input', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        _onChunk: (c: TurnStreamChunk) => void,
      ) => Promise.resolve(),
    );
    installApi({
      stream,
      slashCommands: [
        {
          name: 'ticket-verification',
          template: '/ticket-verification $ARGS',
          description: 'Verify a Jira ticket on a live environment',
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'user',
          invocation: 'slash',
          argumentHint: '<TICKET-KEY> on <env-url>',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/ticket' } });
    fireEvent.click(
      await screen.findByTestId('slash-command-ticket-verification'),
    );

    expect(input).toHaveValue('/ticket-verification ');
    const hint = screen.getByTestId('composer-skill-argument-hint');
    expect(hint).toHaveTextContent(
      '/ticket-verification <TICKET-KEY> on <env-url>',
    );
    expect(hint).toHaveAttribute('aria-hidden', 'true');
    expect(hint.querySelector('.invisible')).toBeNull();
    expect(hint).toHaveStyle({ fontSize: '16px', lineHeight: '24px' });
    expect(input).toHaveClass('!text-transparent');
    expect(input).toHaveStyle({ fontSize: '16px', lineHeight: '24px' });
    expect(input).toHaveAttribute('spellcheck', 'false');

    fireEvent.change(input, {
      target: { value: '/ticket-verification W2BT-21798 on ctdemo' },
    });
    expect(
      screen.queryByTestId('composer-skill-argument-hint'),
    ).not.toBeInTheDocument();
    expect(input).not.toHaveClass('!text-transparent');
    expect(input).toHaveStyle({ fontSize: '16px', lineHeight: '24px' });
    expect(input).toHaveAttribute('spellcheck', 'false');
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(stream).toHaveBeenCalled());
    expect(stream.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        prompt: '/ticket-verification W2BT-21798 on ctdemo',
        displayPrompt: '/ticket-verification W2BT-21798 on ctdemo',
      }),
    );
    expect(JSON.stringify(stream.mock.calls[0]?.[1])).not.toContain(
      '<TICKET-KEY>',
    );
  });

  it('filters, selects, and submits a qualified Claude plugin skill invocation', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        _onChunk: (c: TurnStreamChunk) => void,
      ) => Promise.resolve(),
    );
    installApi({
      stream,
      slashCommands: [
        {
          name: 'qa:ticket-verification',
          template: '/qa:ticket-verification $ARGS',
          description: 'Verify a ticket with QA evidence',
          source: 'native_skill',
          provider: 'claude_code',
          provenance: 'user',
          invocation: 'slash',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/qa:' } });
    fireEvent.click(
      await screen.findByTestId('slash-command-qa:ticket-verification'),
    );
    expect(input).toHaveValue('/qa:ticket-verification ');

    fireEvent.change(input, {
      target: { value: '/qa:ticket-verification W2BT-21798' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(stream).toHaveBeenCalled());
    expect(stream.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        prompt: '/qa:ticket-verification W2BT-21798',
        displayPrompt: '/qa:ticket-verification W2BT-21798',
      }),
    );
  });

  it('opens workspace files for @ and filters the active mention query', async () => {
    const api = installApi({
      directories: {
        '': [
          { name: 'src', path: 'src', kind: 'directory' },
          { name: 'package.json', path: 'package.json', kind: 'file' },
          { name: 'README.md', path: 'README.md', kind: 'file' },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'Look at @' } });

    expect(await screen.findByTestId('file-mention-menu')).toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith('workspace:listDirectory', {
      workspaceId: 'ws1',
      path: '',
    });
    expect(screen.getByTestId('file-mention-option-src')).toBeInTheDocument();
    expect(
      screen.getByTestId('file-mention-option-package.json'),
    ).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Look at @pack' } });

    expect(
      await screen.findByTestId('file-mention-option-package.json'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('file-mention-option-src'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('file-mention-option-README.md'),
    ).not.toBeInTheDocument();
  });

  it('uses arrow keys to choose a file and inserts its relative path', async () => {
    installApi({
      directories: {
        '': [
          { name: 'alpha.ts', path: 'alpha.ts', kind: 'file' },
          { name: 'beta.ts', path: 'beta.ts', kind: 'file' },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '@' } });
    await screen.findByTestId('file-mention-option-alpha.ts');

    fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    expect(input).toHaveValue('@beta.ts ');
    expect(screen.queryByTestId('file-mention-menu')).not.toBeInTheDocument();
  });

  it('continues browsing after selecting a directory and inserts a nested file', async () => {
    const api = installApi({
      directories: {
        '': [{ name: 'src', path: 'src', kind: 'directory' }],
        src: [
          { name: 'components', path: 'src/components', kind: 'directory' },
          { name: 'index.ts', path: 'src/index.ts', kind: 'file' },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'Review @' } });
    fireEvent.click(await screen.findByTestId('file-mention-option-src'));

    expect(input).toHaveValue('Review @src/');
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('workspace:listDirectory', {
        workspaceId: 'ws1',
        path: 'src',
      }),
    );
    fireEvent.click(
      await screen.findByTestId('file-mention-option-src/index.ts'),
    );

    expect(input).toHaveValue('Review @src/index.ts ');
    expect(screen.queryByTestId('file-mention-menu')).not.toBeInTheDocument();
  });

  it('dismisses @ suggestions with Escape without clearing the draft', async () => {
    installApi({
      directories: {
        '': [{ name: 'src', path: 'src', kind: 'directory' }],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'Keep this draft @' } });
    await screen.findByTestId('file-mention-menu');

    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });

    expect(input).toHaveValue('Keep this draft @');
    await waitFor(() =>
      expect(screen.queryByTestId('file-mention-menu')).not.toBeInTheDocument(),
    );
  });

  it('submits normally with Enter when the @ query has no matching file', async () => {
    const api = installApi({
      directories: {
        '': [{ name: 'available.ts', path: 'available.ts', kind: 'file' }],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'Ship @missing' } });
    expect(await screen.findByText('No matching files')).toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({
          workspaceId: 'ws1',
          prompt: 'Ship @missing',
        }),
        expect.any(Function),
        expect.anything(),
      ),
    );
  });

  it('does not select stale root entries while a nested directory is loading', async () => {
    let resolveNested: (entries: WorkspaceDirectoryEntry[]) => void = () =>
      undefined;
    const nestedDirectory = new Promise<WorkspaceDirectoryEntry[]>(
      (resolve) => {
        resolveNested = resolve;
      },
    );
    const api = installApi({
      directories: {
        '': [
          { name: 'src', path: 'src', kind: 'directory' },
          { name: 'root.ts', path: 'root.ts', kind: 'file' },
        ],
      },
    });
    const invoke = api.invoke.getMockImplementation();
    if (!invoke)
      throw new Error('installApi must provide an invoke implementation');
    api.invoke.mockImplementation((channel: string, req?: unknown) => {
      if (
        channel === 'workspace:listDirectory' &&
        (req as { path?: string } | undefined)?.path === 'src'
      ) {
        return nestedDirectory;
      }
      return invoke(channel, req);
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '@' } });
    fireEvent.click(await screen.findByTestId('file-mention-option-src'));
    expect(input).toHaveValue('@src/');
    expect(await screen.findByText('Loading files...')).toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    expect(input).toHaveValue('@src/');
    expect(api.stream).not.toHaveBeenCalled();

    await act(async () => {
      resolveNested([{ name: 'index.ts', path: 'src/index.ts', kind: 'file' }]);
    });
    expect(
      await screen.findByTestId('file-mention-option-src/index.ts'),
    ).toBeInTheDocument();
  });

  it('browses and inserts directory and file names containing spaces', async () => {
    const api = installApi({
      directories: {
        '': [{ name: 'my folder', path: 'my folder', kind: 'directory' }],
        'my folder': [
          {
            name: 'notes file.md',
            path: 'my folder/notes file.md',
            kind: 'file',
          },
        ],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '@' } });
    fireEvent.click(await screen.findByTestId('file-mention-option-my folder'));

    expect(input).toHaveValue('@my\\ folder/');
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('workspace:listDirectory', {
        workspaceId: 'ws1',
        path: 'my folder',
      }),
    );
    fireEvent.click(
      await screen.findByTestId('file-mention-option-my folder/notes file.md'),
    );

    expect(input).toHaveValue('@my\\ folder/notes\\ file.md ');
  });

  it('does not treat an embedded email address as a file mention', async () => {
    const api = installApi({
      directories: {
        '': [{ name: 'example.com', path: 'example.com', kind: 'file' }],
      },
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: 'Email dev@example.com' } });

    expect(screen.queryByTestId('file-mention-menu')).not.toBeInTheDocument();
    expect(api.invoke).not.toHaveBeenCalledWith(
      'workspace:listDirectory',
      expect.anything(),
    );
  });

  it('clears chat from /clear without starting a model turn', async () => {
    const api = installApi({
      slashCommands: [
        {
          name: 'clear',
          template: 'Clear the current chat transcript and context.',
          description: 'Clear chat history and context',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/clear' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', shiftKey: false });

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('chat:clearContext', {
        workspaceId: 'ws1',
        contextId: 'ctx-ws1-1',
      }),
    );
    expect(api.stream).not.toHaveBeenCalled();
    expect(input).toHaveValue('');
  });

  it('clears only the selected context while an active sibling keeps streaming', async () => {
    let resolveStream!: () => void;
    const stream = vi.fn(
      (
        _channel: string,
        arg: { contextId?: string },
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: `turn-${arg.contextId}`,
          sessionId: `session-${arg.contextId}`,
          mode: 'default',
        });
        return new Promise<void>((resolve) => {
          resolveStream = resolve;
        });
      },
    );
    const api = installApi({
      stream,
      slashCommands: [
        {
          name: 'clear',
          template: 'Clear the selected chat context.',
          description: 'Clear this context',
        },
      ],
    });
    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: 'keep running' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await screen.findByTestId('composer-interrupt');

    fireEvent.click(screen.getByTestId('chat-new'));
    await screen.findByTestId('chat-context-tab');
    const input = screen.getByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/clear' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', shiftKey: false });
    await waitFor(() =>
      expect(
        api.invoke.mock.calls.some(([channel]) =>
          String(channel).startsWith('chat:clear'),
        ),
      ).toBe(true),
    );

    expect(api.invoke).toHaveBeenCalledWith('chat:clearContext', {
      workspaceId: 'ws1',
      contextId: 'ctx-ws1-2',
    });
    expect(api.invoke).not.toHaveBeenCalledWith('chat:clear', {
      workspaceId: 'ws1',
    });

    fireEvent.click(
      within(screen.getByTestId('chat-tab')).getByRole('button', {
        name: 'keep running',
      }),
    );
    expect(screen.getByTestId('composer-interrupt')).toBeInTheDocument();

    await act(async () => resolveStream());
  });

  it('shows /clear as an app command even when no native skill is present', async () => {
    installApi({
      slashCommands: [
        {
          name: 'clear',
          template: 'Clear the current chat transcript and context.',
          description: 'Clear chat history and context',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/cl' } });

    expect(await screen.findByTestId('slash-menu')).not.toHaveTextContent(
      'Available commands',
    );
    expect(await screen.findByTestId('slash-command-clear')).toHaveTextContent(
      'Clear chat history and context',
    );
  });

  it('shows the provider model catalogue instead of harness names', async () => {
    installApi({});

    render(<ChatPanel workspaceId="ws1" />);
    fireEvent.click(await screen.findByTestId('composer-model'));

    expect(
      await screen.findByTestId('composer-model-claude_code'),
    ).toHaveTextContent('Claude Code');
    expect(
      screen.getByTestId('composer-model-option-claude-fable-5-2'),
    ).toHaveTextContent('Fable 5.2');
    expect(
      screen.getByTestId('composer-model-option-claude-opus-5-5'),
    ).toHaveTextContent('Opus 5.5');
    expect(
      screen.queryByTestId('composer-model-opencode'),
    ).not.toBeInTheDocument();
  });

  it('completes the coach Try once flow only in its captured context without sending or changing defaults', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-fable-5-2',
    });
    const savedPreferences = window.localStorage.getItem(
      'harness:model-preferences',
    );
    const api = installApi({});
    useComposerStore.getState().setPendingModelTrial('ws1', {
      harness: 'claude_code',
      model: 'claude-haiku-5-5',
      contextId: 'another-context',
    });

    render(<ChatPanel workspaceId="ws1" />);
    expect(await screen.findByTestId('composer-model')).not.toHaveTextContent(
      'Haiku 5.5',
    );
    expect(
      useComposerStore.getState().pendingModelTrialByWorkspace['ws1'],
    ).toMatchObject({ contextId: 'another-context' });

    act(() => {
      useComposerStore.getState().setPendingModelTrial('ws1', {
        harness: 'claude_code',
        model: 'claude-haiku-5-5',
        contextId: 'ctx-ws1-1',
      });
    });

    await waitFor(() =>
      expect(screen.getByTestId('composer-model')).toHaveTextContent(
        'Haiku 5.5',
      ),
    );
    expect(screen.getByText(/next unsent turn only/i)).toBeVisible();
    expect(
      useComposerStore.getState().pendingModelTrialByWorkspace['ws1'],
    ).toBeUndefined();
    expect(
      useComposerStore.getState().takePendingModelTrial('ws1'),
    ).toBeUndefined();
    expect(screen.getByTestId('composer-input')).toHaveValue('');
    expect(api.stream).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('harness:model-preferences')).toBe(
      savedPreferences,
    );

    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Try the suggested model once' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({ model: 'claude-haiku-5-5' }),
        expect.any(Function),
        expect.anything(),
      ),
    );
    expect(screen.getByTestId('composer-model')).toHaveTextContent('Fable 5.2');
  });

  it('sends the exact Claude version selected in the catalogue', async () => {
    const api = installApi({});

    render(<ChatPanel workspaceId="ws1" />);
    fireEvent.click(await screen.findByTestId('composer-model'));
    fireEvent.click(
      await screen.findByTestId('composer-model-option-claude-opus-5-5'),
    );
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Which model are you using?' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({
          workspaceId: 'ws1',
          harness: 'claude_code',
          model: 'claude-opus-5-5',
        }),
        expect.any(Function),
        expect.anything(),
      ),
    );
  });

  it('restores an independent model per chat and workspace after switching and remounting', async () => {
    writeModelPreferences({
      ...DEFAULT_MODEL_PREFERENCES,
      defaultModel: 'claude-opus-5-5',
    });
    const api = installApi({
      harnesses: [...HARNESS_LIST, { ...HARNESS_LIST[0]!, id: 'codex' }],
    });
    const firstMount = render(<ChatPanel workspaceId="ws1" />);

    const modelButton = () => screen.getByTestId('composer-model');
    const choose = async (model: string) => {
      await waitFor(() => expect(modelButton()).toBeEnabled());
      fireEvent.click(modelButton());
      fireEvent.click(
        await screen.findByTestId(`composer-model-option-${model}`),
      );
    };
    await choose('claude-fable-5-2');

    fireEvent.click(screen.getByTestId('chat-new'));
    await screen.findByTestId('chat-context-tab');
    expect(modelButton()).toHaveTextContent('Opus 5.5');
    await choose('claude-haiku-5-5');

    fireEvent.click(
      within(screen.getByTestId('chat-tab')).getByRole('button', {
        name: 'Untitled',
      }),
    );
    expect(modelButton()).toHaveTextContent('Fable 5.2');
    fireEvent.click(
      within(screen.getByTestId('chat-context-tab')).getByRole('button', {
        name: 'Untitled',
      }),
    );
    expect(modelButton()).toHaveTextContent('Haiku 5.5');

    firstMount.rerender(<ChatPanel workspaceId="ws2" />);
    await waitFor(() => expect(modelButton()).toBeEnabled());
    expect(modelButton()).toHaveTextContent('Opus 5.5');
    await choose('codex-gpt-5-6-sol');
    firstMount.unmount();

    const secondMount = render(<ChatPanel workspaceId="ws2" />);
    await waitFor(() => expect(modelButton()).toHaveTextContent('GPT-5.6 Sol'));
    secondMount.rerender(<ChatPanel workspaceId="ws1" />);
    const primaryTab = await screen.findByTestId('chat-tab');
    fireEvent.click(
      within(primaryTab).getByRole('button', { name: 'Untitled' }),
    );
    await waitFor(() => expect(modelButton()).toHaveTextContent('Fable 5.2'));

    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Use the saved model for this chat' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({
          workspaceId: 'ws1',
          harness: 'claude_code',
          model: 'claude-fable-5-2',
        }),
        expect.any(Function),
        expect.anything(),
      ),
    );
    expect(screen.getByTestId('composer-model')).toHaveTextContent('Fable 5.2');
  });

  it('shows OpenCode models only after OpenCode has been configured', async () => {
    window.localStorage.setItem('harness:opencode-configured', 'true');
    installApi({});

    render(<ChatPanel workspaceId="ws1" />);
    fireEvent.click(await screen.findByTestId('composer-model'));

    expect(
      await screen.findByTestId('composer-model-opencode'),
    ).toHaveTextContent('OpenCode');
  });

  it('closes the model catalogue when pressing outside it', async () => {
    installApi({});

    render(<ChatPanel workspaceId="ws1" />);
    fireEvent.click(await screen.findByTestId('composer-model'));
    expect(
      await screen.findByTestId('composer-model-menu'),
    ).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    await waitFor(() =>
      expect(screen.queryByTestId('composer-model-menu')).toBeNull(),
    );
  });

  it('closes the context, effort, and plus menus when pressing outside them', async () => {
    installApi({});

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-context'));
    expect(
      await screen.findByTestId('composer-context-popover'),
    ).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    await waitFor(() =>
      expect(screen.queryByTestId('composer-context-popover')).toBeNull(),
    );

    fireEvent.click(screen.getByTestId('composer-effort'));
    expect(
      await screen.findByTestId('composer-effort-menu'),
    ).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    await waitFor(() =>
      expect(screen.queryByTestId('composer-effort-menu')).toBeNull(),
    );

    fireEvent.click(screen.getByTestId('composer-plus'));
    expect(await screen.findByTestId('composer-plus-menu')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    await waitFor(() =>
      expect(screen.queryByTestId('composer-plus-menu')).toBeNull(),
    );
  });

  it('opens the plus menu and attaches a file from the picker', async () => {
    const api = installApi({});

    render(<ChatPanel workspaceId="ws1" />);

    fireEvent.click(await screen.findByTestId('composer-plus'));
    fireEvent.click(await screen.findByTestId('composer-plus-attachment'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('workspace:pickFile', undefined),
    );
    expect(await screen.findByTestId('attachment-bar')).toHaveTextContent(
      'app.ts',
    );
    expect(screen.queryByTestId('composer-plus-menu')).toBeNull();
  });

  it('classifies a picked raster image and shows it in the live user turn', async () => {
    const dataUrl = 'data:image/png;base64,cHJldmlldw==';
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        onChunk: (chunk: TurnStreamChunk) => void,
      ) => {
        onChunk({
          kind: 'started',
          turnId: 'turn-live',
          sessionId: 'session',
          mode: 'default',
        });
        return Promise.resolve();
      },
    );
    const api = installApi({
      pickedFile: '/tmp/ws/screenshot.PNG',
      imagePreviews: { 'turn-live:0': dataUrl },
      stream,
    });

    render(<ChatPanel workspaceId="ws1" />);
    fireEvent.click(await screen.findByTestId('composer-plus'));
    fireEvent.click(await screen.findByTestId('composer-plus-attachment'));
    expect(await screen.findByTestId('attachment-bar')).toHaveTextContent(
      'screenshot.PNG',
    );
    fireEvent.change(screen.getByTestId('composer-input'), {
      target: { value: 'Look at this' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'turn:start',
        expect.objectContaining({
          attachments: [{ type: 'image', path: '/tmp/ws/screenshot.PNG' }],
        }),
        expect.any(Function),
        expect.anything(),
      ),
    );
    expect(
      await screen.findByRole('img', { name: 'screenshot.PNG' }),
    ).toHaveAttribute('src', dataUrl);
  });

  it('provides tooltip labels on composer controls', async () => {
    installApi({});

    render(<ChatPanel workspaceId="ws1" />);

    expect(await screen.findByTestId('composer-model')).toHaveAttribute(
      'title',
      'Select model',
    );
    expect(screen.getByTestId('composer-plan')).toHaveAttribute(
      'title',
      'Plan mode',
    );
    expect(screen.getByTestId('composer-send')).toHaveAttribute(
      'title',
      'Send',
    );
    for (const testId of [
      'composer-model',
      'composer-effort',
      'composer-plan',
      'composer-plus',
      'composer-send',
    ]) {
      expect(screen.getByTestId(testId).parentElement).toHaveAttribute(
        'data-state',
        'closed',
      );
    }
    expect(
      screen.getByTestId('composer-context').parentElement,
    ).not.toHaveAttribute('data-state');
    expect(
      screen.getByTestId('composer-cost').parentElement,
    ).not.toHaveAttribute('data-state');
    expect(screen.getByTestId('composer-context')).not.toHaveAttribute('title');
  });

  it('keeps Send visible by collapsing secondary actions into a width-aware menu', async () => {
    installApi({});

    render(<ChatPanel workspaceId="ws1" />);

    const composer = await screen.findByTestId('composer');
    const prompt = composer.querySelector('.composer-responsive');
    expect(prompt).toBeInTheDocument();
    expect(screen.getByTestId('composer-cost-inline')).toHaveClass(
      'composer-wide-only',
    );
    expect(screen.getByTestId('composer-context-inline')).toHaveClass(
      'composer-wide-only',
    );
    expect(screen.getByTestId('composer-more-icon')).toHaveClass(
      'composer-narrow-only',
    );
    expect(screen.getByTestId('composer-send')).toHaveClass('shrink-0');

    fireEvent.click(screen.getByTestId('composer-plus'));

    expect(await screen.findByTestId('composer-plus-menu')).toContainElement(
      screen.getByTestId('composer-overflow-cost'),
    );
    expect(screen.getByTestId('composer-overflow-cost')).toHaveTextContent(
      'Estimated API cost',
    );
    expect(screen.getByTestId('composer-overflow-context')).toHaveTextContent(
      'Context',
    );
    expect(screen.getByTestId('composer-plus-attachment')).toBeInTheDocument();
  });

  it('expands slash commands with args before starting a turn', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        _onChunk: (c: TurnStreamChunk) => void,
      ) => Promise.resolve(),
    );
    const api = installApi({ stream });

    render(<ChatPanel workspaceId="ws1" />);
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'slash:list',
        expect.objectContaining({ workspaceId: 'ws1' }),
      ),
    );
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/fix-checks rerun CI' } });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(stream).toHaveBeenCalled());
    expect(stream.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        prompt: 'Fix checks\n\nrerun CI',
        displayPrompt: '/fix-checks rerun CI',
      }),
    );
    expect(
      within(screen.getByTestId('transcript')).getByText(
        '/fix-checks rerun CI',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Fix checks')).not.toBeInTheDocument();
  });

  it('sends native skill slash invocations directly to the model', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        _onChunk: (c: TurnStreamChunk) => void,
      ) => Promise.resolve(),
    );
    const api = installApi({
      stream,
      slashCommands: [
        {
          name: 'harness-plan',
          template: '$harness-plan $ARGS',
          description: 'Create an implementation plan',
          source: 'native_skill',
          provider: 'codex',
          provenance: 'workspace',
          invocation: 'dollar',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'slash:list',
        expect.objectContaining({ workspaceId: 'ws1' }),
      ),
    );
    fireEvent.change(await screen.findByTestId('composer-input'), {
      target: { value: '/harness-plan W2BT-1234' },
    });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(stream).toHaveBeenCalled());
    expect(stream.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        prompt: '$harness-plan W2BT-1234',
        displayPrompt: '/harness-plan W2BT-1234',
      }),
    );
  });

  it('shows colliding prompt and skill provenance and preserves the selected Codex skill', async () => {
    const stream = vi.fn(
      (
        _channel: string,
        _arg: unknown,
        _onChunk: (c: TurnStreamChunk) => void,
      ) => Promise.resolve(),
    );
    const api = installApi({
      stream,
      slashCommands: [
        {
          name: 'deploy',
          template: 'Run configured deployment.\n\n$ARGS',
          description: 'Deploy from settings',
          source: 'configured_prompt',
          provenance: 'app',
          invocation: 'slash',
        },
        {
          name: 'deploy',
          template: '$deploy $ARGS',
          description: 'Provider deployment workflow',
          source: 'native_skill',
          provider: 'codex',
          provenance: 'workspace',
          invocation: 'dollar',
        },
      ],
    });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/deploy' } });

    const choices = await screen.findAllByTestId('slash-command-deploy');
    expect(choices).toHaveLength(2);
    expect(choices[0]).toHaveTextContent('configured prompt');
    expect(choices[1]).toHaveTextContent('Codex · skill · workspace');
    expect(choices[1]).toHaveTextContent('$deploy');
    fireEvent.click(choices[1]);
    expect(input).toHaveValue('$deploy ');

    fireEvent.change(input, { target: { value: '$deploy staging' } });
    fireEvent.click(screen.getByTestId('composer-send'));

    await waitFor(() => expect(stream).toHaveBeenCalled());
    expect(stream.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        prompt: '$deploy staging',
        displayPrompt: '$deploy staging',
      }),
    );
    expect(
      api.invoke.mock.calls.filter(([channel]) => channel === 'slash:list')
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('refreshes the native command catalogue whenever autocomplete reopens', async () => {
    let commands: SlashCommand[] = [
      {
        name: 'review',
        template: 'Review.',
        source: 'builtin',
        provenance: 'app',
      },
    ];
    installApi({ slashCommands: () => commands });

    render(<ChatPanel workspaceId="ws1" />);
    const input = await screen.findByTestId('composer-input');
    fireEvent.change(input, { target: { value: '/' } });
    expect(
      await screen.findByTestId('slash-command-review'),
    ).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'draft' } });
    commands = [
      ...commands,
      {
        name: 'new-skill',
        template: '$new-skill $ARGS',
        description: 'Added while the composer remained mounted',
        source: 'native_skill',
        provider: 'codex',
        provenance: 'workspace',
        invocation: 'dollar',
      },
    ];
    fireEvent.change(input, { target: { value: '/new' } });

    expect(
      await screen.findByTestId('slash-command-new-skill'),
    ).toHaveTextContent('Added while the composer remained mounted');
  });

  it('refreshes the native command catalogue when a new chat opens', async () => {
    let commands: SlashCommand[] = [
      {
        name: 'review',
        template: 'Review.',
        source: 'builtin',
        provenance: 'app',
      },
    ];
    const api = installApi({ slashCommands: () => commands });

    render(<ChatPanel workspaceId="ws1" />);
    await screen.findByTestId('chat-tab');
    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(
          ([channel, request]) =>
            channel === 'slash:list' &&
            (request as { harness?: string } | undefined)?.harness ===
              'claude_code',
        ),
      ).toHaveLength(1),
    );

    commands = [
      ...commands,
      {
        name: 'new-skill',
        template: '$new-skill $ARGS',
        description: 'Added before a new chat opened',
        source: 'native_skill',
        provider: 'codex',
        provenance: 'workspace',
        invocation: 'dollar',
      },
    ];
    fireEvent.click(screen.getByTestId('chat-new'));

    await screen.findByTestId('chat-context-tab');
    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(
          ([channel, request]) =>
            channel === 'slash:list' &&
            (request as { harness?: string } | undefined)?.harness ===
              'claude_code',
        ),
      ).toHaveLength(2),
    );
  });
});

describe('ChatPanel session activity map', () => {
  it('publishes selected-context activity without retaining the old toolbar dialog', async () => {
    installApi({
      history: {
        turns: [
          {
            id: 'turn-activity-1',
            workspaceId: 'ws1',
            idx: 0,
            status: 'completed',
            sessionId: 'session-activity-1',
            mode: 'default',
            startedAt: 1,
            endedAt: 2,
            inputTokens: null,
            outputTokens: null,
            cachedInputTokens: null,
            harness: 'claude_code',
            model: null,
            costMicros: null,
            contextId: 'ctx-ws1-1',
            pricingKey: null,
            events: [
              {
                id: 'activity-1',
                turnId: 'turn-activity-1',
                kind: 'session_activity',
                ts: 2,
                event: {
                  kind: 'session_activity',
                  operationId: 'shell-1',
                  station: 'shell',
                  status: 'running',
                  at: Date.now(),
                  label: 'Shell operation',
                  source: 'harness',
                },
              },
            ],
          },
        ],
      },
    });
    render(<ChatPanel workspaceId="ws1" />);

    const tabs = await screen.findByTestId('center-tabs');
    expect(
      within(tabs).getByRole('button', { name: 'New chat' }),
    ).toBeVisible();
    expect(
      within(tabs).getByRole('button', { name: 'Chat history' }),
    ).toBeVisible();
    expect(
      within(tabs).queryByRole('button', { name: 'Session activity map' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Shell operation')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', { name: /Session activity/ }),
    ).not.toBeInTheDocument();
  });

  it('does not reintroduce the activity dialog while a file tab is selected', async () => {
    installApi({ files: { 'src/app.ts': 'export {};' } });
    render(
      <ChatPanel
        workspaceId="ws1"
        inspectFileRequest={{ id: 900, workspaceId: 'ws1', path: 'src/app.ts' }}
      />,
    );
    await screen.findByTestId('chat-file-viewer');
    expect(
      screen.queryByRole('button', { name: 'Session activity map' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', { name: /Session activity/ }),
    ).not.toBeInTheDocument();
  });
});

it('routes external turns once per context and repairs sequence gaps without acknowledging history', async () => {
  const api = installApi({});
  render(<ChatPanel workspaceId="ws1" />);
  await screen.findByText('Untitled');
  const receive = api.on.mock.calls.find(
    ([key]) => key === 'control:chatFrame',
  )?.[1];
  expect(receive).toBeTypeOf('function');
  const first = {
    workspaceId: 'ws1',
    contextId: 'ctx-ws1-1',
    turnId: 'external-1',
  };
  const second = { ...first, contextId: 'other', turnId: 'external-2' };
  const started = {
    kind: 'started',
    sessionId: 's',
    mode: 'plan',
    sequence: 1,
  };
  const delta = {
    kind: 'event',
    sequence: 2,
    event: { kind: 'text', delta: 'External response' },
  };
  act(() => {
    receive({ ...first, ...started, prompt: 'External prompt' });
    receive({ ...second, ...started, prompt: 'Different prompt' });
    receive({ ...first, ...delta });
    receive({ ...first, ...delta });
    receive({ ...second, ...delta, sequence: 3 });
  });
  expect(screen.getAllByText('External prompt')).toHaveLength(1);
  expect(screen.getAllByText('External response')).toHaveLength(1);
  expect(screen.queryByText('Different prompt')).toBeNull();
  expect(api.invoke).toHaveBeenCalledWith('control:chatSnapshot', {
    workspaceId: 'ws1',
    turnId: 'external-2',
  });
  expect(
    api.invoke.mock.calls.filter(([key]) => key === 'chat:history'),
  ).toHaveLength(1);
  act(() =>
    receive({
      ...first,
      sequence: 3,
      kind: 'event',
      event: { kind: 'turn_end', usage: {} },
    }),
  );
  // Transport can close before the recorder commits its final status.
  api.invoke.mockResolvedValueOnce({
    turns: [{ id: first.turnId, status: 'streaming', events: [] }],
  });
  await act(async () => {
    receive({ ...first, sequence: 4, kind: 'ended', failed: false });
  });
  expect(useChatStore.getState().byWorkspace.ws1.map((t) => t.status)).toEqual([
    'completed',
    'streaming',
  ]);
});
