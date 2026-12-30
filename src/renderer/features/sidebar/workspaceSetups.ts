export type WorkspaceSetupSource = 'pr' | 'jira';

export interface WorkspaceSetup {
  source: WorkspaceSetupSource;
}

export interface SavedWorkspaceSetup extends WorkspaceSetup {
  name: string;
}

const storageKey = (projectId: string): string =>
  `harness:workspace-setups:${projectId}`;

function decodeSetup(value: unknown): WorkspaceSetup | null {
  if (typeof value !== 'object' || value === null) return null;
  const { source } = value as Partial<WorkspaceSetup>;
  return source === 'pr' || source === 'jira' ? { source } : null;
}

export function readSavedWorkspaceSetups(
  projectId: string | null,
): SavedWorkspaceSetup[] {
  if (projectId === null) return [];
  try {
    const data = JSON.parse(
      localStorage.getItem(storageKey(projectId)) ?? 'null',
    );
    return Array.isArray(data?.saved)
      ? data.saved.slice(0, 20).flatMap((item: unknown) => {
          const setup = decodeSetup(item);
          const name = (item as Partial<SavedWorkspaceSetup> | null)?.name;
          return setup &&
            typeof name === 'string' &&
            name.length > 0 &&
            name.length <= 64
            ? [{ ...setup, name }]
            : [];
        })
      : [];
  } catch {
    return [];
  }
}
