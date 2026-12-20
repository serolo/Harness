// SettingsPanel — the settings editor surface (Phase 6, Track B/G). Renders the
// declarative section/field catalogue (`fields.ts`) as rows, each showing the effective
// value + a provenance badge + a write-to-(user)-layer control. Data + writes come from
// `useSettings`; this component is view + wiring only (all main access is inside the
// hook via `@renderer/ipc`).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Folder,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  FolderGit2,
  KeyRound,
  Laptop,
  Palette,
  Pencil,
  Play,
  Plus,
  Plug,
  RefreshCw,
  Search,
  ShieldCheck,
  Settings2,
  SlidersHorizontal,
  TerminalSquare,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import type { GithubAccount, GithubCliAuthStatus } from '@shared/github';
import type { AgentAuthMethod, HarnessId } from '@shared/harness';
import type { HarnessInfo } from '@shared/ipc';
import type { Project } from '@shared/models';
import type { QmdStatus } from '@shared/knowledge';
import type { WorkerProvider, WorkerProviderStatus } from '@shared/delegation';
import {
  JIRA_STATUS_COLORS,
  isCompletionSound,
  type DelegationSettings,
  type EffectiveSettings,
  type JiraCustomFieldRule,
  type JiraStatusColor,
  type JiraStatusColorRule,
  type ProjectSettingsSnapshot,
  type SettingLayer,
  type SettingsIssue,
  type WorkspaceReuseFolder,
} from '@shared/settings';
import type { GitSshKey } from '@shared/git';
import { Button, Input, Select, Switch } from '@renderer/components/ui';
import { invoke, onEvent, subscribeStream } from '@renderer/ipc';
import { getRendererTransport } from '@renderer/ipc/transport';
import { useSettings } from './useSettings';
import { SETTINGS_SECTIONS, getAtPath, type FieldDef } from './fields';
import { SettingRow } from './SettingRow';
import {
  canSimulateIntegrations,
  OfflineIntegrationsPanel,
} from './OfflineIntegrationsPanel';
import { canSimulateEnvironment } from './OfflineEnvironmentEditor';
import { RunScriptEditor } from './RunScriptEditor';
import { FolderReuseEditor } from './FolderReuseEditor';
import { RepoRunModeSelect, RepoScriptsEditor } from './RepoScriptsEditor';
import {
  agentConnectionPolicy,
  synchronizeAgentMethod,
} from './agentConnectionPolicy';
import {
  AgentAuthCard,
  OfflineAgentConnection,
  canSimulateAgents,
} from './OfflineAgentConnection';
import { DisposableAgentConnection } from './DisposableAgentConnection';
import {
  MODEL_PREFERENCE_EFFORTS,
  modelPreferenceGroups,
  readModelPreferences,
  writeModelPreferences,
} from './modelPreferences';
import { resolveProviderModelId } from '../chat/modelCatalog';
import { AgentMemoryImport } from '../knowledge/AgentMemoryImport';
import { publishOfflineSettingsRecovery } from '../knowledge/offlineSettingsRecovery';
import { OnboardingLoginTerminal } from '../onboarding/OnboardingLoginTerminal';
import { TelemetryConsentControls } from '../privacy/TelemetryConsentControls';
import { JiraSettingsPanel } from './JiraSettingsPanel';
import { jiraColorPresentation } from '../jira/statusPresentation';
import { publishProjectJiraSettings } from '../jira/useProjectJiraSettings';
import { publishProjectActionsChanged } from '../terminal/projectActionUpdates';

export interface SettingsPanelProps {
  /** Close affordance for the overlay host (a header button). */
  onClose?: () => void;
  /** Open directly on one project's Actions settings. */
  initialProjectId?: string | null;
}

const EMPTY_REUSE_FOLDERS: WorkspaceReuseFolder[] = [];

export function SettingsPanel({
  onClose,
  initialProjectId = null,
}: SettingsPanelProps): React.JSX.Element {
  const disposable = getRendererTransport().disposableSettings === true;

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden bg-surface-overlay text-fg-1"
      data-testid="settings-panel"
    >
      <div
        className="flex h-16 shrink-0 items-center justify-between border-b border-border-1 px-6"
        data-testid="settings-header"
      >
        <h1 className="font-display text-xl font-semibold text-fg-1">
          Settings
        </h1>
        {onClose ? (
          <button
            type="button"
            data-testid="settings-close"
            aria-label="Close settings"
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-2 text-fg-2 transition-colors hover:bg-bg-3 hover:text-fg-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        ) : null}
      </div>
      <RuntimeSettings
        initialProjectId={initialProjectId}
        disposable={disposable}
      />
    </div>
  );
}

const DISPOSABLE_PROJECT_ID = 'dev-project';
const REGISTERED_PROJECT_SENTINEL =
  'synthetic://dev-shell/project-registration';
const REGISTRATION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function isDisposableSettingsProject(project: Project): boolean {
  return (
    project.id === DISPOSABLE_PROJECT_ID ||
    (project.repoPath === REGISTERED_PROJECT_SENTINEL &&
      REGISTRATION_ID.test(project.id))
  );
}
const DISPOSABLE_AGENT_FIELDS = new Set([
  'agent.defaultHarness',
  'agent.mode',
  'agent.claudeAutoCompactWindow',
  'agent.idleWatchdogMinutes',
  'agent.claudeCodeIdleWatchdogMinutes',
  'agent.codexIdleWatchdogMinutes',
  'agent.planTurnWatchdogMinutes',
]);
const DISPOSABLE_NOTIFICATION_FIELDS = new Set([
  'notifications.completionSound',
  'notifications.enabled',
  'notifications.onTurnComplete',
  'notifications.onError',
  'notifications.onNeedsAttention',
]);
type ProjectWriteLayer = 'project-shared' | 'project-local';

