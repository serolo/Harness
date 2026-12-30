// DiffPanel: the diff viewer + comments + checkpoint revert (Phase 4, Tasks 10/11).
// Runs under jsdom with a stubbed `window.api` — the ONLY main-process access point —
// mirroring `ChatPanel.test.tsx`'s harness so the real @renderer/ipc funnel + real
// components run. Monaco can't render in jsdom, so `@monaco-editor/react` is mocked.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';

import { DiffPanel } from './DiffPanel';
import { DiffView } from './DiffView';
import { createQueryClient } from '@renderer/app/providers';
import { useDiffStore } from '@renderer/stores/diff';
import { useChatStore } from '@renderer/stores/chat';
import type {
  Checkpoint,
  CommitInfo,
  DiffComment,
  DiffSet,
  FileDiff,
  SendToAgentResult,
} from '@shared/review';
import type { TurnStreamChunk } from '@shared/ipc';
import type { PrSummary } from '@shared/github';
import type { GitStashEntry, GitWorkingState } from '@shared/git';
import type { Workspace } from '@shared/models';

// Monaco cannot render in jsdom — stub the DiffEditor as a plain div so DiffView
// mounts without pulling in the real editor.
vi.mock('@monaco-editor/react', () => ({
  DiffEditor: (props: {
    original?: string;
    modified?: string;
    theme?: string;
    options?: {
      compactMode?: boolean;
      scrollbar?: {
        verticalScrollbarSize?: number;
        verticalSliderSize?: number;
        horizontalScrollbarSize?: number;
        horizontalSliderSize?: number;
      };
      renderOverviewRuler?: boolean;
      overviewRulerLanes?: number;
      glyphMargin?: boolean;
      folding?: boolean;
      lineDecorationsWidth?: number;
      lineNumbersMinChars?: number;
      hideUnchangedRegions?: {
        enabled?: boolean;
        contextLineCount?: number;
        minimumLineCount?: number;
        revealLineCount?: number;
      };
    };
  }) => (
    <div
      data-testid="monaco-diff"
      data-original={props.original}
      data-modified={props.modified}
      data-theme={props.theme}
      data-compact-mode={String(props.options?.compactMode)}
      data-vertical-scrollbar-size={String(
        props.options?.scrollbar?.verticalScrollbarSize,
      )}
      data-vertical-slider-size={String(
        props.options?.scrollbar?.verticalSliderSize,
      )}
      data-horizontal-scrollbar-size={String(
        props.options?.scrollbar?.horizontalScrollbarSize,
      )}
      data-horizontal-slider-size={String(
        props.options?.scrollbar?.horizontalSliderSize,
      )}
      data-render-overview-ruler={String(props.options?.renderOverviewRuler)}
      data-overview-ruler-lanes={String(props.options?.overviewRulerLanes)}
      data-glyph-margin={String(props.options?.glyphMargin)}
      data-folding={String(props.options?.folding)}
      data-line-decorations-width={String(props.options?.lineDecorationsWidth)}
      data-line-numbers-min-chars={String(props.options?.lineNumbersMinChars)}
      data-hide-unchanged-regions={String(
        props.options?.hideUnchangedRegions?.enabled,
      )}
      data-unchanged-context-lines={String(
        props.options?.hideUnchangedRegions?.contextLineCount,
      )}
      data-unchanged-minimum-lines={String(
        props.options?.hideUnchangedRegions?.minimumLineCount,
      )}
      data-unchanged-reveal-lines={String(
        props.options?.hideUnchangedRegions?.revealLineCount,
      )}
    />
  ),
  default: () => null,
}));

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

const DIFF_SET: DiffSet = {
  baseRef: 'main',
  headRef: 'HEAD',
  files: [
    {
      path: 'src/foo.ts',
      oldPath: null,
      change: 'modified',
      additions: 3,
      deletions: 1,
    },
  ],
};

const UNCOMMITTED_DIFF_SET: DiffSet = {
  baseRef: 'HEAD',
  headRef: 'HEAD',
  files: [
    {
      path: 'src/pending.ts',
      oldPath: null,
      change: 'modified',
      additions: 1,
      deletions: 0,
    },
  ],
};

const FILE_DIFF: FileDiff = {
  path: 'src/foo.ts',
  oldContent: 'old line\n',
  newContent: 'new line\n',
  hunks: [],
};

const COMMITS: CommitInfo[] = [
  {
    sha: '64e053b1234567890abcdef1234567890abcdef1',
    shortSha: '64e053b',
    subject: 'More ui changes',
    author: 'Sebastian Romero',
    date: Date.now() - 60 * 60 * 1000,
  },
];

const CHECKPOINTS: Checkpoint[] = [
  {
    id: 'cp1',
    workspaceId: 'ws1',
    turnId: 't1',
    refName: 'refs/checkpoints/ws1/0',
    sha: 'abcdef1234567890',
    createdAt: 1,
  },
];

function workspaceWithBase(baseBranch: string): Workspace {
  return {
    id: 'ws1',
    projectId: 'project1',
    name: 'Montpellier',
    branch: 'agent/montpellier',
    baseBranch,
    worktreePath: '/managed/worktree',
    status: 'idle',
    sourceKind: null,
    sourceRef: null,
    harness: 'claude_code',
    port: null,
    createdAt: 1,
    archivedAt: null,
    prNumber: null,
    location: 'worktree',
    isUnread: false,
    isPinned: false,
  };
}

let createdComment: DiffComment | null = null;

