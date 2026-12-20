// NewWorkspaceDialog — the From-PR / From-issue tabs (Task 9). Runs under jsdom with a
// stubbed `window.api` (the ONLY main-process access point) so the real @renderer/ipc
// funnel + the real component run.
//
// Covers:
//  - From-PR tab lists PRs from `github:listPrs`; selecting one starts a
//    `workspace:create` stream with `sourceKind:'pr'` and `sourceRef` = the PR number.
//  - From-issue selecting one seeds a one-time `pendingPrompt` in the composer store.
//  - No connected account: the list invoke rejects → the inline "Connect GitHub" empty
//    state renders and can connect without crashing the dialog.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';

import { NewWorkspaceDialog } from './NewWorkspaceDialog';
import * as rendererTransport from '@renderer/ipc/transport';
import { useComposerStore } from '@renderer/stores/composer';
import { useWorkspacesStore } from '@renderer/stores/workspaces';
import { useWorkspaceCreationStore } from '@renderer/stores/workspaceCreation';
import { useTerminalStore } from '@renderer/features/terminal/terminalStore';
import { useNavStore } from '@renderer/stores/nav';
import type { IssueListItem, PrListItem } from '@shared/github';
import type { JiraIssueSummary } from '@shared/jira';

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

const PROJECT_ID = 'proj-1';

const PRS: PrListItem[] = [
  {
    number: 3,
    title: 'Add search',
    url: 'https://github.com/x/y/pull/3',
    author: 'alice',
  },
  { number: 5, title: 'Fix crash', url: 'https://github.com/x/y/pull/5' },
];

const ISSUES: IssueListItem[] = [
  {
    number: 7,
    title: 'Fix the bug',
    url: 'https://github.com/x/y/issues/7',
    state: 'open',
  },
];
const JIRA_ISSUES: JiraIssueSummary[] = [
  {
    key: 'TEAM-123',
    title: 'Fix Workspace Integration',
    status: 'In Progress',
    site: 'https://example.atlassian.net',
    url: 'https://example.atlassian.net/browse/TEAM-123',
  },
];

const BRANCHES = ['main', 'local-only', 'origin/main', 'origin/release'];

/**
 * Install a stubbed window.api. `invoke` dispatches on channel; `prReject`/`issueReject`
 * make the corresponding list fetch reject (to exercise the no-account empty state).
 * `stream` records its calls and, on `workspace:create`, synchronously emits a terminal
 * `created` frame carrying `createdId`.
 */
function installApi(opts?: {
  prReject?: boolean;
  issueReject?: boolean;
  loadIssues?: () => Promise<IssueListItem[]>;
  githubCliAuthenticated?: boolean;
  createdId?: string;
  fetchWarning?: string;
  jiraIssues?: JiraIssueSummary[];
  branches?: string[];
  createError?: boolean;
  finishSetup?: Promise<void>;
  finishStartup?: Promise<void>;
  lookupPr?: (number: number) => Promise<PrListItem | null>;
  recommendedPrs?: PrListItem[];
}): ApiStub {
  const createdId = opts?.createdId ?? 'ws-new';
  // GitHub starts unconnected iff either GitHub list should reject; a successful
  // `github:connect` flips this so the subsequent list reload resolves.
  let githubConnected = !opts?.prReject && !opts?.issueReject;
  const githubCliAuthenticated = opts?.githubCliAuthenticated ?? false;

  const invoke = vi.fn((channel: string, request?: unknown) => {
    if (channel === 'project:listBranches') {
      return Promise.resolve({
        defaultBranch: 'main',
        branches: opts?.branches ?? BRANCHES,
        ...(opts?.fetchWarning ? { fetchWarning: opts.fetchWarning } : {}),
      });
    }
    if (channel === 'project:getCurrentBranch') {
      return Promise.resolve({ branch: 'feature/current-work' });
    }
    if (channel === 'workspace:suggestNames') {
      return Promise.resolve({
        workspaceName: 'paris',
        worktreeName: 'paris',
        branchName: 'paris',
      });
    }
    if (channel === 'github:accounts') {
      return Promise.resolve(
        githubConnected ? [{ id: 'gh-1', login: 'octo', kind: 'github' }] : [],
      );
    }
    if (channel === 'github:cliStatus') {
      return Promise.resolve({
        available: true,
        authenticated: githubCliAuthenticated,
        login: githubCliAuthenticated ? 'octo' : undefined,
      });
    }
    if (channel === 'github:connectGhCli') {
      if (!githubCliAuthenticated) {
        return Promise.reject(new Error('GitHub CLI is not authenticated'));
      }
      githubConnected = true;
      return Promise.resolve({ id: 'gh-1', login: 'octo', kind: 'github' });
    }
    if (channel === 'github:listPrs' || channel === 'github:listWorkspacePrs') {
      return !githubConnected
        ? Promise.reject(new Error('no GitHub account'))
        : Promise.resolve(
            channel === 'github:listWorkspacePrs'
              ? (opts?.recommendedPrs ?? PRS)
              : PRS,
          );
    }
    if (channel === 'github:findOpenPr') {
      return (
        opts?.lookupPr?.((request as { number: number }).number) ??
        Promise.resolve(null)
      );
    }
    if (channel === 'github:listIssues') {
      if (opts?.loadIssues) return opts.loadIssues();
      return !githubConnected
        ? Promise.reject(new Error('no GitHub account'))
        : Promise.resolve(ISSUES);
    }
    if (channel === 'settings:getProject')
      return Promise.resolve({
        settings: {
          scripts: {
            run: [
              { name: 'install', command: 'install' },
              { name: 'server', command: 'serve' },
            ],
          },
        },
      });
    if (channel === 'jira:listWorkspaceRecommendations')
      return Promise.resolve(opts?.jiraIssues ?? JIRA_ISSUES);
    if (channel === 'jira:getIssue') return Promise.resolve(JIRA_ISSUES[0]);
    return Promise.resolve(undefined);
  });

  const on = vi.fn(() => () => {});

  const stream = vi.fn(
    (
      channel: string,
      _arg: unknown,
      onChunk: (chunk: unknown) => void,
    ): Promise<void> => {
      if (channel === 'workspace:create') {
        if (opts?.createError)
          return Promise.reject(new Error('Create failed'));
        onChunk({
          kind: 'created',
          workspace: { id: createdId, projectId: PROJECT_ID },
        });
        if (opts?.finishSetup) return opts.finishSetup;
      }
      if (channel === 'workspace:runSetup') {
        onChunk({
          kind: 'step',
          scriptName: 'project:setup',
          title: 'Project setup',
        });
        onChunk({
          kind: 'log',
          scriptName: 'project:setup',
          chunk: 'Project setup complete',
        });
        onChunk({ kind: 'exit', scriptName: 'project:setup', code: 0 });
        onChunk({ kind: 'step', scriptName: 'install', title: 'Install' });
        onChunk({
          kind: 'log',
          scriptName: 'install',
          chunk: 'Installation complete',
        });
        onChunk({ kind: 'exit', scriptName: 'install', code: 0 });
        onChunk({ kind: 'step', scriptName: 'server', title: 'Server' });
        onChunk({ kind: 'started', scriptName: 'server', runId: 'server-run' });
        onChunk({ kind: 'log', scriptName: 'server', chunk: 'Server output' });
        return (opts?.finishStartup ?? Promise.resolve()).then(() => {
          onChunk({ kind: 'ready' });
        });
      }
      if (channel === 'github:connect') {
        // Simulate a successful PAT connect: flip the flag then emit the terminal frame.
        githubConnected = true;
        onChunk({
          kind: 'connected',
          account: { id: 'gh-1', login: 'octo' },
        });
      }
      return Promise.resolve();
    },
  );

  const api: ApiStub = { invoke, on, stream };
  (window as unknown as { api: ApiStub }).api = api;
  return api;
}

