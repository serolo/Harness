// Renderer-side workspace/project store (Zustand).
//
// Phase 0 seeded this empty. Phase 1 extends it with:
//  - `selectedProjectId` — which project's workspaces the sidebar shows.
//  - `upsertProject`    — insert or replace a Project by id (used after add/clone).
//  - `markArchived`     — flip a workspace to `archived` and update its retained/null
//                         checkout path (used by the archived event handler).
//
// Everything already here (setProjects, setWorkspaces, upsertWorkspace,
// selectWorkspace, selectedWorkspaceId) is preserved unchanged.
//
// The DTO types come from the FROZEN shared contract (@shared/models) so the renderer
// and main agree on shape — never redeclare them here (README §10).

import { create } from 'zustand';
import type { Project, Workspace } from '@shared/models';

const LAST_WORKSPACE_STORAGE_KEY = 'harness:last-workspace-id';
const RECENT_WORKSPACES_STORAGE_KEY = 'harness:recent-workspace-ids';
const RECENT_WORKSPACES_LIMIT = 10;

interface WorkspaceSelectionState {
  workspaces: Workspace[];
  selectedWorkspaceId: string | null;
  selectedProjectId: string | null;
}

function readLastWorkspaceId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LAST_WORKSPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeLastWorkspaceId(workspaceId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (workspaceId === null) {
      window.localStorage.removeItem(LAST_WORKSPACE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LAST_WORKSPACE_STORAGE_KEY, workspaceId);
    }
  } catch {
    // Selection should still work when storage is unavailable.
  }
}

function readRecentWorkspaceIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const stored = JSON.parse(
      window.localStorage.getItem(RECENT_WORKSPACES_STORAGE_KEY) ?? '[]',
    );
    if (!Array.isArray(stored)) return [];
    return [
      ...new Set(stored.filter((id): id is string => typeof id === 'string')),
    ]
      .filter((id) => id.length > 0)
      .slice(0, RECENT_WORKSPACES_LIMIT);
  } catch {
    return [];
  }
}

function writeRecentWorkspaceIds(workspaceIds: readonly string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      RECENT_WORKSPACES_STORAGE_KEY,
      JSON.stringify(workspaceIds),
    );
  } catch {
    // Navigation should still work when storage is unavailable.
  }
}

function withoutRecentWorkspace(
  recentWorkspaceIds: readonly string[],
  workspaceId: string,
): string[] {
  return recentWorkspaceIds.filter((id) => id !== workspaceId);
}

function restoreLastSelection(
  state: Pick<WorkspaceSelectionState, 'selectedWorkspaceId'>,
  workspaces: Workspace[],
): Pick<
  WorkspaceSelectionState,
  'selectedWorkspaceId' | 'selectedProjectId'
> | null {
  if (state.selectedWorkspaceId !== null) return null;
  const lastWorkspaceId = readLastWorkspaceId();
  if (lastWorkspaceId === null) return null;
  const workspace = workspaces.find(
    (candidate) =>
      candidate.id === lastWorkspaceId && candidate.status !== 'archived',
  );
  if (!workspace) return null;
  return {
    selectedWorkspaceId: workspace.id,
    selectedProjectId: workspace.projectId,
  };
}

function nextSelectionAfterArchive(
  archived: Workspace,
  workspaces: Workspace[],
): Pick<WorkspaceSelectionState, 'selectedWorkspaceId' | 'selectedProjectId'> {
  const next =
    workspaces.find(
      (workspace) =>
        workspace.projectId === archived.projectId &&
        workspace.status !== 'archived',
    ) ?? workspaces.find((workspace) => workspace.status !== 'archived');

  writeLastWorkspaceId(next?.id ?? null);
  return {
    selectedWorkspaceId: next?.id ?? null,
    selectedProjectId: next?.projectId ?? archived.projectId,
  };
}

/** The reactive slice the sidebar (and later, other features) reads. */
export interface WorkspacesState {
  /** Registered projects (empty until Phase 1). */
  projects: Project[];
  /** All workspaces across projects, keyed by project via `Workspace.projectId`. */
  workspaces: Workspace[];
  /** Currently selected workspace, or null when none is focused. */
  selectedWorkspaceId: string | null;
  /** Most recently selected active workspaces, newest first. */
  recentWorkspaceIds: string[];
  /**
   * Currently selected project id. Drives which workspaces the sidebar shows.
   * Null until the user selects one (ProjectSwitcher defaults to the first).
   */
  selectedProjectId: string | null;

  // --- Actions ---

  /** Replace the full project list (e.g. after an initial load). */
  setProjects: (projects: Project[]) => void;
  /** Replace the full workspace list. */
  setWorkspaces: (workspaces: Workspace[]) => void;
  /** Replace only one project's workspaces while retaining every other project. */
  setProjectWorkspaces: (projectId: string, workspaces: Workspace[]) => void;
  /** Insert or update a single workspace (by id). */
  upsertWorkspace: (workspace: Workspace) => void;
  /** Focus a workspace (or clear focus with null). */
  selectWorkspace: (workspaceId: string | null) => void;

  // --- Phase 1 additions ---

