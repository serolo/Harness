// Git workspace: a Fork-inspired staging workbench, branch-only commit history,
// and lazy All Files browser.

import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, GitPullRequest } from 'lucide-react';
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
}

type GitView = 'changes' | 'history' | 'all';

export function DiffPanel({
  workspaceId,
  workspaceBranch = null,
  workspacePrNumber = null,
  onInspectFile,
}: DiffPanelProps): React.JSX.Element {
  const [view, setView] = useState<GitView>('changes');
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
    setView('changes');
  }, [workspaceId]);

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
  const pullDisabled =
    workbench.busy !== null || dirty || workingState?.upstream == null;
  const pullTitle =
    workingState?.upstream == null
      ? 'No upstream branch is configured.'
      : dirty
        ? 'Commit, stash, or discard local changes before pulling.'
        : workingState.behind > 0
          ? `Current branch is behind its upstream by ${workingState.behind} commit${workingState.behind === 1 ? '' : 's'}`
          : `Pull from ${workingState.upstream}`;
  const pushTitle =
    workingState?.branch == null
      ? 'No current branch is available to push.'
      : workingState.ahead > 0
        ? `${workingState.ahead} commit${workingState.ahead === 1 ? '' : 's'} ready to push to origin.`
        : `Push ${workingState.branch} to origin.`;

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
            <Tooltip content={pullTitle} side="bottom">
              <Button
                variant="ghost"
                size="sm"
                className="text-fg-2"
                data-testid="git-pull"
                disabled={pullDisabled}
                title={pullTitle}
                onClick={() => void workbench.pull()}
              >
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
                {workbench.busy === 'pull' ? 'Pulling…' : 'Pull'}
              </Button>
            </Tooltip>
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
        <div className="min-h-0 flex-1">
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
        <div className="min-h-0 flex-1">
          <GitWorkbench
            state={workingState}
            selection={workbench.selection}
            fileDiff={workbench.fileDiff}
            loading={workbench.loading}
            loadingFileDiff={workbench.loadingFileDiff}
            busy={workbench.busy}
            error={workbench.error}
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
        <div className="min-h-0 flex-1">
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