function resetStores(): void {
  useTerminalStore.setState({ tabsByWorkspace: {}, activeTabByWorkspace: {} });
  useNavStore.getState().consume();
  useComposerStore.setState({ pendingPromptByWorkspace: {} });
  useWorkspacesStore.setState({ selectedWorkspaceId: null });
  useWorkspaceCreationStore.setState({ current: null });
}

beforeEach(() => {
  resetStores();
  localStorage.removeItem(`harness:jira-workspace-preferences:${PROJECT_ID}`);
  localStorage.removeItem(`harness:workspace-setups:${PROJECT_ID}`);
  // jsdom has no layout engine — SetupLogPanel calls scrollIntoView once streaming
  // starts, so provide a no-op to keep the effect from throwing.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
  resetStores();
});

describe('NewWorkspaceDialog — disposable GitHub preview', () => {
  const projectId = 'dev-project';
  function openDialog(
    grant: boolean | 'offline',
    project = projectId,
    opts?: Parameters<typeof installApi>[0],
  ) {
    const api = installApi(opts);
    vi.spyOn(rendererTransport, 'getRendererTransport').mockReturnValue({
      disposableSettings: true,
      ...(grant === 'offline'
        ? { disposableWorkspaceReview: true as const }
        : grant
          ? { disposableGithubReads: true as const }
          : {}),
      invoke: api.invoke as rendererTransport.RendererTransport['invoke'],
      onEvent: vi.fn(),
      subscribeStream:
        api.stream as rendererTransport.RendererTransport['subscribeStream'],
      getPathForFile: vi.fn(),
    });
    render(<NewWorkspaceDialog projectId={project} onClose={vi.fn()} />);
    return api;
  }

  it('filters offline samples locally without account, remote lookup or creation calls', async () => {
    const api = openDialog('offline');
    await screen.findAllByTestId('branch-item');
    fireEvent.click(screen.getByTestId('source-tab-pr'));
    const rows = await screen.findAllByTestId('pr-item');
    expect(screen.getByTestId('offline-github-preview')).toHaveTextContent(
      /sample data only/i,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toBeDisabled();
    const filter = (value: string) =>
      fireEvent.change(screen.getByTestId('source-filter'), {
        target: { value },
      });
    filter(' ALIce ');
    expect(screen.getByTestId('pr-item')).toHaveTextContent('Add search');
    filter('#5');
    expect(screen.getByTestId('pr-item')).toHaveTextContent('Fix crash');
    filter('#999');
    expect(screen.queryByTestId('pr-item')).toBeNull();
    expect(screen.queryByText(/Looking up PR/)).toBeNull();
    expect(screen.getByText(/No matching open pull requests/)).toBeVisible();
    fireEvent.click(screen.getByTestId('source-tab-issue'));
    expect(await screen.findByTestId('issue-item')).toBeDisabled();
    expect(screen.getByTestId('source-filter')).toHaveValue('');
    filter('absent');
    expect(screen.queryByTestId('issue-item')).toBeNull();
    expect(screen.getByText(/No open issues/)).toBeVisible();
    filter('7');
    expect(screen.getByTestId('issue-item')).toBeDisabled();
    expect(screen.getByTestId('create-workspace-submit')).toBeDisabled();
    expect(api.stream).not.toHaveBeenCalled();
    expect(
      api.invoke.mock.calls.filter(([route]) => route.startsWith('github:')),
    ).toEqual([
      ['github:listPrs', { projectId }],
      ['github:listIssues', { projectId }],
    ]);
  });

  it.each(['resolve', 'reject'])(
    'ignores a late issue %s after switching back to PRs',
    async (action) => {
      let done!: () => void;
      const old = new Promise<IssueListItem[]>((resolve, reject) => {
        done = () =>
          action === 'resolve'
            ? resolve(ISSUES)
            : reject(new Error('private-error-canary'));
      });
      const api = openDialog('offline', projectId, { loadIssues: () => old });
      await screen.findAllByTestId('branch-item');
      fireEvent.click(screen.getByTestId('source-tab-issue'));
      expect(api.invoke).toHaveBeenCalledWith('github:listIssues', {
        projectId,
      });
      fireEvent.click(screen.getByTestId('source-tab-pr'));
      await screen.findAllByTestId('pr-item');
      await act(async () => {
        done();
        await old.catch(() => undefined);
      });
      expect(screen.getAllByTestId('pr-item')).toHaveLength(2);
      expect(screen.queryByTestId('issue-item')).toBeNull();
      expect(screen.queryByTestId('github-list-error')).toBeNull();
      expect(api.stream).not.toHaveBeenCalled();
    },
  );
  it('retries failed offline reads without connecting or disclosing private details', async () => {
    const loadIssues = vi
      .fn<() => Promise<IssueListItem[]>>()
      .mockRejectedValueOnce(new Error('private-error-canary'))
      .mockResolvedValueOnce(ISSUES);
    const api = openDialog('offline', projectId, { loadIssues });
    await screen.findAllByTestId('branch-item');
    fireEvent.click(screen.getByTestId('source-tab-issue'));
    expect(
      await screen.findByTestId('github-list-error'),
    ).not.toHaveTextContent('private-error-canary');
    expect(screen.queryByTestId('github-token-input')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Retry preview/i }));
    expect(await screen.findByTestId('issue-item')).toBeDisabled();
    expect(loadIssues).toHaveBeenCalledTimes(2);
    expect(api.stream).not.toHaveBeenCalled();
  });
  it('keeps branch creation available without a GitHub grant', async () => {
    const api = openDialog(false);
    await screen.findAllByTestId('branch-item');
    expect(
      await screen.findByTestId('current-workspace-branch'),
    ).toHaveTextContent('feature/current-work');
    expect(screen.queryByTestId('source-tab-pr')).toBeNull();
    expect(screen.queryByTestId('source-tab-issue')).toBeNull();
    expect(screen.queryByLabelText('Creation mode')).toBeNull();
    expect(screen.queryByText('Project folder')).toBeNull();
    const release = screen
      .getAllByTestId('branch-item')
      .find((row) => row.textContent?.includes('release'));
    fireEvent.click(release!);
    fireEvent.click(screen.getByTestId('create-workspace-submit'));
    await waitFor(() => expect(api.stream).toHaveBeenCalledTimes(1));
    expect(api.stream.mock.calls[0]?.slice(0, 2)).toEqual([
      'workspace:create',
      expect.objectContaining({
        projectId,
        sourceKind: 'branch',
        baseBranch: 'origin/release',
      }),
    ]);
    expect(
      api.invoke.mock.calls.some(([route]) => route.startsWith('github:')),
    ).toBe(false);
  });

  it('previews recommendations, exact PRs and issues without auth or seeded creation', async () => {
    const api = openDialog(true, projectId, {
      lookupPr: async (number) => ({
        number,
        title: 'Older PR',
        url: 'https://github.com/x/y/pull/900',
      }),
    });
    fireEvent.click(screen.getByTestId('source-tab-pr'));
    expect(
      await screen.findByRole('button', { name: /Add search/ }),
    ).toBeDisabled();
    expect(screen.getByTestId('create-workspace-submit')).toBeDisabled();
    fireEvent.change(screen.getByTestId('source-filter'), {
      target: { value: '900' },
    });
    expect(
      await screen.findByRole('button', { name: /Older PR/ }),
    ).toBeDisabled();
    fireEvent.click(screen.getByTestId('source-tab-issue'));
    expect(await screen.findByTestId('issue-item')).toBeDisabled();
    expect(screen.getByTestId('create-workspace-submit')).toBeDisabled();
    expect(
      api.invoke.mock.calls.filter(([route]) => route.startsWith('github:')),
    ).toEqual([
      ['github:listWorkspacePrs', { projectId }],
      ['github:findOpenPr', { projectId, number: 900 }],
      ['github:listIssues', { projectId }],
    ]);
    expect(api.stream).not.toHaveBeenCalled();
  });

  it('keeps account controls unavailable after a failed GitHub read', async () => {
    const api = openDialog(true, projectId, { prReject: true });
    fireEvent.click(screen.getByTestId('source-tab-pr'));
    expect(await screen.findByTestId('github-list-error')).toBeVisible();
    expect(screen.queryByTestId('github-token-input')).toBeNull();
    expect(screen.queryByTestId('github-connect-submit')).toBeNull();
    expect(api.stream).not.toHaveBeenCalled();
  });

  it('does not extend fixture authority to registered projects', () => {
    const api = openDialog(true, 'other-project');
    expect(screen.queryByTestId('source-tab-pr')).toBeNull();
    expect(screen.queryByTestId('source-tab-issue')).toBeNull();
    expect(api.invoke).not.toHaveBeenCalled();
  });
});

