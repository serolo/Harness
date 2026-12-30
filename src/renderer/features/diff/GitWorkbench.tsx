// Fork-inspired four-region Git surface: Unstaged, Staged, File Changes, and Commit
// Description. The selected file comparison is index-aware and the commit boundary is
// exactly the Staged pane.

import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type {
  GitWorkingArea,
  GitWorkingFile,
  GitWorkingState,
} from '@shared/git';
import type { DiffComment, FileDiff } from '@shared/review';
import { Button, Input, Textarea } from '@renderer/components/ui';
import { CommentRail } from './CommentRail';
import { DiffView } from './DiffView';
import type {
  GitWorkbenchAction,
  GitWorkbenchSelection,
} from './useGitWorkbench';

const CHANGE_BADGE: Record<
  GitWorkingFile['change'],
  { label: string; className: string }
> = {
  added: { label: 'A', className: 'text-diff-add-accent' },
  modified: { label: 'M', className: 'text-warn' },
  deleted: { label: 'D', className: 'text-diff-del-accent' },
  renamed: { label: 'R', className: 'text-info' },
};

const DEFAULT_CHANGE_LIST_WIDTH = 210;
const MIN_CHANGE_LIST_WIDTH = 180;
const MIN_FILE_CHANGES_WIDTH = 300;
const DEFAULT_UNSTAGED_HEIGHT = 220;
const MIN_CHANGE_SECTION_HEIGHT = 96;
const SPLITTER_SIZE = 1;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

interface SplitResizeHandleProps {
  orientation: 'horizontal' | 'vertical';
  label: string;
  value: number;
  minimum: number;
  testId: string;
  currentSize: () => number;
  onResize: (size: number) => void;
}

/** Mouse- and keyboard-accessible splitter shared by the workbench panes. */
export function SplitResizeHandle({
  orientation,
  label,
  value,
  minimum,
  testId,
  currentSize,
  onResize,
}: SplitResizeHandleProps): React.JSX.Element {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const startResize = (event: React.MouseEvent<HTMLDivElement>): void => {
    event.preventDefault();
    cleanupRef.current?.();
    const startPointer =
      orientation === 'vertical' ? event.clientX : event.clientY;
    const startSize = currentSize();
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    const handleMouseMove = (moveEvent: MouseEvent): void => {
      const pointer =
        orientation === 'vertical' ? moveEvent.clientX : moveEvent.clientY;
      onResize(startSize + pointer - startPointer);
    };
    const cleanup = (): void => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', cleanup);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      cleanupRef.current = null;
    };

    cleanupRef.current = cleanup;
    document.body.style.cursor =
      orientation === 'vertical' ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', cleanup);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const decreaseKey = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
    const increaseKey = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';
    if (event.key !== decreaseKey && event.key !== increaseKey) return;
    event.preventDefault();
    onResize(currentSize() + (event.key === increaseKey ? 16 : -16));
  };

  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={minimum}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      className={`group relative z-10 shrink-0 bg-border-1 outline-none transition-colors hover:bg-accent focus-visible:bg-accent ${
        orientation === 'vertical'
          ? 'w-px cursor-col-resize'
          : 'h-px cursor-row-resize'
      }`}
      data-testid={testId}
      onMouseDown={startResize}
      onKeyDown={handleKeyDown}
    >
      <span
        className={
          orientation === 'vertical'
            ? 'absolute inset-y-0 -left-1 -right-1'
            : 'absolute inset-x-0 -bottom-1 -top-1'
        }
        aria-hidden="true"
      />
    </div>
  );
}

function PathLabel({ path }: { path: string }): React.JSX.Element {
  const splitAt = path.lastIndexOf('/') + 1;
  return (
    <span className="min-w-0 flex-1 truncate">
      <span className="text-fg-3">{path.slice(0, splitAt)}</span>
      <span className="text-fg-1">{path.slice(splitAt)}</span>
    </span>
  );
}

interface ChangeSectionProps {
  title: string;
  area: GitWorkingArea;
  files: GitWorkingFile[];
  selected: GitWorkbenchSelection | null;
  busy: GitWorkbenchAction | null;
  onSelect: (selection: GitWorkbenchSelection) => void;
  move: ((paths?: string[]) => Promise<boolean>) | null;
  allowBatch?: boolean;
}

