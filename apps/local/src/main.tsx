import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AlertCircle,
  ArrowUp,
  ChevronRight,
  File,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Layers,
  Pencil,
  RefreshCw,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import {
  api,
  type Project,
  type State,
  type Workspace,
  type Settings,
} from './transport';
import {
  ActionDialog,
  CreateDialog,
  Workspaces,
  type Action,
  type EntryKind,
} from './controls';
import { Editor, type EditSession } from './editor';
import './style.css';
import { Agents } from './agents';

function message(reason: unknown) {
  if (reason instanceof Error) return reason.message;
  if (typeof reason === 'string' && reason) return reason;
  return 'The request failed. Try refreshing the repository.';
}

type Result<T> = { data: T } | { error: string };

// A response belongs only to the exact view that requested it. Even before
// effect cleanup, never render a previous file under a new breadcrumb.
function useRead<T>(
  load: (id: string, workspace: string, path: string) => Promise<T>,
  id: string,
  workspace: string,
  path: string,
  revision: number,
) {
  const [result, setResult] = useState<{
    path: string;
    revision: number;
    value: Result<T>;
  }>();
  useEffect(() => {
    let active = true;
    function finish(value: Result<T>) {
      if (active) setResult({ path, revision, value });
    }
    void load(id, workspace, path).then(
      (data) => finish({ data }),
      (reason) => finish({ error: message(reason) }),
    );
    return () => {
      active = false;
    };
  }, [load, id, workspace, path, revision]);
  return result?.path === path && result.revision === revision
    ? result.value
    : null;
}

function Warning({ text }: { text: string }) {
  return (
    <div role="alert" className="warning">
      <AlertCircle size={16} />
      {text}
    </div>
  );
}

function FileIcon({ name }: { name: string }) {
  const Icon = /\.(tsx?|jsx?|rs|json|html|css|py|go|sh|toml|yml|yaml)$/i.test(
    name,
  )
    ? FileCode2
    : File;
  return <Icon size={16} />;
}

function Preview({
  id,
  workspace,
  path,
  revision,
  close,
  busy,
  beginEdit,
  settings,
}: {
  settings: Settings;
  id: string;
  workspace: string;
  path: string;
  revision: number;
  close: () => void;
  busy: boolean;
  beginEdit: (path: string, contents: string) => void;
}) {
  const result = useRead(api.read, id, workspace, path, revision);
  const name = path.split('/').pop() ?? path;
  const contents = result && 'data' in result ? result.data : '';
  // A textarea normalizes line breaks, so only edit files we can round-trip.
  const unsupported =
    contents.includes('\r') && /\r(?!\n)|(^|[^\r])\n/.test(contents);
  return (
    <section className="viewer" aria-label="File preview">
      <header className="bar">
        <FileIcon name={name} />
        <strong className="truncate" title={path}>
          {name}
        </strong>
        {result && 'data' in result && (
          <button
            className="edit-file right"
            disabled={busy || unsupported}
            onClick={() => beginEdit(path, contents)}
          >
            <Pencil size={14} /> Edit
          </button>
        )}
        <button
          disabled={busy}
          className={result && 'data' in result ? 'icon' : 'icon right'}
          aria-label="Close preview"
          title="Close preview (Esc)"
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      {unsupported && (
        <p className="hint">Mixed or unsupported line endings. Preview only.</p>
      )}
      {!result ? (
        <p className="hint">Opening file…</p>
      ) : 'error' in result ? (
        <Warning text={result.error} />
      ) : !contents ? (
        <p className="hint">This file is empty.</p>
      ) : (
        <pre
          style={{
            fontSize: settings.fontSize,
            whiteSpace: settings.wrap ? 'pre-wrap' : 'pre',
            overflowWrap: settings.wrap ? 'anywhere' : 'normal',
          }}
          className="code"
          tabIndex={0}
          aria-label={name}
          key={path}
        >
          <code>{contents}</code>
        </pre>
      )}
    </section>
  );
}