describe('NewWorkspaceDialog — Branch tab', () => {
  it('shows editable generated names without workspace/worktree naming modes', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    expect(await screen.findByTestId('workspace-name-input')).toHaveValue(
      'paris',
    );
    expect(screen.getByTestId('worktree-name-input')).toHaveValue('paris');
    expect(screen.getByTestId('branch-name-input')).toHaveValue('paris');
    expect(screen.getByTestId('workspace-name-input')).toHaveClass('w-full');
    expect(screen.getByTestId('worktree-name-input')).toHaveClass('w-full');
    expect(screen.getByTestId('branch-name-input')).toHaveClass('w-full');
    expect(screen.queryByTestId('workspace-name-automatic')).toBeNull();
    expect(screen.queryByTestId('worktree-name-automatic')).toBeNull();
  });

  it('can use the selected existing branch instead of creating a new one', async () => {
    const api = installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.click(await screen.findByTestId('branch-mode-existing'));
    const release = (await screen.findAllByTestId('branch-item')).find(
      (item) => item.getAttribute('data-branch-ref') === 'origin/release',
    );
    fireEvent.click(release as HTMLElement);

    expect(screen.getByTestId('existing-branch-name')).toHaveTextContent(
      'release',
    );
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(
      api.stream.mock.calls.find((call) => call[0] === 'workspace:create')?.[1],
    ).toMatchObject({
      baseBranch: 'origin/release',
      branch: 'release',
      sourceKind: 'branch',
    });
  });

  it('keeps the branch results area at a fixed scrollable height', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    await screen.findAllByTestId('branch-item');
    expect(screen.getByTestId('branch-results')).toHaveClass(
      'h-64',
      'overflow-y-auto',
    );
    expect(screen.getByTestId('new-workspace-overlay')).toHaveClass(
      'fixed',
      'inset-0',
      'z-[100]',
    );
    expect(screen.getByTestId('new-workspace-dialog')).toHaveClass('z-[110]');
    expect(screen.getByTestId('new-workspace-dialog').parentElement).toBe(
      document.body,
    );
  });

  it('closes when clicking outside the modal panel', async () => {
    installApi();
    const onClose = vi.fn();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={onClose} />);

    const outside = screen.getByTestId('new-workspace-dialog');
    fireEvent.pointerDown(outside);
    fireEvent.click(outside);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('stays open when a text-selection drag starts inside and ends outside', async () => {
    installApi();
    const onClose = vi.fn();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={onClose} />);

    const outside = screen.getByTestId('new-workspace-dialog');
    fireEvent.pointerDown(screen.getByText('New Workspace'));
    fireEvent.pointerUp(outside);
    fireEvent.click(outside);

    expect(onClose).not.toHaveBeenCalled();
  });

  it('stays open when clicking inside the modal panel', async () => {
    installApi();
    const onClose = vi.fn();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={onClose} />);

    fireEvent.click(screen.getByText('New Workspace'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes when pressing Cancel', async () => {
    installApi();
    const onClose = vi.fn();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps PR and issue results at the same fixed scrollable height', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.click(screen.getByTestId('source-tab-pr'));
    await screen.findAllByTestId('pr-item');
    expect(screen.getByTestId('pr-list')).toHaveClass(
      'h-64',
      'overflow-y-auto',
    );

    fireEvent.click(screen.getByTestId('source-tab-issue'));
    await screen.findAllByTestId('issue-item');
    expect(screen.getByTestId('issue-list')).toHaveClass(
      'h-64',
      'overflow-y-auto',
    );
  });

  it('keeps cached branches usable when the remote refresh fails', async () => {
    installApi({
      fetchWarning:
        'Could not refresh the remote. Showing cached local branches.',
    });
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={vi.fn()} />);

    expect(await screen.findByTestId('branch-list-warning')).toHaveTextContent(
      'Showing cached local branches',
    );
    expect(screen.getAllByTestId('branch-item')).toHaveLength(3);
    fireEvent.click(screen.getAllByTestId('branch-item')[0]);
    expect(screen.getByTestId('create-workspace-submit')).toBeEnabled();
  });

  it('closes after the workspace is created and selected', async () => {
    const api = installApi();
    const onClose = vi.fn();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={onClose} />);

    await waitFor(() =>
      expect(screen.getAllByTestId('branch-item')).not.toHaveLength(0),
    );
    fireEvent.click(screen.getAllByTestId('branch-item')[0]);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    expect(onClose).toHaveBeenCalledOnce();
    expect(useWorkspacesStore.getState().selectedWorkspaceId).toBe('ws-new');
    expect(api.stream).toHaveBeenCalledWith(
      'workspace:create',
      expect.objectContaining({ projectId: PROJECT_ID }),
      expect.any(Function),
      expect.any(Object),
    );
  });

  it('shows remote branches without origin/ plus local-only branches and creates from the selected ref', async () => {
    const api = installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getAllByTestId('branch-item').length).toBe(3);
    });
    expect(api.invoke).toHaveBeenCalledWith('project:listBranches', {
      projectId: PROJECT_ID,
    });
    const labels = screen
      .getAllByTestId('branch-item')
      .map((item) => item.textContent ?? '');
    expect(labels.some((text) => text.includes('origin/'))).toBe(false);
    expect(labels.some((text) => text.includes('main'))).toBe(true);
    expect(labels.some((text) => text.includes('release'))).toBe(true);
    expect(labels.some((text) => text.includes('local-only'))).toBe(true);

    const release = screen
      .getAllByTestId('branch-item')
      .find((el) => el.getAttribute('data-branch-ref') === 'origin/release');
    fireEvent.click(release as HTMLElement);
    expect(api.stream).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    await waitFor(() => {
      expect(api.stream).toHaveBeenCalled();
    });
    const call = api.stream.mock.calls.find((c) => c[0] === 'workspace:create');
    expect(call).toBeDefined();
    const arg = call?.[1] as {
      sourceKind?: string;
      baseBranch?: string;
      location?: string;
    };
    expect(arg.sourceKind).toBe('branch');
    expect(arg.baseBranch).toBe('origin/release');
    expect(arg.location).toBe('worktree');
  });

  it('filters branch rows by name', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getAllByTestId('branch-item').length).toBe(3);
    });

    fireEvent.change(screen.getByTestId('source-filter'), {
      target: { value: 'rel' },
    });

    expect(screen.getAllByTestId('branch-item')).toHaveLength(1);
    expect(screen.getByText('release')).toBeInTheDocument();
    expect(screen.queryByText('main')).not.toBeInTheDocument();
  });

  it('can use the current checkout without showing a harness picker', async () => {
    const api = installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    expect(screen.queryByText('From Linear')).not.toBeInTheDocument();
    expect(screen.queryByText('Harness')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('location-project'));

    expect(
      await screen.findByTestId('current-workspace-branch'),
    ).toHaveTextContent('feature/current-work');
    expect(screen.queryByTestId('source-section')).toBeNull();
    expect(screen.getByTestId('create-workspace-submit')).toBeEnabled();
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    const call = api.stream.mock.calls.find((c) => c[0] === 'workspace:create');
    expect(call?.[1]).toMatchObject({
      sourceKind: 'branch',
      location: 'project',
    });
    expect(call?.[1]).not.toHaveProperty('baseBranch');
    expect(call?.[1]).not.toHaveProperty('harness');
  });

  it('sends a validated custom worktree name when selected', async () => {
    const api = installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.change(screen.getByTestId('worktree-name-input'), {
      target: { value: 'feature-search' },
    });
    await waitFor(() => {
      expect(screen.getAllByTestId('branch-item').length).toBe(3);
    });
    fireEvent.click(screen.getAllByTestId('branch-item')[0]);
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    const call = api.stream.mock.calls.find((c) => c[0] === 'workspace:create');
    expect(call?.[1]).toMatchObject({
      location: 'worktree',
      worktreeName: 'feature-search',
    });
  });

  it('normalizes typed worktree names to the filesystem-safe format', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);
    const input = screen.getByTestId('worktree-name-input');

    fireEvent.change(input, { target: { value: 'W2BT-17908' } });
    expect(input).toHaveValue('w2bt-17908');
    expect(input).toHaveAttribute('aria-invalid', 'false');

    fireEvent.change(input, { target: { value: ' Feature / Search ' } });
    expect(input).toHaveValue('feature-search-');
    fireEvent.blur(input);
    expect(input).toHaveValue('feature-search');

    fireEvent.change(input, { target: { value: 'Résumé---Été' } });
    expect(input).toHaveValue('resume-ete');

    fireEvent.change(input, { target: { value: '///' } });
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('create-workspace-submit')).toBeDisabled();
  });

  it('fully normalizes pasted worktree names and submits the result', async () => {
    const api = installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);
    const input = screen.getByTestId('worktree-name-input');
    await waitFor(() => expect(input).toHaveValue('paris'));
    (input as HTMLInputElement).setSelectionRange(0, 'paris'.length);

    fireEvent.paste(input, {
      clipboardData: {
        getData: () => ` W2BT / Feature ${'A'.repeat(80)} `,
      },
    });

    const expected = `w2bt-feature-${'a'.repeat(50)}`;
    expect(input).toHaveValue(expected);
    expect(expected).toHaveLength(63);
    expect(input).toHaveAttribute('aria-invalid', 'false');

    await waitFor(() => {
      expect(screen.getAllByTestId('branch-item').length).toBe(3);
    });
    fireEvent.click(screen.getAllByTestId('branch-item')[0]);
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(
      api.stream.mock.calls.find((call) => call[0] === 'workspace:create')?.[1],
    ).toMatchObject({ worktreeName: expected });
  });

  it('sends separate custom workspace and branch names', async () => {
    const api = installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.change(screen.getByTestId('workspace-name-input'), {
      target: { value: 'search-workspace' },
    });
    fireEvent.change(screen.getByTestId('branch-name-input'), {
      target: { value: 'feature/search' },
    });
    await waitFor(() =>
      expect(screen.getAllByTestId('branch-item')).not.toHaveLength(0),
    );
    fireEvent.click(screen.getAllByTestId('branch-item')[0]);
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    await waitFor(() => expect(api.stream).toHaveBeenCalled());
    expect(
      api.stream.mock.calls.find((call) => call[0] === 'workspace:create')?.[1],
    ).toMatchObject({
      name: 'search-workspace',
      branch: 'feature/search',
    });
  });

  it('accepts a human-readable workspace name', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    const input = await screen.findByTestId('workspace-name-input');
    fireEvent.change(input, {
      target: { value: 'Search workspace — July' },
    });

    expect(input).toHaveAttribute('aria-invalid', 'false');
  });

  it('blocks invalid custom branch names', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.change(screen.getByTestId('branch-name-input'), {
      target: { value: 'feature bad' },
    });

    expect(screen.getByTestId('branch-name-input')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByTestId('create-workspace-submit')).toBeDisabled();
  });

  it('keeps location and worktree naming above and independent from source selection', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.change(screen.getByTestId('worktree-name-input'), {
      target: { value: 'persistent-name' },
    });

    const sourceSection = screen.getByTestId('source-section');
    expect(
      screen
        .getByTestId('location-worktree')
        .compareDocumentPosition(sourceSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen
        .getByTestId('worktree-name-input')
        .compareDocumentPosition(sourceSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(screen.getByTestId('source-tab-pr'));
    await screen.findAllByTestId('pr-item');
    expect(screen.getByTestId('location-worktree')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('worktree-name-input')).toHaveValue(
      'persistent-name',
    );

    fireEvent.click(screen.getByTestId('source-tab-issue'));
    await screen.findAllByTestId('issue-item');
    expect(screen.getByTestId('worktree-name-input')).toHaveValue(
      'persistent-name',
    );
  });
});

