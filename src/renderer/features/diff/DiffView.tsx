// DiffView — the Monaco `DiffEditor` (@monaco-editor/react) for the selected file: old
// content on the left (original), new content on the right (modified), a side-by-side /
// unified toggle, and a large-file guard (skip auto-render over a line threshold with a
// "Show anyway" affordance — spec §9 / plan Task 10 gotcha).
//
// Gutter comments: a real Monaco gutter click is wired as a progressive enhancement
// (`onMount` registers a mousedown listener on the line-number gutter), but the
// PRIMARY, always-testable affordance is the small "+ Comment" popover in the toolbar
// below — it works identically under jsdom (where Monaco itself is mocked) and in the
// real app, and is what `DiffPanel.test.tsx` drives.

import { useMemo, useState } from 'react';
import { DiffEditor, type DiffOnMount } from '@monaco-editor/react';
import { Button } from '@renderer/components/ui';
import { useTheme } from '@renderer/app/providers';
import type { FileDiff } from '@shared/review';

interface DiffViewData {
  path: string | null;
  fileDiff: FileDiff | null;
  loading: boolean;
  preferSplit?: boolean;
}
export type DiffViewProps = DiffViewData &
  (
    | { restricted: true; onAddComment?: never }
    | {
        restricted?: false;
        onAddComment: (input: {
          lineStart: number;
          lineEnd: number;
          side: 'old' | 'new';
          body: string;
        }) => void;
      }
  );

/** Above this combined old+new line count, guard the auto-render (spec §9). */
const LARGE_FILE_LINE_THRESHOLD = 5000;

/** A pragmatic extension → Monaco language-id map; unknown extensions fall back to plaintext. */
const LANGUAGE_BY_EXT: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  md: 'markdown',
  css: 'css',
  scss: 'scss',
  html: 'html',
  py: 'python',
  rs: 'rust',
  go: 'go',
  java: 'java',
  rb: 'ruby',
  sh: 'shell',
  bash: 'shell',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  toml: 'ini',
};

function languageFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return LANGUAGE_BY_EXT[ext] ?? 'plaintext';
}

function lineCount(text: string): number {
  return text.length === 0 ? 0 : text.split('\n').length;
}

// The React wrapper normally disposes both models before the widget. Monaco
// rejects disposing an attached model. Only the isolated viewer owns these
// unnamed models and can release them after the widget detaches.
const mountRestricted: DiffOnMount = (editor) => {
  const pair = editor.getModel();
  if (!pair) return;
  editor.onDidDispose(() => {
    queueMicrotask(() => {
      pair.original.dispose();
      pair.modified.dispose();
    });
  });
};

