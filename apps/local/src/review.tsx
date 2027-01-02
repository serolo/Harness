import { useEffect, useState } from 'react';
import { GitCompare } from 'lucide-react';
import { api, type Change } from './transport';
import './review.css';

const sides = {
  staged: 'Staged',
  unstaged: 'Unstaged',
  untracked: 'Untracked',
  conflict: 'Conflicts',
};
const labels: Record<string, string> = {
  M: 'Modified',
  D: 'Deleted',
  A: 'Added',
  T: 'Type changed',
  U: 'Unmerged',
  '?': 'New',
};

function key(change: Change) {
  return change.side + ':' + change.path;
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}

// Keep DOM size bounded even for patches with very short lines.
function Patch({ text }: { text: string }) {
  const lines = text.split('\n', 4097);
  if (lines.length > 4096) return <code>{text}</code>;
  return (
    <code>
      {lines.map((line, index) => {
        const tone = line.startsWith('+')
          ? 'added'
          : line.startsWith('-')
            ? 'removed'
            : line.startsWith('@@')
              ? 'hunk'
              : undefined;
        return (
          <span key={index} className={tone}>
            {line}
            {index + 1 < lines.length && '\n'}
          </span>
        );
      })}
    </code>
  );
}

type Snapshot = {
  changes: Change[];
  error?: string;
  selection?: string;
  patch?: string;
  diffError?: string;
};

// Agents is keyed by project and workspace. Keep reads sequential even
// during background refresh, and discard pending work on switch or refresh.
export function Review({
  id,
  workspace,
  revision,
  agents,
}: {
  id: string;
  workspace: string;
  revision: number;
  agents: number;
}) {
  const [selected, select] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    async function refresh() {
      try {
        const changes = await api.changes(id, workspace);
        if (!current) return;
        const item = changes.find((c) => key(c) === selected);
        const next: Snapshot = { changes };
        if (item) {
          next.selection = selected;
          try {
            next.patch = await api.diff(id, workspace, item);
          } catch (reason) {
            next.diffError = errorText(reason);
          }
        }
        if (current) setSnapshot(next);
      } catch (reason) {
        if (current) setSnapshot({ changes: [], error: errorText(reason) });
      }
      if (current && agents) timer = window.setTimeout(refresh, 3000);
    }
    void refresh();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [id, workspace, revision, agents, selected]);

  const item = snapshot?.changes.find((c) => key(c) === selected);
  return (
    <div className="review">
      <section className="browser" aria-label="Changed files">
        <header className="bar">
          <GitCompare size={15} /> Changed files
        </header>
        <div className="rows">
          {!snapshot ? (
            <p className="hint">Reading changes…</p>
          ) : snapshot.error ? (
            <p className="warning" role="alert">
              {snapshot.error}
            </p>
          ) : !snapshot.changes.length ? (
            <p className="hint">No changes.</p>
          ) : (
            Object.entries(sides).map(([side, title]) => {
              const group = snapshot.changes.filter((c) => c.side === side);
              return (
                group.length > 0 && (
                  <section key={side}>
                    <h2 className="label">
                      {title} · {group.length}
                    </h2>
                    {group.map((c) => (
                      <button
                        className="row"
                        key={key(c)}
                        aria-pressed={key(c) === selected}
                        title={c.path}
                        onClick={() => select(key(c))}
                      >
                        <span className="truncate">{c.path}</span>
                        <small className="right">
                          {labels[c.status] ?? c.status}
                        </small>
                      </button>
                    ))}
                  </section>
                )
              );
            })
          )}
        </div>
      </section>
      {!item ? (
        <div className="empty">
          <GitCompare size={32} />
          <h2>Select a change</h2>
          <p>Choose a file to review its diff.</p>
        </div>
      ) : (
        <section className="viewer" aria-label="Git diff">
          <header className="bar">
            <strong>{sides[item.side]}</strong>
            <span className="truncate" title={item.path}>
              {item.path}
            </span>
          </header>
          {snapshot?.selection !== selected ? (
            <p className="hint">Loading diff…</p>
          ) : snapshot.diffError ? (
            <p role="alert" className="warning">
              {snapshot.diffError}
            </p>
          ) : (
            <pre className="code" key={selected} tabIndex={0}>
              <Patch text={snapshot.patch ?? ''} />
            </pre>
          )}
        </section>
      )}
    </div>
  );
}
