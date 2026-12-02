// Git workspace: a Fork-inspired staging workbench, branch-only commit history,
// and lazy All Files browser.

import { useEffect, useState } from 'react';
import { ArrowUp, Eye, GitPullRequest } from 'lucide-react';
import type { DiffQuery } from '@shared/review';
import {
  Button,
  PanelTab,
  PanelTabBar,
  Tooltip,
} from '@renderer/components/ui';
import { invoke } from '@renderer/ipc';
import { useWorkspacePr } from '@renderer/features/github/useWorkspacePr';
import { CommitFilter } from './CommitFilter';
import { GitWorkbench } from './GitWorkbench';
import { StashSplitButton } from './StashSplitButton';
import { PullSplitButton } from './PullSplitButton';
import { useDiff } from './useDiff';
import { useGitWorkbench } from './useGitWorkbench';
import { WorkspaceFileTree } from './WorkspaceFileTree';
import { BranchHistory } from './BranchHistory';

export interface DiffPanelProps {
  workspaceId: string | null;
  workspaceBranch?: string | null;
  workspacePrNumber?: number | null;
  onInspectFile?: (
    path: string,
    comparison?: Omit<DiffQuery, 'workspaceId'>,
  ) => void;
  requestedView?: GitView;
}

export type GitView = 'changes' | 'history' | 'all';