function Explorer({
  project,
  revision,
  workspace,
  beginEdit,
  creating,
  setCreating,
  settings,
  busy,
}: {
  workspace: Workspace;
  creating?: EntryKind;
  setCreating: (kind?: EntryKind) => void;
  beginEdit: (path: string, contents: string) => void;
  settings: Settings;
  busy: boolean;
  project: Project;
  revision: number;
}) {
  const [folder, setFolder] = useState(workspace.folder);
  const [file, setFile] = useState(workspace.file);
  const [saveError, setSaveError] = useState('');
  const latest = useRef(0);
  const [filter, setFilter] = useState('');
  const [creationRevision, setCreationRevision] = useState(0);
  const currentRevision = revision + creationRevision;
  const result = useRead(
    api.list,
    project.id,
    workspace.id,
    folder,
    currentRevision,
  );
  const parts = folder ? folder.split('/') : [];
  async function navigate(nextFolder: string, nextFile: string) {
    if (nextFolder !== folder) setFilter('');
    setFolder(nextFolder);
    setFile(nextFile);
    setSaveError('');
    // The transport serializes writes. Only the latest location's error
    // belongs to this view, even when browsing faster than a disk write.
    const token = ++latest.current;
    try {
      await api.navigate(project.id, workspace.id, nextFolder, nextFile);
      return token === latest.current;
    } catch (reason) {
      if (token === latest.current)
        setSaveError('Location not saved. ' + message(reason));
      return false;
    }
  }
  const enter = (path: string) => navigate(path, '');
  const showFile = (path: string) => navigate(folder, path);
  async function create(name: string) {
    const directory = creating === 'folder';
    try {
      await api.createEntry(project.id, workspace.id, folder, name, directory);
    } catch (reason) {
      return message(reason);
    }
    // Creation already succeeded. A failed location save must not invite
    // another create or start an edit against the previous selection.
    setFilter('');
    setCreationRevision((n) => n + 1);
    const path = folder ? folder + '/' + name : name;
    const selected = await (directory ? enter(path) : showFile(path));
    setCreating(undefined);
    if (selected && !directory) beginEdit(path, '');
    return undefined;
  }
  const entries =
    result && 'data' in result
      ? result.data.filter((entry) =>
          entry.name.toLowerCase().includes(filter.toLowerCase()),
        )
      : [];
  return (
    <div
      className="explorer"
      onKeyDown={(event) => {
        if (!busy && event.key === 'Escape') {
          if (filter) setFilter('');
          else if (file) showFile('');
        }
      }}
    >
      <div className="folder-bar">
        <nav aria-label="Folder path" className="crumbs">
          <button
            title="Parent folder"
            aria-label="Parent folder"
            className="icon"
            disabled={busy || !folder}
            onClick={() => enter(parts.slice(0, -1).join('/'))}
          >
            <ArrowUp size={15} />
          </button>
          <button
            disabled={busy}
            title={project.name}
            onClick={() => enter('')}
          >
            <FolderGit2 size={16} />
            <span className="truncate">{project.name}</span>
          </button>
          {parts.map((part, i) => (
            <span className="crumb" key={i}>
              <ChevronRight size={14} />
              <button
                disabled={busy}
                title={part}
                onClick={() => enter(parts.slice(0, i + 1).join('/'))}
              >
                <span className="truncate">{part}</span>
              </button>
            </span>
          ))}
        </nav>
        <button
          disabled={busy || !result || 'error' in result}
          onClick={() => setCreating('file')}
        >
          <FilePlus size={15} /> New file
        </button>
        <button
          disabled={busy || !result || 'error' in result}
          onClick={() => setCreating('folder')}
        >
          <FolderPlus size={15} /> New folder
        </button>
      </div>
      {creating && (
        <CreateDialog
          kind={creating}
          destination={folder ? project.name + '/' + folder : project.name}
          cancel={() => setCreating(undefined)}
          create={create}
        />
      )}
      <section className="browser" aria-label="Files">
        <label className="bar search">
          <Search size={15} />
          <input
            disabled={busy}
            aria-label="Filter this folder"
            placeholder="Filter this folder"
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
          />
        </label>
        {saveError && <Warning text={saveError} />}
        <div className="rows" key={folder}>
          {!result ? (
            <p className="hint">Loading files…</p>
          ) : 'error' in result ? (
            <Warning text={result.error} />
          ) : !entries.length ? (
            <p className="hint">
              {filter ? 'No matching files.' : 'No visible files here.'}
            </p>
          ) : (
            entries.map(({ name, directory }) => {
              const path = folder ? folder + '/' + name : name;
              return (
                <button
                  className="row"
                  disabled={busy}
                  key={name}
                  aria-pressed={directory ? undefined : file === path}
                  title={name}
                  onClick={() => (directory ? enter(path) : showFile(path))}
                >
                  {directory ? (
                    <Folder className="folder" size={16} />
                  ) : (
                    <FileIcon name={name} />
                  )}
                  <span className="truncate">{name}</span>
                  {directory && <ChevronRight className="right" size={13} />}
                </button>
              );
            })
          )}
        </div>
      </section>
      {file ? (
        <Preview
          id={project.id}
          workspace={workspace.id}
          path={file}
          revision={currentRevision}
          settings={settings}
          busy={busy}
          beginEdit={beginEdit}
          close={() => showFile('')}
        />
      ) : (
        <div className="empty">
          <FileText size={34} strokeWidth={1.3} />
          <h2>Select a file</h2>
          <p>Choose a text file to preview its contents.</p>
        </div>
      )}
    </div>
  );
}