function ChangeSection({
  title,
  area,
  files,
  selected,
  busy,
  onSelect,
  move,
  allowBatch,
}: ChangeSectionProps): React.JSX.Element {
  // Each area owns its checkboxes. The staging fixture keys this section by
  // listing so no check survives a new index, even for an identical path.
  const [checked, setChecked] = useState<string[]>([]);
  const isUnstaged = area === 'unstaged';
  const action = isUnstaged ? 'Stage' : 'Unstage';
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-surface-card"
      data-testid={`git-${area}-section`}
    >
      <header className="flex h-8 min-w-0 shrink-0 items-center justify-between border-b border-border-1 bg-surface-panel px-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-xs font-semibold text-fg-1">{title}</h3>
          <span className="rounded-full bg-bg-3 px-1.5 py-0.5 text-2xs tabular-nums text-fg-3">
            {files.length}
          </span>
        </div>
        {move && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 whitespace-nowrap px-2"
            disabled={files.length === 0 || busy !== null}
            onClick={() => void move()}
          >
            {action} all
          </Button>
        )}
      </header>
      {allowBatch && move && files.length > 0 && (
        <Button
          size="sm"
          className="mx-2 my-1 h-6 min-w-0 shrink-0"
          data-testid={`move-selected-${area}`}
          disabled={checked.length === 0 || busy !== null}
          onClick={() => {
            if (checked.length > 0) void move(checked);
          }}
        >
          <span className="truncate">
            {action} selected ({checked.length})
          </span>
        </Button>
      )}
      <div className="git-file-list-scrollbar min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-surface-card">
        {files.length === 0 ? (
          <p className="px-2 py-3 text-xs text-fg-3">
            No {title.toLowerCase()} files.
          </p>
        ) : (
          <ul className="min-w-0 py-0.5">
            {files.map((file) => {
              const active =
                selected?.area === area && selected.path === file.path;
              const badge = CHANGE_BADGE[file.change];
              return (
                <li
                  key={file.path}
                  className="group relative flex min-w-0 items-center"
                >
                  {allowBatch && move && (
                    <input
                      type="checkbox"
                      className="ml-2 h-3.5 w-3.5 shrink-0 accent-accent"
                      data-testid={`check-${area}-${file.path}`}
                      aria-label={`Select ${area} ${file.path}`}
                      disabled={busy !== null}
                      checked={checked.includes(file.path)}
                      onChange={(event) => {
                        const include = event.currentTarget.checked;
                        setChecked((paths) =>
                          include
                            ? [...paths, file.path]
                            : paths.filter((path) => path !== file.path),
                        );
                      }}
                    />
                  )}
                  <button
                    type="button"
                    className={`flex w-full min-w-0 items-center gap-1.5 px-2 py-1 text-left text-xs transition-colors ${
                      active ? 'bg-accent-muted' : 'hover:bg-bg-3'
                    }`}
                    data-testid={`git-file-${area}-${file.path}`}
                    aria-pressed={active}
                    title={file.path}
                    onClick={() => onSelect({ path: file.path, area })}
                  >
                    <span
                      className={`w-3 shrink-0 font-mono text-2xs font-semibold ${badge.className}`}
                      aria-label={file.change}
                    >
                      {badge.label}
                    </span>
                    <PathLabel path={file.path} />
                    <span
                      className={`shrink-0 font-mono text-2xs tabular-nums ${move ? 'transition-opacity group-hover:opacity-0 group-focus-within:opacity-0' : ''}`}
                    >
                      {file.additions > 0 ? (
                        <span className="text-diff-add-accent">
                          +{file.additions}
                        </span>
                      ) : null}{' '}
                      {file.deletions > 0 ? (
                        <span className="text-diff-del-accent">
                          -{file.deletions}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {move && (
                    <button
                      type="button"
                      className="absolute right-1 flex h-6 w-6 items-center justify-center rounded-1 text-fg-3 opacity-0 transition-opacity hover:bg-bg-4 hover:text-fg-1 focus:opacity-100 group-hover:opacity-100"
                      aria-label={`${action} ${file.path}`}
                      disabled={busy !== null}
                      onClick={() => void move([file.path])}
                    >
                      {isUnstaged ? (
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

interface GitWorkbenchProps {
  state: GitWorkingState | null;
  selection: GitWorkbenchSelection | null;
  fileDiff: FileDiff | null;
  loading: boolean;
  loadingFileDiff: boolean;
  busy: GitWorkbenchAction | null;
  error: string | null;
  comments: DiffComment[];
  openCommentCount: number;
  onSelect: (selection: GitWorkbenchSelection) => void;
  onStage: (paths?: string[]) => Promise<boolean>;
  onUnstage: (paths?: string[]) => Promise<boolean>;
  onCommit: (subject: string, description: string) => Promise<boolean>;
  onAddComment: (input: {
    lineStart: number;
    lineEnd: number;
    side: 'old' | 'new';
    body: string;
  }) => void;
  onResolveComment: (id: string) => void;
  onSendComments: () => void;
}

// Both disposable views own their preview separately from the live form.
// Only the staging fixture supplies a batch generation.
export function GitChangePanes({
  state,
  selection,
  onSelect,
  actions,
  batchGeneration,
  children,
}: Pick<GitWorkbenchProps, 'state' | 'selection' | 'onSelect'> & {
  actions: Pick<GitWorkbenchProps, 'busy' | 'onStage' | 'onUnstage'> | null;
  batchGeneration?: number;
  children: React.ReactNode;
}): React.JSX.Element {
  const responsive = actions === null || batchGeneration !== undefined;
  const [changeListWidth, setChangeListWidth] = useState<number | null>(null);
  const [unstagedHeight, setUnstagedHeight] = useState<number | null>(null);
  const workbenchRef = useRef<HTMLDivElement>(null);
  const changeListsRef = useRef<HTMLDivElement>(null);
  const unstagedRef = useRef<HTMLDivElement>(null);
  const unstaged = state?.unstaged ?? [];
  const staged = state?.staged ?? [];
  const currentChangeListWidth = (): number => {
    const measured = changeListsRef.current?.getBoundingClientRect().width;
    return measured && measured > 0
      ? measured
      : (changeListWidth ?? DEFAULT_CHANGE_LIST_WIDTH);
  };

  const resizeChangeLists = (width: number): void => {
    const measuredWidth = workbenchRef.current?.getBoundingClientRect().width;
    const totalWidth = measuredWidth && measuredWidth > 0 ? measuredWidth : 580;
    if (responsive) {
      setChangeListWidth(
        clamp(
          width,
          Math.min(totalWidth * 0.48, MIN_CHANGE_LIST_WIDTH),
          totalWidth * 0.48,
        ),
      );
      return;
    }
    setChangeListWidth(
      clamp(
        width,
        MIN_CHANGE_LIST_WIDTH,
        totalWidth - MIN_FILE_CHANGES_WIDTH - SPLITTER_SIZE,
      ),
    );
  };

  const currentUnstagedHeight = (): number => {
    const measured = unstagedRef.current?.getBoundingClientRect().height;
    return measured && measured > 0
      ? measured
      : (unstagedHeight ?? DEFAULT_UNSTAGED_HEIGHT);
  };

  const resizeUnstaged = (height: number): void => {
    const measuredHeight =
      changeListsRef.current?.getBoundingClientRect().height;
    const totalHeight =
      measuredHeight && measuredHeight > 0 ? measuredHeight : 440;
    setUnstagedHeight(
      clamp(
        height,
        MIN_CHANGE_SECTION_HEIGHT,
        totalHeight - MIN_CHANGE_SECTION_HEIGHT - SPLITTER_SIZE,
      ),
    );
  };

  return (
    <div
      className="h-full min-h-0 min-w-0 overflow-hidden bg-surface-app"
      data-testid="git-workbench"
    >
      <div
        ref={workbenchRef}
        className="grid h-full min-h-0 min-w-0 overflow-hidden"
        data-testid="git-workbench-grid"
        style={{
          gridTemplateColumns: responsive
            ? `min(48%, ${changeListWidth === null ? 'max(180px, 30%)' : changeListWidth + 'px'}) 1px minmax(0, 1fr)`
            : changeListWidth === null
              ? 'minmax(210px, 0.85fr) 1px minmax(340px, 1.6fr)'
              : `${changeListWidth}px 1px minmax(300px, 1fr)`,
        }}
      >
        <div
          ref={changeListsRef}
          className="grid min-h-0 min-w-0 overflow-hidden"
          data-testid="git-change-lists"
          style={{
            gridTemplateRows:
              unstagedHeight === null
                ? 'minmax(96px, 1fr) 1px minmax(96px, 1fr)'
                : `${unstagedHeight}px 1px minmax(96px, 1fr)`,
          }}
        >
          <div ref={unstagedRef} className="min-h-0 min-w-0 overflow-hidden">
            <ChangeSection
              key={batchGeneration}
              allowBatch={batchGeneration !== undefined}
              title="Unstaged"
              area="unstaged"
              files={unstaged}
              selected={selection}
              busy={actions?.busy ?? null}
              onSelect={onSelect}
              move={actions?.onStage ?? null}
            />
          </div>
          <SplitResizeHandle
            orientation="horizontal"
            label="Resize Unstaged and Staged sections"
            value={unstagedHeight ?? DEFAULT_UNSTAGED_HEIGHT}
            minimum={MIN_CHANGE_SECTION_HEIGHT}
            testId="git-staging-resize-handle"
            currentSize={currentUnstagedHeight}
            onResize={resizeUnstaged}
          />
          <div className="min-h-0 min-w-0 overflow-hidden">
            <ChangeSection
              key={batchGeneration}
              allowBatch={batchGeneration !== undefined}
              title="Staged"
              area="staged"
              files={staged}
              selected={selection}
              busy={actions?.busy ?? null}
              onSelect={onSelect}
              move={actions?.onUnstage ?? null}
            />
          </div>
        </div>

        <SplitResizeHandle
          orientation="vertical"
          label="Resize change lists and File Changes"
          value={changeListWidth ?? DEFAULT_CHANGE_LIST_WIDTH}
          minimum={MIN_CHANGE_LIST_WIDTH}
          testId="git-columns-resize-handle"
          currentSize={currentChangeListWidth}
          onResize={resizeChangeLists}
        />

        {children}
      </div>
    </div>
  );
}

export function GitWorkbench({
  state,
  selection,
  fileDiff,
  loading,
  loadingFileDiff,
  busy,
  error,
  comments,
  openCommentCount,
  onSelect,
  onStage,
  onUnstage,
  onCommit,
  onAddComment,
  onResolveComment,
  onSendComments,
}: GitWorkbenchProps): React.JSX.Element {
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const stagedCount = state?.staged.length ?? 0;

  const commit = async (): Promise<void> => {
    if (subject.trim() === '' || stagedCount === 0) return;
    if (await onCommit(subject, description)) {
      setSubject('');
      setDescription('');
    }
  };

  return (
    <GitChangePanes
      state={state}
      selection={selection}
      onSelect={onSelect}
      actions={{ busy, onStage, onUnstage }}
    >
      <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        <section
          className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-surface-card"
          data-testid="git-file-changes"
        >
          {error ? (
            <div
              role="alert"
              className="absolute inset-x-3 top-2 z-10 whitespace-pre-wrap break-words rounded-2 border border-danger bg-danger-muted px-3 py-2 text-xs text-danger"
            >
              {error}
            </div>
          ) : null}
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            <DiffView
              path={selection?.path ?? null}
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
        </section>

        <section
          className="shrink-0 border-t border-border-1 bg-surface-card p-3"
          data-testid="git-commit-description"
        >
          <div className="mb-2 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold text-fg-1">
                Commit description
              </h3>
              <p className="mt-0.5 text-2xs text-fg-3">
                {stagedCount} staged {stagedCount === 1 ? 'file' : 'files'}
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={
                stagedCount === 0 || subject.trim() === '' || busy !== null
              }
              onClick={() => void commit()}
            >
              {busy === 'commit'
                ? 'Committing…'
                : `Commit ${stagedCount} ${stagedCount === 1 ? 'file' : 'files'}`}
            </Button>
          </div>
          <div className="grid gap-2">
            <Input
              aria-label="Commit subject"
              placeholder="Commit subject"
              maxLength={500}
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
            <Textarea
              aria-label="Commit description"
              placeholder="Description (optional)"
              rows={2}
              className="resize-none text-sm"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
        </section>
      </div>
    </GitChangePanes>
  );
}