export function DiffView({
  path,
  fileDiff,
  loading,
  preferSplit,
  restricted,
  onAddComment,
}: DiffViewProps): React.JSX.Element {
  const theme = useTheme();
  const [sideBySide, setSideBySide] = useState(true);
  const [forceShow, setForceShow] = useState(false);
  const [commentOpen, setCommentOpen] = useState(false);
  const [lineDraft, setLineDraft] = useState('1');
  const [sideDraft, setSideDraft] = useState<'old' | 'new'>('new');
  const [bodyDraft, setBodyDraft] = useState('');

  const language = useMemo(
    () => (path ? languageFromPath(path) : 'plaintext'),
    [path],
  );
  const totalLines = fileDiff
    ? lineCount(fileDiff.oldContent) + lineCount(fileDiff.newContent)
    : 0;
  const isLarge = totalLines > LARGE_FILE_LINE_THRESHOLD;

  const handleMount: DiffOnMount = (diffEditor, monacoApi) => {
    // Progressive enhancement: clicking a line-number gutter opens the same popover,
    // pre-filled with that line + side. Guarded — some embed environments may not
    // expose the modified/original editors identically.
    const modified = diffEditor.getModifiedEditor?.();
    modified?.onMouseDown((e) => {
      const isGutter =
        e.target.type ===
          monacoApi.editor.MouseTargetType.GUTTER_LINE_NUMBERS ||
        e.target.type === monacoApi.editor.MouseTargetType.GUTTER_GLYPH_MARGIN;
      if (isGutter && e.target.position) {
        setSideDraft('new');
        setLineDraft(String(e.target.position.lineNumber));
        setCommentOpen(true);
      }
    });
  };

  if (!path) {
    return (
      <div
        className="flex h-full items-center justify-center bg-surface-card p-6 text-sm text-fg-3"
        data-testid="diff-view-empty"
      >
        Select a file to view its diff.
      </div>
    );
  }

  if (loading && !fileDiff) {
    return (
      <div
        className="flex h-full items-center justify-center bg-surface-card p-6 text-sm text-fg-2"
        data-testid="diff-view-loading"
      >
        Loading diff…
      </div>
    );
  }

  if (!fileDiff) {
    return (
      <div
        className="flex h-full items-center justify-center bg-surface-card p-6 text-sm text-fg-3"
        data-testid="diff-view-unavailable"
      >
        Diff unavailable.
      </div>
    );
  }

  function submitComment(): void {
    const line = Number.parseInt(lineDraft, 10);
    if (!Number.isFinite(line) || line < 1 || bodyDraft.trim() === '') return;
    if (restricted) return;
    onAddComment({
      lineStart: line,
      lineEnd: line,
      side: sideDraft,
      body: bodyDraft.trim(),
    });
    setBodyDraft('');
    setCommentOpen(false);
  }

  return (
    <div
      className="flex h-full min-w-0 flex-col bg-surface-card"
      data-testid="diff-view"
    >
      <div className="flex h-8 min-w-0 shrink-0 items-center justify-between gap-1.5 border-b border-border-1 bg-surface-panel px-2">
        <span className="truncate font-mono text-xs text-fg-2" title={path}>
          {path}
        </span>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            className="h-7 px-2"
            data-testid="diff-view-toggle-layout"
            onClick={() => setSideBySide((v) => !v)}
          >
            {sideBySide ? 'Unified' : 'Side-by-side'}
          </Button>
          {!restricted && (
            <Button
              size="sm"
              className="h-7 px-2"
              data-testid="diff-view-add-comment"
              aria-expanded={commentOpen}
              onClick={() => setCommentOpen((v) => !v)}
            >
              + Comment
            </Button>
          )}
        </div>
      </div>

      {!restricted && commentOpen && (
        <div
          className="flex flex-wrap items-center gap-2 border-b border-border-1 bg-surface-panel px-3 py-2"
          data-testid="comment-popover"
        >
          <label className="flex items-center gap-1 text-xs text-fg-3">
            Line
            <input
              type="number"
              min={1}
              className="w-16 rounded-2 border border-border-2 bg-surface-well px-1.5 py-1 text-xs text-fg-1"
              value={lineDraft}
              data-testid="comment-line-input"
              onChange={(e) => setLineDraft(e.target.value)}
            />
          </label>
          <select
            className="rounded-2 border border-border-2 bg-surface-well px-1.5 py-1 text-xs text-fg-1"
            value={sideDraft}
            data-testid="comment-side-select"
            onChange={(e) => setSideDraft(e.target.value as 'old' | 'new')}
          >
            <option value="new">New</option>
            <option value="old">Old</option>
          </select>
          <input
            type="text"
            placeholder="Comment…"
            className="min-w-[180px] flex-1 rounded-2 border border-border-2 bg-surface-well px-2 py-1 text-xs text-fg-1 placeholder:text-fg-3"
            value={bodyDraft}
            data-testid="comment-body-input"
            onChange={(e) => setBodyDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitComment();
              }
            }}
          />
          <Button
            variant="primary"
            size="sm"
            data-testid="comment-submit"
            onClick={submitComment}
          >
            Add
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-hidden bg-surface-card">
        {isLarge && !forceShow ? (
          <div
            className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-fg-2"
            data-testid="diff-view-large-guard"
          >
            <p>
              This file has {totalLines.toLocaleString()} lines — rendering the
              full diff may be slow.
            </p>
            {!restricted && (
              <Button
                size="sm"
                data-testid="diff-view-show-anyway"
                onClick={() => setForceShow(true)}
              >
                Show anyway
              </Button>
            )}
          </div>
        ) : (
          <DiffEditor
            original={fileDiff.oldContent}
            modified={fileDiff.newContent}
            language={language}
            theme={theme.appearance === 'light' ? 'vs' : 'vs-dark'}
            keepCurrentOriginalModel={restricted}
            keepCurrentModifiedModel={restricted}
            onMount={restricted ? mountRestricted : handleMount}
            options={{
              renderSideBySide: sideBySide,
              // Compact mode also forces pure insertions inline. Keep the
              // ordinary review split when wide enough for both sides.
              compactMode: !(restricted && preferSplit),
              readOnly: true,
              ...(restricted
                ? {
                    links: false,
                    renderSideBySideInlineBreakpoint: 420,
                    contextmenu: false,
                    originalEditable: false,
                    domReadOnly: true,
                  }
                : {}),
              minimap: { enabled: false },
              // Match a pull-request review: keep three context lines around each
              // changed hunk and collapse the rest of the unchanged file. Monaco's
              // reveal control still lets the reviewer expand a collapsed region.
              hideUnchangedRegions: {
                enabled: true,
                contextLineCount: 3,
                minimumLineCount: 3,
                revealLineCount: 20,
              },
              // Keep the file detail chrome proportional to a resizable side pane.
              // Monaco's defaults reserve a large scrollbar/overview gutter and a
              // glyph/folding gutter that this read-only diff does not need.
              scrollbar: {
                verticalScrollbarSize: 5,
                verticalSliderSize: 5,
                horizontalScrollbarSize: 5,
                horizontalSliderSize: 5,
                useShadows: false,
              },
              // The diff overview ruler is a second, wide change map beside the real
              // scrollbar. In this compact pane it reads as an oversized scrollbar.
              renderOverviewRuler: false,
              overviewRulerLanes: 0,
              overviewRulerBorder: false,
              hideCursorInOverviewRuler: true,
              glyphMargin: false,
              folding: false,
              lineDecorationsWidth: 4,
              lineNumbersMinChars: 3,
              scrollBeyondLastLine: false,
              padding: { top: 0, bottom: 0 },
            }}
          />
        )}
      </div>
    </div>
  );
}
