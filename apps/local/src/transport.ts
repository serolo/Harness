import { invoke } from '@tauri-apps/api/core';

export type Settings = {
  theme: 'dark' | 'light' | 'system';
  fontSize: number;
  wrap: boolean;
};

export type Workspace = {
  id: string;
  name: string;
  folder: string;
  file: string;
  worktree?: {
    branch: string;
    base: string;
    path: string | null;
    ready: boolean | null;
    exportPath?: string;
    expectedExportPath?: string;
  };
};

export type Project = {
  id: string;
  name: string;
  path: string;
  branch: string | null;
  detachedCommit?: string | null;
  available: boolean;
  workspaces: Workspace[];
  activeWorkspace: string;
};
export type State = {
  projects: Project[];
  selected: string | null;
  settings: Settings;
};
export type Provider = 'claude' | 'codex';
export type AgentSession = Readonly<{
  id: string;
  workspace: string;
  provider: Provider;
  token: string;
}>;
export type AgentOutput = { bytes: number[]; exit: number | null };
export type Change = {
  side: 'staged' | 'unstaged' | 'untracked' | 'conflict';
  path: string;
  status: string;
};
export type Entry = { name: string; directory: boolean };

type StateRequest =
  | { op: 'state' | 'pick' }
  | { op: 'select' | 'forget'; id: string }
  | {
      op: 'createWorktree';
      id: string;
      name: string;
      branch: string;
      base: string;
    }
  | { op: 'createWorkspace'; id: string; name: string }
  | { op: 'renameWorkspace'; id: string; workspace: string; name: string }
  | { op: 'selectWorkspace' | 'removeWorkspace'; id: string; workspace: string }
  | { op: 'settings'; settings: Settings };

// Rust dispatches work on a thread pool. Keep writes and state snapshots in
// click order so a late navigation cannot overwrite a more recent selection.
let pending = Promise.resolve();
function ordered<T>(send: () => Promise<T>): Promise<T> {
  const result = pending.then(send);
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function update(request: StateRequest) {
  return ordered(() => invoke<State>('dev_shell_invoke', { request }));
}

// Only the native panel may supply a repository root.
export const api = Object.freeze({
  startAgent: (
    id: string,
    workspace: string,
    provider: Provider,
    cols: number,
    rows: number,
  ) =>
    ordered(() =>
      invoke<AgentSession>('dev_shell_invoke', {
        request: { op: 'startAgent', id, workspace, provider, cols, rows },
      }),
    ),
  readAgent: (session: AgentSession) =>
    invoke<AgentOutput>('dev_shell_invoke', {
      request: { op: 'readAgent', session },
    }),
  writeAgent: (session: AgentSession, data: string) =>
    ordered(() =>
      invoke<void>('dev_shell_invoke', {
        request: { op: 'writeAgent', session, data },
      }),
    ),
  resizeAgent: (session: AgentSession, cols: number, rows: number) =>
    ordered(() =>
      invoke<void>('dev_shell_invoke', {
        request: { op: 'resizeAgent', session, cols, rows },
      }),
    ),
  stopAgent: (session: AgentSession) =>
    ordered(() =>
      invoke<void>('dev_shell_invoke', {
        request: { op: 'stopAgent', session },
      }),
    ),
  quitAgents: () =>
    ordered(() =>
      invoke<void>('dev_shell_invoke', { request: { op: 'quitAgents' } }),
    ),
  createEntry: (
    id: string,
    workspace: string,
    folder: string,
    name: string,
    directory: boolean,
  ) =>
    ordered(() =>
      invoke<void>('dev_shell_invoke', {
        request: { op: 'createEntry', id, workspace, folder, name, directory },
      }),
    ),
  beginEdit: (id: string, workspace: string, path: string, expected: string) =>
    ordered(() =>
      invoke<string>('dev_shell_invoke', {
        request: { op: 'beginEdit', id, workspace, path, expected },
      }),
    ),
  saveEdit: (token: string, contents: string) =>
    ordered(() =>
      invoke<void>('dev_shell_invoke', {
        request: { op: 'saveEdit', token, contents },
      }),
    ),
  endEdit: (token: string, quit = false) =>
    ordered(() =>
      invoke<void>('dev_shell_invoke', {
        request: { op: 'endEdit', token, quit },
      }),
    ),
  state: () => update({ op: 'state' }),
  pick: () => update({ op: 'pick' }),
  select: (id: string) => update({ op: 'select', id }),
  forget: (id: string) => update({ op: 'forget', id }),
  createWorktree: (id: string, name: string, branch: string, base: string) =>
    update({ op: 'createWorktree', id, name, branch, base }),
  createWorkspace: (id: string, name: string) =>
    update({ op: 'createWorkspace', id, name }),
  renameWorkspace: (id: string, workspace: string, name: string) =>
    update({ op: 'renameWorkspace', id, workspace, name }),
  selectWorkspace: (id: string, workspace: string) =>
    update({ op: 'selectWorkspace', id, workspace }),
  removeWorkspace: (id: string, workspace: string) =>
    update({ op: 'removeWorkspace', id, workspace }),
  settings: (settings: Settings) => update({ op: 'settings', settings }),
  navigate: (id: string, workspace: string, folder: string, file: string) =>
    ordered(() =>
      invoke<void>('dev_shell_invoke', {
        request: { op: 'navigate', id, workspace, folder, file },
      }),
    ),
  changes: (id: string, workspace: string) =>
    invoke<Change[]>('dev_shell_invoke', {
      request: { op: 'changes', id, workspace },
    }),
  diff: (id: string, workspace: string, change: Change) =>
    invoke<string>('dev_shell_invoke', {
      request: { op: 'diff', id, workspace, change },
    }),
  list: (id: string, workspace: string, path: string) =>
    invoke<Entry[]>('dev_shell_invoke', {
      request: { op: 'list', id, workspace, path },
    }),
  read: (id: string, workspace: string, path: string) =>
    invoke<string>('dev_shell_invoke', {
      request: { op: 'read', id, workspace, path },
    }),
});
