import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, RefreshCw, X } from 'lucide-react';
import { IconButton, PanelTab, PanelTabBar } from '@renderer/components/ui';
import { invoke } from '@renderer/ipc';
import { CombinedDiffReview } from './CombinedDiffReview';
import { FixtureGitWorkbench } from './FixtureGitWorkbench';
import { WorkspaceFileTree } from './WorkspaceFileTree';

type View = 'changes' | 'all';
type Preview =
  | { status: 'loading'; path: string }
  | { status: 'ready'; path: string; content: string }
  | { status: 'lost' };

function Files({ workspaceId }: { workspaceId: string }): React.JSX.Element {
  const [preview, setPreview] = useState<Preview | null>(null);
  const serial = useRef(0);
  useEffect(
    () => () => {
      ++serial.current;
    },
    [],
  );

  // The chat inspector also fetches live diff data. Keep the selection local
  // and invalidate it even when the very same path is opened again.
  async function open(path: string): Promise<void> {
    const request = ++serial.current;
    setPreview({ status: 'loading', path });
    try {
      const file = await invoke('workspace:readFile', { workspaceId, path });
      if (request !== serial.current) return;
      if (file.path !== path) throw new Error('Selection changed');
      setPreview({ status: 'ready', path, content: file.content });
    } catch {
      if (request === serial.current) setPreview({ status: 'lost' });
    }
  }

  if (preview?.status === 'lost') {
    return (
      <p role="alert" className="m-auto p-4 text-sm text-fg-2">
        File unavailable. Refresh the list or relaunch the development shell.
      </p>
    );
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-hidden">
        <WorkspaceFileTree
          workspaceId={workspaceId}
          onSelectFile={(path) => void open(path)}
          disposableReview
        />
      </div>
      {preview && (
        <section
          aria-label="Read-only file preview"
          className="flex min-h-0 flex-[2] flex-col border-t border-border-1 bg-surface-card"
        >
          <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border-1 px-3 text-xs text-fg-2">
            <span className="min-w-0 flex-1 truncate font-mono text-fg-1">
              {preview.path}
            </span>
            Read only
            <IconButton
              label="Close file preview"
              data-testid="workspace-review-close"
              onClick={() => {
                ++serial.current;
                setPreview(null);
              }}
            >
              <X aria-hidden className="h-4 w-4" />
            </IconButton>
          </header>
          {preview.status === 'loading' ? (
            <p role="status" className="p-4 text-sm text-fg-3">
              Loading file…
            </p>
          ) : (
            <pre
              data-testid="workspace-review-text"
              tabIndex={0}
              className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-sm text-fg-1"
            >
              {preview.content}
            </pre>
          )}
        </section>
      )}
    </>
  );
}

interface Props {
  workspaceId: string | null;
  requestedView: View;
}

export function DisposableWorkspaceReview({
  workspaceId,
  requestedView,
}: Props): React.JSX.Element {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    const close = (event: Event) => {
      if (
        event.type === 'pagehide' &&
        event instanceof PageTransitionEvent &&
        event.persisted
      )
        return;
      setClosed(true);
    };
    window.addEventListener('pagehide', close);
    window.addEventListener('beforeunload', close);
    return () => {
      window.removeEventListener('pagehide', close);
      window.removeEventListener('beforeunload', close);
    };
  }, []);
  if (closed)
    return (
      <p role="alert" className="p-5 text-sm text-fg-3">
        Session closed. Relaunch the development shell.
      </p>
    );
  if (workspaceId !== 'dev-workspace') {
    return (
      <p
        role="status"
        data-testid="diff-panel"
        className="p-5 text-sm text-fg-3"
      >
        Select the original Development workspace to review files and changes.
      </p>
    );
  }
  return (
    <Review
      key={requestedView}
      workspaceId={workspaceId}
      requestedView={requestedView}
    />
  );
}

function Review({
  workspaceId,
  requestedView,
}: {
  workspaceId: string;
  requestedView: View;
}): React.JSX.Element {
  const [view, setView] = useState<View | 'combined'>(requestedView);
  const [expanded, setExpanded] = useState(false);
  const [generation, setGeneration] = useState(0);
  return (
    <div
      data-testid="diff-panel"
      className={`flex min-h-0 min-w-0 flex-col bg-surface-app ${expanded ? 'fixed inset-x-0 bottom-0 top-[var(--titlebar-height)] z-50' : 'relative h-full'}`}
      onKeyDown={(event) => {
        if (expanded && event.key === 'Escape') {
          event.stopPropagation();
          setExpanded(false);
        }
      }}
    >
      <PanelTabBar
        label="Git views"
        testId="git-changes-header"
        actions={
          view === 'all' ? (
            <IconButton
              label="Refresh files"
              data-testid="workspace-review-refresh"
              onClick={() => setGeneration((v) => v + 1)}
            >
              <RefreshCw aria-hidden className="h-4 w-4" />
            </IconButton>
          ) : (
            <IconButton
              label={expanded ? 'Restore changes pane' : 'Expand changes pane'}
              data-testid="workspace-review-expand"
              aria-pressed={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? (
                <Minimize2 aria-hidden className="h-4 w-4" />
              ) : (
                <Maximize2 aria-hidden className="h-4 w-4" />
              )}
            </IconButton>
          )
        }
      >
        <PanelTab
          active={view === 'changes'}
          onClick={() => setView('changes')}
        >
          Changes
        </PanelTab>
        <PanelTab
          testId="workspace-review-combined"
          active={view === 'combined'}
          onClick={() => setView('combined')}
        >
          Combined
        </PanelTab>
        <PanelTab
          active={view === 'all'}
          onClick={() => {
            setExpanded(false);
            setView('all');
          }}
        >
          All files
        </PanelTab>
      </PanelTabBar>
      {view === 'all' ? (
        <Files key={generation} workspaceId={workspaceId} />
      ) : view === 'combined' ? (
        <CombinedDiffReview workspaceId={workspaceId} />
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <FixtureGitWorkbench workspaceId={workspaceId} preferSplit />
        </div>
      )}
    </div>
  );
}