  /** Set the active project (drives the sidebar workspace list). */
  selectProject: (projectId: string | null) => void;
  /**
   * Insert or replace a Project by id. Called after `project:add` / `project:clone`
   * so the store and the TanStack cache stay in sync without a full refetch.
   */
  upsertProject: (project: Project) => void;
  /** Remove a project and its cached workspaces from the active renderer state. */
  removeProject: (projectId: string) => void;
  /**
   * Mark a workspace as archived in place and reflect whether its checkout was kept.
   */
  markArchived: (id: string, worktreePath?: string | null) => void;
}

/**
 * The shared workspaces store. Components subscribe with selectors, e.g.
 * `useWorkspacesStore((s) => s.workspaces)`.
 */
export const useWorkspacesStore = create<WorkspacesState>((set) => ({
  projects: [],
  workspaces: [],
  selectedWorkspaceId: null,
  selectedProjectId: null,
  recentWorkspaceIds: readRecentWorkspaceIds(),

  setProjects: (projects) => set({ projects }),

  setWorkspaces: (workspaces) =>
    set((state) => ({
      workspaces,
      ...(restoreLastSelection(state, workspaces) ?? {}),
    })),

  setProjectWorkspaces: (projectId, workspaces) =>
    set((state) => {
      const current = state.workspaces.filter(
        (workspace) => workspace.projectId === projectId,
      );
      if (
        current.length === workspaces.length &&
        current.every((workspace, index) => workspace === workspaces[index])
      ) {
        return state;
      }
      const nextWorkspaces = [
        ...state.workspaces.filter(
          (workspace) => workspace.projectId !== projectId,
        ),
        ...workspaces,
      ];
      return {
        workspaces: nextWorkspaces,
        ...(restoreLastSelection(state, nextWorkspaces) ?? {}),
      };
    }),

  upsertWorkspace: (workspace) =>
    set((state) => {
      const idx = state.workspaces.findIndex((w) => w.id === workspace.id);
      if (idx === -1) {
        const nextWorkspaces = [...state.workspaces, workspace];
        return {
          workspaces: nextWorkspaces,
          ...(restoreLastSelection(state, nextWorkspaces) ?? {}),
        };
      }
      const next = state.workspaces.slice();
      next[idx] = workspace;
      return {
        workspaces: next,
        ...(restoreLastSelection(state, next) ?? {}),
      };
    }),

  selectWorkspace: (workspaceId) => {
    writeLastWorkspaceId(workspaceId);
    set((state) => {
      const workspace = state.workspaces.find(
        (entry) => entry.id === workspaceId && entry.status !== 'archived',
      );
      if (!workspace) {
        return { selectedWorkspaceId: workspaceId };
      }
      const recentWorkspaceIds = [
        workspace.id,
        ...withoutRecentWorkspace(state.recentWorkspaceIds, workspace.id),
      ].slice(0, RECENT_WORKSPACES_LIMIT);
      writeRecentWorkspaceIds(recentWorkspaceIds);
      return {
        selectedWorkspaceId: workspaceId,
        selectedProjectId: workspace.projectId,
        recentWorkspaceIds,
      };
    });
  },

  // --- Phase 1 additions ---

  selectProject: (projectId) => set({ selectedProjectId: projectId }),

  upsertProject: (project) =>
    set((state) => {
      const idx = state.projects.findIndex((p) => p.id === project.id);
      if (idx === -1) {
        return { projects: [...state.projects, project] };
      }
      const next = state.projects.slice();
      next[idx] = project;
      return { projects: next };
    }),

  removeProject: (projectId) =>
    set((state) => {
      const projects = state.projects.filter(
        (project) => project.id !== projectId,
      );
      const removedSelectedWorkspace = state.workspaces.some(
        (workspace) =>
          workspace.id === state.selectedWorkspaceId &&
          workspace.projectId === projectId,
      );
      const removedWorkspaceIds = new Set(
        state.workspaces
          .filter((workspace) => workspace.projectId === projectId)
          .map((workspace) => workspace.id),
      );
      const recentWorkspaceIds = state.recentWorkspaceIds.filter(
        (id) => !removedWorkspaceIds.has(id),
      );
      if (removedSelectedWorkspace) writeLastWorkspaceId(null);
      writeRecentWorkspaceIds(recentWorkspaceIds);
      return {
        projects,
        workspaces: state.workspaces.filter(
          (workspace) => workspace.projectId !== projectId,
        ),
        ...(state.selectedProjectId === projectId
          ? { selectedProjectId: projects[0]?.id ?? null }
          : {}),
        ...(removedSelectedWorkspace ? { selectedWorkspaceId: null } : {}),
        recentWorkspaceIds,
      };
    }),

  markArchived: (id, worktreePath) =>
    set((state) => {
      const idx = state.workspaces.findIndex((w) => w.id === id);
      if (idx === -1) return state;
      const archived = state.workspaces[idx];
      const next = state.workspaces.slice();
      next[idx] = {
        ...archived,
        status: 'archived',
        worktreePath: worktreePath ?? null,
      };
      const recentWorkspaceIds = withoutRecentWorkspace(
        state.recentWorkspaceIds,
        id,
      );
      writeRecentWorkspaceIds(recentWorkspaceIds);
      return {
        workspaces: next,
        recentWorkspaceIds,
        ...(state.selectedWorkspaceId === id
          ? nextSelectionAfterArchive(archived, next)
          : {}),
      };
    }),
}));
