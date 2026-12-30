import { useEffect, useState } from 'react';

import {
  DEFAULT_JIRA_STATUS_COLORS,
  type JiraSettings,
} from '@shared/settings';
import { invoke } from '@renderer/ipc';

const cache = new Map<string, JiraSettings>();
const inFlight = new Map<string, Promise<void>>();
const listeners = new Map<string, Set<(settings: JiraSettings) => void>>();

function defaultSettings(): JiraSettings {
  return {
    projectKeys: [],
    statusColors: DEFAULT_JIRA_STATUS_COLORS.map((rule) => ({ ...rule })),
    customFields: [],
  };
}

function cloneSettings(settings: JiraSettings): JiraSettings {
  return {
    projectKeys: [...settings.projectKeys],
    statusColors: settings.statusColors.map((rule) => ({ ...rule })),
    customFields: settings.customFields.map((rule) => ({ ...rule })),
  };
}

function publish(projectId: string, settings: JiraSettings): void {
  const snapshot = cloneSettings(settings);
  cache.set(projectId, snapshot);
  for (const listener of listeners.get(projectId) ?? []) {
    listener(cloneSettings(snapshot));
  }
}

function load(projectId: string): void {
  if (cache.has(projectId) || inFlight.has(projectId)) return;
  const request = invoke('settings:getProject', { projectId })
    .then((snapshot) => publish(projectId, snapshot.settings.jira))
    .catch(() => {
      // Jira UI remains usable with the safe defaults while settings recover.
    })
    .finally(() => inFlight.delete(projectId));
  inFlight.set(projectId, request);
}

/** Keep Jira presentation consumers in sync after repository settings are saved. */
export function publishProjectJiraSettings(
  projectId: string,
  settings: JiraSettings,
): void {
  publish(projectId, settings);
}

/** Read the active repository's Jira configuration without requiring a query provider. */
export function useProjectJiraSettings(projectId: string | null): JiraSettings {
  const [settings, setSettings] = useState<JiraSettings>(() =>
    projectId
      ? cloneSettings(cache.get(projectId) ?? defaultSettings())
      : defaultSettings(),
  );

  useEffect(() => {
    if (!projectId) {
      setSettings(defaultSettings());
      return;
    }

    setSettings(cloneSettings(cache.get(projectId) ?? defaultSettings()));
    const projectListeners = listeners.get(projectId) ?? new Set();
    projectListeners.add(setSettings);
    listeners.set(projectId, projectListeners);
    load(projectId);

    return () => {
      projectListeners.delete(setSettings);
      if (projectListeners.size === 0) listeners.delete(projectId);
    };
  }, [projectId]);

  return settings;
}
