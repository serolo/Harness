type RecoveryListener = (projectId: string) => void;

const listeners = new Set<RecoveryListener>();

/** A lost reply can also mean a lost invalidation. The browser must recheck
 * authority with the sidecar, even if the Settings modal has since closed. */
export function publishOfflineSettingsRecovery(projectId: string): void {
  for (const listener of listeners) listener(projectId);
}

export function onOfflineSettingsRecovery(
  listener: RecoveryListener,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
