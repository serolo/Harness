import { RefreshCw } from 'lucide-react';
import { IconButton } from '@renderer/components/ui';
import { DiffView } from './DiffView';
import { FileTree } from './FileTree';
import { useCombinedDiff } from './useCombinedDiff';

const errors = {
  list: 'Comparison unavailable. Refresh or relaunch the development shell.',
  preview:
    'Preview unavailable. Binary files and files over 64 KiB cannot be displayed. Refresh to select another file.',
  interrupted: 'Workspace changed. Refresh to load the comparison again.',
};

export function CombinedDiffReview({
  workspaceId,
}: {
  workspaceId: string;
}): React.JSX.Element {
  const { state, refresh, select } = useCombinedDiff(workspaceId);
  const { list, path, file, error } = state;
  const oldPath = list?.files.find((row) => row.path === path)?.oldPath;
  return (
    <section
      aria-label="Combined comparison"
      data-testid="combined-review"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-card text-fg-1"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border-1 bg-surface-panel px-3 py-2">
        <h2 className="min-w-0 flex-1 text-xs font-medium">
          Uncommitted changes · HEAD to working tree
        </h2>
        <span className="text-xs text-fg-3">Read only</span>
        <IconButton
          label="Refresh combined changes"
          data-testid="combined-refresh"
          onClick={() => void refresh()}
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
        </IconButton>
      </header>
      {error ? (
        <p
          role="alert"
          data-testid={`combined-${error}-error`}
          className="p-5 text-sm text-fg-2"
        >
          {errors[error]}
        </p>
      ) : !list ? (
        <p
          role="status"
          data-testid="combined-loading"
          className="p-5 text-sm text-fg-3"
        >
          Loading changes…
        </p>
      ) : list.files.length === 0 ? (
        <p
          role="status"
          data-testid="combined-empty"
          className="p-5 text-sm text-fg-3"
        >
          No net changes from HEAD.
        </p>
      ) : (
        <>
          <div className="min-h-0 max-h-[35%] shrink overflow-hidden border-b border-border-1">
            <FileTree
              files={list.files}
              selectedPath={path ?? null}
              onSelect={(next) => void select(next)}
            />
          </div>
          {oldPath && (
            <p
              data-testid="combined-rename"
              className="truncate border-b border-border-1 px-3 py-1 text-xs text-fg-2"
            >
              Renamed from <span className="font-mono">{oldPath}</span>
            </p>
          )}
          <div className="min-h-0 min-w-0 flex-1">
            <DiffView
              key={path}
              restricted
              preferSplit
              path={path ?? null}
              fileDiff={file ?? null}
              loading={!!path && !file}
            />
          </div>
        </>
      )}
    </section>
  );
}