function useTheme(theme: Settings['theme'] = 'dark') {
  const [light, setLight] = useState(false);
  useEffect(() => {
    if (theme !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const update = () => setLight(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [theme]);
  return theme === 'system' ? (light ? 'light' : 'dark') : theme;
}

export function App() {
  const [state, setState] = useState<State>();
  const [needsRefresh, setNeedsRefresh] = useState(false);
  function applySnapshot(snapshot: State) {
    setState(snapshot);
    setNeedsRefresh(false);
  }
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(true);
  const [session, setSession] = useState<EditSession>();
  const [fileRevision, setFileRevision] = useState(0);
  const [creating, setCreating] = useState<EntryKind>();
  const [running, setRunning] = useState(false);
  const busy = pending || !!session || !!creating;
  const locked = busy || running;
  const [error, setError] = useState('');
  const [action, setAction] = useState<Action>();
  const current = state?.projects.find((p) => p.id === state.selected);
  const workspace = current?.workspaces.find(
    (w) => w.id === current.activeWorkspace,
  );
  const tree = workspace?.worktree;
  const checkoutPath = tree
    ? (tree.path ?? 'Worktree path unavailable')
    : current?.path;
  const branch = tree ? tree.branch : current?.branch;
  async function beginEdit(path: string, contents: string) {
    if (!current || !workspace || pending || session || action) return;
    setPending(true);
    setError('');
    try {
      const token = await api.beginEdit(
        current.id,
        workspace.id,
        path,
        contents,
      );
      setSession({ token, path, contents });
    } catch (reason) {
      setError(message(reason));
    } finally {
      setPending(false);
    }
  }
  function edit(next: Action) {
    setError('');
    setAction(next);
  }
  async function update(task: () => Promise<State>) {
    setPending(true);
    setError('');
    try {
      applySnapshot(await task());
      setRevision((n) => n + 1);
      return true;
    } catch (reason) {
      // Git can fail after saving a reservation. Keep the creation error
      // visible while updating both the sidebar and the Forget dialog.
      if (action?.kind === 'create') {
        try {
          applySnapshot(await api.state());
        } catch {
          setNeedsRefresh(true);
          setError(
            message(reason) +
              ' Refresh failed. Reload before forgetting this repository.',
          );
          return false;
        }
      }
      setError(message(reason));
      return false;
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    void update(api.state);
  }, []);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!event.metaKey || event.altKey || event.shiftKey || event.ctrlKey)
        return;
      const key = event.key.toLowerCase();
      if (key !== 'o' && key !== 'r' && key !== ',') return;
      event.preventDefault();
      if (busy || action || event.repeat) return;
      if (running) {
        if (key === 'r') setFileRevision((n) => n + 1);
        return;
      }
      if (key === ',') {
        if (state) edit({ kind: 'settings', settings: state.settings });
      } else void update(key === 'o' ? api.pick : api.state);
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [busy, action, state, running]);
  const open = () => void update(api.pick);
  return (
    <div className="shell" data-theme={useTheme(state?.settings.theme)}>
      <aside>
        <div className="brand">
          <Layers size={21} />
          Harness<small>Local</small>
        </div>
        <button className="open" disabled={locked} onClick={open}>
          <FolderOpen size={16} />
          Open repository<kbd>⌘O</kbd>
        </button>
        <div className="sidebar-scroll">
          <h2 className="label">Repositories</h2>
          <div className="projects">
            {state?.projects.map((p) => (
              <div
                className="project"
                key={p.id}
                data-current={p.id === state.selected}
              >
                <button
                  className="project-select"
                  title={p.path}
                  disabled={locked}
                  aria-current={p.id === state.selected}
                  onClick={() => void update(() => api.select(p.id))}
                >
                  {p.available ? (
                    <FolderGit2 size={17} />
                  ) : (
                    <AlertCircle size={17} />
                  )}
                  <span className="project-caption">
                    <strong className="truncate">{p.name}</strong>
                    <small className="truncate" dir="rtl">
                      <bdi>{p.path}</bdi>
                    </small>
                  </span>
                </button>
                <button
                  className="icon forget"
                  disabled={locked || needsRefresh}
                  aria-label={'Forget ' + p.name}
                  title="Forget repository"
                  onClick={() => edit({ kind: 'forget', project: p })}
                >
                  <X size={15} />
                </button>
              </div>
            ))}
            {state && !state.projects.length && (
              <p className="hint">No saved repositories</p>
            )}
          </div>
          {current?.available && (
            <Workspaces
              project={current}
              busy={locked}
              edit={edit}
              select={(w) =>
                void update(() => api.selectWorkspace(current.id, w.id))
              }
            />
          )}
        </div>
        <button
          className="settings-button"
          disabled={locked || !state}
          aria-label="Settings"
          onClick={() =>
            state && edit({ kind: 'settings', settings: state.settings })
          }
        >
          <Settings2 size={16} />
          Settings<kbd>⌘,</kbd>
        </button>
        <footer>
          <Pencil size={13} />
          {running ? 'Stop agents to switch workspaces' : 'Edits save to disk'}
        </footer>
      </aside>
      <main>
        <header className="title">
          <div className="heading">
            <h1 className="truncate">
              {current?.name ?? 'Repository explorer'}
            </h1>
            {current && (
              <div title={checkoutPath} className="truncate path">
                {checkoutPath}
              </div>
            )}
          </div>
          {!tree && current?.detachedCommit && (
            <span className="branch">
              Detached HEAD · {current.detachedCommit}
            </span>
          )}
          {branch && (
            <span className="branch" title={branch}>
              <GitBranch size={15} />
              <span className="truncate">{branch}</span>
            </span>
          )}
          <button
            className="icon"
            aria-label="Refresh"
            title="Refresh (⌘R)"
            disabled={busy}
            onClick={() =>
              running ? setFileRevision((n) => n + 1) : void update(api.state)
            }
          >
            <RefreshCw size={16} />
          </button>
        </header>
        {error && !action && <Warning text={error} />}
        {needsRefresh && !action && !error && (
          <Warning text="Workspace information may be out of date. Refresh before forgetting a repository." />
        )}
        {current?.available && tree && (!tree.ready || !tree.path) ? (
          <Warning text="Cannot verify this worktree. Check its location and branch, refresh or select another workspace." />
        ) : current?.available && workspace && state ? (
          <Agents
            key={current.id + ':' + workspace.id}
            project={current}
            workspace={workspace}
            busy={busy}
            revision={revision + fileRevision}
            onRunning={setRunning}
            onFiles={() => setFileRevision((n) => n + 1)}
          >
            <Explorer
              key={current.id + ':' + workspace.id + ':' + revision}
              project={current}
              workspace={workspace}
              settings={state.settings}
              busy={busy}
              beginEdit={beginEdit}
              creating={creating}
              setCreating={setCreating}
              revision={fileRevision}
            />
          </Agents>
        ) : !state ? (
          <div className="empty">
            {busy
              ? 'Loading repositories…'
              : 'Refresh to reload saved repositories.'}
          </div>
        ) : (
          <div className="empty welcome">
            <div className="mark">
              <FolderGit2 size={43} strokeWidth={1.5} />
            </div>
            <h2>
              {current ? 'Repository unavailable' : 'Open a local repository'}
            </h2>
            <p>
              {current
                ? 'The folder may have moved or changed. Choose its location again to restore access.'
                : 'Choose a Git repository to start Claude Code or Codex, browse files and edit code.'}
            </p>
            <button className="primary" disabled={busy} onClick={open}>
              <FolderOpen size={16} />
              {current ? 'Choose repository' : 'Choose folder'}
            </button>
          </div>
        )}
      </main>
      {session && state && (
        <Editor
          session={session}
          settings={state.settings}
          finish={() => {
            setSession(undefined);
            // Re-read the file without resetting the workspace or filter.
            setFileRevision((n) => n + 1);
          }}
        />
      )}
      <ActionDialog
        action={action}
        dismiss={() => {
          setAction(undefined);
          setError('');
        }}
        save={update}
        busy={busy}
        error={error}
      />
    </div>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
