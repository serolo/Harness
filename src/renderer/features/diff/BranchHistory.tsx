// BranchHistory — a Fork-inspired, branch-only commit browser. The upper pane lists
// commits unique to the checked-out branch; the lower pane shows the selected commit
// and its changed files. Git data still comes exclusively through useDiff's typed IPC.

import { useEffect, useRef, useState } from 'react';
import { GitBranch } from 'lucide-react';
import type {
  CommitInfo,
  DiffComment,
  DiffFileEntry,
  FileDiff,
} from '@shared/review';
import { CommentRail } from './CommentRail';
import { DiffView } from './DiffView';
import { FileTree } from './FileTree';
import { SplitResizeHandle } from './GitWorkbench';

const DEFAULT_HISTORY_HEIGHT = 230;
const MIN_HISTORY_HEIGHT = 120;
const MIN_COMMIT_DETAIL_HEIGHT = 190;
const SPLITTER_SIZE = 1;

type DetailTab = 'commit' | 'changes' | 'files';

export interface BranchHistoryProps {
  commits: CommitInfo[];
  loadingCommits: boolean;
  currentBranch: string;
  targetRef: string;
  selectedCommitSha: string | null;
  files: DiffFileEntry[];
  selectedPath: string | null;
  fileDiff: FileDiff | null;
  loading: boolean;
  loadingFileDiff: boolean;
  comments: DiffComment[];
  openCommentCount: number;
  onSelectCommit: (sha: string) => void;
  onSelectFile: (path: string) => void;
  onOpenFile: (path: string) => void;
  onAddComment: (input: {
    lineStart: number;
    lineEnd: number;
    side: 'old' | 'new';
    body: string;
  }) => void;
  onResolveComment: (id: string) => void;
  onSendComments: () => void;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function commitDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return 'Unknown date';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

function CommitList({
  commits,
  currentBranch,
  targetRef,
  selectedCommitSha,
  onSelectCommit,
  loadingCommits,
}: Pick<
  BranchHistoryProps,
  | 'commits'
  | 'currentBranch'
  | 'targetRef'
  | 'selectedCommitSha'
  | 'onSelectCommit'
  | 'loadingCommits'
>): React.JSX.Element {
  return (
    <section className="flex h-full min-h-0 flex-col bg-surface-card">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border-1 bg-surface-panel px-3">
        <GitBranch className="h-3.5 w-3.5 text-fg-3" aria-hidden="true" />
        <span className="min-w-0 truncate text-xs font-semibold text-fg-1">
          {currentBranch}
        </span>
        <span className="shrink-0 text-2xs text-fg-3">
          {commits.length} {commits.length === 1 ? 'commit' : 'commits'} ahead
          of {targetRef}
        </span>
      </header>

      {loadingCommits ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-sm text-fg-3">
          Loading branch history…
        </div>
      ) : commits.length === 0 ? (
        <div
          className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-sm text-fg-3"
          data-testid="branch-history-empty"
        >
          No commits are unique to this branch.
        </div>
      ) : (
        <div
          className="git-file-list-scrollbar min-h-0 flex-1 overflow-auto"
          data-testid="branch-history-list"
        >
          <div className="min-w-[660px] py-1">
            {commits.map((commit, index) => {
              const active = commit.sha === selectedCommitSha;
              return (
                <button
                  key={commit.sha}
                  type="button"
                  className={`grid w-full grid-cols-[24px_minmax(220px,1fr)_minmax(110px,0.35fr)_72px_150px] items-center gap-3 px-3 py-1.5 text-left text-xs transition-colors ${
                    active ? 'bg-accent-muted' : 'hover:bg-bg-3'
                  }`}
                  aria-pressed={active}
                  data-testid={`branch-history-commit-${commit.sha}`}
                  onClick={() => onSelectCommit(commit.sha)}
                >
                  <span
                    className="relative flex h-5 items-center justify-center"
                    aria-hidden="true"
                  >
                    {index > 0 ? (
                      <span className="absolute -top-1/2 bottom-1/2 w-px bg-warn" />
                    ) : null}
                    {index < commits.length - 1 ? (
                      <span className="absolute bottom-[-50%] top-1/2 w-px bg-warn" />
                    ) : null}
                    <span className="relative z-[1] h-2.5 w-2.5 rounded-full border-2 border-warn bg-surface-card" />
                  </span>
                  <span className="flex min-w-0 items-center gap-2">
                    {index === 0 ? (
                      <span className="max-w-40 shrink-0 truncate rounded-2 border border-accent-border bg-accent-muted px-1.5 py-0.5 text-2xs text-accent">
                        {currentBranch}
                      </span>
                    ) : null}
                    <span className="truncate text-fg-1">{commit.subject}</span>
                  </span>
                  <span className="truncate text-fg-2">{commit.author}</span>
                  <span className="font-mono text-2xs text-fg-3">
                    {commit.shortSha}
                  </span>
                  <time
                    className="truncate text-right text-2xs text-fg-3"
                    dateTime={new Date(commit.date).toISOString()}
                  >
                    {commitDate(commit.date)}
                  </time>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

interface DetailTabsProps {
  active: DetailTab;
  onChange: (tab: DetailTab) => void;
}

function DetailTabs({ active, onChange }: DetailTabsProps): React.JSX.Element {
  const tabs: Array<{ id: DetailTab; label: string }> = [
    { id: 'commit', label: 'Commit' },
    { id: 'changes', label: 'Changes' },
    { id: 'files', label: 'File Tree' },
  ];
  return (
    <div
      className="flex h-9 shrink-0 items-center gap-1 border-b border-border-1 bg-surface-panel px-3"
      role="tablist"
      aria-label="Commit details"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          className={`rounded-2 px-3 py-1 text-xs font-medium ${
            active === tab.id
              ? 'bg-bg-4 text-fg-1'
              : 'text-fg-3 hover:bg-bg-3 hover:text-fg-1'
          }`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function CommitSummary({
  commit,
  currentBranch,
  files,
  selectedPath,
  loading,
  onOpenFile,
}: {
  commit: CommitInfo;
  currentBranch: string;
  files: DiffFileEntry[];
  selectedPath: string | null;
  loading: boolean;
  onOpenFile: (path: string) => void;
}): React.JSX.Element {
  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface-card"
      data-testid="branch-history-summary"
    >
      <div className="flex shrink-0 items-start gap-3 border-b border-border-1 px-5 py-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-3 bg-accent-muted text-xs font-semibold text-accent">
          {initials(commit.author)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-2xs font-semibold uppercase tracking-caps text-fg-3">
            Author
          </p>
          <p className="mt-1 truncate text-sm font-semibold text-fg-1">
            {commit.author}
          </p>
          <p className="mt-0.5 text-xs text-fg-3">{commitDate(commit.date)}</p>
        </div>
        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-2xs">
          <dt className="text-right uppercase text-fg-3">Refs</dt>
          <dd className="truncate text-fg-2">{currentBranch}</dd>
          <dt className="text-right uppercase text-fg-3">SHA</dt>
          <dd className="truncate font-mono text-fg-2" title={commit.sha}>
            {commit.sha}
          </dd>
        </dl>
      </div>
      <h3 className="shrink-0 border-b border-border-1 px-5 py-3 text-sm font-semibold text-fg-1">
        {commit.subject}
      </h3>
      <div className="min-h-0 flex-1">
        {loading ? (
          <div className="flex h-full items-center justify-center text-sm text-fg-3">
            Loading commit changes…
          </div>
        ) : (
          <FileTree
            files={files}
            selectedPath={selectedPath}
            onSelect={onOpenFile}
          />
        )}
      </div>
    </div>
  );
}

export function BranchHistory({
  commits,
  loadingCommits,
  currentBranch,
  targetRef,
  selectedCommitSha,
  files,
  selectedPath,
  fileDiff,
  loading,
  loadingFileDiff,
  comments,
  openCommentCount,
  onSelectCommit,
  onSelectFile,
  onOpenFile,
  onAddComment,
  onResolveComment,
  onSendComments,
}: BranchHistoryProps): React.JSX.Element {
  const [detailTab, setDetailTab] = useState<DetailTab>('commit');
  const [historyHeight, setHistoryHeight] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const selectedCommit =
    commits.find((commit) => commit.sha === selectedCommitSha) ?? null;

  useEffect(() => {
    const firstCommit = commits[0];
    if (firstCommit && selectedCommit === null) onSelectCommit(firstCommit.sha);
  }, [commits, selectedCommit, onSelectCommit]);

  const currentHistoryHeight = (): number => {
    const measured = historyRef.current?.getBoundingClientRect().height;
    return measured && measured > 0
      ? measured
      : (historyHeight ?? DEFAULT_HISTORY_HEIGHT);
  };

  const resizeHistory = (height: number): void => {
    const measuredHeight = rootRef.current?.getBoundingClientRect().height;
    const totalHeight =
      measuredHeight && measuredHeight > 0 ? measuredHeight : 540;
    setHistoryHeight(
      clamp(
        height,
        MIN_HISTORY_HEIGHT,
        totalHeight - MIN_COMMIT_DETAIL_HEIGHT - SPLITTER_SIZE,
      ),
    );
  };

  const chooseCommit = (sha: string): void => {
    setDetailTab('commit');
    onSelectCommit(sha);
  };

  const openFile = (path: string): void => {
    onSelectFile(path);
    setDetailTab('changes');
    onOpenFile(path);
  };

  const chooseDetailTab = (tab: DetailTab): void => {
    setDetailTab(tab);
    if (tab === 'changes' && selectedPath === null && files[0]) {
      onSelectFile(files[0].path);
    }
  };

  return (
    <div
      className="h-full min-h-0 min-w-0 overflow-hidden bg-surface-app"
      data-testid="branch-history-shell"
    >
      <div
        ref={rootRef}
        className="grid h-full min-h-0 min-w-0 overflow-hidden"
        data-testid="branch-history"
        style={{
          gridTemplateRows:
            historyHeight === null
              ? 'minmax(120px, 0.85fr) 1px minmax(190px, 1.15fr)'
              : `${historyHeight}px 1px minmax(190px, 1fr)`,
        }}
      >
        <div ref={historyRef} className="min-h-0 overflow-hidden">
          <CommitList
            commits={commits}
            currentBranch={currentBranch}
            targetRef={targetRef}
            selectedCommitSha={selectedCommitSha}
            onSelectCommit={chooseCommit}
            loadingCommits={loadingCommits}
          />
        </div>
        <SplitResizeHandle
          orientation="horizontal"
          label="Resize branch history and commit details"
          value={historyHeight ?? DEFAULT_HISTORY_HEIGHT}
          minimum={MIN_HISTORY_HEIGHT}
          testId="branch-history-resize-handle"
          currentSize={currentHistoryHeight}
          onResize={resizeHistory}
        />
        <section className="flex min-h-0 flex-col overflow-hidden bg-surface-card">
          <DetailTabs active={detailTab} onChange={chooseDetailTab} />
          <div className="min-h-0 flex-1">
            {selectedCommit === null ? (
              <div className="flex h-full items-center justify-center px-6 text-center text-sm text-fg-3">
                Select a commit to inspect its changes.
              </div>
            ) : detailTab === 'commit' ? (
              <CommitSummary
                commit={selectedCommit}
                currentBranch={currentBranch}
                files={files}
                selectedPath={selectedPath}
                loading={loading}
                onOpenFile={openFile}
              />
            ) : detailTab === 'files' ? (
              <FileTree
                files={files}
                selectedPath={selectedPath}
                onSelect={openFile}
              />
            ) : selectedPath ? (
              <div className="flex h-full min-h-0 overflow-hidden">
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                  <DiffView
                    path={selectedPath}
                    fileDiff={fileDiff}
                    loading={loading || loadingFileDiff}
                    onAddComment={onAddComment}
                  />
                </div>
                {comments.length > 0 ? (
                  <aside className="min-h-0 w-52 shrink-0 overflow-hidden border-l border-border-1">
                    <CommentRail
                      comments={comments}
                      openCount={openCommentCount}
                      onResolve={onResolveComment}
                      onSendToAgent={onSendComments}
                    />
                  </aside>
                ) : null}
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-fg-3">
                Select a changed file to view its diff.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