describe('NewWorkspaceDialog — From PR tab', () => {
  it('lists PRs and creates a workspace with sourceKind "pr" on submit', async () => {
    const api = installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.click(screen.getByTestId('source-tab-pr'));

    // The PR list loads from github:listPrs.
    await waitFor(() => {
      expect(screen.getAllByTestId('pr-item').length).toBe(PRS.length);
    });
    expect(api.invoke).toHaveBeenCalledWith('github:listPrs', {
      projectId: PROJECT_ID,
    });

    // Select the first PR → a workspace:create stream tagged sourceKind:'pr'.
    const first = screen
      .getAllByTestId('pr-item')
      .find((el) => el.getAttribute('data-pr-number') === '3');
    fireEvent.click(first as HTMLElement);
    expect(api.stream).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    await waitFor(() => {
      expect(api.stream).toHaveBeenCalled();
    });
    const call = api.stream.mock.calls.find((c) => c[0] === 'workspace:create');
    expect(call).toBeDefined();
    const arg = call?.[1] as {
      sourceKind?: string;
      sourceRef?: string;
      location?: string;
    };
    expect(arg.sourceKind).toBe('pr');
    expect(arg.sourceRef).toBe('3');
    expect(arg.location).toBe('worktree');
  });

  it('hides sources for the current checkout and restores the prior tab for worktrees', async () => {
    installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.click(screen.getByTestId('source-tab-pr'));
    await screen.findAllByTestId('pr-item');
    fireEvent.click(screen.getByTestId('location-project'));

    expect(screen.getByTestId('location-project')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByTestId('source-section')).toBeNull();
    expect(screen.getByTestId('create-workspace-submit')).toBeEnabled();

    fireEvent.click(screen.getByTestId('location-worktree'));
    expect(screen.getByTestId('source-tab-pr')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await screen.findAllByTestId('pr-item')).not.toHaveLength(0);
  });
});

