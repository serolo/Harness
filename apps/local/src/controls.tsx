import { useEffect, useRef, useState } from 'react';
import { PanelsTopLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  api,
  type Project,
  type Settings,
  type State,
  type Workspace,
} from './transport';

export type Action =
  | { kind: 'settings'; settings: Settings }
  | { kind: 'forget' | 'create'; project: Project }
  | { kind: 'rename' | 'remove'; project: Project; workspace: Workspace };

export type EntryKind = 'file' | 'folder';

function ExportRecovery({
  tree,
}: {
  tree: NonNullable<Workspace['worktree']>;
}) {
  const path = tree.exportPath ?? tree.expectedExportPath;
  if (!path) return null;
  return (
    <>
      <p>
        {tree.exportPath
          ? 'An interrupted export may have left files here.'
          : 'Expected export location (unverified). The repository is unavailable.'}
      </p>
      <p>{path}</p>
    </>
  );
}

export function CreateDialog({
  kind,
  destination,
  cancel,
  create,
}: {
  kind: EntryKind;
  destination: string;
  cancel: () => void;
  create: (name: string) => Promise<string | undefined>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  async function submit() {
    if (pending || !name.trim()) return;
    setPending(true);
    setError('');
    const failure = await create(name);
    if (failure) {
      setError(failure);
      setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="create-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) cancel();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id="create-title">New {kind}</h2>
        <p>
          {kind === 'file'
            ? 'Creates an empty file immediately in '
            : 'Creates a folder in '}
          <strong>{destination}</strong>.
        </p>
        <label className="field">
          {kind === 'file' ? 'File name' : 'Folder name'}
          <input
            type="text"
            required
            readOnly={pending}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            value={name}
            onChange={(event) => {
              setName(event.currentTarget.value);
              setError('');
            }}
          />
        </label>
        {error && (
          <div className="warning" role="alert">
            {error}
          </div>
        )}
        <div className="actions">
          <button type="button" disabled={pending} onClick={cancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={pending || !name.trim()}
          >
            {pending ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function Workspaces({
  project,
  busy,
  locked,
  edit,
  select,
}: {
  project: Project;
  busy: boolean;
  locked: boolean;
  edit: (action: Action) => void;
  select: (workspace: Workspace) => void;
}) {
  return (
    <section className="workspaces" aria-label="Workspaces">
      <header>
        <h2 className="label">Workspaces</h2>
        <button
          className="icon"
          title="New workspace"
          aria-label="New workspace"
          disabled={locked}
          onClick={() => edit({ kind: 'create', project })}
        >
          <Plus size={16} />
        </button>
      </header>
      {project.workspaces.map((workspace) => {
        const active = workspace.id === project.activeWorkspace;
        const last = project.workspaces.filter((w) => !w.worktree).length === 1;
        const tree = workspace.worktree;
        if (tree)
          return (
            <div key={workspace.id} className="worktree">
              <div className="workspace" data-current={active}>
                <button
                  className="workspace-select"
                  disabled={busy || !tree.ready || !tree.path}
                  aria-current={active}
                  title={workspace.name}
                  onClick={() => select(workspace)}
                >
                  <PanelsTopLeft size={15} />
                  <span className="truncate">{workspace.name}</span>
                </button>
              </div>
              <details>
                <summary>
                  {tree.branch}
                  {tree.ready !== true && (
                    <span>
                      {tree.ready === null
                        ? 'Status unknown'
                        : 'Incomplete or unavailable'}
                    </span>
                  )}
                </summary>
                <p>Base branch · {tree.base}</p>
                <p>{tree.path}</p>
                <ExportRecovery tree={tree} />
              </details>
            </div>
          );
        return (
          <div className="workspace" data-current={active} key={workspace.id}>
            <button
              className="workspace-select"
              disabled={busy}
              title={workspace.name}
              aria-label={workspace.name}
              aria-current={active}
              onClick={() => select(workspace)}
            >
              <PanelsTopLeft size={15} />
              <span className="truncate">{workspace.name}</span>
            </button>
            <button
              className="icon"
              disabled={locked}
              aria-label={'Rename ' + workspace.name}
              title="Rename workspace"
              onClick={() => edit({ kind: 'rename', project, workspace })}
            >
              <Pencil size={13} />
            </button>
            <button
              className="icon"
              disabled={locked || last}
              aria-label={'Remove ' + workspace.name}
              title={last ? 'Keep at least one workspace' : 'Remove workspace'}
              onClick={() => edit({ kind: 'remove', project, workspace })}
            >
              <Trash2 size={13} />
            </button>
          </div>
        );
      })}
    </section>
  );
}

export function ActionDialog({
  action,
  dismiss,
  save,
  busy,
  error,
}: {
  action?: Action;
  dismiss: () => void;
  save: (action: () => Promise<State>) => Promise<boolean>;
  busy: boolean;
  error: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!action) return;
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLInputElement>('input[type="text"]')?.select();
  }, [action]);
  function close() {
    dialog.current?.close();
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="action-title"
      onClose={dismiss}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      {action && (
        <ActionForm
          action={action}
          cancel={close}
          busy={busy}
          error={error}
          submit={async (task) => {
            if (await save(task)) close();
          }}
        />
      )}
    </dialog>
  );
}

function ActionForm({
  action,
  cancel,
  submit,
  busy,
  error,
}: {
  action: Action;
  cancel: () => void;
  submit: (task: () => Promise<State>) => Promise<void>;
  busy: boolean;
  error: string;
}) {
  const [name, setName] = useState(
    action.kind === 'rename' ? action.workspace.name : '',
  );
  const [isolated, setIsolated] = useState(true);
  const [branch, setBranch] = useState('');
  const [base, setBase] = useState(
    action.kind === 'create' ? (action.project.branch ?? '') : '',
  );
  const [settings, setSettings] = useState(
    action.kind === 'settings' ? action.settings : null,
  );
  const naming = action.kind === 'create' || action.kind === 'rename';
  const confirm = {
    settings: 'Save settings',
    create: 'Create',
    rename: 'Rename',
    remove: 'Remove',
    forget: 'Forget',
  }[action.kind];
  function execute() {
    switch (action.kind) {
      case 'settings':
        return api.settings(settings!);
      case 'create':
        if (isolated)
          return api.createWorktree(
            action.project.id,
            name.trim(),
            branch.trim(),
            base.trim(),
          );
        return api.createWorkspace(action.project.id, name.trim());
      case 'rename':
        return api.renameWorkspace(
          action.project.id,
          action.workspace.id,
          name.trim(),
        );
      case 'remove':
        return api.removeWorkspace(action.project.id, action.workspace.id);
      case 'forget':
        return api.forget(action.project.id);
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void submit(execute);
      }}
    >
      {settings && (
        <>
          <h2 id="action-title">Settings</h2>
          <p>Applies to all repositories on this Mac.</p>
          <label className="setting">
            Theme
            <select
              value={settings.theme}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  theme: event.target.value as Settings['theme'],
                })
              }
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <label className="setting">
            Font size
            <select
              value={settings.fontSize}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  fontSize: Number(event.target.value),
                })
              }
            >
              {Array.from({ length: 12 }, (_, i) => i + 11).map((size) => (
                <option key={size} value={size}>
                  {size} px
                </option>
              ))}
            </select>
          </label>
          <label className="setting">
            Wrap lines
            <input
              type="checkbox"
              checked={settings.wrap}
              onChange={(event) =>
                setSettings({ ...settings, wrap: event.target.checked })
              }
            />
          </label>
        </>
      )}
      {naming && (
        <>
          <h2 id="action-title">
            {action.kind === 'create' ? 'New workspace' : 'Rename workspace'}
          </h2>
          {action.kind === 'create' && (
            <label className="setting">
              Independent Git worktree
              <input
                type="checkbox"
                checked={isolated}
                onChange={(e) => setIsolated(e.target.checked)}
              />
            </label>
          )}
          <p>
            {action.kind === 'create' && isolated
              ? 'Create a new branch from a committed local branch. Select the workspace after creation to browse files or start agents there.'
              : 'Remember a folder and file in the shared checkout.'}
          </p>
          <label className="field">
            Workspace name
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Review"
              maxLength={64}
              required
            />
          </label>
          {action.kind === 'create' && isolated && (
            <>
              <label className="field">
                New branch
                <input
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="feature/review"
                  maxLength={200}
                  required
                />
              </label>
              <label className="field">
                Base branch
                <input
                  type="text"
                  value={base}
                  onChange={(e) => setBase(e.target.value)}
                  maxLength={200}
                  required
                />
              </label>
            </>
          )}
        </>
      )}
      {action.kind === 'remove' && (
        <>
          <h2 id="action-title">Remove {action.workspace.name}?</h2>
          <p>
            Only this workspace and its saved location will be removed. All
            files stay on disk.
          </p>
        </>
      )}
      {action.kind === 'forget' && (
        <>
          <h2 id="action-title">Forget {action.project.name}?</h2>
          <p>
            This removes the repository and its saved workspaces from Harness.
            All files, worktrees and Git branches stay on disk. Save any
            worktree paths before forgetting this repository.
          </p>
          {action.project.workspaces.map(
            ({ id, name, worktree }) =>
              worktree && (
                <div className="worktree" key={id}>
                  <strong>{name}</strong>
                  <p>{worktree.path ?? 'Path unavailable'}</p>
                  <ExportRecovery tree={worktree} />
                </div>
              ),
          )}
        </>
      )}
      {error && (
        <div className="warning" role="alert">
          {error}
        </div>
      )}
      <div className="actions">
        <button type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          className="primary"
          type="submit"
          disabled={busy || (naming && !name.trim())}
        >
          {confirm}
        </button>
      </div>
    </form>
  );
}