function installApi(opts: {
  comments?: DiffComment[];
  sendToAgentResult?: SendToAgentResult;
  stream?: ApiStub['stream'];
  diffSet?: DiffSet;
  commits?: CommitInfo[];
  workspacePr?: PrSummary | null;
  workspacePrError?: Error;
  workspacePrOpenError?: Error;
  branches?: string[];
  comparisonBehind?: number;
  setBaseBranchError?: Error;
  behind?: number;
  baseBehind?: number;
  uncommittedFileCount?: number;
  pull?: () => Promise<void>;
  pullBase?: () => Promise<void>;
  workingState?: GitWorkingState;
  workingChangesError?: Error;
  stage?: (paths?: string[]) => Promise<void>;
  unstage?: (paths?: string[]) => Promise<void>;
  commit?: (subject: string, description?: string) => Promise<{ sha: string }>;
  push?: () => Promise<void>;
  stash?: () => Promise<void>;
  stashes?: GitStashEntry[];
  applyStash?: (stashRef: string, deleteAfterApply: boolean) => Promise<void>;
}): ApiStub {
  const invoke = vi.fn((channel: string, req?: unknown) => {
    switch (channel) {
      case 'diff:get':
        return Promise.resolve(opts.diffSet ?? DIFF_SET);
      case 'diff:menu': {
        const targetRef =
          (req as { targetRef?: string } | undefined)?.targetRef ??
          'origin/main';
        return Promise.resolve({
          currentBranch: 'agent/montpellier',
          targetRef,
          branches: opts.branches ?? ['origin/develop', 'origin/main'],
          commits: opts.commits ?? COMMITS,
          uncommittedFileCount: opts.uncommittedFileCount ?? 1,
          behind: opts.behind ?? 0,
          comparisonBehind: opts.comparisonBehind ?? 0,
        });
      }
      case 'diff:query':
        return Promise.resolve(
          (req as { scope?: { kind?: string } } | undefined)?.scope?.kind ===
            'uncommitted'
            ? UNCOMMITTED_DIFF_SET
            : DIFF_SET,
        );
      case 'diff:commits':
        return Promise.resolve(opts.commits ?? COMMITS);
      case 'diff:file':
        return Promise.resolve(FILE_DIFF);
      case 'diff:fileQuery':
        return Promise.resolve(FILE_DIFF);
      case 'workspace:listDirectory': {
        const path = (req as { path?: string } | undefined)?.path ?? '';
        return Promise.resolve(
          path === 'src'
            ? [{ name: 'foo.ts', path: 'src/foo.ts', kind: 'file' }]
            : [
                { name: 'ci', path: 'ci', kind: 'directory' },
                { name: 'src', path: 'src', kind: 'directory' },
                { name: 'package.json', path: 'package.json', kind: 'file' },
              ],
        );
      }
      case 'comment:list':
        return Promise.resolve(opts.comments ?? []);
      case 'comment:create': {
        const r = req as {
          workspaceId: string;
          filePath: string;
          lineStart: number | null;
          lineEnd: number | null;
          side: 'old' | 'new' | null;
          body: string;
        };
        createdComment = {
          id: 'c1',
          workspaceId: r.workspaceId,
          filePath: r.filePath,
          lineStart: r.lineStart,
          lineEnd: r.lineEnd,
          side: r.side,
          body: r.body,
          state: 'open',
          createdAt: Date.now(),
        };
        return Promise.resolve(createdComment);
      }
      case 'comment:resolve':
        return Promise.resolve(undefined);
      case 'comment:remove':
        return Promise.resolve(undefined);
      case 'comment:sendToAgent':
        return Promise.resolve(opts.sendToAgentResult ?? { attachments: [] });
      case 'review:run':
        return Promise.resolve({ prompt: 'Please review the diff.' });
      case 'checkpoint:list':
        return Promise.resolve(CHECKPOINTS);
      case 'checkpoint:revert':
        return Promise.resolve(undefined);
      case 'chat:history':
        return Promise.resolve({ turns: [] });
      case 'harness:list':
        return Promise.resolve([]);
      case 'github:getWorkspacePr':
        return opts.workspacePrError
          ? Promise.reject(opts.workspacePrError)
          : Promise.resolve(opts.workspacePr ?? null);
      case 'github:openPrUrl':
        return opts.workspacePrOpenError
          ? Promise.reject(opts.workspacePrOpenError)
          : Promise.resolve(undefined);
      case 'git:pullBranch':
        return opts.pull?.() ?? Promise.resolve(undefined);
      case 'git:pullBase':
        return opts.pullBase?.() ?? Promise.resolve(undefined);
      case 'git:workingChanges': {
        if (opts.workingChangesError)
          return Promise.reject(opts.workingChangesError);
        if (opts.workingState) return Promise.resolve(opts.workingState);
        const files = opts.diffSet?.files ?? UNCOMMITTED_DIFF_SET.files;
        const clean = opts.uncommittedFileCount === 0 || files.length === 0;
        return Promise.resolve({
          branch: 'agent/montpellier',
          upstream: 'origin/main',
          ahead: 0,
          behind: opts.behind ?? 0,
          unstaged: clean ? [] : files,
          staged: [],
          publishRef: 'origin/agent/montpellier',
          publishAhead: 0,
          publishBehind: opts.behind ?? 0,
          baseRef: 'origin/main',
          baseBehind: opts.baseBehind ?? 0,
        } satisfies GitWorkingState);
      }
      case 'git:fileChange':
        return Promise.resolve(FILE_DIFF);
      case 'git:stage':
        return (
          opts.stage?.((req as { paths?: string[] } | undefined)?.paths) ??
          Promise.resolve(undefined)
        );
      case 'git:unstage':
        return (
          opts.unstage?.((req as { paths?: string[] } | undefined)?.paths) ??
          Promise.resolve(undefined)
        );
      case 'git:commit': {
        const input = req as { subject: string; description?: string };
        return (
          opts.commit?.(input.subject, input.description) ??
          Promise.resolve({ sha: 'abc123' })
        );
      }
      case 'git:push':
        return opts.push?.() ?? Promise.resolve(undefined);
      case 'git:stash':
        return opts.stash?.() ?? Promise.resolve(undefined);
      case 'git:listStashes':
        return Promise.resolve(opts.stashes ?? []);
      case 'git:popStash':
        return Promise.resolve(undefined);
      case 'git:applyStash': {
        const input = req as {
          stashRef: string;
          deleteAfterApply: boolean;
        };
        return (
          opts.applyStash?.(input.stashRef, input.deleteAfterApply) ??
          Promise.resolve(undefined)
        );
      }
      case 'git:setBaseBranch':
        return opts.setBaseBranchError
          ? Promise.reject(opts.setBaseBranchError)
          : Promise.resolve(
              workspaceWithBase((req as { targetRef: string }).targetRef),
            );
      default:
        return Promise.resolve(undefined);
    }
  });
  const api: ApiStub = {
    invoke,
    on: vi.fn(() => () => {}),
    stream: opts.stream ?? vi.fn(() => Promise.resolve()),
  };
  (window as unknown as { api: ApiStub }).api = api;
  return api;
}