describe('NewWorkspaceDialog — From issue tab', () => {
  it('seeds a one-time pendingPrompt for the created workspace', async () => {
    installApi({ createdId: 'ws-issue' });
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.click(screen.getByTestId('source-tab-issue'));

    await waitFor(() => {
      expect(screen.getAllByTestId('issue-item').length).toBe(ISSUES.length);
    });

    fireEvent.click(screen.getByTestId('issue-item'));
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    // The composer store now holds the issue text keyed on the new workspace id.
    await waitFor(() => {
      const pending =
        useComposerStore.getState().pendingPromptByWorkspace['ws-issue'];
      expect(pending).toBeDefined();
    });
    const taken = useComposerStore.getState().takePendingPrompt('ws-issue');
    expect(taken).toContain('Fix the bug');
    expect(taken).toContain('https://github.com/x/y/issues/7');
    // Consumed once → a second read is undefined.
    expect(
      useComposerStore.getState().takePendingPrompt('ws-issue'),
    ).toBeUndefined();
  });
});

describe('NewWorkspaceDialog — Jira preset', () => {
  const secondIssue = {
    ...JIRA_ISSUES[0]!,
    key: 'TEAM-456',
    title: 'Improve Branch Defaults',
    url: 'https://example.atlassian.net/browse/TEAM-456',
  };

  async function linkJira(): Promise<void> {
    expect(screen.queryByTestId('jira-section')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Creation mode'), {
      target: { value: 'jira' },
    });
    expect(
      screen.queryByTestId('workspace-name-input'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('source-section')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('create-workspace-submit'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Assigned to you' }),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('jira-issue-item'));
  }

  it('reuses Jira naming patterns and scrolls to the saved base branch', async () => {
    installApi();
    const onClose = vi.fn();
    const first = render(
      <NewWorkspaceDialog projectId={PROJECT_ID} onClose={onClose} />,
    );
    await linkJira();
    fireEvent.change(screen.getByTestId('workspace-name-input'), {
      target: { value: 'TEAM-123 | Fix Workspace Integration' },
    });
    fireEvent.change(screen.getByTestId('worktree-name-input'), {
      target: { value: 'work-team-123' },
    });
    fireEvent.change(screen.getByTestId('branch-name-input'), {
      target: { value: 'feature/team-123-fix-workspace-integration' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'release' }));
    fireEvent.click(screen.getByTestId('create-workspace-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    first.unmount();

    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        if (this.getAttribute('data-testid') === 'branch-results') {
          return new DOMRect(0, 100, 300, 256);
        }
        if (this.getAttribute('data-branch-ref') === 'origin/release') {
          return new DOMRect(0, 500, 300, 32);
        }
        return new DOMRect();
      },
    );
    installApi({ jiraIssues: [secondIssue] });
    const next = render(
      <NewWorkspaceDialog projectId={PROJECT_ID} onClose={vi.fn()} />,
    );
    await linkJira();
    expect(screen.getByTestId('workspace-name-input')).toHaveValue(
      'TEAM-456 | Improve Branch Defaults',
    );
    expect(screen.getByTestId('worktree-name-input')).toHaveValue(
      'work-team-456',
    );
    expect(screen.getByTestId('branch-name-input')).toHaveValue(
      'feature/team-456-improve-branch-defaults',
    );
    expect(
      await screen.findByRole('button', { name: 'release' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('branch-results').scrollTop).toBe(288);
    next.unmount();

    installApi({ jiraIssues: [secondIssue], branches: ['origin/main'] });
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={vi.fn()} />);
    await linkJira();
    expect(await screen.findByRole('button', { name: 'main' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('supports exact key lookup when no project-key picker result is used', async () => {
    const api = installApi();
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Creation mode'), {
      target: { value: 'jira' },
    });

    fireEvent.change(await screen.findByTestId('jira-exact-input'), {
      target: { value: 'TEAM-123' },
    });
    fireEvent.click(screen.getByTestId('jira-exact-load'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('jira:getIssue', {
        issueKeyOrUrl: 'TEAM-123',
      }),
    );
    expect(screen.getByTestId('selected-jira-issue')).toHaveTextContent(
      'TEAM-123',
    );
    expect(screen.getByTestId('source-tab-branch')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});

describe('saved workspace setups', () => {
  it('starts with recommendations and browses other PRs when searching by title', async () => {
    const api = installApi({ recommendedPrs: [PRS[0]!] });
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Creation mode'), {
      target: { value: 'pr' },
    });
    expect(await screen.findByText('Add search')).toBeInTheDocument();
    expect(screen.queryByText('Fix crash')).not.toBeInTheDocument();
    expect(api.invoke).not.toHaveBeenCalledWith('github:listPrs', {
      projectId: PROJECT_ID,
    });
    const filter = screen.getByTestId('source-filter');
    fireEvent.change(filter, { target: { value: 'Fix crash' } });
    expect(await screen.findByText('Fix crash')).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: '' } });
    expect(await screen.findByText('Add search')).toBeInTheDocument();
    expect(screen.queryByText('Fix crash')).not.toBeInTheDocument();
  });

  it('finds an open PR by number beyond the initial list and creates its worktree', async () => {
    const api = installApi({
      lookupPr: async (number) =>
        number === 9271
          ? {
              number,
              title: 'Older open PR',
              url: 'https://github.com/x/y/pull/9271',
            }
          : null,
    });
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Creation mode'), {
      target: { value: 'pr' },
    });
    await screen.findByText('Add search');
    fireEvent.change(screen.getByTestId('source-filter'), {
      target: { value: '9271' },
    });
    fireEvent.click(
      await screen.findByRole('button', { name: /Older open PR/ }),
    );
    expect(api.invoke).toHaveBeenCalledWith('github:findOpenPr', {
      projectId: PROJECT_ID,
      number: 9271,
    });
    fireEvent.click(screen.getByTestId('create-workspace-submit'));
    expect(api.stream).toHaveBeenCalledWith(
      'workspace:create',
      expect.objectContaining({ sourceKind: 'pr', sourceRef: '9271' }),
      expect.any(Function),
      expect.any(Object),
    );
  });

  it('reveals the PR workspace setup only after selection and opens Terminal after checkout', async () => {
    let finish!: () => void;
    const finishSetup = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let startupReady!: () => void;
    const finishStartup = new Promise<void>((resolve) => {
      startupReady = resolve;
    });
    const api = installApi({ finishSetup, finishStartup });
    const setupKey = `harness:workspace-setups:${PROJECT_ID}`;
    const saved = { source: 'pr', name: 'Old PR setup' };
    const legacySetups = JSON.stringify({
      saved: [{ ...saved, prompt: 'Check the dev environment.' }],
      recent: { source: 'jira' },
    });
    localStorage.setItem(setupKey, legacySetups);
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);
    expect(
      screen.queryByRole('option', { name: /Use again/ }),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Creation mode'), {
      target: { value: 'saved:Old PR setup' },
    });
    expect(
      screen.queryByTestId('workspace-name-input'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Workspace setup' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('create-workspace-submit'),
    ).not.toBeInTheDocument();
    fireEvent.click((await screen.findAllByTestId('pr-item'))[0]);
    expect(api.invoke).toHaveBeenCalledWith('github:listWorkspacePrs', {
      projectId: PROJECT_ID,
    });
    expect(
      screen.getByRole('heading', { name: 'Workspace setup' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('workspace-name-input')).toBeInTheDocument();
    expect(
      screen.queryByLabelText('Add startup script'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Save setup as (optional)'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Message to send after setup (optional)'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('create-workspace-submit'));

    expect(api.stream).toHaveBeenCalledWith(
      'workspace:create',
      expect.objectContaining({
        location: 'worktree',
        sourceKind: 'pr',
        sourceRef: '3',
        setupSteps: [],
      }),
      expect.any(Function),
      expect.any(Object),
    );
    expect(api.stream).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() =>
      expect(api.stream).toHaveBeenCalledWith(
        'workspace:runSetup',
        { workspaceId: 'ws-new', steps: [] },
        expect.any(Function),
        expect.any(Object),
      ),
    );
    expect(useNavStore.getState().target).toEqual({
      workspaceId: 'ws-new',
      pane: 'terminal',
    });
    await act(async () => startupReady());
    expect(localStorage.getItem(setupKey)).toBe(legacySetups);
    expect(api.stream.mock.calls.map(([name]) => name)).toEqual([
      'workspace:create',
      'workspace:runSetup',
    ]);
  });

  it('shows setup errors for a legacy saved Jira preset', async () => {
    let fail!: (error: Error) => void;
    const finishSetup = new Promise<void>((_, reject) => {
      fail = reject;
    });
    const api = installApi({ finishSetup });
    const setupKey = `harness:workspace-setups:${PROJECT_ID}`;
    const oldSetups = JSON.stringify({
      saved: [
        {
          name: 'Old Jira setup',
          source: 'jira',
          steps: [{ scriptName: 'server', waitFor: 'port', port: 6060 }],
          prompt: 'Old Jira instructions',
        },
      ],
    });
    localStorage.setItem(setupKey, oldSetups);
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Creation mode'), {
      target: { value: 'jira' },
    });
    expect(screen.queryByTestId('location-worktree')).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Add startup script'),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Creation mode'), {
      target: { value: 'saved:Old Jira setup' },
    });
    expect(
      screen.queryByLabelText('Local port for server'),
    ).not.toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('jira-issue-item'));
    expect(
      screen.queryByLabelText('Message to send after setup (optional)'),
    ).not.toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith(
      'jira:listWorkspaceRecommendations',
      { projectId: PROJECT_ID },
    );
    fireEvent.click(screen.getByTestId('create-workspace-submit'));
    expect(api.stream).toHaveBeenCalledWith(
      'workspace:create',
      expect.objectContaining({
        location: 'worktree',
        jiraIssueKeyOrUrl: 'TEAM-123',
        setupSteps: [],
      }),
      expect.any(Function),
      expect.any(Object),
    );
    fail(new Error('Setup command failed'));
    await waitFor(() =>
      expect(useWorkspaceCreationStore.getState().current?.status).toBe(
        'error',
      ),
    );
    expect(localStorage.getItem(setupKey)).toBe(oldSetups);
    expect(api.invoke).not.toHaveBeenCalledWith('settings:getProject', {
      projectId: PROJECT_ID,
    });
  });
});