function RuntimeSettings({
  initialProjectId,
  disposable,
}: {
  initialProjectId: string | null;
  disposable: boolean;
}): React.JSX.Element {
  const { effective, provenance, issues, loading, error, set } =
    useSettings(disposable);
  const settingsTransport = getRendererTransport();
  const [scope, setScope] = useState<'user' | 'repo'>(
    initialProjectId === null ? 'user' : 'repo',
  );
  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>('general');
  const [settingsQuery, setSettingsQuery] = useState('');
  const [sshKeys, setSshKeys] = useState<GitSshKey[]>([]);
  const [sshError, setSshError] = useState<string | null>(null);
  const [githubAccounts, setGithubAccounts] = useState<GithubAccount[]>([]);
  const [githubCli, setGithubCli] = useState<GithubCliAuthStatus | null>(null);
  const [githubAuthError, setGithubAuthError] = useState<string | null>(null);
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubLoginOpen, setGithubLoginOpen] = useState(false);
  const [githubAuthMode, setGithubAuthMode] = useState<'cli' | 'pat'>('cli');
  const [githubPat, setGithubPat] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    disposable ? null : initialProjectId,
  );
  const [repoSettings, setRepoSettings] = useState<{
    projectId: string;
    snapshot: ProjectSettingsSnapshot;
  } | null>(null);
  const [soundPreviewError, setSoundPreviewError] = useState(false);
  const soundRevision = useRef(0);
  const soundSaveTail = useRef(Promise.resolve());
  const [repoLoading, setRepoLoading] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const repoSelection = useRef(0);
  const repoRevision = useRef(0);
  const [agents, setAgents] = useState<HarnessInfo[]>([]);
  const [agentLogin, setAgentLogin] = useState<{
    provider: 'claude' | 'codex';
    method: Exclude<AgentAuthMethod, 'none'>;
    force: boolean;
  } | null>(null);
  const [qmdStatus, setQmdStatus] = useState<QmdStatus | null>(null);
  const [workerProviders, setWorkerProviders] = useState<
    WorkerProviderStatus[] | null
  >(null);
  const [workerProvidersChecking, setWorkerProvidersChecking] = useState(false);
  const [workerProviderError, setWorkerProviderError] = useState<string | null>(
    null,
  );

  const updateSetting = (keyPath: string, value: unknown): void => {
    if (
      disposable &&
      keyPath === 'notifications.completionSound' &&
      isCompletionSound(value)
    ) {
      const revision = ++soundRevision.current;
      setSoundPreviewError(false);
      soundSaveTail.current = soundSaveTail.current
        .then(async () => {
          if (revision !== soundRevision.current) return;
          await set(keyPath, value);
          if (revision !== soundRevision.current) return;
          try {
            await invoke('notifications:previewSound', { sound: value });
          } catch {
            if (revision === soundRevision.current) setSoundPreviewError(true);
          }
        })
        .catch(() => undefined);
      return;
    }
    void set(keyPath, value)
      .then(async () => {
        if (
          !disposable &&
          keyPath === 'notifications.completionSound' &&
          isCompletionSound(value)
        ) {
          await invoke('notifications:previewSound', { sound: value });
        }
      })
      .catch(() => {
        // Writes are surfaced by useSettings; sound preview is best-effort.
      });
  };

  useEffect(
    () => () => {
      soundRevision.current++;
    },
    [],
  );

  useEffect(() => {
    if (disposable) return;
    let active = true;
    void invoke('knowledge:qmdStatus', undefined)
      .then((status) => {
        if (active) setQmdStatus(status);
      })
      .catch(() => {
        if (active) setQmdStatus({ installed: false });
      });
    return () => {
      active = false;
    };
  }, [disposable]);

  useEffect(() => {
    if (disposable) return;
    let active = true;
    const loadGitMetadata = async (): Promise<void> => {
      const [keys, accounts, cli] = await Promise.all([
        safeSshKeys(),
        invoke('github:accounts', undefined),
        safeGithubCliStatus(),
      ]);
      if (active) {
        setSshKeys(keys);
        setGithubAccounts(accounts);
        setGithubCli(cli);
        setSshError(null);
      }
    };
    void loadGitMetadata().catch((err: unknown) => {
      if (active) {
        const message = err instanceof Error ? err.message : String(err);
        setSshError(message);
        setGithubAuthError(message);
      }
    });
    return () => {
      active = false;
    };
  }, [disposable]);

  const refreshAgents = useCallback(async (): Promise<void> => {
    try {
      setAgents(await invoke('harness:list', undefined));
    } catch {
      // Detection failures are represented as unavailable agents in the UI.
    }
  }, []);

  const refreshWorkerProviders = useCallback(async (): Promise<void> => {
    setWorkerProviderError(null);
    setWorkerProvidersChecking(true);
    try {
      setWorkerProviders(await invoke('delegation:providers', undefined));
    } catch (reason) {
      setWorkerProviders([]);
      setWorkerProviderError(
        isMissingIpcHandler(reason)
          ? 'Restart the app to check worker CLI status in this development session.'
          : reason instanceof Error
            ? reason.message
            : String(reason),
      );
    } finally {
      setWorkerProvidersChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!disposable) void refreshAgents();
  }, [disposable, refreshAgents]);

  useEffect(() => {
    if (scope !== 'repo') return;
    let revision = 0;
    const load = (): void => {
      const request = ++revision;
      setRepoLoading(true);
      void invoke('project:list', undefined)
        .then((nextProjects) => {
          if (request !== revision) return;
          const available = disposable
            ? nextProjects.filter(isDisposableSettingsProject)
            : nextProjects;
          setProjects(available);
          setSelectedProjectId((current) =>
            current && available.some((project) => project.id === current)
              ? current
              : (available.find((project) => project.id === initialProjectId)
                  ?.id ??
                available[0]?.id ??
                null),
          );
          setRepoError(null);
        })
        .catch((err: unknown) => {
          if (request === revision)
            setRepoError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (request === revision) setRepoLoading(false);
        });
    };
    const unsubscribe = disposable
      ? onEvent('settings:changed', load)
      : undefined;
    load();
    return () => {
      revision++;
      unsubscribe?.();
    };
  }, [disposable, initialProjectId, scope]);

  useEffect(() => {
    if (scope !== 'repo' || selectedProjectId === null) {
      setRepoSettings(null);
      return;
    }
    const selection = ++repoSelection.current;
    setRepoSettings(null);
    const load = (): void => {
      const revision = ++repoRevision.current;
      const current = (): boolean =>
        selection === repoSelection.current &&
        revision === repoRevision.current;
      setRepoLoading(true);
      void invoke('settings:getProject', { projectId: selectedProjectId })
        .then((snapshot) => {
          if (current()) {
            setRepoSettings({ projectId: selectedProjectId, snapshot });
            publishProjectJiraSettings(
              selectedProjectId,
              snapshot.settings.jira,
            );
            setRepoError(null);
          }
        })
        .catch((err: unknown) => {
          if (current())
            setRepoError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (current()) setRepoLoading(false);
        });
    };
    const unsubscribe = disposable
      ? onEvent('settings:changed', load)
      : undefined;
    load();
    return () => {
      repoSelection.current++;
      unsubscribe?.();
    };
  }, [disposable, scope, selectedProjectId]);

  const updateRepoSetting = (
    keyPath: string,
    value: unknown,
    layer?: ProjectWriteLayer,
  ): void => {
    if (scope !== 'repo' || selectedProjectId === null) return;
    const selection = repoSelection.current;
    const revision = ++repoRevision.current;
    const current = (): boolean =>
      selection === repoSelection.current && revision === repoRevision.current;
    setRepoError(null);
    const offlineKnowledge =
      disposable &&
      getRendererTransport().disposableFixtureKnowledge &&
      selectedProjectId === 'dev-project' &&
      keyPath.startsWith('knowledge.');
    const update =
      keyPath.startsWith('delegation.') ||
      (offlineKnowledge && layer === 'project-local')
        ? invoke('settings:setProjectLayer', {
            projectId: selectedProjectId,
            layer: layer ?? 'project-local',
            keyPath,
            value,
          })
        : invoke('settings:setProject', {
            projectId: selectedProjectId,
            keyPath,
            value,
          });
    void update
      .then((snapshot) => {
        if (!current()) return;
        setRepoSettings({ projectId: selectedProjectId, snapshot });
        publishProjectJiraSettings(selectedProjectId, snapshot.settings.jira);
        // Only Electron may offer terminal actions sourced from settings.
        if (!disposable && keyPath.startsWith('scripts.')) {
          publishProjectActionsChanged(selectedProjectId);
        }
      })
      .catch(async (err: unknown) => {
        if (offlineKnowledge) publishOfflineSettingsRecovery(selectedProjectId);
        if (!current()) return;
        if (disposable) {
          // A lost reply can follow a commit. Refresh the layer state without replaying it.
          try {
            const snapshot = await invoke('settings:getProject', {
              projectId: selectedProjectId,
            });
            if (!current()) return;
            setRepoSettings({ projectId: selectedProjectId, snapshot });
            publishProjectJiraSettings(
              selectedProjectId,
              snapshot.settings.jira,
            );
          } catch {
            // Keep the last committed snapshot and preserve the original write error.
          }
        }
        if (current())
          setRepoError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (current()) setRepoLoading(false);
      });
  };

  const refreshGithubAuth = async (): Promise<void> => {
    setGithubBusy(true);
    setGithubAuthError(null);
    try {
      const [accounts, cli] = await Promise.all([
        invoke('github:accounts', undefined),
        safeGithubCliStatus(),
      ]);
      setGithubAccounts(accounts);
      setGithubCli(cli);
    } catch (err) {
      setGithubAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setGithubBusy(false);
    }
  };

  const connectGithubFromCli = async (): Promise<void> => {
    setGithubBusy(true);
    setGithubAuthError(null);
    try {
      await invoke('github:connectGhCli', undefined);
      await refreshGithubAuth();
    } catch (err) {
      setGithubAuthError(
        isMissingIpcHandler(err)
          ? 'Restart the app to enable GitHub CLI auth in this dev session.'
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      setGithubBusy(false);
    }
  };

  const logoutGithub = async (): Promise<void> => {
    setGithubBusy(true);
    setGithubAuthError(null);
    try {
      await invoke('github:logoutGhCli', undefined);
      setGithubAccounts([]);
      setGithubCli(await safeGithubCliStatus());
    } catch (err) {
      setGithubAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setGithubBusy(false);
    }
  };

  const connectGithubPat = async (): Promise<void> => {
    const token = githubPat.trim();
    if (token === '') return;
    setGithubBusy(true);
    setGithubAuthError(null);
    try {
      await subscribeStream(
        'github:connect',
        { mode: 'pat', token },
        (chunk) => {
          if (chunk.kind === 'connected') {
            setGithubPat('');
            setGithubAccounts((prev) => [chunk.account, ...prev]);
          } else if (chunk.kind === 'error') {
            setGithubAuthError(chunk.message);
          }
        },
      );
      await refreshGithubAuth();
    } catch (err) {
      setGithubAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setGithubBusy(false);
    }
  };

  const rowsBySection = useMemo(() => {
    const all = SETTINGS_SECTIONS.flatMap((section) => section.fields);
    const general = all.filter((field) =>
      field.keyPath.startsWith('notifications.'),
    );
    const agents = all.filter((field) => field.keyPath.startsWith('agent.'));
    const git = all.filter((field) => field.keyPath.startsWith('git.'));
    return {
      general: disposable
        ? general
            .filter((field) =>
              DISPOSABLE_NOTIFICATION_FIELDS.has(field.keyPath),
            )
            .map((field) => ({ ...field, hint: undefined }))
        : general,
      agents: disposable
        ? agents
            .filter((field) => DISPOSABLE_AGENT_FIELDS.has(field.keyPath))
            .map((field) => ({
              ...field,
              ...(field.keyPath === 'agent.mode'
                ? { options: ['plan', 'default'] }
                : {}),
              hint:
                field.keyPath === 'agent.defaultHarness'
                  ? 'Used for new synthetic workspaces.'
                  : field.fallbackKeyPath === undefined
                    ? undefined
                    : 'Clear the value to use the shared idle watchdog limit.',
              commitNumberOnBlur: true,
            }))
        : agents,
      git: disposable
        ? git.map((field) => ({
            ...field,
            hint:
              field.keyPath === 'git.branchPrefix'
                ? 'Used in suggested names for new branches. Enter 1–32 letters, digits, underscores, or hyphens, starting with a letter or digit.'
                : field.keyPath === 'git.mergeStrategy'
                  ? 'Saved for this test session. Merging is unavailable.'
                  : 'Turn this off to keep the synthetic checkout and its uncommitted files when archiving.',
          }))
        : git,
      appearance: all.filter((field) =>
        field.keyPath.startsWith('appearance.'),
      ),
    };
  }, [disposable]);

  const renderAgentSettings = (
    selected: HarnessId,
    effective: EffectiveSettings,
  ) => (
    <SettingRows
      fields={rowsBySection.agents.filter(
        (field) =>
          field.harnesses === undefined || field.harnesses.includes(selected),
      )}
      effective={effective}
      provenance={provenance}
      onSet={updateSetting}
    />
  );

  return (
    <>
      {error ? (
        <div
          className="border-b border-danger bg-danger-muted px-4 py-2 text-xs text-danger"
          data-testid="settings-error"
        >
          {error.message}
        </div>
      ) : null}

      <SettingsIssuesBanner issues={issues} />

      {disposable ? (
        <p
          className="border-b border-border-1 px-6 py-2 text-sm text-fg-2"
          data-testid="settings-disposable-notice"
        >
          Disposable profile. Preferences reset when the development session
          ends.
        </p>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-[300px_minmax(0,1fr)]">
        <aside
          className="min-h-0 overflow-y-auto border-r border-border-1 bg-surface-panel px-5 py-5"
          data-testid="settings-nav-scroll"
        >
          <label className="relative mb-4 block">
            <span className="sr-only">Search settings</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-3"
              aria-hidden
            />
            <input
              type="search"
              value={settingsQuery}
              onChange={(event) => setSettingsQuery(event.target.value)}
              placeholder="Search"
              className="h-11 w-full rounded-3 border border-transparent bg-bg-3 pl-10 pr-3 text-sm text-fg-1 outline-none placeholder:text-fg-3 focus:border-accent focus:ring-2 focus:ring-accent/20"
              data-testid="settings-search"
            />
          </label>

          <div
            className="mb-5 grid grid-cols-2 rounded-3 bg-bg-3 p-1"
            aria-label="Settings scope"
          >
            <ScopeTab
              active={scope === 'user'}
              onClick={() => setScope('user')}
            >
              User
            </ScopeTab>
            <ScopeTab
              active={scope === 'repo'}
              onClick={() => setScope('repo')}
            >
              Projects
            </ScopeTab>
          </div>

          {scope === 'user' ? (
            <SettingsNav
              active={activeSection}
              onSelect={setActiveSection}
              query={settingsQuery}
            />
          ) : (
            <ProjectSettingsNav
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelect={setSelectedProjectId}
              query={settingsQuery}
            />
          )}
        </aside>

        <main
          className="min-h-0 overflow-y-auto"
          data-testid="settings-content-scroll"
        >
          {scope === 'repo' ? (
            <RepoSettingsContent
              projects={projects}
              selectedProjectId={selectedProjectId}
              snapshot={
                repoSettings?.projectId === selectedProjectId
                  ? repoSettings.snapshot
                  : null
              }
              loading={repoLoading}
              error={repoError}
              onSet={updateRepoSetting}
              qmdStatus={qmdStatus}
              workerProviders={workerProviders}
              workerProvidersChecking={workerProvidersChecking}
              workerProviderError={workerProviderError}
              onRefreshWorkerProviders={() => void refreshWorkerProviders()}
              disposable={disposable}
            />
          ) : loading && effective === null ? (
            <div
              className="flex h-full items-center justify-center p-6 text-sm text-fg-3"
              data-testid="settings-loading"
            >
              Loading settings…
            </div>
          ) : effective === null ? (
            <div
              className="flex h-full items-center justify-center p-6 text-sm text-fg-3"
              data-testid="settings-empty"
            >
              No settings available.
            </div>
          ) : (
            <div className="mx-auto w-full max-w-[1080px] px-10 py-9">
              {activeSection === 'general' ? (
                <SettingsSection
                  title="General"
                  testId="settings-section-general"
                >
                  {disposable ? (
                    <SettingsNote>
                      Changing the completion sound previews it. Desktop
                      notifications are unavailable in this test session.
                    </SettingsNote>
                  ) : null}
                  {soundPreviewError ? (
                    <p
                      role="status"
                      data-testid="settings-sound-preview-error"
                      className="text-sm text-danger"
                    >
                      The sound was saved, but its preview was unavailable.
                    </p>
                  ) : null}
                  <SettingRows
                    fields={rowsBySection.general}
                    effective={effective}
                    provenance={provenance}
                    onSet={updateSetting}
                  />
                </SettingsSection>
              ) : null}

              {activeSection === 'models' ? (
                <ModelsSettings disposable={disposable} />
              ) : null}

              {activeSection === 'agents' ? (
                disposable ? (
                  <DisposableAgentsSettings>
                    {(selected) => renderAgentSettings(selected, effective)}
                  </DisposableAgentsSettings>
                ) : (
                  <AgentsSettings
                    agents={agents}
                    authenticationTerminal={
                      agentLogin ? (
                        <OnboardingLoginTerminal
                          provider={agentLogin.provider}
                          method={agentLogin.method}
                          force={agentLogin.force}
                          onFinished={() => void refreshAgents()}
                          onClose={() => setAgentLogin(null)}
                          onError={() => undefined}
                        />
                      ) : null
                    }
                    onRefresh={refreshAgents}
                    onSelectionChange={() => setAgentLogin(null)}
                    onRevealApiKey={async (provider) =>
                      provider === 'claude_code'
                        ? (await invoke('agent:revealClaudeApiKey', undefined))
                            .apiKey
                        : (await invoke('agent:revealCodexApiKey', undefined))
                            .apiKey
                    }
                    onSetApiKey={async (provider, apiKey) => {
                      if (provider === 'claude_code') {
                        await invoke('agent:setClaudeApiKey', { apiKey });
                      } else {
                        await invoke('agent:setCodexApiKey', { apiKey });
                      }
                      await refreshAgents();
                    }}
                    onDeleteApiKey={async (provider) => {
                      if (provider === 'claude_code') {
                        await invoke('agent:deleteClaudeApiKey', undefined);
                      } else {
                        await invoke('agent:deleteCodexApiKey', undefined);
                      }
                      await refreshAgents();
                    }}
                    onAuthenticate={(id, method) => {
                      if (id === 'claude_code' || id === 'codex') {
                        setAgentLogin({
                          provider: id === 'claude_code' ? 'claude' : 'codex',
                          method,
                          force: true,
                        });
                      }
                    }}
                  >
                    {(selected) => renderAgentSettings(selected, effective)}
                  </AgentsSettings>
                )
              ) : null}

              {activeSection === 'git' ? (
                <SettingsSection title="Git" testId="settings-section-git">
                  {!disposable ? (
                    <GithubAuthPanel
                      accounts={githubAccounts}
                      cli={githubCli}
                      mode={githubAuthMode}
                      busy={githubBusy}
                      error={githubAuthError}
                      pat={githubPat}
                      onPatChange={setGithubPat}
                      onModeChange={setGithubAuthMode}
                      onRefresh={() => void refreshGithubAuth()}
                      onConnectCli={() => {
                        if (githubCli?.authenticated) {
                          void connectGithubFromCli();
                        } else {
                          setGithubLoginOpen(true);
                        }
                      }}
                      onLogout={() => void logoutGithub()}
                      onConnectPat={() => void connectGithubPat()}
                    />
                  ) : null}
                  {!disposable && githubLoginOpen ? (
                    <OnboardingLoginTerminal
                      provider="github"
                      onFinished={(authenticated) => {
                        if (authenticated) void refreshGithubAuth();
                      }}
                      onClose={() => setGithubLoginOpen(false)}
                      onError={setGithubAuthError}
                    />
                  ) : null}
                  <SettingRows
                    fields={rowsBySection.git}
                    effective={effective}
                    provenance={provenance}
                    onSet={updateSetting}
                  />
                  {disposable ? (
                    <SettingsNote>
                      Archive confirmation shows whether the synthetic worktree
                      and any uncommitted files will be kept. SSH configuration
                      and GitHub sign-in are unavailable.
                    </SettingsNote>
                  ) : (
                    <SshKeysPanel keys={sshKeys} error={sshError} />
                  )}
                </SettingsSection>
              ) : null}

              {activeSection === 'integrations' ? (
                <SettingsSection
                  title="Integrations"
                  testId="settings-section-integrations"
                >
                  {disposable && canSimulateIntegrations(settingsTransport) ? (
                    <OfflineIntegrationsPanel transport={settingsTransport} />
                  ) : disposable ? (
                    <SettingsNote>
                      GitHub and Jira account management is unavailable in this
                      test session.
                    </SettingsNote>
                  ) : (
                    <JiraSettingsPanel />
                  )}
                </SettingsSection>
              ) : null}

              {activeSection === 'environment' ? (
                <SettingsSection
                  title="Environment"
                  testId="settings-section-environment"
                >
                  {disposable && canSimulateEnvironment(settingsTransport) ? (
                    <RunScriptEditor
                      simulation={{ transport: settingsTransport }}
                    />
                  ) : disposable ? (
                    <SettingsNote>
                      Environment variables, scripts, and MCP configuration are
                      unavailable in this test session.
                    </SettingsNote>
                  ) : effective ? (
                    <RunScriptEditor
                      effective={effective}
                      provenance={provenance}
                      onSet={updateSetting}
                    />
                  ) : null}
                </SettingsSection>
              ) : null}

              {activeSection === 'appearance' ? (
                <SettingsSection
                  title="Appearance"
                  testId="settings-section-appearance"
                >
                  <SettingRows
                    fields={rowsBySection.appearance}
                    effective={effective}
                    provenance={provenance}
                    onSet={updateSetting}
                  />
                </SettingsSection>
              ) : null}

              {activeSection === 'privacy' ? (
                <SettingsSection
                  title="Privacy"
                  testId="settings-section-privacy"
                >
                  {disposable ? (
                    <SettingsNote>
                      Telemetry is off for this test session.
                    </SettingsNote>
                  ) : (
                    <TelemetryConsentControls />
                  )}
                </SettingsSection>
              ) : null}

              {activeSection === 'advanced' ? (
                disposable ? (
                  <SettingsSection
                    title="Advanced"
                    testId="settings-section-advanced"
                  >
                    <SettingsNote>
                      The test profile is temporary and is removed when the
                      session ends. Moving or resetting the profile is
                      unavailable.
                    </SettingsNote>
                  </SettingsSection>
                ) : (
                  <AdvancedSettings />
                )
              ) : null}

              {activeSection !== 'general' &&
              activeSection !== 'models' &&
              activeSection !== 'agents' &&
              activeSection !== 'git' &&
              activeSection !== 'integrations' &&
              activeSection !== 'environment' &&
              activeSection !== 'appearance' &&
              activeSection !== 'privacy' &&
              activeSection !== 'advanced' ? (
                <SettingsSection
                  title={SECTION_LABELS[activeSection]}
                  testId={`settings-section-${activeSection}`}
                >
                  <EmptySection section={activeSection} />
                </SettingsSection>
              ) : null}
            </div>
          )}
        </main>
      </div>
    </>
  );
}

function SettingsNote({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  return <p className="my-4 text-sm text-fg-2">{children}</p>;
}

async function safeGithubCliStatus(): Promise<GithubCliAuthStatus> {
  try {
    return await invoke('github:cliStatus', undefined);
  } catch (err) {
    if (isMissingIpcHandler(err)) {
      return {
        available: false,
        authenticated: false,
        message:
          'Restart the app to enable GitHub CLI auth in this dev session.',
      };
    }
    throw err;
  }
}

async function safeSshKeys(): Promise<GitSshKey[]> {
  try {
    return await invoke('git:sshKeys', undefined);
  } catch (err) {
    if (isMissingIpcHandler(err)) return [];
    throw err;
  }
}

function isMissingIpcHandler(err: unknown): boolean {
  return err instanceof Error && /No handler registered/i.test(err.message);
}

type SettingsSectionId =
  | 'general'
  | 'models'
  | 'agents'
  | 'environment'
  | 'integrations'
  | 'git'
  | 'appearance'
  | 'privacy'
  | 'advanced';

const SECTION_LABELS: Record<SettingsSectionId, string> = {
  general: 'General',
  models: 'Models',
  agents: 'Agents',
  environment: 'Environment',
  integrations: 'Integrations',
  git: 'Git',
  appearance: 'Appearance',
  privacy: 'Privacy',
  advanced: 'Advanced',
};

const PRIMARY_NAV: Array<{
  id: SettingsSectionId;
  icon: LucideIcon;
  keywords?: readonly string[];
}> = [
  { id: 'general', icon: Settings2 },
  { id: 'models', icon: Bot },
  {
    id: 'agents',
    icon: TerminalSquare,
    keywords: ['Disable built-in browser', 'web browser', 'Claude in Chrome'],
  },
  { id: 'environment', icon: Laptop },
  { id: 'integrations', icon: Plug },
  { id: 'git', icon: GitBranch },
  { id: 'appearance', icon: Palette },
  { id: 'privacy', icon: ShieldCheck },
  { id: 'advanced', icon: SlidersHorizontal },
];

function ScopeTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-9 rounded-2 border px-3 text-sm font-semibold transition-colors ${
        active
          ? 'border-fg-1 bg-surface-overlay text-fg-1 shadow-1'
          : 'border-transparent text-fg-2 hover:text-fg-1'
      }`}
    >
      {children}
    </button>
  );
}

function SettingsNav({
  active,
  onSelect,
  query,
}: {
  active: SettingsSectionId;
  onSelect: (id: SettingsSectionId) => void;
  query: string;
}): React.JSX.Element {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleItems = PRIMARY_NAV.filter(({ id, keywords = [] }) =>
    [SECTION_LABELS[id], ...keywords].some((term) =>
      term.toLocaleLowerCase().includes(normalizedQuery),
    ),
  );
  const firstGroup = visibleItems.filter((item) =>
    [
      'general',
      'models',
      'agents',
      'environment',
      'integrations',
      'git',
    ].includes(item.id),
  );
  const secondGroup = visibleItems.filter((item) =>
    ['appearance', 'privacy', 'advanced'].includes(item.id),
  );

  return (
    <nav aria-label="Settings sections">
      <div className="space-y-1">
        {firstGroup.map((item) => (
          <NavButton
            key={item.id}
            item={item}
            active={active === item.id}
            onClick={() => onSelect(item.id)}
          />
        ))}
      </div>
      {firstGroup.length > 0 && secondGroup.length > 0 ? (
        <div className="my-4 border-t border-border-1" />
      ) : null}
      <div className="space-y-1">
        {secondGroup.map((item) => (
          <NavButton
            key={item.id}
            item={item}
            active={active === item.id}
            onClick={() => onSelect(item.id)}
          />
        ))}
      </div>
      {visibleItems.length === 0 ? (
        <p className="px-3 py-5 text-center text-xs text-fg-3">
          No settings match “{query.trim()}”.
        </p>
      ) : null}
    </nav>
  );
}

function ProjectSettingsNav({
  projects,
  selectedProjectId,
  onSelect,
  query,
}: {
  projects: Project[];
  selectedProjectId: string | null;
  onSelect: (projectId: string) => void;
  query: string;
}): React.JSX.Element {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleProjects = projects.filter(
    (project) =>
      project.name.toLocaleLowerCase().includes(normalizedQuery) ||
      project.repoPath.toLocaleLowerCase().includes(normalizedQuery),
  );
  return (
    <nav data-testid="repo-project-list">
      <div className="space-y-1">
        {visibleProjects.map((project) => (
          <button
            key={project.id}
            type="button"
            data-testid={`repo-project-${project.id}`}
            onClick={() => onSelect(project.id)}
            className={`flex w-full items-center gap-3 rounded-2 px-3 py-2.5 text-left ${
              selectedProjectId === project.id
                ? 'bg-bg-4 text-fg-1'
                : 'text-fg-2 hover:bg-bg-3 hover:text-fg-1'
            }`}
          >
            <FolderGit2 className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">
                {project.name}
              </span>
              <span className="block truncate text-2xs text-fg-3">
                {project.repoPath}
              </span>
            </span>
          </button>
        ))}
        {visibleProjects.length === 0 ? (
          <p className="px-3 py-5 text-center text-xs text-fg-3">
            {projects.length === 0
              ? 'No projects added yet.'
              : `No projects match “${query.trim()}”.`}
          </p>
        ) : null}
      </div>
    </nav>
  );
}

function RepoSettingsContent({
  projects,
  selectedProjectId,
  snapshot,
  loading,
  error,
  onSet,
  qmdStatus,
  workerProviders,
  workerProvidersChecking,
  workerProviderError,
  onRefreshWorkerProviders,
  disposable,
}: {
  projects: Project[];
  selectedProjectId: string | null;
  snapshot: ProjectSettingsSnapshot | null;
  loading: boolean;
  error: string | null;
  onSet: (keyPath: string, value: unknown, layer?: ProjectWriteLayer) => void;
  qmdStatus: QmdStatus | null;
  workerProviders: WorkerProviderStatus[] | null;
  workerProvidersChecking: boolean;
  workerProviderError: string | null;
  onRefreshWorkerProviders: () => void;
  disposable: boolean;
}): React.JSX.Element {
  const [activeProjectSection, setActiveProjectSection] = useState<
    'scripts' | 'delegation' | 'knowledge' | 'jira'
  >('scripts');
  const [knowledgeImporting, setKnowledgeImporting] = useState(false);
  const [knowledgeImportMessage, setKnowledgeImportMessage] = useState<
    string | null
  >(null);
  const [knowledgeCatalogUpdating, setKnowledgeCatalogUpdating] =
    useState(false);
  const [knowledgeCatalogMessage, setKnowledgeCatalogMessage] = useState<
    string | null
  >(null);
  const project = projects.find((item) => item.id === selectedProjectId);

  const importKnowledgeZip = (): void => {
    if (selectedProjectId === null) return;
    setKnowledgeImporting(true);
    setKnowledgeImportMessage(null);
    void invoke('knowledge:importZip', { projectId: selectedProjectId })
      .then((result) => {
        if (result.proposalId) {
          setKnowledgeImportMessage(
            `Created a review proposal for ${result.fileCount} files: ${result.createdCount} new, ${result.updatedCount} updated.`,
          );
          return;
        }
        if (!result.imported) {
          setKnowledgeImportMessage('Import canceled.');
          return;
        }
        setKnowledgeImportMessage(
          `Imported ${result.fileCount} files: ${result.createdCount} new, ${result.updatedCount} updated.`,
        );
      })
      .catch((reason: unknown) =>
        setKnowledgeImportMessage(
          reason instanceof Error ? reason.message : String(reason),
        ),
      )
      .finally(() => setKnowledgeImporting(false));
  };

  const updateKnowledgeCatalog = (): void => {
    if (selectedProjectId === null) return;
    setKnowledgeCatalogUpdating(true);
    setKnowledgeCatalogMessage(null);
    void invoke('knowledge:updateCatalog', { projectId: selectedProjectId })
      .then((result) =>
        setKnowledgeCatalogMessage(
          result.updated
            ? `Catalog updated with ${result.pageCount} pages.${
                result.repairedCount > 0
                  ? ` Repaired ${result.repairedCount} statusless ${result.repairedCount === 1 ? 'page' : 'pages'}.`
                  : ''
              }`
            : `Catalog is already current with ${result.pageCount} pages.`,
        ),
      )
      .catch((reason: unknown) =>
        setKnowledgeCatalogMessage(
          reason instanceof Error ? reason.message : String(reason),
        ),
      )
      .finally(() => setKnowledgeCatalogUpdating(false));
  };

  if (loading && snapshot === null) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-fg-3">
        Loading repository settings…
      </div>
    );
  }
  if (project === undefined) {
    return (
      <div className="flex h-full items-center justify-center px-8 text-center text-sm text-fg-3">
        {disposable
          ? 'The disposable project is unavailable.'
          : 'Add a project to configure its workspace scripts.'}
      </div>
    );
  }
  if (snapshot === null) {
    return (
      <div className="flex h-full items-center justify-center px-8 text-center text-sm text-danger">
        {error ?? 'Repository settings could not be loaded.'}
      </div>
    );
  }

  return (
    <div
      className="mx-auto w-full max-w-[1080px] px-10 py-9"
      data-testid="repo-settings-content"
    >
      <div className="mb-9">
        <h1 className="font-display text-xl font-semibold text-fg-1">
          {project.name}
        </h1>
        <p className="mt-1 truncate text-xs text-fg-3">
          {disposable
            ? 'Preferences for this disposable project'
            : 'Project settings; delegation overrides stay local to this checkout'}
        </p>
      </div>
      <div
        className="mb-8 flex border-b border-border-1"
        role="tablist"
        aria-label="Project settings sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeProjectSection === 'scripts'}
          data-testid="repo-settings-tab-scripts"
          onClick={() => setActiveProjectSection('scripts')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${
            activeProjectSection === 'scripts'
              ? 'border-accent text-fg-1'
              : 'border-transparent text-fg-3 hover:text-fg-1'
          }`}
        >
          Actions
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeProjectSection === 'delegation'}
          data-testid="repo-settings-tab-delegation"
          onClick={() => setActiveProjectSection('delegation')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${
            activeProjectSection === 'delegation'
              ? 'border-accent text-fg-1'
              : 'border-transparent text-fg-3 hover:text-fg-1'
          }`}
        >
          Delegation
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeProjectSection === 'knowledge'}
          data-testid="repo-settings-tab-knowledge"
          onClick={() => setActiveProjectSection('knowledge')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${
            activeProjectSection === 'knowledge'
              ? 'border-accent text-fg-1'
              : 'border-transparent text-fg-3 hover:text-fg-1'
          }`}
        >
          Project knowledge
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeProjectSection === 'jira'}
          data-testid="repo-settings-tab-jira"
          onClick={() => setActiveProjectSection('jira')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${
            activeProjectSection === 'jira'
              ? 'border-accent text-fg-1'
              : 'border-transparent text-fg-3 hover:text-fg-1'
          }`}
        >
          Jira
        </button>
      </div>
      {error ? (
        <div className="mb-5 rounded-2 border border-danger bg-danger-muted px-3 py-2 text-xs text-danger">
          {error}
        </div>
      ) : null}
      <SettingsIssuesBanner issues={snapshot.issues} />
      {activeProjectSection === 'scripts' ? (
        <div role="tabpanel" aria-label="Actions">
          {disposable ? (
            <>
              <SettingsNote>
                {getRendererTransport().disposableFixtureRuns
                  ? 'This mode controls the two built-in actions in the workspace Run panel.'
                  : 'The run mode is saved for this test session. Editing or executing commands and scripts is unavailable.'}
              </SettingsNote>
              <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border-1 py-4">
                <div className="flex items-center gap-2 text-sm font-medium text-fg-1">
                  Run script mode
                  <span
                    data-testid="repo-actions-run-mode-source"
                    data-layer={
                      snapshot.provenance['scripts.run_mode'] ?? 'default'
                    }
                    className="rounded-2 bg-bg-3 px-2 py-1 text-xs font-normal text-fg-2"
                  >
                    {snapshot.provenance['scripts.run_mode'] ===
                    'project-shared'
                      ? 'shared'
                      : 'default'}
                  </span>
                </div>
                <RepoRunModeSelect
                  mode={snapshot.settings.scripts.run_mode}
                  onModeChange={(mode) => onSet('scripts.run_mode', mode)}
                />
              </div>
            </>
          ) : (
            <>
              <RepoScriptsEditor
                scripts={snapshot.settings.scripts}
                onSet={onSet}
              />
              <FolderReuseEditor
                key={project.id}
                folders={
                  snapshot.settings.workspace?.reuseFolders ??
                  EMPTY_REUSE_FOLDERS
                }
                onSet={onSet}
              />
            </>
          )}
        </div>
      ) : activeProjectSection === 'delegation' ? (
        disposable ? (
          <DisposableProjectFields
            key="delegation"
            section="delegation"
            snapshot={snapshot}
            onSet={onSet}
          />
        ) : (
          <DelegationProjectSettings
            settings={snapshot.settings.delegation}
            providers={workerProviders}
            providersChecking={workerProvidersChecking}
            providerError={workerProviderError}
            onRefreshProviders={onRefreshWorkerProviders}
            onSet={onSet}
          />
        )
      ) : activeProjectSection === 'jira' ? (
        <>
          {disposable ? (
            <SettingsNote>
              These preferences apply to the test project. Connecting to Jira is
              unavailable.
            </SettingsNote>
          ) : null}
          <JiraProjectKeysEditor
            projectKeys={snapshot.settings.jira.projectKeys}
            statusColors={snapshot.settings.jira.statusColors}
            customFields={snapshot.settings.jira.customFields}
            onSetProjectKeys={(keys) => onSet('jira.projectKeys', keys)}
            onSetStatusColors={(rules) => onSet('jira.statusColors', rules)}
            onSetCustomFields={(rules) => onSet('jira.customFields', rules)}
          />
        </>
      ) : disposable &&
        getRendererTransport().disposableFixtureKnowledge &&
        selectedProjectId === 'dev-project' ? (
        <DisposableProjectFields
          key="knowledge"
          section="knowledge"
          snapshot={snapshot}
          onSet={onSet}
        />
      ) : disposable ? (
        <div role="tabpanel" aria-label="Project knowledge">
          <h2 className="font-display text-lg font-semibold text-fg-1">
            Project knowledge
          </h2>
          <SettingsNote>
            Knowledge is off. The preferences below are saved for this test
            session.
          </SettingsNote>
          <SettingRows
            fields={DISPOSABLE_KNOWLEDGE_FIELDS}
            effective={snapshot.settings}
            provenance={snapshot.provenance}
            onSet={onSet}
          />
        </div>
      ) : (
        <div role="tabpanel" aria-label="Project knowledge">
          <h2 className="font-display text-lg font-semibold text-fg-1">
            Project knowledge
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-fg-3">
            Maintain a local, Git-backed wiki as an Open Knowledge Format v0.1
            bundle. Agent changes require human review before becoming
            canonical.
          </p>
          <div className="mt-5 flex items-center justify-between rounded-2 border border-border-1 bg-surface-panel px-4 py-3">
            <div>
              <div className="text-sm font-medium text-fg-1">
                Enable knowledge wiki
              </div>
              <div className="mt-0.5 text-xs text-fg-3">
                Disabled projects perform no initialization, indexing, or
                extraction.
              </div>
            </div>
            <Switch
              checked={snapshot.settings.knowledge.enabled}
              onChange={(checked) => onSet('knowledge.enabled', checked)}
              aria-label="Enable project knowledge wiki"
            />
          </div>
          {snapshot.settings.knowledge.enabled ? (
            <>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <KnowledgeToggle
                  label="Allow project knowledge retrieval"
                  description="Let agents search and read bounded canonical knowledge on demand."
                  checked={snapshot.settings.knowledge.inject_context}
                  onChange={(checked) =>
                    onSet('knowledge.inject_context', checked)
                  }
                />
                <KnowledgeToggle
                  label="Extract after each turn"
                  description="Capture review proposals from durable turn outcomes."
                  checked={snapshot.settings.knowledge.extract_after_turn}
                  onChange={(checked) =>
                    onSet('knowledge.extract_after_turn', checked)
                  }
                />
                <KnowledgeToggle
                  label="Enable local search"
                  description="Search canonical pages locally before any page can be read."
                  checked={snapshot.settings.knowledge.search.enabled}
                  onChange={(checked) =>
                    onSet('knowledge.search.enabled', checked)
                  }
                />
                <KnowledgeToggle
                  label="Rerank QMD results"
                  description="Use QMD reranking when that provider is selected."
                  checked={snapshot.settings.knowledge.search.rerank}
                  onChange={(checked) =>
                    onSet('knowledge.search.rerank', checked)
                  }
                />
              </div>
              <div className="mt-3 flex items-center justify-between rounded-2 border border-border-1 bg-surface-panel px-4 py-3">
                <div>
                  <label
                    htmlFor="knowledge-search-provider"
                    className="text-sm font-medium text-fg-1"
                  >
                    Search provider
                  </label>
                  {snapshot.settings.knowledge.search.provider === 'qmd' ? (
                    <div className="mt-0.5 text-xs text-fg-3">
                      Requires the qmd CLI. The first query may download local
                      embedding and reranking models.
                    </div>
                  ) : null}
                </div>
                <select
                  id="knowledge-search-provider"
                  value={snapshot.settings.knowledge.search.provider}
                  onChange={(event) =>
                    onSet('knowledge.search.provider', event.target.value)
                  }
                  className="rounded-2 border border-border-1 bg-bg-3 px-3 py-2 text-sm text-fg-1"
                >
                  <option value="basic">Basic local search</option>
                  <option value="qmd" disabled={!qmdStatus?.installed}>
                    QMD{qmdStatus?.installed ? '' : ' (not installed)'}
                  </option>
                  <option value="none">None</option>
                </select>
              </div>
              <div className="mt-3 grid gap-3 rounded-2 border border-border-1 bg-surface-panel p-4 md:grid-cols-2">
                <label className="text-sm text-fg-1">
                  Maximum search results
                  <input
                    aria-label="Maximum knowledge search results"
                    className="mt-2 w-full rounded-2 border border-border-1 bg-bg-3 px-3 py-2 text-sm"
                    type="number"
                    min={1}
                    max={100}
                    value={snapshot.settings.knowledge.search.max_results}
                    onChange={(event) =>
                      onSet(
                        'knowledge.search.max_results',
                        Number(event.target.value),
                      )
                    }
                  />
                </label>
                <label className="text-sm text-fg-1">
                  Maximum context tokens
                  <input
                    aria-label="Maximum knowledge context tokens"
                    className="mt-2 w-full rounded-2 border border-border-1 bg-bg-3 px-3 py-2 text-sm"
                    type="number"
                    min={256}
                    value={
                      snapshot.settings.knowledge.search.max_context_tokens
                    }
                    onChange={(event) =>
                      onSet(
                        'knowledge.search.max_context_tokens',
                        Number(event.target.value),
                      )
                    }
                  />
                </label>
              </div>
              <div className="mt-3 flex items-center justify-between gap-4 rounded-2 border border-border-1 bg-surface-panel px-4 py-3">
                <div>
                  <div className="text-sm font-medium text-fg-1">
                    Import existing knowledge
                  </div>
                  <div className="mt-0.5 text-xs text-fg-3">
                    Scan a preexisting OKF ZIP bundle and create a review
                    proposal. Accepted changes are preserved in Git history.
                  </div>
                  {knowledgeImportMessage ? (
                    <div
                      className="mt-2 text-xs text-fg-2"
                      data-testid="knowledge-import-message"
                    >
                      {knowledgeImportMessage}
                    </div>
                  ) : null}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={knowledgeImporting}
                  data-testid="knowledge-import-zip"
                  onClick={importKnowledgeZip}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden />
                  {knowledgeImporting ? 'Importing…' : 'Import ZIP'}
                </Button>
              </div>
              <AgentMemoryImport projectId={project.id} />
              <div className="mt-3 flex items-center justify-between gap-4 rounded-2 border border-border-1 bg-surface-panel px-4 py-3">
                <div>
                  <div className="text-sm font-medium text-fg-1">
                    Knowledge catalog
                  </div>
                  <div className="mt-0.5 text-xs text-fg-3">
                    Rebuild index.md from every canonical knowledge document.
                  </div>
                  {knowledgeCatalogMessage ? (
                    <div
                      className="mt-2 text-xs text-fg-2"
                      data-testid="knowledge-catalog-message"
                    >
                      {knowledgeCatalogMessage}
                    </div>
                  ) : null}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={knowledgeCatalogUpdating}
                  data-testid="knowledge-update-catalog"
                  onClick={updateKnowledgeCatalog}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  {knowledgeCatalogUpdating ? 'Updating…' : 'Update catalog'}
                </Button>
              </div>
            </>
          ) : null}
        </div>
      )}
      {!disposable ? (
        <p className="mt-8 text-xs text-fg-3">
          These settings are stored locally in the Harness database.
        </p>
      ) : null}
    </div>
  );
}

const WORKER_PROVIDER_OPTIONS = [
  { value: 'gemini', label: 'Gemini CLI' },
  { value: 'kimi', label: 'Kimi Code CLI' },
];

const DISPOSABLE_DELEGATION_FIELDS: readonly FieldDef[] = [
  ...['bulkReader', 'codeWriter'].map((role): FieldDef => ({
    keyPath: `delegation.${role}.provider`,
    label:
      role === 'bulkReader' ? 'Bulk reader provider' : 'Code writer provider',
    kind: 'select',
    options: WORKER_PROVIDER_OPTIONS.map(({ value }) => value),
    optionLabels: Object.fromEntries(
      WORKER_PROVIDER_OPTIONS.map(({ value, label }) => [value, label]),
    ),
  })),
  {
    keyPath: 'delegation.bulkReader.minLines',
    label: 'Bulk reader minimum lines',
    kind: 'number',
    min: 201,
    max: 100_000,
    commitNumberOnBlur: true,
  },
];

const KNOWLEDGE_RESULT_LIMIT: FieldDef = {
  keyPath: 'knowledge.search.max_results',
  label: 'Maximum knowledge search results',
  kind: 'number',
  min: 1,
  max: 100,
  commitNumberOnBlur: true,
};

const DISPOSABLE_KNOWLEDGE_FIELDS: readonly FieldDef[] = [
  {
    keyPath: 'knowledge.inject_context',
    label: 'Allow project knowledge retrieval',
    kind: 'boolean',
  },
  {
    keyPath: 'knowledge.extract_after_turn',
    label: 'Extract after each turn',
    kind: 'boolean',
  },
  KNOWLEDGE_RESULT_LIMIT,
];

const OFFLINE_KNOWLEDGE_FIELDS: readonly FieldDef[] = [
  {
    keyPath: 'knowledge.enabled',
    label: 'Enable project knowledge wiki',
    kind: 'boolean',
    hint: 'Turn off the wiki to hide the sample pages and stop search.',
  },
  {
    keyPath: 'knowledge.search.enabled',
    label: 'Enable knowledge search',
    kind: 'boolean',
    hint: 'You can still browse the wiki with search turned off.',
  },
  {
    keyPath: 'knowledge.search.provider',
    label: 'Search provider',
    kind: 'select',
    options: ['basic', 'none'],
    optionLabels: { basic: 'Basic', none: 'None' },
    hint: 'Basic searches locally. Choose None to disable search.',
  },
  KNOWLEDGE_RESULT_LIMIT,
];

function DisposableProjectFields({
  section,
  snapshot,
  onSet,
}: {
  section: 'delegation' | 'knowledge';
  snapshot: ProjectSettingsSnapshot;
  onSet: (keyPath: string, value: unknown, layer: ProjectWriteLayer) => void;
}): React.JSX.Element {
  const [layer, setLayer] = useState<ProjectWriteLayer>('project-shared');
  const knowledge = section === 'knowledge';
  const fields = knowledge
    ? OFFLINE_KNOWLEDGE_FIELDS
    : DISPOSABLE_DELEGATION_FIELDS;
  return (
    <div
      role="tabpanel"
      aria-label={knowledge ? 'Project knowledge' : 'Delegation'}
      data-testid={`${section}-settings`}
    >
      <h2 className="font-display text-lg font-semibold text-fg-1">
        {knowledge ? 'Project knowledge' : 'Worker delegation'}
      </h2>
      <SettingsNote>
        {knowledge
          ? 'Browse read-only sample pages offline from More → Knowledge. Agent retrieval and extraction stay off.'
          : 'Workers are off.'}{' '}
        Local overrides take precedence over shared project preferences.
      </SettingsNote>
      <label className="flex items-center justify-between gap-3 border-y border-border-1 py-4 text-sm font-medium text-fg-1">
        Save to layer
        <Select
          className="min-w-44"
          data-testid={`repo-${section}-layer`}
          value={layer}
          options={[
            { value: 'project-shared', label: 'Project shared' },
            { value: 'project-local', label: 'Project local' },
          ]}
          onChange={({ currentTarget }) => {
            setLayer(
              currentTarget.value === 'project-local'
                ? 'project-local'
                : 'project-shared',
            );
          }}
        />
      </label>
      {fields.map((field) => {
        const { keyPath } = field;
        const value = getAtPath(snapshot.settings, keyPath);
        const source = snapshot.provenance[keyPath];
        return (
          <div key={keyPath}>
            <SettingRow
              field={field}
              value={value}
              layer={source}
              onSet={(key, next) => onSet(key, next, layer)}
            />
            {layer === 'project-shared' && source === 'project-local' ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 text-sm text-fg-2">
                <p>The local override is the effective value.</p>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`Use local value for ${field.label} in project shared`}
                  onClick={() => onSet(keyPath, value, 'project-shared')}
                >
                  Use local value for shared preference
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function DelegationProjectSettings({
  settings,
  providers,
  providersChecking,
  providerError,
  onRefreshProviders,
  onSet,
}: {
  settings: DelegationSettings;
  providers: WorkerProviderStatus[] | null;
  providersChecking: boolean;
  providerError: string | null;
  onRefreshProviders: () => void;
  onSet: (keyPath: string, value: unknown) => void;
}): React.JSX.Element {
  return (
    <div
      role="tabpanel"
      aria-label="Delegation"
      data-testid="delegation-settings"
    >
      <div className="flex items-start justify-between gap-6">
        <div>
          <h2 className="font-display text-lg font-semibold text-fg-1">
            Worker delegation
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-fg-3">
            Route bounded, I/O-heavy work to an authenticated local CLI. Claude
            enforces eligible large reads; Codex follows the same routing as
            advisory guidance.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={onRefreshProviders}
          disabled={providersChecking}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Recheck CLIs
        </Button>
      </div>

      <div className="mt-5 border-y border-warn/30 bg-warn-muted px-4 py-3 text-xs leading-relaxed text-fg-2">
        Project file content is sent to the vendor selected for each role.
        Harness uses local CLI authentication and stores no Gemini or Kimi
        credentials. Isolated Kimi workers require an environment API key plus a
        project model override or KIMI_MODEL_NAME; ambient profile plugins and
        hooks are never loaded.
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <DelegationRolePanel
          title="Bulk reader"
          description="Summarizes bounded large-file reads without placing source bodies in the coordinator context."
          enabled={settings.bulkReader.enabled}
          provider={settings.bulkReader.provider}
          model={settings.bulkReader.model}
          onEnabledChange={(enabled) =>
            onSet('delegation.bulkReader.enabled', enabled)
          }
          onProviderChange={(provider) =>
            onSet('delegation.bulkReader.provider', provider)
          }
          onModelCommit={(model) => onSet('delegation.bulkReader.model', model)}
        >
          <label className="block text-xs font-medium text-fg-2">
            Large-file threshold
            <Input
              key={settings.bulkReader.minLines}
              className="mt-1.5 w-full"
              type="number"
              min={201}
              max={100000}
              step={1}
              defaultValue={settings.bulkReader.minLines}
              aria-label="Bulk reader minimum lines"
              onBlur={(event) => {
                const value = Number(event.currentTarget.value);
                if (!Number.isInteger(value) || value < 201 || value > 100000) {
                  event.currentTarget.value = String(
                    settings.bulkReader.minLines,
                  );
                  return;
                }
                onSet('delegation.bulkReader.minLines', value);
              }}
            />
            <span className="mt-1 block font-normal text-fg-3">
              Unbounded reads above this line count are routed. Targeted reads
              of up to 200 lines remain direct.
            </span>
          </label>
        </DelegationRolePanel>

        <DelegationRolePanel
          title="Code writer"
          description="Creates one new predictable test, config, stub, or scaffold file from an explicit reference. Existing targets are rejected in v1."
          enabled={settings.codeWriter.enabled}
          provider={settings.codeWriter.provider}
          model={settings.codeWriter.model}
          onEnabledChange={(enabled) =>
            onSet('delegation.codeWriter.enabled', enabled)
          }
          onProviderChange={(provider) =>
            onSet('delegation.codeWriter.provider', provider)
          }
          onModelCommit={(model) => onSet('delegation.codeWriter.model', model)}
        >
          <p className="text-xs leading-relaxed text-fg-3">
            Instruction-driven for both coordinators. Planning turns never
            receive this tool; successful writes return metadata instead of
            generated code.
          </p>
        </DelegationRolePanel>
      </div>

      <div className="mt-5" data-testid="delegation-provider-status">
        <div className="mb-2 flex items-baseline justify-between gap-4">
          <h3 className="text-sm font-semibold text-fg-1">Local CLI status</h3>
          <span className="text-xs text-fg-3">Authentication stays local</span>
        </div>
        {providerError ? (
          <p className="mb-2 text-xs text-danger">{providerError}</p>
        ) : null}
        <div className="divide-y divide-border-1 border-y border-border-1">
          {(['gemini', 'kimi'] as const).map((provider) => (
            <WorkerProviderStatusRow
              key={provider}
              provider={provider}
              status={providers?.find((item) => item.provider === provider)}
              loading={providersChecking}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function DelegationRolePanel({
  title,
  description,
  enabled,
  provider,
  model,
  onEnabledChange,
  onProviderChange,
  onModelCommit,
  children,
}: {
  title: string;
  description: string;
  enabled: boolean;
  provider: WorkerProvider;
  model?: string;
  onEnabledChange: (enabled: boolean) => void;
  onProviderChange: (provider: WorkerProvider) => void;
  onModelCommit: (model: string | undefined) => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const slug = title.toLowerCase().replace(/\s+/g, '-');
  return (
    <section
      className="border-l-2 border-border-2 bg-surface-panel px-4 py-4"
      data-testid={`delegation-${slug}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-fg-1">{title}</h3>
          <p className="mt-1 text-xs leading-relaxed text-fg-3">
            {description}
          </p>
        </div>
        <Switch
          checked={enabled}
          onChange={onEnabledChange}
          aria-label={`Enable ${title.toLowerCase()}`}
        />
      </div>
      <div
        className={`mt-4 space-y-4 ${enabled ? '' : 'opacity-60'}`}
        aria-disabled={!enabled}
      >
        <label className="block text-xs font-medium text-fg-2">
          Provider
          <Select
            className="mt-1.5 w-full"
            options={WORKER_PROVIDER_OPTIONS}
            value={provider}
            disabled={!enabled}
            aria-label={`${title} provider`}
            onChange={(event) =>
              onProviderChange(event.currentTarget.value as WorkerProvider)
            }
          />
        </label>
        <label className="block text-xs font-medium text-fg-2">
          Model override
          <Input
            key={`${provider}:${model ?? ''}`}
            className="mt-1.5 w-full"
            mono
            disabled={!enabled}
            defaultValue={model ?? ''}
            placeholder="Use the CLI default"
            aria-label={`${title} model override`}
            maxLength={120}
            onBlur={(event) => {
              const value = event.currentTarget.value.trim();
              onModelCommit(value === '' ? undefined : value);
            }}
          />
        </label>
        {children}
      </div>
    </section>
  );
}