function renderDiffPanel(
  props: React.ComponentProps<typeof DiffPanel>,
): ReturnType<typeof render> {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <DiffPanel {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  createdComment = null;
  useDiffStore.setState({
    diffSetByWorkspace: {},
    selectedPathByWorkspace: {},
    fileDiffCacheByWorkspace: {},
    commitsByWorkspace: {},
    commitFilterByWorkspace: {},
    commentsByWorkspace: {},
    reviewPendingByWorkspace: {},
  });
  useChatStore.setState({ byWorkspace: {}, busyByWorkspace: {} });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('DiffPanel file list + diff view', () => {
  it('shows the Git comparison error alongside usable local changes', async () => {
    const warning =
      'fatal: Invalid symmetric difference expression origin/qa/153...HEAD';
    const stage = vi.fn(async () => {});
    installApi({
      stage,
      workingState: {
        branch: 'feature',
        upstream: 'origin/qa/153',
        ahead: 0,
        behind: 0,
        unstaged: UNCOMMITTED_DIFF_SET.files,
        staged: [],
        publishRef: null,
        baseRef: null,
        comparisonWarning: warning,
      },
    });
    renderDiffPanel({ workspaceId: 'ws1' });
    expect(await screen.findByRole('alert')).toHaveTextContent(warning);
    expect(
      await screen.findByTestId('git-file-unstaged-src/pending.ts'),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Stage all' }));
    await waitFor(() => expect(stage).toHaveBeenCalledOnce());
  });

  it('shows the returned error when local changes cannot be read', async () => {
    installApi({
      workingChangesError: new Error('workspace checkout is unavailable'),
    });
    renderDiffPanel({ workspaceId: 'ws1' });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'workspace checkout is unavailable',
    );
  });

  it('renders the four-part workbench and stages, commits, pushes, and stashes through typed IPC', async () => {
    const stage = vi.fn(async () => {});
    const commit = vi.fn(async () => ({ sha: 'abc123' }));
    const push = vi.fn(async () => {});
    const stash = vi.fn(async () => {});
    const api = installApi({
      stage,
      commit,
      push,
      stash,
      workingState: {
        branch: 'feature/workbench',
        upstream: 'origin/feature/workbench',
        ahead: 1,
        behind: 0,
        unstaged: UNCOMMITTED_DIFF_SET.files,
        staged: DIFF_SET.files,
      },
    });

    renderDiffPanel({ workspaceId: 'ws1' });

    const unstagedSection = await screen.findByTestId('git-unstaged-section');
    const stagedSection = screen.getByTestId('git-staged-section');
    const fileChanges = screen.getByTestId('git-file-changes');
    const commitDescription = screen.getByTestId('git-commit-description');
    const unstagedHeader = unstagedSection.querySelector('header');
    const unstagedFileList = unstagedSection.querySelector('.overflow-y-auto');
    const pendingFile = screen.getByTestId('git-file-unstaged-src/pending.ts');
    const stagePendingFile = screen.getByRole('button', {
      name: 'Stage src/pending.ts',
    });
    expect(unstagedSection).toHaveClass('bg-surface-card');
    expect(stagedSection).toHaveClass('bg-surface-card');
    expect(unstagedHeader).toHaveClass('bg-surface-panel', 'px-2');
    expect(unstagedHeader).not.toHaveClass('px-3');
    expect(stagedSection.querySelector('header')).toHaveClass(
      'bg-surface-panel',
    );
    expect(unstagedFileList).toHaveClass('git-file-list-scrollbar');
    expect(screen.getByTestId('git-workbench')).toHaveClass('overflow-hidden');
    expect(screen.getByTestId('git-workbench-grid')).toHaveClass(
      'min-h-0',
      'min-w-0',
      'overflow-hidden',
    );
    expect(pendingFile).toHaveClass('w-full', 'gap-1.5', 'px-2', 'py-1');
    expect(pendingFile.parentElement).toHaveClass('relative');
    expect(stagePendingFile).toHaveClass('absolute', 'right-1');
    expect(fileChanges).toHaveClass('bg-surface-card');
    expect(commitDescription).toHaveClass('bg-surface-card');
    expect(screen.getByRole('button', { name: 'Pull' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Push' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stash' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stage all' }));
    await waitFor(() => expect(stage).toHaveBeenCalledWith(undefined));

    fireEvent.change(screen.getByRole('textbox', { name: 'Commit subject' }), {
      target: { value: 'Build the Git workbench' },
    });
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Commit description' }),
      { target: { value: 'Adds the four-panel workflow.' } },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Commit 1 file' }));
    await waitFor(() =>
      expect(commit).toHaveBeenCalledWith(
        'Build the Git workbench',
        'Adds the four-panel workflow.',
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Push' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Stash' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stash' }));
    await waitFor(() => expect(stash).toHaveBeenCalled());
    expect(api.invoke).toHaveBeenCalledWith('git:fileChange', {
      workspaceId: 'ws1',
      path: 'src/pending.ts',
      area: 'unstaged',
    });
  });

  it('keeps an available file diff visible while surrounding state refreshes', () => {
    render(
      <DiffView
        path="src/foo.ts"
        fileDiff={FILE_DIFF}
        loading
        onAddComment={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('diff-view-loading')).not.toBeInTheDocument();
    const monaco = screen.getByTestId('monaco-diff');
    const detailHeader = screen.getByText('src/foo.ts').parentElement;
    expect(monaco).toHaveAttribute('data-modified', FILE_DIFF.newContent);
    expect(monaco).toHaveAttribute('data-compact-mode', 'true');
    expect(monaco).toHaveAttribute('data-vertical-scrollbar-size', '5');
    expect(monaco).toHaveAttribute('data-vertical-slider-size', '5');
    expect(monaco).toHaveAttribute('data-horizontal-scrollbar-size', '5');
    expect(monaco).toHaveAttribute('data-horizontal-slider-size', '5');
    expect(monaco).toHaveAttribute('data-render-overview-ruler', 'false');
    expect(monaco).toHaveAttribute('data-overview-ruler-lanes', '0');
    expect(monaco).toHaveAttribute('data-glyph-margin', 'false');
    expect(monaco).toHaveAttribute('data-folding', 'false');
    expect(monaco).toHaveAttribute('data-line-decorations-width', '4');
    expect(monaco).toHaveAttribute('data-line-numbers-min-chars', '3');
    expect(monaco).toHaveAttribute('data-hide-unchanged-regions', 'true');
    expect(monaco).toHaveAttribute('data-unchanged-context-lines', '3');
    expect(monaco).toHaveAttribute('data-unchanged-minimum-lines', '3');
    expect(monaco).toHaveAttribute('data-unchanged-reveal-lines', '20');
    expect(screen.getByTestId('diff-view')).toHaveClass('bg-surface-card');
    expect(detailHeader).toHaveClass('bg-surface-panel', 'h-8', 'px-2');
    expect(detailHeader).not.toHaveClass('px-3', 'py-1.5');
    expect(screen.getByTestId('diff-view-toggle-layout')).toHaveClass(
      'h-7',
      'px-2',
    );
    expect(screen.getByTestId('diff-view-add-comment')).toHaveClass(
      'h-7',
      'px-2',
    );
  });

  it('resizes the change lists and staging rows while keeping Commit Description fixed', async () => {
    installApi({});
    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-unstaged-section');

    const columns = screen.getByRole('separator', {
      name: 'Resize change lists and File Changes',
    });
    const stagingRows = screen.getByRole('separator', {
      name: 'Resize Unstaged and Staged sections',
    });
    expect(columns).toHaveAttribute('aria-orientation', 'vertical');
    expect(stagingRows).toHaveAttribute('aria-orientation', 'horizontal');

    fireEvent.keyDown(columns, { key: 'ArrowRight' });
    expect(columns).toHaveAttribute('aria-valuenow', '226');
    expect(screen.getByTestId('git-workbench-grid')).toHaveStyle({
      gridTemplateColumns: '226px 1px minmax(300px, 1fr)',
    });

    fireEvent.keyDown(stagingRows, { key: 'ArrowDown' });
    expect(stagingRows).toHaveAttribute('aria-valuenow', '236');
    expect(screen.getByTestId('git-change-lists')).toHaveStyle({
      gridTemplateRows: '236px 1px minmax(96px, 1fr)',
    });

    fireEvent.mouseDown(columns, { clientX: 100 });
    fireEvent.mouseMove(window, { clientX: 140 });
    fireEvent.mouseUp(window);
    expect(columns).toHaveAttribute('aria-valuenow', '266');

    fireEvent.mouseDown(stagingRows, { clientY: 100 });
    fireEvent.mouseMove(window, { clientY: 60 });
    fireEvent.mouseUp(window);
    expect(stagingRows).toHaveAttribute('aria-valuenow', '196');

    expect(
      screen
        .getByTestId('git-commit-description')
        .querySelector('[role="separator"]'),
    ).toBeNull();
    expect(screen.getByTestId('git-commit-description')).toHaveClass(
      'shrink-0',
    );
  });

  it('opens an Apply Stash dialog and keeps the stash by default', async () => {
    const applyStash = vi.fn(async () => {});
    const api = installApi({
      applyStash,
      stashes: [
        {
          ref: 'stash@{0}',
          message: 'On feature: Native package changes',
          createdAt: Date.now() - 60_000,
        },
        {
          ref: 'stash@{1}',
          message: 'On feature: Wizard review',
          createdAt: Date.now() - 120_000,
        },
      ],
    });
    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-unstaged-section');

    fireEvent.click(
      screen.getByRole('button', { name: 'Show recent stashes' }),
    );

    expect(
      await screen.findByRole('menu', { name: 'Recent stashes' }),
    ).toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith('git:listStashes', {
      workspaceId: 'ws1',
    });
    fireEvent.click(
      await screen.findByRole('menuitem', {
        name: 'Apply On feature: Native package changes',
      }),
    );

    const dialog = await screen.findByRole('dialog', { name: 'Apply Stash' });
    expect(dialog).toHaveTextContent(
      'Apply changes from this stash to your working directory.',
    );
    expect(dialog).toHaveTextContent('On feature: Native package changes');
    expect(
      screen.getByRole('checkbox', {
        name: 'Delete stash after applying',
      }),
    ).not.toBeChecked();
    expect(applyStash).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() =>
      expect(applyStash).toHaveBeenCalledWith('stash@{0}', false),
    );
    expect(api.invoke).toHaveBeenCalledWith('git:applyStash', {
      workspaceId: 'ws1',
      stashRef: 'stash@{0}',
      deleteAfterApply: false,
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Apply Stash' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('can delete a stash after applying it', async () => {
    const applyStash = vi.fn(async () => {});
    installApi({
      applyStash,
      stashes: [
        {
          ref: 'stash@{0}',
          message: 'On feature: Disposable work',
          createdAt: Date.now(),
        },
      ],
    });
    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-unstaged-section');
    fireEvent.click(
      screen.getByRole('button', { name: 'Show recent stashes' }),
    );
    fireEvent.click(
      await screen.findByRole('menuitem', {
        name: 'Apply On feature: Disposable work',
      }),
    );
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Delete stash after applying',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() =>
      expect(applyStash).toHaveBeenCalledWith('stash@{0}', true),
    );
  });

  it('keeps the Apply Stash dialog visible when applying conflicts', async () => {
    installApi({
      applyStash: async () => {
        throw new Error('stash conflict');
      },
      stashes: [
        {
          ref: 'stash@{0}',
          message: 'On feature: Conflicting work',
          createdAt: Date.now(),
        },
      ],
    });
    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-unstaged-section');
    fireEvent.click(
      screen.getByRole('button', { name: 'Show recent stashes' }),
    );
    fireEvent.click(
      await screen.findByRole('menuitem', {
        name: 'Apply On feature: Conflicting work',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(
      await screen.findByText(
        'Could not apply this stash. It was kept for recovery.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('dialog', { name: 'Apply Stash' }),
    ).toBeInTheDocument();
  });

  it('opens a lazy workspace tree from All files and sends file selections to the inspector', async () => {
    const api = installApi({});
    const onInspectFile = vi.fn();

    renderDiffPanel({ workspaceId: 'ws1', onInspectFile });
    await screen.findByTestId('git-file-unstaged-src/pending.ts');

    fireEvent.click(screen.getByRole('tab', { name: 'All files' }));

    const fileTree = await screen.findByTestId('workspace-file-tree');
    expect(fileTree).toBeInTheDocument();
    expect(fileTree.querySelector('.overflow-y-auto')).toHaveClass(
      'git-file-list-scrollbar',
    );
    expect(screen.getByRole('tab', { name: 'All files' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(api.invoke).toHaveBeenCalledWith('workspace:listDirectory', {
      workspaceId: 'ws1',
      path: '',
    });

    fireEvent.click(screen.getByRole('button', { name: 'src' }));
    expect(await screen.findByText('foo.ts')).toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith('workspace:listDirectory', {
      workspaceId: 'ws1',
      path: 'src',
    });

    fireEvent.click(screen.getByRole('button', { name: 'foo.ts' }));
    expect(onInspectFile).toHaveBeenCalledWith('src/foo.ts');
  });

  it('opens directly in All files when requested by the shell', async () => {
    installApi({});

    renderDiffPanel({ workspaceId: 'ws1', requestedView: 'all' });

    expect(
      await screen.findByRole('tab', { name: 'All files' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      await screen.findByTestId('workspace-file-tree'),
    ).toBeInTheDocument();
  });

  it('renders the file list from diff:get, then fetches diff:file and mounts the DiffEditor on selection', async () => {
    installApi({});

    renderDiffPanel({ workspaceId: 'ws1' });

    const fileRow = await screen.findByTestId(
      'git-file-unstaged-src/pending.ts',
    );
    expect(screen.getByTestId('git-changes-header')).toHaveTextContent(
      'Changes 1',
    );
    expect(screen.getByTestId('git-changes-header')).toHaveAttribute(
      'data-ui',
      'panel-tab-bar',
    );
    expect(screen.getByText('All files')).toBeInTheDocument();

    expect(fileRow).toBeInTheDocument();
    expect(fileRow).toHaveTextContent('+1');

    fireEvent.click(fileRow);

    const monaco = await screen.findByTestId('monaco-diff');
    expect(monaco).toHaveAttribute('data-original', 'old line\n');
    expect(monaco).toHaveAttribute('data-modified', 'new line\n');
  });

  it('keeps workbench previews local and shows only current-branch commits in History', async () => {
    installApi({});
    const onInspectFile = vi.fn();
    renderDiffPanel({ workspaceId: 'ws1', onInspectFile });

    fireEvent.click(
      await screen.findByTestId('git-file-unstaged-src/pending.ts'),
    );
    expect(onInspectFile).not.toHaveBeenCalled();
    expect(await screen.findByTestId('monaco-diff')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'History 1' }));
    const commitRow = await screen.findByTestId(
      `branch-history-commit-${COMMITS[0].sha}`,
    );
    expect(screen.getByTestId('branch-history-shell')).toHaveClass(
      'overflow-hidden',
    );
    expect(screen.getByTestId('branch-history-list')).toHaveClass(
      'git-file-list-scrollbar',
      'overflow-auto',
    );
    expect(commitRow).toHaveTextContent('More ui changes');
    expect(commitRow).toHaveTextContent('Sebastian Romero');
    expect(screen.getByTestId('branch-history-summary')).toHaveTextContent(
      COMMITS[0].sha,
    );
    expect(
      screen.queryByTestId('diff-file-src/pending.ts'),
    ).not.toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('diff-file-src/foo.ts'));
    expect(onInspectFile).toHaveBeenLastCalledWith('src/foo.ts', {
      targetRef: 'origin/main',
      scope: { kind: 'commit', sha: COMMITS[0].sha },
    });
    expect(await screen.findByTestId('monaco-diff')).toBeInTheDocument();
    expect(
      screen.getByRole('separator', {
        name: 'Resize branch history and commit details',
      }),
    ).toHaveAttribute('aria-orientation', 'horizontal');
    const historySplitter = screen.getByRole('separator', {
      name: 'Resize branch history and commit details',
    });
    fireEvent.keyDown(historySplitter, { key: 'ArrowDown' });
    expect(historySplitter).toHaveAttribute('aria-valuenow', '246');
    expect(screen.getByTestId('branch-history')).toHaveStyle({
      gridTemplateRows: '246px 1px minmax(190px, 1fr)',
    });
  });

  it('changes the persisted base/upstream and keeps History scoped to a branch commit', async () => {
    const api = installApi({});

    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-file-unstaged-src/pending.ts');
    fireEvent.click(screen.getByRole('tab', { name: 'History 1' }));
    await screen.findByTestId(`branch-history-commit-${COMMITS[0].sha}`);
    api.invoke.mockClear();

    fireEvent.click(screen.getByTestId('git-more'));
    fireEvent.click(screen.getByTestId('git-target-branch'));
    fireEvent.click(screen.getByTestId('git-target-option-origin/develop'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('diff:menu', {
        workspaceId: 'ws1',
        targetRef: 'origin/develop',
      }),
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('diff:query', {
        workspaceId: 'ws1',
        targetRef: 'origin/develop',
        scope: { kind: 'commit', sha: COMMITS[0].sha },
      }),
    );
    expect(
      await screen.findByTestId('diff-file-src/foo.ts'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('diff-file-src/pending.ts'),
    ).not.toBeInTheDocument();
    expect(api.invoke).toHaveBeenCalledWith('git:setBaseBranch', {
      workspaceId: 'ws1',
      targetRef: 'origin/develop',
    });
    expect(api.invoke.mock.calls.map(([channel]) => channel)).not.toContain(
      'diff:get',
    );
  });

  it('restores the previous target and shows an error when changing the base fails', async () => {
    installApi({ setBaseBranchError: new Error('git rejected target') });

    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-file-unstaged-src/pending.ts');
    fireEvent.click(screen.getByRole('tab', { name: 'History 1' }));
    await screen.findByTestId(`branch-history-commit-${COMMITS[0].sha}`);
    fireEvent.click(screen.getByTestId('git-more'));
    fireEvent.click(screen.getByTestId('git-target-branch'));
    fireEvent.click(screen.getByTestId('git-target-option-origin/develop'));

    expect(await screen.findByTestId('git-target-error')).toHaveTextContent(
      'Could not change the target branch.',
    );
    expect(screen.getByTestId('git-target-branch')).toHaveTextContent(
      'origin/main',
    );
  });

  it('searches target branches case-insensitively and reports an empty result', async () => {
    installApi({
      branches: ['feature/payments', 'origin/main', 'origin/qa/150'],
      comparisonBehind: 2,
    });

    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-file-unstaged-src/pending.ts');
    fireEvent.click(screen.getByRole('tab', { name: 'History 1' }));
    await screen.findByTestId(`branch-history-commit-${COMMITS[0].sha}`);

    fireEvent.click(screen.getByTestId('git-more'));
    fireEvent.click(screen.getByTestId('git-target-branch'));

    const search = screen.getByRole('searchbox', { name: 'Search branches' });
    expect(search).toHaveFocus();
    expect(screen.getByTestId('git-target-status')).toHaveTextContent(
      'Current branch is 2 commits behind this target.',
    );

    fireEvent.change(search, { target: { value: 'QA/150' } });
    expect(
      screen.getByTestId('git-target-option-origin/qa/150'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('git-target-option-origin/main'),
    ).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'does-not-exist' } });
    expect(screen.getByTestId('git-target-no-results')).toHaveTextContent(
      'No branches found.',
    );
  });

  it('removes broad and uncommitted scopes from the branch-only History menu', async () => {
    const api = installApi({});

    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-file-unstaged-src/pending.ts');
    fireEvent.click(screen.getByRole('tab', { name: 'History 1' }));
    await screen.findByTestId(`branch-history-commit-${COMMITS[0].sha}`);

    fireEvent.click(screen.getByTestId('git-more'));
    expect(screen.getByTestId('git-target-branch')).toBeInTheDocument();
    expect(screen.queryByTestId('git-scope-all')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('git-scope-uncommitted'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(`git-scope-commit-${COMMITS[0].sha}`),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('diff:query', {
        workspaceId: 'ws1',
        targetRef: 'origin/main',
        scope: { kind: 'commit', sha: COMMITS[0].sha },
      }),
    );
  });

  it('shows an explicit empty state when the current branch has no unique commits', async () => {
    installApi({ commits: [] });

    renderDiffPanel({ workspaceId: 'ws1' });
    await screen.findByTestId('git-file-unstaged-src/pending.ts');
    fireEvent.click(screen.getByRole('tab', { name: 'History 0' }));

    expect(await screen.findByTestId('branch-history-empty')).toHaveTextContent(
      'No commits are unique to this branch.',
    );
    expect(screen.queryByTestId('diff-file-src/pending.ts')).toBeNull();
  });
});

describe('DiffPanel existing pull request action', () => {
  const WORKSPACE_PR: PrSummary = {
    number: 42,
    url: 'https://github.com/acme/repo/pull/42',
    title: 'Improve the Git changes toolbar',
    draft: false,
    mergeableState: 'clean',
    state: 'open',
  };

  it('provides descriptive tooltips for every Git toolbar action', async () => {
    installApi({
      workspacePr: WORKSPACE_PR,
      workingState: {
        branch: 'agent/montpellier',
        upstream: 'origin/main',
        ahead: 2,
        behind: 1,
        unstaged: UNCOMMITTED_DIFF_SET.files,
        staged: [],
      },
    });

    renderDiffPanel({ workspaceId: 'ws1' });

    const openPr = await screen.findByRole('button', { name: 'Open PR' });
    const pull = screen.getByRole('button', { name: 'Pull' });
    const push = screen.getByRole('button', { name: 'Push' });
    const stash = screen.getByRole('button', { name: 'Stash' });
    const stashMenu = screen.getByRole('button', {
      name: 'Show recent stashes',
    });

    expect(openPr).toHaveAttribute(
      'title',
      'Open pull request #42 in your browser.',
    );
    expect(pull).toHaveAttribute(
      'title',
      'Commit, stash, or discard local changes before pulling.',
    );
    expect(push).toHaveAttribute(
      'title',
      '2 commits ready to push to origin/agent/montpellier.',
    );
    expect(stash).toHaveAttribute(
      'title',
      'Stash staged, unstaged, and untracked changes.',
    );
    expect(stashMenu).toHaveAttribute(
      'title',
      'View and apply recent stashes.',
    );

    for (const action of [openPr, pull, push, stash, stashMenu]) {
      expect(action.parentElement).toHaveAttribute('data-state', 'closed');
    }

    fireEvent.focus(openPr);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Open pull request #42 in your browser.',
    );
  });

  it('opens the active workspace existing PR through the narrow IPC command without creating one', async () => {
    const api = installApi({ workspacePr: WORKSPACE_PR });

    renderDiffPanel({ workspaceId: 'ws1' });

    const openPr = await screen.findByRole('button', { name: 'Open PR' });
    expect(api.invoke).toHaveBeenCalledWith('github:getWorkspacePr', {
      workspaceId: 'ws1',
    });
    expect(screen.getByTestId('git-changes-header')).toContainElement(openPr);

    fireEvent.click(openPr);

    expect(api.invoke).toHaveBeenCalledWith('github:openPrUrl', {
      url: WORKSPACE_PR.url,
    });
    expect(api.invoke).not.toHaveBeenCalledWith('pr:open', expect.anything());
  });

  it('keeps Open PR available in the Git changes toolbar when there are no file changes', async () => {
    installApi({
      workspacePr: WORKSPACE_PR,
      diffSet: { ...DIFF_SET, files: [] },
    });

    renderDiffPanel({ workspaceId: 'ws1' });

    expect(
      await screen.findByTestId('git-unstaged-section'),
    ).toBeInTheDocument();
    const openPr = await screen.findByRole('button', { name: 'Open PR' });
    expect(screen.getByTestId('git-changes-header')).toContainElement(openPr);
  });

  it('keeps refreshing a non-terminal PR while the Git pane is mounted', async () => {
    vi.useFakeTimers();
    const api = installApi({ workspacePr: WORKSPACE_PR });

    renderDiffPanel({ workspaceId: 'ws1' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      api.invoke.mock.calls.filter(
        ([channel]) => channel === 'github:getWorkspacePr',
      ),
    ).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_001);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      api.invoke.mock.calls.filter(
        ([channel]) => channel === 'github:getWorkspacePr',
      ).length,
    ).toBeGreaterThan(1);
  });

  it('reports a browser launch failure without exposing error details', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    installApi({
      workspacePr: WORKSPACE_PR,
      workspacePrOpenError: new Error('secret diagnostic details'),
    });

    renderDiffPanel({ workspaceId: 'ws1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Open PR' }));

    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        'Failed to open the pull request in your browser.',
      ),
    );
    expect(alert).not.toHaveBeenCalledWith(
      expect.stringContaining('secret diagnostic details'),
    );
  });

  it('refetches the workspace PR when its branch or PR-number cache revision changes', async () => {
    const api = installApi({ workspacePr: WORKSPACE_PR });
    const queryClient = createQueryClient();
    const view = render(
      <QueryClientProvider client={queryClient}>
        <DiffPanel
          workspaceId="ws1"
          workspaceBranch="agent/first-branch"
          workspacePrNumber={null}
        />
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(
          ([channel]) => channel === 'github:getWorkspacePr',
        ),
      ).toHaveLength(1),
    );

    view.rerender(
      <QueryClientProvider client={queryClient}>
        <DiffPanel
          workspaceId="ws1"
          workspaceBranch="agent/renamed-branch"
          workspacePrNumber={null}
        />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(
          ([channel]) => channel === 'github:getWorkspacePr',
        ),
      ).toHaveLength(2),
    );

    view.rerender(
      <QueryClientProvider client={queryClient}>
        <DiffPanel
          workspaceId="ws1"
          workspaceBranch="agent/renamed-branch"
          workspacePrNumber={42}
        />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(
        api.invoke.mock.calls.filter(
          ([channel]) => channel === 'github:getWorkspacePr',
        ),
      ).toHaveLength(3),
    );
  });

  it.each([
    ['the workspace has no PR', { workspacePr: null }],
    [
      'the PR lookup fails',
      { workspacePrError: new Error('GitHub unavailable') },
    ],
  ])('hides Open PR when %s', async (_case, apiOptions) => {
    const api = installApi(apiOptions);

    renderDiffPanel({ workspaceId: 'ws1' });

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('github:getWorkspacePr', {
        workspaceId: 'ws1',
      }),
    );
    expect(
      screen.queryByRole('button', { name: 'Open PR' }),
    ).not.toBeInTheDocument();
  });

  it('does not look up or show a PR action without an active workspace', () => {
    const api = installApi({ workspacePr: WORKSPACE_PR });

    renderDiffPanel({ workspaceId: null });

    expect(api.invoke).not.toHaveBeenCalledWith(
      'github:getWorkspacePr',
      expect.anything(),
    );
    expect(
      screen.queryByRole('button', { name: 'Open PR' }),
    ).not.toBeInTheDocument();
  });
});

describe('DiffPanel pull action', () => {
  it('shows Pull when the current branch is behind its origin branch', async () => {
    const api = installApi({
      workspacePr: {
        number: 42,
        url: 'https://github.com/acme/repo/pull/42',
        title: 'Existing PR on a branch behind origin',
        draft: false,
        mergeableState: 'behind',
        state: 'open',
      },
      behind: 14,
      uncommittedFileCount: 0,
    });

    renderDiffPanel({ workspaceId: 'ws1' });

    const pull = await screen.findByRole('button', { name: 'Pull' });
    expect(pull).toBeEnabled();
    expect(pull).toHaveAttribute(
      'title',
      'Current branch is behind origin/agent/montpellier by 14 commits.',
    );

    expect(screen.getByRole('button', { name: 'Open PR' })).toBeEnabled();
    await act(async () => fireEvent.click(pull));
    expect(api.invoke).toHaveBeenCalledWith('git:pullBranch', {
      workspaceId: 'ws1',
    });
  });

  it('shows current-branch counters and offers a separate base fast-forward', async () => {
    const api = installApi({
      uncommittedFileCount: 0,
      pullBase: async () => {},
      workingState: {
        branch: 'feature/review',
        upstream: 'origin/main',
        ahead: 9,
        behind: 45,
        unstaged: [],
        staged: [],
        publishRef: 'origin/feature/review',
        publishAhead: 9,
        publishBehind: 45,
        baseRef: 'origin/main',
        baseBehind: 3,
      },
    });

    renderDiffPanel({ workspaceId: 'ws1' });

    expect(await screen.findByTestId('git-pull-count')).toHaveTextContent('45');
    expect(screen.getByTestId('git-push-count')).toHaveTextContent('9');

    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Show pull options' }),
      );
    });
    const pullBaseOption = await screen.findByRole('menuitem', {
      name: /Fast-forward from origin\/main/,
    });
    await act(async () => {
      fireEvent.click(pullBaseOption);
      await Promise.resolve();
    });

    expect(api.invoke).toHaveBeenCalledWith('git:pullBase', {
      workspaceId: 'ws1',
    });
  });

  it('keeps Pull in the toolbar when the current branch is up to date', async () => {
    installApi({
      workspacePr: null,
      behind: 0,
      uncommittedFileCount: 0,
    });

    renderDiffPanel({ workspaceId: 'ws1' });

    await screen.findByTestId('git-unstaged-section');
    expect(screen.getByRole('button', { name: 'Pull' })).toBeEnabled();
  });

  it('disables Pull while the fast-forward is running', async () => {
    let resolvePull: (() => void) | undefined;
    const pull = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePull = resolve;
        }),
    );
    installApi({ behind: 1, uncommittedFileCount: 0, pull });

    renderDiffPanel({ workspaceId: 'ws1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Pull' }));

    expect(screen.getByRole('button', { name: 'Pulling…' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Pulling…' }));
    expect(pull).toHaveBeenCalledTimes(1);

    await act(async () => resolvePull?.());
  });

  it('disables Pull while the workspace has uncommitted changes', async () => {
    const api = installApi({ behind: 3, uncommittedFileCount: 2 });

    renderDiffPanel({ workspaceId: 'ws1' });

    const pull = await screen.findByRole('button', { name: 'Pull' });
    expect(pull).toBeDisabled();
    expect(pull).toHaveAttribute(
      'title',
      'Commit, stash, or discard local changes before pulling.',
    );
    fireEvent.click(pull);
    expect(api.invoke).not.toHaveBeenCalledWith('git:pull', expect.anything());
  });
});

describe('DiffPanel comments', () => {
  it('creating a comment via the popover calls comment:create', async () => {
    const api = installApi({});

    renderDiffPanel({ workspaceId: 'ws1' });

    fireEvent.click(
      await screen.findByTestId('git-file-unstaged-src/pending.ts'),
    );
    await screen.findByTestId('monaco-diff');

    fireEvent.click(screen.getByTestId('diff-view-add-comment'));
    fireEvent.change(screen.getByTestId('comment-line-input'), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByTestId('comment-body-input'), {
      target: { value: 'nit: rename this' },
    });
    fireEvent.click(screen.getByTestId('comment-submit'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'comment:create',
        expect.objectContaining({
          workspaceId: 'ws1',
          filePath: 'src/pending.ts',
          lineStart: 2,
          lineEnd: 2,
          side: 'new',
          body: 'nit: rename this',
        }),
      ),
    );
    expect(await screen.findByTestId('comment-item-c1')).toHaveTextContent(
      'nit: rename this',
    );
  });

  it('"Send to agent" calls comment:sendToAgent then streams a turn', async () => {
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
        onChunk({ kind: 'event', event: { kind: 'turn_end', usage: {} } });
        return Promise.resolve();
      },
    );
    const existingComment: DiffComment = {
      id: 'c1',
      workspaceId: 'ws1',
      filePath: 'src/foo.ts',
      lineStart: 2,
      lineEnd: 2,
      side: 'new',
      body: 'nit',
      state: 'open',
      createdAt: 1,
    };
    const api = installApi({
      comments: [existingComment],
      sendToAgentResult: {
        attachments: [
          {
            type: 'diff_comment',
            file: 'src/foo.ts',
            lineStart: 2,
            lineEnd: 2,
            side: 'new',
            excerpt: 'new line',
            body: 'nit',
          },
        ],
      },
      stream,
    });

    renderDiffPanel({ workspaceId: 'ws1' });

    fireEvent.click(
      await screen.findByTestId('git-file-unstaged-src/pending.ts'),
    );
    const sendButton = await screen.findByTestId('send-to-agent');
    expect(sendButton).toHaveTextContent('Send to agent (1)');
    fireEvent.click(sendButton);

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('comment:sendToAgent', {
        workspaceId: 'ws1',
      }),
    );
    await waitFor(() => expect(stream).toHaveBeenCalled());
    expect(stream.mock.calls[0][0]).toBe('turn:start');
    expect(stream.mock.calls[0][1]).toMatchObject({
      workspaceId: 'ws1',
      prompt: 'Please address the following review comments.',
    });
  });
});
