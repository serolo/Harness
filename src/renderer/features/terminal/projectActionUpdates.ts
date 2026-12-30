type ProjectActionUpdateListener = (projectId: string) => void;

const listeners = new Set<ProjectActionUpdateListener>();

/** Notify mounted terminal action menus after repository scripts are saved. */
export function publishProjectActionsChanged(projectId: string): void {
  for (const listener of listeners) listener(projectId);
}

/** Subscribe to repository-script changes without coupling settings to terminal UI. */
export function subscribeToProjectActionUpdates(
  listener: ProjectActionUpdateListener,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