function WorkerProviderStatusRow({
  provider,
  status,
  loading,
}: {
  provider: WorkerProvider;
  status?: WorkerProviderStatus;
  loading: boolean;
}): React.JSX.Element {
  const available = status?.installed === true && status.compatible;
  const label = provider === 'gemini' ? 'Gemini CLI' : 'Kimi Code CLI';
  const setupUrl =
    provider === 'gemini'
      ? 'https://github.com/google-gemini/gemini-cli'
      : 'https://github.com/MoonshotAI/kimi-code';

  return (
    <div className="flex items-center gap-3 py-3 text-xs">
      {loading ? (
        <span className="h-2 w-2 rounded-full bg-fg-3" aria-hidden />
      ) : available ? (
        <CheckCircle2 className="h-4 w-4 text-ok" aria-hidden />
      ) : (
        <span className="h-2 w-2 rounded-full bg-warn" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="font-medium text-fg-1">{label}</span>
          {status?.version ? (
            <span className="font-mono text-2xs text-fg-3">
              {status.version}
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 truncate text-fg-3">
          {loading
            ? 'Checking local installation…'
            : available
              ? status.authenticated
                ? 'Installed, compatible, and authenticated'
                : provider === 'kimi'
                  ? 'CLI available; isolated calls require KIMI_MODEL_API_KEY (or KIMI_API_KEY) plus a model override or KIMI_MODEL_NAME.'
                  : 'CLI available; authentication is checked on the first worker call.'
              : (status?.message ??
                'Not checked. Recheck to inspect the local CLI installation.')}
        </p>
      </div>
      {status !== undefined && !available && !loading ? (
        <a
          className="inline-flex items-center gap-1 font-medium text-link hover:text-link-hover"
          href={setupUrl}
          target="_blank"
          rel="noreferrer"
        >
          Setup
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      ) : null}
    </div>
  );
}

function KnowledgeToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2 border border-border-1 bg-surface-panel px-4 py-3">
      <div>
        <div className="text-sm font-medium text-fg-1">{label}</div>
        <div className="mt-0.5 text-xs text-fg-3">{description}</div>
      </div>
      <Switch checked={checked} onChange={onChange} aria-label={label} />
    </div>
  );
}

function NavButton({
  item,
  active,
  onClick,
}: {
  item: (typeof PRIMARY_NAV)[number];
  active: boolean;
  onClick: () => void;
}): React.JSX.Element {
  const Icon = item.icon;
  return (
    <button
      type="button"
      data-testid={`settings-nav-${item.id}`}
      onClick={onClick}
      className={`flex h-11 w-full items-center gap-3 rounded-2 px-3 text-left text-sm font-medium transition-colors ${
        active
          ? 'bg-bg-4 text-fg-1 shadow-1'
          : 'text-fg-2 hover:bg-bg-3 hover:text-fg-1'
      }`}
    >
      <Icon className="h-4 w-4" aria-hidden />
      {SECTION_LABELS[item.id]}
    </button>
  );
}

function ModelsSettings({
  disposable,
}: {
  disposable: boolean;
}): React.JSX.Element {
  const [preferences, setPreferences] = useState(readModelPreferences);
  const [disposableSaveFailed, setDisposableSaveFailed] = useState(false);
  const updatePreference = (
    key: keyof typeof preferences,
    value: string | boolean,
  ): void => {
    if (disposable) {
      try {
        const next = { ...preferences, [key]: value };
        writeModelPreferences(next);
        setPreferences(readModelPreferences());
        setDisposableSaveFailed(false);
      } catch {
        setDisposableSaveFailed(true);
      }
      return;
    }
    setPreferences((current) => {
      const next = { ...current, [key]: value };
      writeModelPreferences(next);
      return next;
    });
  };

  return (
    <section data-testid="settings-section-models">
      <h1 className="mb-10 font-display text-3xl font-semibold text-fg-1">
        Models
      </h1>
      {disposable ? (
        <SettingsNote>
          Model preferences are saved for this test session. This shell does not
          send provider requests.
        </SettingsNote>
      ) : null}
      {disposableSaveFailed ? (
        <p role="alert" className="my-4 text-sm text-danger">
          Model preferences could not be saved for this session.
        </p>
      ) : null}
      <div className="divide-y divide-border-1">
        <ModelPreferenceRow
          title="Default model"
          description="Model for new chats"
          model={preferences.defaultModel}
          effort={preferences.defaultEffort}
          onModelChange={(value) => updatePreference('defaultModel', value)}
          onEffortChange={(value) => updatePreference('defaultEffort', value)}
          testId="default"
        />
        <ModelPreferenceRow
          title="Review model"
          description="Model for code reviews"
          model={preferences.reviewModel}
          effort={preferences.reviewEffort}
          onModelChange={(value) => updatePreference('reviewModel', value)}
          onEffortChange={(value) => updatePreference('reviewEffort', value)}
          testId="review"
        />
        <SettingsToggleRow
          title="Default to fast mode"
          description="Start new chats in fast mode"
          checked={preferences.fastMode}
          onCheckedChange={(value) => updatePreference('fastMode', value)}
          testId="models-fast-mode"
        />
      </div>
    </section>
  );
}

function ModelPreferenceRow({
  title,
  description,
  model,
  effort,
  onModelChange,
  onEffortChange,
  testId,
}: {
  title: string;
  description: string;
  model: string;
  effort: string;
  onModelChange: (value: string) => void;
  onEffortChange: (value: string) => void;
  testId: string;
}): React.JSX.Element {
  return (
    <div className="grid min-h-32 grid-cols-[minmax(240px,1fr)_minmax(420px,0.9fr)] items-center gap-10 border-l-2 border-accent pl-4">
      <div>
        <h2 className="text-base font-semibold text-fg-1">{title}</h2>
        <p className="mt-2 text-base text-fg-3">{description}</p>
      </div>
      <div className="grid grid-cols-2 overflow-hidden rounded-2 border border-border-2 bg-surface-well">
        <select
          value={resolveProviderModelId(model)}
          onChange={(event) => onModelChange(event.target.value)}
          data-testid={`models-${testId}-model`}
          aria-label={`${title} model`}
          className="h-12 min-w-0 border-r border-border-2 bg-transparent px-4 text-base text-fg-1 outline-none"
        >
          {modelPreferenceGroups().map((group) => (
            <optgroup key={group.id} label={group.label}>
              {group.options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <select
          value={effort}
          onChange={(event) => onEffortChange(event.target.value)}
          data-testid={`models-${testId}-effort`}
          aria-label={`${title} effort`}
          className="h-12 min-w-0 bg-transparent px-4 text-base text-fg-1 outline-none"
        >
          {MODEL_PREFERENCE_EFFORTS.map((value) => (
            <option key={value} value={value}>
              Effort {value}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function SettingsToggleRow({
  title,
  description,
  checked,
  onCheckedChange,
  testId,
}: {
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  testId: string;
}): React.JSX.Element {
  return (
    <div className="flex min-h-28 items-center justify-between gap-8 py-5">
      <div>
        <h2 className="text-base font-semibold text-fg-1">{title}</h2>
        <p className="mt-2 text-base text-fg-3">{description}</p>
      </div>
      <Switch
        checked={checked}
        onChange={onCheckedChange}
        data-testid={testId}
        aria-label={title}
      />
    </div>
  );
}

const AGENT_TABS: Array<{ id: HarnessId; label: string }> = [
  { id: 'claude_code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'cursor', label: 'Cursor' },
];

const AGENT_AUTH_COPY: Record<
  HarnessId,
  {
    cliTitle: string;
    cliDetail: string;
    apiTitle: string;
    apiDetail: string;
  }
> = {
  claude_code: {
    cliTitle: 'CLI',
    cliDetail: 'Use the account signed in through Claude Code',
    apiTitle: 'API Key',
    apiDetail: 'Use an Anthropic API key',
  },
  codex: {
    cliTitle: 'CLI',
    cliDetail: 'Use your ChatGPT plan',
    apiTitle: 'API key',
    apiDetail: 'Use OpenAI Platform usage billing',
  },
  cursor: {
    cliTitle: 'Cursor account',
    cliDetail: 'Use the account signed in through Cursor CLI',
    apiTitle: 'API key',
    apiDetail: 'Not supported by the Cursor CLI',
  },
};

function AgentSettingsTabs({
  selected,
  onSelect,
}: {
  selected: HarnessId;
  onSelect: (id: HarnessId) => void;
}): React.JSX.Element {
  return (
    <div className="mb-7 flex gap-7 border-b border-border-1">
      {AGENT_TABS.map((agent) => (
        <button
          key={agent.id}
          type="button"
          data-testid={`agent-tab-${agent.id}`}
          aria-pressed={selected === agent.id}
          onClick={() => onSelect(agent.id)}
          className={`border-b-2 px-1 pb-3 text-sm font-semibold ${
            selected === agent.id
              ? 'border-accent text-fg-1'
              : 'border-transparent text-fg-3 hover:text-fg-1'
          }`}
        >
          {agent.label}
        </button>
      ))}
    </div>
  );
}

function DisposableAgentsSettings({
  children,
}: {
  children: (selected: HarnessId) => React.ReactNode;
}): React.JSX.Element {
  const [selected, setSelected] = useState<HarnessId>('claude_code');
  const transport = getRendererTransport();
  return (
    <SettingsSection title="Agents" testId="settings-section-agents">
      <AgentSettingsTabs selected={selected} onSelect={setSelected} />
      {canSimulateAgents(transport) ? (
        <OfflineAgentConnection selected={selected} transport={transport} />
      ) : transport.disposableAgentConnections &&
        !(
          'disposableWorkspaceReview' in transport &&
          transport.disposableWorkspaceReview
        ) &&
        transport.disconnectDisposableAgent ? (
        <DisposableAgentConnection selected={selected} transport={transport} />
      ) : (
        <SettingsNote>
          Agent preferences are saved for this test session. Agent execution and
          account setup are unavailable.
        </SettingsNote>
      )}
      <div className="divide-y divide-border-1">{children(selected)}</div>
    </SettingsSection>
  );
}

function AgentsSettings({
  agents,
  authenticationTerminal,
  onRefresh,
  onSelectionChange,
  onRevealApiKey,
  onSetApiKey,
  onDeleteApiKey,
  onAuthenticate,
  children,
}: {
  agents: HarnessInfo[];
  authenticationTerminal: React.ReactNode;
  onRefresh: () => Promise<void>;
  onSelectionChange: () => void;
  onRevealApiKey: (provider: 'claude_code' | 'codex') => Promise<string>;
  onSetApiKey: (
    provider: 'claude_code' | 'codex',
    apiKey: string,
  ) => Promise<void>;
  onDeleteApiKey: (provider: 'claude_code' | 'codex') => Promise<void>;
  onAuthenticate: (
    id: HarnessId,
    method: Exclude<AgentAuthMethod, 'none'>,
  ) => void;
  children: (selected: HarnessId) => React.ReactNode;
}): React.JSX.Element {
  const [selected, setSelected] = useState<HarnessId>('claude_code');
  const [selectedAuthMethod, setSelectedAuthMethod] =
    useState<Exclude<AgentAuthMethod, 'none'>>('cli');
  const [refreshing, setRefreshing] = useState(false);
  const [editingApiKey, setEditingApiKey] = useState(false);
  const info = agents.find((agent) => agent.id === selected);
  const {
    installed,
    authMethod,
    supportsApiKey,
    selectedMethodConnected,
    canLogin,
    isManagedApiKey,
    isManagedCli,
  } = agentConnectionPolicy(selected, selectedAuthMethod, info?.detect);
  const authCopy = AGENT_AUTH_COPY[selected];
  const selectedMethodTitle =
    selectedAuthMethod === 'api_key' ? authCopy.apiTitle : authCopy.cliTitle;
  const previous = useRef<{ provider: HarnessId; method: AgentAuthMethod }>();

  useEffect(() => {
    const last = previous.current;
    previous.current = { provider: selected, method: authMethod };
    setSelectedAuthMethod((choice) =>
      synchronizeAgentMethod(
        choice,
        last?.method ?? 'none',
        authMethod,
        last?.provider !== selected,
      ),
    );
  }, [authMethod, selected]);

  useEffect(() => {
    setEditingApiKey(false);
  }, [selected, selectedAuthMethod]);

  const selectMethod = (method: Exclude<AgentAuthMethod, 'none'>): void => {
    setSelectedAuthMethod(method);
    onSelectionChange();
  };

  const refresh = (): void => {
    setRefreshing(true);
    void onRefresh().finally(() => setRefreshing(false));
  };

  return (
    <section data-testid="settings-section-agents">
      <h1 className="mb-8 font-display text-3xl font-semibold text-fg-1">
        Agents
      </h1>
      <AgentSettingsTabs
        selected={selected}
        onSelect={(id) => {
          setSelected(id);
          onSelectionChange();
        }}
      />

      <div className="border-l-2 border-accent pl-4">
        <h2 className="mb-4 text-base font-semibold text-fg-1">
          Authentication
        </h2>
        <div className="grid grid-cols-2 gap-3">
          <AgentAuthCard
            method="cli"
            title={authCopy.cliTitle}
            selected={selectedAuthMethod === 'cli'}
            disabled={false}
            detail={
              !installed
                ? 'CLI not detected on this machine'
                : authMethod === 'cli'
                  ? `${authCopy.cliDetail} · Current`
                  : authCopy.cliDetail
            }
            onClick={() => selectMethod('cli')}
          />
          <AgentAuthCard
            method="api_key"
            title={authCopy.apiTitle}
            selected={selectedAuthMethod === 'api_key'}
            disabled={!supportsApiKey}
            detail={
              !supportsApiKey
                ? authCopy.apiDetail
                : !installed
                  ? 'CLI not detected on this machine'
                  : authMethod === 'api_key'
                    ? `${authCopy.apiDetail} · Current`
                    : authCopy.apiDetail
            }
            onClick={() => selectMethod('api_key')}
          />
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between">
        <span
          className={`flex items-center gap-2 text-sm ${
            selectedMethodConnected ? 'text-success' : 'text-danger'
          }`}
          data-testid="agent-connection-status"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              selectedMethodConnected ? 'bg-success' : 'bg-danger'
            }`}
            aria-hidden
          />
          {selectedMethodConnected
            ? isManagedApiKey || isManagedCli
              ? 'Connected'
              : `${selectedMethodTitle} connected`
            : `${selectedMethodTitle} not authenticated`}
        </span>
        <button
          type="button"
          data-testid="agent-auth-refresh"
          disabled={refreshing}
          onClick={refresh}
          className="flex items-center gap-2 text-sm text-fg-2 hover:text-fg-1 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden
          />
          Refresh
        </button>
      </div>

      {canLogin ? (
        <button
          type="button"
          data-testid="agent-auth-login"
          onClick={() => {
            if (isManagedApiKey) setEditingApiKey(true);
            else onAuthenticate(selected, selectedAuthMethod);
          }}
          className="mt-5 flex items-center gap-2 rounded-lg border border-border-2 px-4 py-2 text-sm font-medium text-fg-1 hover:bg-bg-4"
        >
          {isManagedApiKey ? (
            <KeyRound className="h-4 w-4" aria-hidden />
          ) : (
            <TerminalSquare className="h-4 w-4" aria-hidden />
          )}
          {isManagedApiKey
            ? 'Add API Key'
            : `Login with ${selectedMethodTitle}`}
        </button>
      ) : null}

      {selected !== 'cursor' && isManagedApiKey && editingApiKey ? (
        <AgentApiKeyEditor
          provider={selected}
          onSave={async (apiKey) => {
            await onSetApiKey(selected, apiKey);
            setEditingApiKey(false);
          }}
          onCancel={() => setEditingApiKey(false)}
        />
      ) : null}

      {selected !== 'cursor' && isManagedApiKey && selectedMethodConnected ? (
        <AgentApiKeyDetails
          provider={selected}
          version={info?.detect.version}
          credentialHint={info?.detect.credentialHint}
          onReveal={() => onRevealApiKey(selected)}
          onEdit={() => setEditingApiKey(true)}
          onDelete={() => onDeleteApiKey(selected)}
        />
      ) : selected !== 'cursor' && isManagedCli && selectedMethodConnected ? (
        <AgentCliDetails
          provider={selected}
          info={info}
          onRelogin={() => onAuthenticate(selected, 'cli')}
        />
      ) : (
        <div className="mt-5 text-right text-sm text-fg-2">
          Version {info?.detect.version ?? '—'}
        </div>
      )}

      {authenticationTerminal ? (
        <div className="mt-4" data-testid="agent-auth-terminal-slot">
          {authenticationTerminal}
        </div>
      ) : null}

      {info ? (
        <div className="mt-7 border-y border-border-1 py-5">
          <h2 className="text-sm font-semibold text-fg-2">Capabilities</h2>
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-fg-2">
            <AgentCapability
              label="Resume sessions"
              enabled={info.capabilities.supportsResume}
            />
            <AgentCapability
              label="MCP servers"
              enabled={info.capabilities.supportsMcp}
            />
            <AgentCapability
              label="Plan mode"
              enabled={info.capabilities.supportsPlanMode}
            />
            <AgentCapability
              label="Raw terminal"
              enabled={info.capabilities.rawTerminalFallback}
            />
          </div>
        </div>
      ) : null}

      <div className="mt-8">
        <h2 className="mb-2 text-sm font-semibold text-fg-2">Agent defaults</h2>
        <div className="divide-y divide-border-1">{children(selected)}</div>
      </div>
    </section>
  );
}

function AgentCliDetails({
  provider,
  info,
  onRelogin,
}: {
  provider: 'claude_code' | 'codex';
  info: HarnessInfo | undefined;
  onRelogin: () => void;
}): React.JSX.Element {
  return (
    <div className="mt-6" data-testid="agent-cli-details">
      <dl className="overflow-hidden rounded-xl border border-border-2 text-sm">
        <AgentDetailRow
          label="Provider"
          value={
            info?.detect.providerLabel ??
            (provider === 'claude_code' ? 'anthropic' : 'openai')
          }
        />
        <AgentDetailRow label="Plan" value={info?.detect.planLabel ?? '—'} />
        <AgentDetailRow
          label="Auth"
          value={
            info?.detect.authLabel ??
            (provider === 'claude_code' ? 'Claude login' : 'ChatGPT login')
          }
        />
        <AgentDetailRow
          label="Account"
          value={info?.detect.accountLabel ?? '—'}
          last
        />
      </dl>
      <button
        type="button"
        data-testid="agent-cli-relogin"
        onClick={onRelogin}
        className="mt-5 flex items-center gap-2 rounded-lg border border-border-2 px-4 py-2 text-sm font-medium text-fg-1 hover:bg-bg-4"
      >
        <Play className="h-4 w-4 fill-current" aria-hidden />
        Run {provider === 'claude_code' ? 'claude' : 'codex'} login
      </button>
    </div>
  );
}

function AgentApiKeyDetails({
  provider,
  version,
  credentialHint,
  onReveal,
  onEdit,
  onDelete,
}: {
  provider: 'claude_code' | 'codex';
  version: string | undefined;
  credentialHint: string | undefined;
  onReveal: () => Promise<string>;
  onEdit: () => void;
  onDelete: () => Promise<void>;
}): React.JSX.Element {
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reveal = (): void => {
    if (revealedKey !== null) {
      setRevealedKey(null);
      return;
    }
    setBusy(true);
    setError(null);
    void onReveal()
      .then(setRevealedKey)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason)),
      )
      .finally(() => setBusy(false));
  };

  const remove = (): void => {
    const providerName = provider === 'claude_code' ? 'Claude' : 'Codex';
    if (!window.confirm(`Delete the saved ${providerName} API key?`)) return;
    setBusy(true);
    setError(null);
    void onDelete()
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason)),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="mt-6" data-testid="agent-api-key-details">
      <dl className="overflow-hidden rounded-xl border border-border-2 text-sm">
        <AgentDetailRow label="Version" value={version ?? '—'} />
        <AgentDetailRow
          label="Provider"
          value={provider === 'claude_code' ? 'Anthropic API' : 'OpenAI API'}
        />
        <AgentDetailRow label="Auth" value="API key" last />
      </dl>
      <div className="mt-5 flex items-center gap-3 rounded-xl border border-border-2 px-4 py-4 text-fg-2">
        <span
          className="min-w-0 flex-1 truncate font-mono text-sm"
          data-testid="agent-api-key-value"
        >
          {revealedKey ?? `••••••••${credentialHint ?? ''}`}
        </span>
        <button
          type="button"
          aria-label={revealedKey ? 'Hide API key' : 'View API key'}
          disabled={busy}
          onClick={reveal}
        >
          {revealedKey ? (
            <EyeOff className="h-5 w-5" />
          ) : (
            <Eye className="h-5 w-5" />
          )}
        </button>
        <button
          type="button"
          aria-label="Edit API key"
          disabled={busy}
          onClick={onEdit}
        >
          <Pencil className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Delete API key"
          disabled={busy}
          onClick={remove}
        >
          <Trash2 className="h-5 w-5" />
        </button>
      </div>
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
    </div>
  );
}

function AgentApiKeyEditor({
  provider,
  onSave,
  onCancel,
}: {
  provider: 'claude_code' | 'codex';
  onSave: (apiKey: string) => Promise<void>;
  onCancel: () => void;
}): React.JSX.Element {
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = (): void => {
    setBusy(true);
    setError(null);
    void onSave(apiKey)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason)),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div
      className="mt-4 rounded-xl border border-border-2 bg-surface-well p-4"
      data-testid="agent-api-key-editor"
    >
      <label
        className="text-sm font-medium text-fg-1"
        htmlFor="agent-api-key-input"
      >
        {provider === 'claude_code' ? 'Anthropic' : 'OpenAI'} API key
      </label>
      <Input
        id="agent-api-key-input"
        type="password"
        value={apiKey}
        onChange={(event) => setApiKey(event.target.value)}
        placeholder="sk-ant-…"
        className="mt-3"
      />
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
      <div className="mt-4 flex gap-2">
        <Button disabled={busy || apiKey.length === 0} onClick={save}>
          Save
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function AgentDetailRow({
  label,
  value,
  last = false,
}: {
  label: string;
  value: string;
  last?: boolean;
}): React.JSX.Element {
  return (
    <div
      className={`grid grid-cols-[150px_1fr] ${last ? '' : 'border-b border-border-2'}`}
    >
      <dt className="bg-surface-well px-4 py-3 text-fg-3">{label}</dt>
      <dd className="px-4 py-3 text-fg-1">{value}</dd>
    </div>
  );
}

function AgentCapability({
  label,
  enabled,
}: {
  label: string;
  enabled: boolean;
}): React.JSX.Element {
  return (
    <span
      className={`rounded-lg border px-2 py-1 ${
        enabled
          ? 'border-border-2 bg-surface-well'
          : 'border-border-1 text-fg-3 line-through'
      }`}
    >
      {label}
    </span>
  );
}

function SettingsSection({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section data-testid={testId}>
      <h1 className="mb-8 font-display text-xl font-semibold text-fg-1">
        {title}
      </h1>
      <div className="divide-y divide-border-1">{children}</div>
    </section>
  );
}

function AdvancedSettings(): React.JSX.Element {
  const [rootPath, setRootPath] = useState('');
  const [savedPath, setSavedPath] = useState('');
  const [defaultPath, setDefaultPath] = useState('');
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [isDevelopment, setIsDevelopment] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    let active = true;
    void invoke('app:getRootDirectory', undefined)
      .then((result) => {
        if (!active) return;
        setRootPath(result.path);
        setSavedPath(result.path);
        setDefaultPath(result.defaultPath);
        setMessage(null);
      })
      .catch((reason: unknown) => {
        if (active)
          setMessage(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void invoke('app:isDevelopment', undefined)
      .then((value) => {
        if (active) setIsDevelopment(value);
      })
      .catch(() => {
        // Packaged/older main processes simply omit the development-only control.
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async (path: string): Promise<void> => {
    const nextPath = path.trim();
    if (nextPath === '' || nextPath === savedPath) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await invoke('app:setRootDirectory', { path: nextPath });
      setRootPath(result.path);
      setSavedPath(result.path);
      setMessage(
        'Root directory updated. Existing files were left in their previous location.',
      );
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const browse = async (): Promise<void> => {
    setBusy(true);
    setMessage(null);
    try {
      const selected = await invoke('app:pickRootDirectory', {
        defaultPath: rootPath || defaultPath,
      });
      if (selected !== null) await save(selected);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const resetDevelopmentData = async (): Promise<void> => {
    const confirmed = window.confirm(
      'Delete all Harness database records, settings, secrets, and managed repositories/worktrees? The app will restart as a fresh install. This cannot be undone.',
    );
    if (!confirmed) return;
    setResetting(true);
    setMessage(null);
    try {
      await invoke('app:resetDevelopmentData', undefined);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : String(reason));
      setResetting(false);
    }
  };

  return (
    <SettingsSection title="Advanced" testId="settings-section-advanced">
      <div className="py-6 first:pt-0">
        <label
          htmlFor="harness-root-directory"
          className="text-sm font-semibold text-fg-1"
        >
          Harness root directory
        </label>
        <p className="mt-1 text-sm leading-6 text-fg-3">
          Where Harness stores managed repositories and workspaces. The default
          is {defaultPath || '$HOME/harness'}. Changing this location does not
          move or delete existing files.
        </p>
        <div className="mt-4 flex w-full gap-3">
          <Input
            id="harness-root-directory"
            data-testid="advanced-root-directory"
            value={rootPath}
            disabled={busy}
            onChange={(event) => setRootPath(event.target.value)}
            onBlur={() => void save(rootPath)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur();
              }
            }}
            className="min-w-0 flex-1 font-mono"
          />
          <Button
            type="button"
            variant="secondary"
            data-testid="advanced-root-browse"
            disabled={busy}
            onClick={() => void browse()}
            className="shrink-0"
          >
            <Folder className="mr-2 h-4 w-4" aria-hidden />
            Browse
          </Button>
        </div>
        {message ? (
          <p
            className="mt-3 text-xs text-fg-3"
            data-testid="advanced-root-message"
          >
            {message}
          </p>
        ) : null}
      </div>
      {isDevelopment ? (
        <div className="py-6">
          <h2 className="text-sm font-semibold text-danger">
            Development data
          </h2>
          <p className="mt-1 text-sm leading-6 text-fg-3">
            Delete the database, settings, secrets, and all Harness-managed
            repositories and worktrees, then restart into onboarding.
          </p>
          <Button
            type="button"
            variant="danger"
            data-testid="advanced-reset-development-data"
            disabled={resetting}
            onClick={() => void resetDevelopmentData()}
            className="mt-4"
          >
            <Trash2 className="mr-2 h-4 w-4" aria-hidden />
            {resetting ? 'Resetting…' : 'Reset all development data'}
          </Button>
        </div>
      ) : null}
    </SettingsSection>
  );
}

function SettingRows({
  fields,
  effective,
  provenance,
  onSet,
}: {
  fields: readonly FieldDef[];
  effective: NonNullable<ReturnType<typeof useSettings>['effective']>;
  provenance: Record<string, SettingLayer>;
  onSet: (keyPath: string, value: unknown) => void;
}): React.JSX.Element {
  return (
    <>
      {fields.map((field) => (
        <SettingRow
          key={field.keyPath}
          field={field}
          value={
            getAtPath(effective, field.keyPath) ??
            (field.fallbackKeyPath === undefined
              ? undefined
              : getAtPath(effective, field.fallbackKeyPath))
          }
          layer={
            (provenance[field.keyPath] ??
              (field.fallbackKeyPath === undefined
                ? undefined
                : provenance[field.fallbackKeyPath])) as
              SettingLayer | undefined
          }
          onSet={onSet}
        />
      ))}
    </>
  );
}

function GithubAuthPanel({
  accounts,
  cli,
  mode,
  busy,
  error,
  pat,
  onPatChange,
  onModeChange,
  onRefresh,
  onConnectCli,
  onLogout,
  onConnectPat,
}: {
  accounts: GithubAccount[];
  cli: GithubCliAuthStatus | null;
  mode: 'cli' | 'pat';
  busy: boolean;
  error: string | null;
  pat: string;
  onPatChange: (value: string) => void;
  onModeChange: (mode: 'cli' | 'pat') => void;
  onRefresh: () => void;
  onConnectCli: () => void;
  onLogout: () => void;
  onConnectPat: () => void;
}): React.JSX.Element {
  const connected = accounts.length > 0;

  return (
    <div className="py-5" data-testid="github-auth-panel">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-fg-1">Local GitHub</h2>
          <p className="mt-1 text-sm leading-relaxed text-fg-2">
            Choose how Harness authenticates GitHub operations on this machine.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onRefresh}
          disabled={busy}
          data-testid="github-auth-refresh"
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          Refresh
        </Button>
      </div>

      <div className="space-y-3">
        <div
          className={`rounded-3 border bg-surface-well p-4 ${
            mode === 'cli' ? 'border-accent' : 'border-border-1'
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 gap-3">
              <button
                type="button"
                className="flex shrink-0"
                aria-label="Use GitHub CLI authentication"
                aria-pressed={mode === 'cli'}
                onClick={() => onModeChange('cli')}
              >
                <RadioMark selected={mode === 'cli'} />
              </button>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-fg-1">
                    GitHub CLI auth
                  </h3>
                  {cli?.authenticated ? (
                    <StatusBadge tone="ok">Available</StatusBadge>
                  ) : (
                    <StatusBadge tone="neutral">Not connected</StatusBadge>
                  )}
                </div>
                <p className="mt-2 text-sm text-fg-2">
                  {cli?.authenticated
                    ? `gh is authenticated${cli.login ? ` as ${cli.login}` : ''}.`
                    : (cli?.message ??
                      'Install and authenticate gh to use this option.')}
                </p>
              </div>
            </div>
            {mode === 'cli' ? (
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onConnectCli}
                  disabled={busy}
                  data-testid="github-connect-gh"
                >
                  {cli?.authenticated
                    ? connected
                      ? 'Refresh access'
                      : 'Use gh auth'
                    : connected
                      ? 'Log in again'
                      : 'Sign in'}
                </Button>
                {connected || cli?.login ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onLogout}
                    disabled={busy}
                    data-testid="github-logout"
                  >
                    Log out
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {connected ? (
          <div className="rounded-3 border border-ok bg-ok-muted p-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-ok" aria-hidden />
              <div>
                <div className="text-base font-semibold text-fg-1">
                  Connected account{accounts.length > 1 ? 's' : ''}
                </div>
                <div className="mt-1 text-sm text-fg-2">
                  {accounts.map((account) => account.login).join(', ')}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <div
          className={`rounded-3 border bg-surface-well p-4 ${
            mode === 'pat' ? 'border-accent' : 'border-border-1'
          }`}
        >
          <div className="flex items-start gap-3">
            <button
              type="button"
              className="flex shrink-0"
              aria-label="Use personal access token authentication"
              aria-pressed={mode === 'pat'}
              onClick={() => onModeChange('pat')}
            >
              <RadioMark selected={mode === 'pat'} />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-base font-semibold text-fg-1">
                  Personal access token
                </h3>
                <a
                  href="https://github.com/settings/tokens"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sm font-medium text-link hover:text-link-hover"
                >
                  Create token
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              </div>
              {mode === 'pat' ? (
                <>
                  <p className="mt-2 text-sm text-fg-2">
                    Paste a GitHub token with repository access. It is encrypted
                    at rest and never stored in settings.toml.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <Input
                      type="password"
                      value={pat}
                      onChange={(e) => onPatChange(e.target.value)}
                      placeholder="github_pat_..."
                      disabled={busy}
                      data-testid="github-settings-token-input"
                      className="min-w-0 flex-1"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      onClick={onConnectPat}
                      disabled={busy || pat.trim() === ''}
                      data-testid="github-settings-token-submit"
                    >
                      {busy ? 'Connecting...' : 'Connect'}
                    </Button>
                  </div>
                </>
              ) : (
                <p className="mt-2 text-sm text-fg-2">
                  Select this option to connect with a fine-grained or classic
                  token instead of GitHub CLI.
                </p>
              )}
            </div>
          </div>
        </div>

        {error ? (
          <div
            className="rounded-2 border border-danger bg-danger-muted px-3 py-2 text-sm text-danger"
            data-testid="github-auth-error"
          >
            {error}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function JiraProjectKeysEditor({
  projectKeys,
  statusColors,
  customFields,
  onSetProjectKeys,
  onSetStatusColors,
  onSetCustomFields,
}: {
  projectKeys: string[];
  statusColors: JiraStatusColorRule[];
  customFields: JiraCustomFieldRule[];
  onSetProjectKeys: (keys: string[]) => void;
  onSetStatusColors: (rules: JiraStatusColorRule[]) => void;
  onSetCustomFields: (rules: JiraCustomFieldRule[]) => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(projectKeys.join(', '));
  const [rulesDraft, setRulesDraft] = useState<JiraStatusColorRule[]>(() =>
    statusColors.map((rule) => ({ ...rule })),
  );
  const [keysValidation, setKeysValidation] = useState<string | null>(null);
  const [statusValidation, setStatusValidation] = useState<string | null>(null);
  const [customDraft, setCustomDraft] = useState<JiraCustomFieldRule[]>(() =>
    customFields.map((rule) => ({ ...rule })),
  );
  const [customValidation, setCustomValidation] = useState<string | null>(null);

  useEffect(() => setDraft(projectKeys.join(', ')), [projectKeys]);
  useEffect(
    () => setRulesDraft(statusColors.map((rule) => ({ ...rule }))),
    [statusColors],
  );
  useEffect(
    () => setCustomDraft(customFields.map((rule) => ({ ...rule }))),
    [customFields],
  );

  function saveProjectKeys(): void {
    const keys = [
      ...new Set(
        draft
          .split(/[\s,]+/)
          .map((key) => key.trim().toUpperCase())
          .filter(Boolean),
      ),
    ];
    if (keys.length > 20) {
      setKeysValidation('Configure at most 20 Jira project keys.');
      return;
    }
    if (keys.some((key) => !/^[A-Z][A-Z0-9]{1,19}$/.test(key))) {
      setKeysValidation(
        'Keys must be 2–20 uppercase letters or numbers and start with a letter.',
      );
      return;
    }
    setKeysValidation(null);
    setDraft(keys.join(', '));
    onSetProjectKeys(keys);
  }

  function updateStatusRule(
    index: number,
    patch: Partial<JiraStatusColorRule>,
  ): void {
    setRulesDraft((current) =>
      current.map((rule, ruleIndex) =>
        ruleIndex === index ? { ...rule, ...patch } : rule,
      ),
    );
  }

  function saveStatusColors(): void {
    const cleaned = rulesDraft.map((rule) => ({
      status: rule.status.trim().replace(/\s+/g, ' '),
      color: rule.color,
    }));
    if (cleaned.length > 50) {
      setStatusValidation('Configure at most 50 Jira statuses.');
      return;
    }
    if (
      cleaned.some(
        (rule) =>
          rule.status === '' ||
          rule.status.length > 120 ||
          Array.from(rule.status).some((character) => {
            const code = character.charCodeAt(0);
            return code <= 0x1f || code === 0x7f;
          }),
      )
    ) {
      setStatusValidation(
        'Status names must be 1–120 characters without control characters.',
      );
      return;
    }
    const normalized = cleaned.map((rule) => rule.status.toLowerCase());
    if (new Set(normalized).size !== normalized.length) {
      setStatusValidation('Each Jira status name must be unique.');
      return;
    }
    setStatusValidation(null);
    setRulesDraft(cleaned);
    onSetStatusColors(cleaned);
  }

  function saveCustomFields(): void {
    const cleaned = customDraft.map((rule) => ({
      fieldId: rule.fieldId.trim(),
      label: rule.label.trim().replace(/\s+/g, ' '),
      section: rule.section,
    }));
    if (cleaned.length > 40) {
      setCustomValidation('Configure at most 40 Jira custom fields.');
      return;
    }
    if (
      cleaned.some(
        (rule) =>
          !/^customfield_[1-9][0-9]{0,9}$/.test(rule.fieldId) ||
          rule.label === '' ||
          rule.label.length > 80 ||
          /[\p{Cc}\p{Cf}]/u.test(rule.label),
      )
    ) {
      setCustomValidation(
        'Use customfield_N IDs and labels of 1–80 visible characters.',
      );
      return;
    }
    const ids = cleaned.map((rule) => rule.fieldId);
    const labels = cleaned.map((rule) => rule.label.toLocaleLowerCase());
    if (
      new Set(ids).size !== ids.length ||
      new Set(labels).size !== labels.length
    ) {
      setCustomValidation('Each custom field ID and label must be unique.');
      return;
    }
    setCustomValidation(null);
    setCustomDraft(cleaned);
    onSetCustomFields(cleaned);
  }

  return (
    <div role="tabpanel" aria-label="Jira">
      <h2 className="font-display text-lg font-semibold text-fg-1">
        Jira issue discovery
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-fg-3">
        Limit this repository&apos;s picker to recent unresolved work from these
        Jira project keys. Exact issue keys and active-site URLs remain
        available.
      </p>
      <label className="mt-5 block max-w-2xl">
        <span className="mb-1.5 block text-xs font-medium uppercase tracking-caps text-fg-3">
          Project keys
        </span>
        <Input
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setKeysValidation(null);
          }}
          placeholder="W2BT, DEVOP"
          data-testid="jira-project-keys"
          className="w-full"
        />
      </label>
      <div className="mt-3 flex items-center gap-3">
        <Button
          type="button"
          variant="primary"
          onClick={saveProjectKeys}
          data-testid="jira-project-keys-save"
        >
          Save project keys
        </Button>
        <span className="text-xs text-fg-3">
          {projectKeys.length}/20 configured
        </span>
      </div>
      {keysValidation ? (
        <p className="mt-2 text-xs text-danger" data-testid="jira-keys-error">
          {keysValidation}
        </p>
      ) : null}

      <div className="mt-8 border-t border-border-1 pt-6">
        <div className="flex max-w-3xl items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-fg-1">Status colors</h3>
            <p className="mt-1 max-w-2xl text-sm text-fg-3">
              Match this repository&apos;s exact Jira status names, ignoring
              capitalization. Add statuses whenever this project&apos;s workflow
              changes.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              if (rulesDraft.length >= 50) return;
              setRulesDraft((current) => [
                ...current,
                { status: '', color: 'blue' },
              ]);
              setStatusValidation(null);
            }}
            disabled={rulesDraft.length >= 50}
            data-testid="jira-status-add"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Add status
          </Button>
        </div>

        <div className="mt-4 max-w-3xl space-y-2">
          {rulesDraft.map((rule, index) => {
            const presentation = jiraColorPresentation(rule.color);
            return (
              <div
                key={index}
                className="grid grid-cols-[minmax(0,1fr)_8rem_auto_auto] items-center gap-2"
              >
                <Input
                  value={rule.status}
                  onChange={(event) => {
                    updateStatusRule(index, { status: event.target.value });
                    setStatusValidation(null);
                  }}
                  placeholder="Custom Jira status"
                  aria-label={`Jira status ${index + 1}`}
                  data-testid={`jira-status-name-${index}`}
                />
                <select
                  value={rule.color}
                  onChange={(event) => {
                    updateStatusRule(index, {
                      color: event.target.value as JiraStatusColor,
                    });
                    setStatusValidation(null);
                  }}
                  aria-label={`Color for ${rule.status || `status ${index + 1}`}`}
                  data-testid={`jira-status-color-${index}`}
                  className="h-9 rounded-2 border border-border-2 bg-bg-2 px-3 text-sm text-fg-1 outline-none focus:border-accent"
                >
                  {JIRA_STATUS_COLORS.map((color) => (
                    <option key={color} value={color}>
                      {color[0].toUpperCase() + color.slice(1)}
                    </option>
                  ))}
                </select>
                <span
                  className={`min-w-20 rounded-full px-2 py-1 text-center text-2xs font-medium ${presentation.badgeClass}`}
                >
                  {rule.status.trim() || 'Preview'}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-9 px-0"
                  aria-label={`Remove ${rule.status || `status ${index + 1}`}`}
                  onClick={() => {
                    setRulesDraft((current) =>
                      current.filter((_, ruleIndex) => ruleIndex !== index),
                    );
                    setStatusValidation(null);
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex items-center gap-3">
          <Button
            type="button"
            variant="primary"
            onClick={saveStatusColors}
            data-testid="jira-status-colors-save"
          >
            Save status colors
          </Button>
          <span className="text-xs text-fg-3">
            {rulesDraft.length}/50 configured
          </span>
        </div>
        {statusValidation ? (
          <p
            className="mt-2 text-xs text-danger"
            data-testid="jira-status-colors-error"
          >
            {statusValidation}
          </p>
        ) : null}
      </div>

      <div className="mt-8 border-t border-border-1 pt-6">
        <div className="flex max-w-3xl items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-fg-1">
              Issue detail fields
            </h3>
            <p className="mt-1 max-w-2xl text-sm text-fg-3">
              Map this Jira site&apos;s custom field IDs to readable labels and
              choose where they appear in the workspace issue view.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={customDraft.length >= 40}
            data-testid="jira-custom-field-add"
            onClick={() => {
              if (customDraft.length >= 40) return;
              setCustomDraft((current) => [
                ...current,
                { fieldId: '', label: '', section: 'details' },
              ]);
              setCustomValidation(null);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden /> Add field
          </Button>
        </div>
        <div className="mt-4 max-w-3xl space-y-2">
          {customDraft.map((rule, index) => (
            <div
              key={index}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9rem_auto] gap-2"
            >
              <Input
                value={rule.fieldId}
                placeholder="customfield_10482"
                aria-label={`Jira custom field ID ${index + 1}`}
                data-testid={`jira-custom-field-id-${index}`}
                onChange={(event) => {
                  const fieldId = event.target.value;
                  setCustomDraft((current) =>
                    current.map((entry, entryIndex) =>
                      entryIndex === index ? { ...entry, fieldId } : entry,
                    ),
                  );
                  setCustomValidation(null);
                }}
              />
              <Input
                value={rule.label}
                placeholder="Acceptance Criteria"
                aria-label={`Jira custom field label ${index + 1}`}
                data-testid={`jira-custom-field-label-${index}`}
                onChange={(event) => {
                  const label = event.target.value;
                  setCustomDraft((current) =>
                    current.map((entry, entryIndex) =>
                      entryIndex === index ? { ...entry, label } : entry,
                    ),
                  );
                  setCustomValidation(null);
                }}
              />
              <select
                value={rule.section}
                aria-label={`Placement for ${rule.label || `custom field ${index + 1}`}`}
                data-testid={`jira-custom-field-section-${index}`}
                className="h-9 rounded-2 border border-border-2 bg-bg-2 px-3 text-sm text-fg-1 outline-none focus:border-accent"
                onChange={(event) => {
                  const section = event.target
                    .value as JiraCustomFieldRule['section'];
                  setCustomDraft((current) =>
                    current.map((entry, entryIndex) =>
                      entryIndex === index ? { ...entry, section } : entry,
                    ),
                  );
                }}
              >
                <option value="details">Details</option>
                <option value="key-details">Key details</option>
              </select>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-9 px-0"
                aria-label={`Remove ${rule.label || `custom field ${index + 1}`}`}
                onClick={() => {
                  setCustomDraft((current) =>
                    current.filter((_, entryIndex) => entryIndex !== index),
                  );
                  setCustomValidation(null);
                }}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Button
            type="button"
            variant="primary"
            onClick={saveCustomFields}
            data-testid="jira-custom-fields-save"
          >
            Save detail fields
          </Button>
          <span className="text-xs text-fg-3">
            {customDraft.length}/40 configured
          </span>
        </div>
        {customValidation ? (
          <p
            className="mt-2 text-xs text-danger"
            data-testid="jira-custom-fields-error"
          >
            {customValidation}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function RadioMark({ selected }: { selected: boolean }): React.JSX.Element {
  return (
    <span
      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
        selected ? 'border-accent' : 'border-border-2'
      }`}
      aria-hidden
    >
      {selected ? (
        <span className="h-2.5 w-2.5 rounded-full bg-accent" />
      ) : null}
    </span>
  );
}

function StatusBadge({
  tone,
  children,
}: {
  tone: 'ok' | 'neutral';
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <span
      className={`rounded-1 border px-2 py-0.5 text-xs font-medium ${
        tone === 'ok'
          ? 'border-ok bg-ok-muted text-ok'
          : 'border-border-2 bg-bg-3 text-fg-2'
      }`}
    >
      {children}
    </span>
  );
}

function SshKeysPanel({
  keys,
  error,
}: {
  keys: GitSshKey[];
  error: string | null;
}): React.JSX.Element {
  return (
    <div className="py-7" data-testid="git-ssh-keys">
      <div className="mb-4 flex items-center gap-3">
        <KeyRound className="h-5 w-5 text-fg-3" aria-hidden />
        <div>
          <h2 className="text-base font-semibold text-fg-1">SSH identities</h2>
          <p className="mt-1 text-sm leading-relaxed text-fg-2">
            Discovered from ~/.ssh, ~/.gitconfig sshCommand entries, and
            ~/.ssh/config IdentityFile entries.
          </p>
        </div>
      </div>

      {error ? (
        <p className="rounded-2 border border-danger bg-danger-muted px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : keys.length === 0 ? (
        <p className="rounded-2 border border-border-1 bg-surface-well px-3 py-3 text-sm text-fg-3">
          No SSH identity files were discovered on this machine.
        </p>
      ) : (
        <ul className="space-y-2">
          {keys.map((key) => (
            <li
              key={key.path}
              className="rounded-2 border border-border-1 bg-surface-well px-3 py-3"
              data-testid="git-ssh-key"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="truncate font-mono text-sm text-fg-1">
                    {key.path}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-3">
                    <span>{key.source}</span>
                    {key.type ? <span>{key.type}</span> : null}
                    {key.comment ? <span>{key.comment}</span> : null}
                  </div>
                </div>
                {key.fingerprint ? (
                  <span className="shrink-0 rounded-1 border border-border-1 px-2 py-1 font-mono text-xs text-fg-2">
                    {key.fingerprint}
                  </span>
                ) : (
                  <span className="shrink-0 text-xs text-fg-3">
                    no .pub file
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EmptySection({
  section,
}: {
  section: SettingsSectionId;
}): React.JSX.Element {
  const copy = `${SECTION_LABELS[section]} settings are not available yet.`;
  return (
    <div className="rounded-2 border border-border-1 bg-surface-well px-4 py-5 text-sm text-fg-3">
      {copy}
    </div>
  );
}

/**
 * A dismissible banner listing the layer validation issues surfaced by the non-throwing
 * load (`settings:getIssues`) — a bad TOML/zod layer that was SKIPPED rather than crashing
 * the merge. Each row points at the offending `{file, keyPath?, message}` so the user can
 * fix the source file. Dismissal is per-issue-set: a new set (e.g. after a hot-reload that
 * changed the issues) re-shows the banner. Renders nothing when every layer parsed cleanly.
 */
function SettingsIssuesBanner({
  issues,
}: {
  issues: SettingsIssue[];
}): React.JSX.Element | null {
  // Key the dismissal on the issue-set signature so a *different* set of issues (a new
  // bad edit after the user dismissed the last one) surfaces the banner again.
  const signature = issues
    .map((i) => `${i.file}|${i.keyPath ?? ''}|${i.message}`)
    .join('\n');
  const [dismissed, setDismissed] = useState<string | null>(null);

  if (issues.length === 0 || dismissed === signature) return null;

  return (
    <div
      className="border-b border-warn bg-warn-muted px-4 py-2 text-xs text-warn"
      data-testid="settings-issues"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          {issues.length === 1
            ? '1 settings issue — a layer was skipped'
            : `${issues.length} settings issues — layers were skipped`}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="text-warn hover:bg-warn-muted hover:text-warn"
          data-testid="settings-issues-dismiss"
          onClick={() => setDismissed(signature)}
        >
          Dismiss
        </Button>
      </div>
      <ul className="mt-1 flex flex-col gap-0.5">
        {issues.map((issue, idx) => (
          <li key={idx} data-testid="settings-issue" className="truncate">
            <span className="font-medium">
              {shortFile(issue.file)}
              {issue.keyPath ? ` · ${issue.keyPath}` : ''}
            </span>{' '}
            — {issue.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Trim a settings-file path to its basename for a compact banner (full path is in the file). */
function shortFile(file: string): string {
  const parts = file.split(/[/\\]/);
  return parts[parts.length - 1] || file;
}