export function DiffPanel({
  workspaceId,
  workspaceBranch = null,
  workspacePrNumber = null,
  onInspectFile,
  requestedView,
}: DiffPanelProps): React.JSX.Element {
  const [view, setView] = useState<GitView>(requestedView ?? 'changes');
  const pullRequestQuery = useWorkspacePr({
    workspaceId,
    branch: workspaceBranch,
    prNumber: workspacePrNumber,
  });
  const pullRequest = pullRequestQuery.data;
  const {
    diffSet,
    loadingDiff,
    selectedPath,
    selectFile,
    fileDiff,
    loadingFileDiff,
    menuInfo,
    scope,
    setTargetRef,
    setScope,
    comments,
    openComments,
    createComment,
    resolveComment,
    sendCommentsToAgent,
    runReview,
  } = useDiff(workspaceId);
  const workbench = useGitWorkbench(workspaceId);

  useEffect(() => {
    setView(requestedView ?? 'changes');
  }, [requestedView, workspaceId]);

  useEffect(() => {
    if (view === 'changes') selectFile(workbench.selection?.path ?? null);
  }, [view, workbench.selection, selectFile]);

  if (!workspaceId) {
    return (
      <div
        className="flex h-full items-center justify-center p-6 text-sm text-fg-3"
        data-testid="diff-empty"
      >
        Select a workspace to view its diff.
      </div>
    );
  }

  const files = diffSet?.files ?? [];
  const workingState = workbench.state;
  const workingCount =
    (workingState?.unstaged.length ?? 0) + (workingState?.staged.length ?? 0);
  const dirty = workingCount > 0;
  const publishRef =
    workingState?.publishRef === undefined
      ? (workingState?.upstream ?? null)
      : workingState.publishRef;
  const publishAhead = workingState?.publishAhead ?? workingState?.ahead ?? 0;
  const publishBehind =
    workingState?.publishBehind ?? workingState?.behind ?? 0;
  const baseRef = workingState?.baseRef ?? null;
  const baseBehind = workingState?.baseBehind ?? 0;
  const pushTarget = workingState?.branch
    ? `origin/${workingState.branch}`
    : null;
  const pushTitle =
    pushTarget === null
      ? 'No current branch is available to push.'
      : publishAhead > 0
        ? `${publishAhead} commit${publishAhead === 1 ? '' : 's'} ready to push to ${pushTarget}.`
        : `Push the current branch to ${pushTarget}.`;

  const openPullRequest = (): void => {
    if (!pullRequest?.url) return;
    void invoke('github:openPrUrl', { url: pullRequest.url }).catch(() => {
      window.alert('Failed to open the pull request in your browser.');
    });
  };

  return (
    <div
      className="relative flex h-full min-h-0 flex-col bg-surface-app"
      data-testid="diff-panel"
    >
      <PanelTabBar
        label="Git views"
        testId="git-changes-header"
        actions={
          <>
            {pullRequest?.url ? (
              <Tooltip
                content={`Open pull request #${pullRequest.number} in your browser.`}
                side="bottom"
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-fg-2"
                  data-testid="git-open-pr"
                  title={`Open pull request #${pullRequest.number} in your browser.`}
                  onClick={openPullRequest}
                >
                  <GitPullRequest className="h-4 w-4" aria-hidden="true" />
                  Open PR
                </Button>
              </Tooltip>
            ) : null}
            <PullSplitButton
              busy={workbench.busy}
              dirty={dirty}
              publishRef={publishRef}
              publishBehind={publishBehind}
              baseRef={baseRef}
              baseBehind={baseBehind}
              onPull={workbench.pull}
              onPullBase={workbench.pullBase}
            />
            <Tooltip content={pushTitle} side="bottom">
              <Button
                variant="ghost"
                size="sm"
                className="text-fg-2"
                data-testid="git-push"
                disabled={
                  workbench.busy !== null || workingState?.branch == null
                }
                title={pushTitle}
                onClick={() => void workbench.push()}
              >
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
                {workbench.busy === 'push' ? 'Pushing…' : 'Push'}
                {publishAhead > 0 ? (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-border-2 bg-bg-4 px-1 text-[10px] font-semibold tabular-nums text-fg-1"
                    data-testid="git-push-count"
                  >
                    {publishAhead}
                  </span>
                ) : null}
              </Button>
            </Tooltip>
            <StashSplitButton
              canStash={dirty}
              busy={workbench.busy}
              stashes={workbench.stashes}
              loading={workbench.loadingStashes}
              error={workbench.stashError}
              onLoad={workbench.loadStashes}
              onStash={workbench.stash}
              onApply={workbench.applyStash}
            />
            {view === 'history' ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-fg-2"
                  data-testid="agent-review"
                  onClick={() => void runReview()}
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  Review
                </Button>
                <CommitFilter
                  info={menuInfo}
                  scope={scope}
                  onTargetRefChange={setTargetRef}
                  onScopeChange={setScope}
                  branchOnly
                />
              </>
            ) : null}
          </>
        }
      >
        <PanelTab
          active={view === 'changes'}
          onClick={() => setView('changes')}
        >
          <span className="flex items-center gap-2">
            Changes <span className="text-fg-2">{workingCount}</span>
          </span>
        </PanelTab>
        <PanelTab
          active={view === 'history'}
          onClick={() => {
            selectFile(null);
            const latestCommit = menuInfo?.commits[0];
            if (latestCommit) {
              setScope({ kind: 'commit', sha: latestCommit.sha });
            }
            setView('history');
          }}
        >
          <span className="flex items-center gap-2">
            History{' '}
            <span className="text-fg-2">{menuInfo?.commits.length ?? 0}</span>
          </span>
        </PanelTab>
        <PanelTab
          active={view === 'all'}
          onClick={() => {
            selectFile(null);
            setView('all');
          }}
        >
          All files
        </PanelTab>
      </PanelTabBar>

      {view === 'all' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <WorkspaceFileTree
            workspaceId={workspaceId}
            onSelectFile={(path) => {
              if (onInspectFile) onInspectFile(path);
              else {
                setView('history');
                selectFile(path);
              }
            }}
          />
        </div>
      ) : view === 'changes' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <GitWorkbench
            state={workingState}
            selection={workbench.selection}
            fileDiff={workbench.fileDiff}
            loading={workbench.loading}
            loadingFileDiff={workbench.loadingFileDiff}
            busy={workbench.busy}
            error={workbench.error ?? workingState?.comparisonWarning ?? null}
            comments={comments}
            openCommentCount={openComments.length}
            onSelect={workbench.select}
            onStage={workbench.stage}
            onUnstage={workbench.unstage}
            onCommit={workbench.commit}
            onAddComment={(input) => {
              if (!workbench.selection) return;
              void createComment({
                filePath: workbench.selection.path,
                ...input,
              });
            }}
            onResolveComment={(id) => void resolveComment(id)}
            onSendComments={() => void sendCommentsToAgent()}
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <BranchHistory
            commits={menuInfo?.commits ?? []}
            loadingCommits={menuInfo === null}
            currentBranch={menuInfo?.currentBranch ?? 'HEAD'}
            targetRef={menuInfo?.targetRef ?? 'target branch'}
            selectedCommitSha={scope.kind === 'commit' ? scope.sha : null}
            files={loadingDiff || scope.kind !== 'commit' ? [] : files}
            selectedPath={selectedPath}
            fileDiff={fileDiff}
            loading={loadingDiff || scope.kind !== 'commit'}
            loadingFileDiff={loadingFileDiff}
            comments={comments}
            openCommentCount={openComments.length}
            onSelectCommit={(sha) => setScope({ kind: 'commit', sha })}
            onSelectFile={selectFile}
            onOpenFile={(path) => {
              if (onInspectFile && menuInfo && scope.kind === 'commit') {
                onInspectFile(path, {
                  targetRef: menuInfo.targetRef,
                  scope,
                });
              }
            }}
            onAddComment={(input) => {
              if (!selectedPath) return;
              void createComment({ filePath: selectedPath, ...input });
            }}
            onResolveComment={(id) => void resolveComment(id)}
            onSendComments={() => void sendCommentsToAgent()}
          />
        </div>
      )}
    </div>
  );
}