describe('NewWorkspaceDialog — no connected account', () => {
  it('renders the Connect GitHub empty state and reloads PRs after connecting', async () => {
    installApi({ prReject: true });
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.click(screen.getByTestId('source-tab-pr'));

    await waitFor(() => {
      expect(screen.getByTestId('github-empty')).toBeInTheDocument();
    });
    // The dialog itself is still mounted (did not crash).
    expect(screen.getByTestId('new-workspace-dialog')).toBeInTheDocument();
    expect(screen.queryAllByTestId('pr-item').length).toBe(0);

    fireEvent.change(screen.getByTestId('github-token-input'), {
      target: { value: 'github_pat_secret123' },
    });
    fireEvent.click(screen.getByTestId('github-connect-submit'));

    await waitFor(() => {
      expect(screen.getAllByTestId('pr-item').length).toBe(PRS.length);
    });
  });

  it('uses an authenticated GitHub CLI session from global settings before listing PRs', async () => {
    const api = installApi({
      prReject: true,
      githubCliAuthenticated: true,
    });
    render(<NewWorkspaceDialog projectId={PROJECT_ID} onClose={() => {}} />);

    fireEvent.click(screen.getByTestId('source-tab-pr'));

    await waitFor(() => {
      expect(screen.getAllByTestId('pr-item').length).toBe(PRS.length);
    });
    expect(api.invoke).toHaveBeenCalledWith('github:cliStatus', undefined);
    expect(api.invoke).toHaveBeenCalledWith('github:connectGhCli', undefined);
  });
});
