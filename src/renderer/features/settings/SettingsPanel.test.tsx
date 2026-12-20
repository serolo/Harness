// SettingsPanel test (Phase 6, Track B/G). Runs under jsdom with a stubbed `window.api`
// (the only main-process access point), mirroring ChecksPanel.test.tsx so the real
// `@renderer/ipc` funnel + real components run.
//
// Covers: rows render effective values + provenance badges from getEffective/
// getProvenance; a select edit invokes `settings:set` on the user layer; a notification
// toggle (Track G) writes `[notifications]`; a text edit commits on blur; and the
// `settings:changed` subscription refetches then is torn down on unmount.

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';

vi.mock('../onboarding/OnboardingLoginTerminal', () => ({
  OnboardingLoginTerminal: ({
    provider,
    method,
  }: {
    provider: string;
    method?: string;
  }) => (
    <div data-testid="settings-login-terminal">
      {provider}:{method ?? 'default'}
    </div>
  ),
}));

import { SettingsPanel } from './SettingsPanel';
import { TasksPanel } from '../tasks/TasksPanel';
import { Providers } from '@renderer/app/providers';
import * as rendererTransport from '@renderer/ipc/transport';
import { subscribeToProjectActionUpdates } from '../terminal/projectActionUpdates';
import { AppError } from '@shared/errors';
import type { CommandReq, HarnessInfo } from '@shared/ipc';
import { isCompletionSound } from '@shared/settings';
import type {
  EffectiveSettings,
  ProjectSettingsSnapshot,
  SettingsIssue,
  SettingsProvenance,
} from '@shared/settings';

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
}

const EFFECTIVE: EffectiveSettings = {
  scripts: { run: [], run_mode: 'single' },
  env: {},
  agent: {
    defaultHarness: 'claude_code',
    mode: 'default',
    permissionPolicy: {},
    prompts: {},
    reviewPrompt: 'review',
    prPrompt: 'pr',
    harnessImpl: 'auto',
    idleWatchdogMinutes: 10,
    planTurnWatchdogMinutes: 60,
    claudeChromeEnabled: false,
    claudeAutoCompactWindow: 'inherit',
  },
  git: {
    branchPrefix: 'agent',
    mergeStrategy: 'squash',
    deleteWorktreeOnArchive: true,
  },
  mcp: [],
  notifications: {
    enabled: true,
    onTurnComplete: true,
    onError: true,
    onNeedsAttention: true,
    completionSound: 'glass',
  },
  appearance: {
    theme: 'dark',
  },
  knowledge: {
    enabled: false,
    storage: 'local',
    proposal_mode: 'review_required',
    inject_context: true,
    extract_after_turn: true,
    show_notifications: true,
    search: {
      enabled: true,
      provider: 'basic',
      max_results: 12,
      max_context_tokens: 12_000,
      index_sources: false,
      rerank: true,
    },
  },
  jira: {
    projectKeys: [],
    customFields: [],
    statusColors: [
      { status: 'To Do', color: 'gray' },
      { status: 'Ready For QA', color: 'orange' },
      { status: 'On QA', color: 'teal' },
    ],
  },
  delegation: {
    bulkReader: {
      enabled: false,
      provider: 'gemini',
      minLines: 350,
    },
    codeWriter: {
      enabled: false,
      provider: 'kimi',
    },
  },
};

const PROVENANCE: SettingsProvenance = {
  'git.branchPrefix': 'user',
  'git.mergeStrategy': 'default',
  'agent.mode': 'project-local',
  'appearance.theme': 'user',
};

interface Installed {
  api: ApiStub;
  listeners: Record<string, ((payload: unknown) => void)[]>;
  unsubscribe: ReturnType<typeof vi.fn>;
}

function installApi(
  issues: SettingsIssue[] = [],
  projectEffective: EffectiveSettings = EFFECTIVE,
  github: {
    accounts?: Array<{ id: string; login: string; kind: 'github' }>;
    agents?: HarnessInfo[];
    cli?: {
      available: boolean;
      authenticated: boolean;
      login?: string;
      message?: string;
    };
  } = {},
  userEffective: EffectiveSettings = EFFECTIVE,
): Installed {
  const listeners: Record<string, ((payload: unknown) => void)[]> = {};
  const unsubscribe = vi.fn();

  const invoke = vi.fn((channel: string) => {
    switch (channel) {
      case 'settings:getEffective':
        return Promise.resolve(userEffective);
      case 'settings:getProvenance':
        return Promise.resolve(PROVENANCE);
      case 'settings:getIssues':
        return Promise.resolve(issues);
      case 'project:list':
        return Promise.resolve([
          {
            id: 'project-1',
            name: 'Harness',
            originUrl: '',
            defaultBranch: 'main',
            repoPath: '/src/harness',
            createdAt: 1,
          },
        ]);
      case 'settings:getProject':
      case 'settings:setProject':
      case 'settings:setProjectLayer':
        return Promise.resolve({
          settings: projectEffective,
          provenance: PROVENANCE,
          issues: [],
        });
      case 'knowledge:importZip':
        return Promise.resolve({
          imported: true,
          fileCount: 3,
          createdCount: 2,
          updatedCount: 1,
          commit: 'abc',
        });
      case 'knowledge:updateCatalog':
        return Promise.resolve({
          updated: true,
          pageCount: 4,
          repairedCount: 2,
          commit: 'def',
        });
      case 'knowledge:qmdStatus':
        return Promise.resolve({ installed: false });
      case 'delegation:providers':
        return Promise.resolve([
          {
            provider: 'gemini',
            installed: true,
            compatible: true,
            authenticated: false,
            version: '0.22.0',
            message: 'Authentication is checked on the first worker call.',
          },
          {
            provider: 'kimi',
            installed: false,
            compatible: false,
            authenticated: false,
            message: 'Install the official Kimi CLI.',
          },
        ]);
      case 'git:sshKeys':
        return Promise.resolve([
          {
            path: '/Users/test/.ssh/id_ed25519',
            publicKeyPath: '/Users/test/.ssh/id_ed25519.pub',
            type: 'ssh-ed25519',
            fingerprint: 'SHA256:test',
            source: 'ssh-dir',
          },
        ]);
      case 'github:accounts':
        return Promise.resolve(github.accounts ?? []);
      case 'github:cliStatus':
        return Promise.resolve(
          github.cli ?? {
            available: true,
            authenticated: true,
            login: 'octo',
          },
        );
      case 'github:connectGhCli':
        return Promise.resolve({ id: 'gh-1', login: 'octo', kind: 'github' });
      case 'github:logoutGhCli':
        return Promise.resolve(undefined);
      case 'jira:cliStatus':
        return Promise.resolve({
          available: true,
          authenticated: true,
          site: 'https://example.atlassian.net',
          email: 'engineer@example.com',
          version: 'acli version 1.3.19',
        });
      case 'jira:logout':
        return Promise.resolve(undefined);
      case 'agent:revealClaudeApiKey':
        return Promise.resolve({ apiKey: 'sk-ant-revealed-secret-LI0A' });
      case 'agent:setClaudeApiKey':
        return Promise.resolve({ configured: true, hint: 'NEW1' });
      case 'agent:deleteClaudeApiKey':
        return Promise.resolve(undefined);
      case 'agent:revealCodexApiKey':
        return Promise.resolve({ apiKey: 'sk-openai-revealed-C0DX' });
      case 'agent:setCodexApiKey':
        return Promise.resolve({ configured: true, hint: 'NEW2' });
      case 'agent:deleteCodexApiKey':
        return Promise.resolve(undefined);
      case 'harness:list':
        return Promise.resolve(
          github.agents ?? [
            {
              id: 'claude_code',
              capabilities: {
                supportsResume: true,
                supportsMcp: true,
                supportsPlanMode: true,
                rawTerminalFallback: true,
              },
              detect: {
                installed: true,
                authenticated: true,
                version: '2.1.201',
                authMethod: 'cli',
                providerLabel: 'anthropic',
                planLabel: 'Max',
                authLabel: 'Claude login',
                accountLabel: 'person@example.com',
              },
            },
            {
              id: 'codex',
              capabilities: {
                supportsResume: true,
                supportsMcp: true,
                supportsPlanMode: true,
                rawTerminalFallback: true,
              },
              detect: {
                installed: true,
                authenticated: true,
                version: '0.145.0',
                authMethod: 'api_key',
              },
            },
            {
              id: 'cursor',
              capabilities: {
                supportsResume: false,
                supportsMcp: false,
                supportsPlanMode: false,
                rawTerminalFallback: true,
              },
              detect: {
                installed: true,
                authenticated: true,
                version: '1.0.0',
                authMethod: 'cli',
              },
            },
          ],
        );
      case 'settings:set':
        return Promise.resolve(userEffective);
      case 'app:getRootDirectory':
        return Promise.resolve({
          path: '/Users/test/harness',
          defaultPath: '/Users/test/harness',
        });
      case 'app:isDevelopment':
        return Promise.resolve(true);
      case 'app:resetDevelopmentData':
        return Promise.resolve(undefined);
      case 'app:pickRootDirectory':
        return Promise.resolve('/Volumes/Work/harness');
      case 'app:setRootDirectory':
        return Promise.resolve({ path: '/Volumes/Work/harness' });
      case 'notifications:previewSound':
        return Promise.resolve(undefined);
      default:
        return Promise.resolve(undefined);
    }
  });

  const api: ApiStub = {
    invoke,
    on: vi.fn((event: string, cb: (payload: unknown) => void) => {
      (listeners[event] ??= []).push(cb);
      return unsubscribe;
    }),
    stream: vi.fn(() => Promise.resolve()),
  };
  (window as unknown as { api: ApiStub }).api = api;
  return { api, listeners, unsubscribe };
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  delete (window as unknown as { api?: unknown }).api;
});

const FIXTURE_PROJECT = {
  id: 'dev-project',
  name: 'Tauri Development',
  originUrl: '',
  defaultBranch: 'main',
  repoPath: 'synthetic://dev-shell/repository',
  createdAt: 1,
};

function installDisposableApi(
  agentConnections = false,
  fixtureKnowledge = false,
) {
  const listeners = new Set<(payload: Record<string, never>) => void>();
  let effective = structuredClone(EFFECTIVE);
  let project: ProjectSettingsSnapshot = {
    settings: structuredClone(EFFECTIVE),
    provenance: { 'scripts.run_mode': 'default' },
    issues: [],
  };
  if (fixtureKnowledge) {
    project.settings.knowledge.enabled = true;
    project.provenance['knowledge.enabled'] = 'project-shared';
  }
  const nextProjectList = vi.fn(async () => [
    FIXTURE_PROJECT,
    { ...FIXTURE_PROJECT, id: 'other-project', name: 'Other Project' },
  ]);
  const nextProjectRead = vi.fn<
    (
      request: CommandReq<'settings:getProject'>,
    ) => Promise<ProjectSettingsSnapshot>
  >(() => Promise.resolve(project));
  const nextEffectiveRead = vi.fn(() => Promise.resolve(effective));
  const nextProjectWrite = vi.fn(
    async (
      request: CommandReq<'settings:setProject' | 'settings:setProjectLayer'>,
    ) => {
      if (
        request.keyPath === 'scripts.run_mode' &&
        request.value === 'concurrent'
      ) {
        project = {
          ...project,
          settings: {
            ...project.settings,
            scripts: { ...project.settings.scripts, run_mode: 'concurrent' },
          },
          provenance: { 'scripts.run_mode': 'project-shared' },
        };
      }
      if (
        request.keyPath === 'delegation.bulkReader.minLines' &&
        typeof request.value === 'number' &&
        'layer' in request
      ) {
        project = {
          ...project,
          settings: {
            ...project.settings,
            delegation: {
              ...project.settings.delegation,
              bulkReader: {
                ...project.settings.delegation.bulkReader,
                minLines: request.value,
              },
            },
          },
          provenance: {
            ...project.provenance,
            'delegation.bulkReader.minLines': request.layer,
          },
        };
      }
      return project;
    },
  );
  const nextUserWrite = vi.fn(async (request: CommandReq<'settings:set'>) => {
    if (request.keyPath === 'appearance.theme' && request.value === 'light') {
      effective = { ...effective, appearance: { theme: 'light' } };
    }
    if (
      request.keyPath === 'git.deleteWorktreeOnArchive' &&
      typeof request.value === 'boolean'
    ) {
      effective = {
        ...effective,
        git: { ...effective.git, deleteWorktreeOnArchive: request.value },
      };
    }
    if (
      request.keyPath === 'notifications.completionSound' &&
      isCompletionSound(request.value)
    ) {
      effective = {
        ...effective,
        notifications: {
          ...effective.notifications,
          completionSound: request.value,
        },
      };
    }
    for (const listener of listeners) listener({});
    return effective;
  });
  const nextSoundPreview = vi.fn<
    (request: CommandReq<'notifications:previewSound'>) => Promise<void>
  >(async () => undefined);
  const nextAgents = vi.fn(async (): Promise<HarnessInfo[]> => []);
  const disconnectAgent = vi.fn(async () => undefined);
  const startStream = vi.fn();
  const forbidden = vi.fn();
  const invoke = vi.fn(
    (channel: string, request: unknown): Promise<unknown> => {
      switch (channel) {
        case 'settings:getEffective':
          return nextEffectiveRead();
        case 'settings:getProvenance':
          return Promise.resolve(PROVENANCE);
        case 'settings:getIssues':
          return Promise.resolve([]);
        case 'project:list':
          return nextProjectList();
        case 'settings:getProject':
          return nextProjectRead(request as CommandReq<'settings:getProject'>);
        case 'settings:setProject':
        case 'settings:setProjectLayer':
          return nextProjectWrite(
            request as CommandReq<
              'settings:setProject' | 'settings:setProjectLayer'
            >,
          );
        case 'settings:set':
          return nextUserWrite(request as CommandReq<'settings:set'>);
        case 'notifications:previewSound':
          return nextSoundPreview(
            request as CommandReq<'notifications:previewSound'>,
          );
        case 'harness:list':
          if (agentConnections) return nextAgents();
          forbidden(channel);
          return Promise.reject(
            new AppError('conflict', 'Capability unavailable'),
          );
        default:
          forbidden(channel);
          return Promise.reject(
            new AppError('conflict', 'Capability unavailable'),
          );
      }
    },
  );
  const runtime: rendererTransport.RendererTransport = {
    disposableSettings: true,
    disposableFixtureKnowledge: fixtureKnowledge ? true : undefined,
    ...(agentConnections
      ? {
          disposableAgentConnections: true,
          disconnectDisposableAgent: disconnectAgent,
        }
      : {}),
    invoke: invoke as rendererTransport.RendererTransport['invoke'],
    onEvent: (_event, callback) => {
      const listener: (payload: Record<string, never>) => void = (payload) => {
        (callback as typeof listener)(payload);
      };
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeStream: startStream,
    getPathForFile: vi.fn(),
  };
  vi.spyOn(rendererTransport, 'getRendererTransport').mockReturnValue(runtime);
  return {
    runtime,
    invoke,
    forbidden,
    listeners,
    nextEffectiveRead,
    nextProjectList,
    nextUserWrite,
    nextProjectRead,
    nextProjectWrite,
    nextSoundPreview,
    nextAgents,
    disconnectAgent,
    startStream,
  };
}

describe('SettingsPanel in a disposable development session', () => {
  const offlineState = {
    provider: 'claude_code',
    revision: 0,
    token: 'a'.repeat(32),
    installed: true,
    cli: false,
    configured: false,
    authenticated: false,
    authMethod: 'none',
    pending: false,
    error: false,
  } as const;

  it('opens ordinary offline Integrations lazily without enabling live accounts or Settings writes', async () => {
    const { runtime, nextUserWrite, nextProjectWrite, forbidden, startStream } =
      installDisposableApi();
    const initial = { version: 1, status: 0, revision: 0, pending: false };
    const offlineIntegrations = vi
      .fn()
      .mockResolvedValueOnce({ ...initial, token: 'a'.repeat(32) })
      .mockResolvedValueOnce({ ...initial, token: 'b'.repeat(32) });
    Object.assign(runtime, {
      disposableWorkspaceReview: true,
      offlineIntegrations,
    });
    render(<SettingsPanel />);
    const nav = await screen.findByTestId('settings-nav-integrations');
    expect(offlineIntegrations).not.toHaveBeenCalled();
    fireEvent.click(nav);
    const section = screen.getByTestId('settings-section-integrations');
    expect(section).toHaveTextContent('Offline integration simulation');
    expect(section).toHaveTextContent(
      'No real account is connected. Samples are discarded on quit.',
    );
    expect(section).toHaveTextContent(/GitHub.*unavailable/);
    await waitFor(() =>
      expect(
        within(section).getByRole('button', { name: /Refresh/i }),
      ).toBeEnabled(),
    );
    expect(screen.queryByTestId('jira-auth-panel')).toBeNull();
    expect(screen.queryByTestId('settings-login-terminal')).toBeNull();
    fireEvent.click(screen.getByTestId('settings-nav-git'));
    expect(screen.queryByTestId('github-settings-token-input')).toBeNull();
    fireEvent.click(nav);
    await waitFor(() =>
      expect(offlineIntegrations.mock.calls).toEqual([
        [{ action: 'read' }],
        [{ action: 'read' }],
      ]),
    );
    for (const spy of [nextUserWrite, nextProjectWrite, forbidden, startStream])
      expect(spy).not.toHaveBeenCalled();
  });

  it.each(['missing method', 'non-ordinary', 'exclusive', 'authenticated'])(
    'keeps the exact Integrations denial and no controls for %s discovery',
    async (reason) => {
      const { runtime, forbidden, startStream } = installDisposableApi();
      const offlineIntegrations = vi.fn();
      Object.assign(runtime, {
        disposableWorkspaceReview: reason === 'non-ordinary' ? undefined : true,
        offlineIntegrations:
          reason === 'missing method' ? undefined : offlineIntegrations,
        disposableFixtureRuns: reason === 'exclusive' ? true : undefined,
        disposableGithubReads: reason === 'authenticated' ? true : undefined,
      });
      render(<SettingsPanel />);
      fireEvent.click(await screen.findByTestId('settings-nav-integrations'));
      const section = screen.getByTestId('settings-section-integrations');
      expect(
        within(section).getByText(
          'GitHub and Jira account management is unavailable in this test session.',
        ),
      ).toBeVisible();
      expect(
        section.querySelector(
          'button,a,select,input,textarea,[tabindex],[contenteditable]',
        ),
      ).toBeNull();
      for (const spy of [offlineIntegrations, forbidden, startStream])
        expect(spy).not.toHaveBeenCalled();
    },
  );

  it('leaves project Jira preferences outside the simulated User connection', async () => {
    const { runtime, forbidden, nextProjectWrite, nextUserWrite } =
      installDisposableApi();
    const offlineIntegrations = vi.fn();
    Object.assign(runtime, {
      disposableWorkspaceReview: true,
      offlineIntegrations,
    });
    render(<SettingsPanel initialProjectId="dev-project" />);
    fireEvent.click(await screen.findByTestId('repo-settings-tab-jira'));
    expect(
      await screen.findByText(/These preferences apply to the test project/),
    ).toBeVisible();
    expect(screen.queryByTestId('offline-integrations')).toBeNull();
    for (const spy of [
      offlineIntegrations,
      forbidden,
      nextUserWrite,
      nextProjectWrite,
    ])
      expect(spy).not.toHaveBeenCalled();
  });

  it('opens the ordinary User Environment editor without accessing live settings or tools', async () => {
    const { runtime, nextUserWrite, nextProjectWrite, forbidden, startStream } =
      installDisposableApi();
    const offlineEnvironment = vi.fn().mockResolvedValue({
      version: 1,
      token: 'a'.repeat(32),
      revision: 0,
      pending: false,
      env: [],
      mcp: [],
    });
    Object.assign(runtime, {
      disposableWorkspaceReview: true,
      offlineEnvironment,
    });
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-appearance'));
    expect(offlineEnvironment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('settings-nav-environment'));
    const section = screen.getByTestId('settings-section-environment');
    expect(section).toHaveTextContent('Offline configuration simulation');
    const add = await screen.findByTestId('env-add');
    expect(add).toBeEnabled();
    expect(screen.getByTestId('mcp-add')).toBeEnabled();
    fireEvent.click(add);
    expect(
      section.querySelector('input,textarea,[contenteditable]'),
    ).toBeNull();
    for (const id of [
      'scripts-run-add',
      'scripts-run-mode',
      'mcp-add-playwright',
    ]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    fireEvent.click(screen.getByTestId('settings-nav-appearance'));
    fireEvent.click(screen.getByTestId('settings-nav-environment'));
    await screen.findByTestId('env-add');
    expect(screen.queryByTestId('env-key-0')).toBeNull();
    expect(offlineEnvironment.mock.calls).toEqual([
      [{ action: 'read' }],
      [{ action: 'read' }],
    ]);
    for (const spy of [nextUserWrite, nextProjectWrite, forbidden, startStream])
      expect(spy).not.toHaveBeenCalled();
  });

  it('keeps Environment restricted when the private capability is unavailable', async () => {
    const { runtime } = installDisposableApi();
    const offlineEnvironment = vi.fn();
    Object.assign(runtime, { offlineEnvironment });
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-environment'));
    expect(screen.getByTestId('settings-section-environment')).toBeVisible();
    expect(screen.queryByTestId('env-add')).toBeNull();
    expect(screen.queryByTestId('mcp-add')).toBeNull();
    expect(offlineEnvironment).not.toHaveBeenCalled();
  });

  it('offers ordinary offline method selection only after opening User Agents', async () => {
    const { runtime, nextAgents, startStream, forbidden, nextUserWrite } =
      installDisposableApi();
    const offlineAgents = vi.fn().mockResolvedValue(offlineState);
    Object.assign(runtime, { disposableWorkspaceReview: true, offlineAgents });
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-appearance'));
    expect(offlineAgents).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('settings-nav-agents'));
    const cli = await screen.findByTestId('agent-auth-cli');
    expect(cli).toBeEnabled();
    expect(cli).toHaveAttribute('data-selected', 'true');
    const key = screen.getByTestId('agent-auth-api_key');
    expect(key).toBeEnabled();
    fireEvent.click(key);
    expect(key).toHaveAttribute('data-selected', 'true');
    expect(cli).toHaveAttribute('data-selected', 'false');
    expect(await screen.findByTestId('offline-agent-configure')).toBeEnabled();
    expect(screen.getByTestId('settings-section-agents')).toHaveTextContent(
      'Offline simulation · No real account is connected',
    );
    expect(
      screen.queryByRole('switch', { name: 'Disable built-in browser' }),
    ).not.toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(offlineAgents).toHaveBeenCalledExactlyOnceWith({
      action: 'read',
      provider: 'claude_code',
    });
    for (const spy of [nextAgents, startStream, forbidden, nextUserWrite])
      expect(spy).not.toHaveBeenCalled();
  });

  it('cancels the pending Claude operation on tab switch and ignores its stale cancellation reply', async () => {
    const { runtime, forbidden, startStream } = installDisposableApi();
    const pending = { ...offlineState, token: 'b'.repeat(32), pending: true };
    let resolveCancel!: (value: unknown) => void;
    const cancel = new Promise((resolve) => {
      resolveCancel = resolve;
    });
    const offlineAgents = vi.fn(async ({ action, provider }) => {
      if (action === 'begin') return pending;
      if (action === 'cancel') return cancel;
      if (provider === 'codex')
        return {
          ...offlineState,
          provider,
          token: 'c'.repeat(32),
          revision: 1,
          authenticated: true,
          configured: true,
          authMethod: 'api_key',
        };
      return offlineState;
    });
    Object.assign(runtime, { disposableWorkspaceReview: true, offlineAgents });
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    fireEvent.click(await screen.findByTestId('offline-agent-begin'));
    await screen.findByTestId('offline-agent-cancel');
    fireEvent.click(screen.getByTestId('agent-tab-codex'));
    await waitFor(() =>
      expect(offlineAgents).toHaveBeenCalledWith({
        action: 'cancel',
        provider: 'claude_code',
        revision: 0,
        token: pending.token,
      }),
    );
    await act(async () => {
      resolveCancel({ ...offlineState, token: 'd'.repeat(32) });
      await cancel;
    });
    expect(await screen.findByTestId('offline-agent-remove')).toBeEnabled();
    expect(screen.getByTestId('agent-auth-api_key')).toHaveAttribute(
      'data-selected',
      'true',
    );
    expect(
      screen.queryByTestId('offline-agent-complete'),
    ).not.toBeInTheDocument();
    expect(
      offlineAgents.mock.calls.filter(
        ([request]) => request.action === 'complete',
      ),
    ).toHaveLength(0);
    expect(forbidden).not.toHaveBeenCalled();
    expect(startStream).not.toHaveBeenCalled();
  });

  it('shows Claude auto-compact choices and writes only the user preference', async () => {
    const { nextUserWrite, forbidden } = installDisposableApi();
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    const field = await screen.findByTestId(
      'setting-input-agent.claudeAutoCompactWindow',
    );
    expect(field).toHaveValue('inherit');
    expect(
      within(field)
        .getAllByRole('option')
        .map((o) => o.getAttribute('value')),
    ).toEqual(['inherit', '200k', '400k', '1m']);
    fireEvent.change(field, { target: { value: '400k' } });
    await waitFor(() =>
      expect(nextUserWrite).toHaveBeenCalledExactlyOnceWith({
        layer: 'user',
        keyPath: 'agent.claudeAutoCompactWindow',
        value: '400k',
      }),
    );
    expect(forbidden).not.toHaveBeenCalled();
  });

  const claudeStatus = (authenticated: boolean): HarnessInfo => ({
    id: 'claude_code',
    capabilities: {
      supportsResume: false,
      supportsMcp: false,
      supportsPlanMode: false,
      rawTerminalFallback: false,
    },
    detect: { installed: true, authenticated },
  });

  it('connects the selected CLI, reflects refreshed provider status and disconnects it', async () => {
    const { startStream, disconnectAgent, nextAgents } =
      installDisposableApi(true);
    nextAgents.mockResolvedValue([claudeStatus(false)]);
    startStream.mockImplementation(async (_route, _args, chunk) => {
      chunk({ kind: 'finished', provider: 'claude', authenticated: true });
      nextAgents.mockResolvedValue([claudeStatus(true)]);
    });
    disconnectAgent.mockImplementation(async () => {
      nextAgents.mockResolvedValue([claudeStatus(false)]);
    });
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    fireEvent.click(await screen.findByTestId('disposable-agent-connect'));
    const disconnect = await screen.findByTestId('disposable-agent-disconnect');
    expect(screen.getByTestId('disposable-agent-status')).toHaveTextContent(
      /^Connected$/u,
    );
    expect(startStream).toHaveBeenCalledWith(
      'onboarding:login',
      { provider: 'claude', method: 'cli' },
      expect.any(Function),
      { signal: expect.any(AbortSignal) },
    );
    expect(
      screen.queryByTestId('settings-login-terminal'),
    ).not.toBeInTheDocument();
    fireEvent.click(disconnect);
    await screen.findByTestId('disposable-agent-connect');
    expect(disconnectAgent).toHaveBeenCalledWith('claude');
  });

  it('cancels a pending attempt across provider tabs without opening another attempt', async () => {
    const { startStream, nextAgents } = installDisposableApi(true);
    nextAgents.mockResolvedValue([
      claudeStatus(false),
      { ...claudeStatus(false), id: 'codex' },
    ]);
    startStream.mockImplementation(
      (_route, _args, _chunk, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    fireEvent.click(await screen.findByTestId('disposable-agent-connect'));
    const codex = within(
      screen.getByTestId('settings-section-agents'),
    ).getByRole('button', { name: /^Codex$/u });
    fireEvent.click(codex);
    expect(screen.getByTestId('disposable-agent-connect')).toBeDisabled();
    fireEvent.click(screen.getByTestId('disposable-agent-cancel'));
    await waitFor(() =>
      expect(screen.getByTestId('disposable-agent-connect')).toBeEnabled(),
    );
    expect(startStream).toHaveBeenCalledTimes(1);
  });

  it('previews only the latest committed sound and sends None as a stop request', async () => {
    const { nextUserWrite, nextSoundPreview, listeners } =
      installDisposableApi();
    let resolveOldSave: () => void = () => undefined;
    const oldSave = new Promise<void>((resolve) => {
      resolveOldSave = resolve;
    });
    const save = nextUserWrite.getMockImplementation();
    if (!save) throw new Error('Settings write fixture is unavailable');
    nextUserWrite.mockImplementationOnce(async (request) => {
      await oldSave;
      return save(request);
    });
    render(<SettingsPanel />);
    const sound = await screen.findByTestId(
      'setting-input-notifications.completionSound',
    );
    expect(nextSoundPreview).not.toHaveBeenCalled();
    fireEvent.change(sound, { target: { value: 'ping' } });
    await waitFor(() =>
      expect(nextUserWrite).toHaveBeenCalledWith({
        layer: 'user',
        keyPath: 'notifications.completionSound',
        value: 'ping',
      }),
    );
    expect(nextSoundPreview).not.toHaveBeenCalled();
    fireEvent.change(sound, { target: { value: 'hero' } });
    await act(async () => {
      resolveOldSave();
    });
    await waitFor(() => expect(nextSoundPreview).toHaveBeenCalledOnce());
    expect(nextSoundPreview).toHaveBeenCalledWith({ sound: 'hero' });
    await waitFor(() => expect(sound).toHaveValue('hero'));
    fireEvent.change(sound, { target: { value: 'none' } });
    await waitFor(() => expect(nextSoundPreview).toHaveBeenCalledTimes(2));
    expect(nextSoundPreview).toHaveBeenLastCalledWith({ sound: 'none' });
    await act(async () => {
      for (const listener of listeners) listener({});
    });
    expect(nextSoundPreview).toHaveBeenCalledTimes(2);
  });

  it('skips preview after an uncertain save and keeps a saved preference when playback fails', async () => {
    const { nextUserWrite, nextSoundPreview } = installDisposableApi();
    render(<SettingsPanel />);
    const sound = await screen.findByTestId(
      'setting-input-notifications.completionSound',
    );
    nextUserWrite.mockRejectedValueOnce(
      new AppError('conflict', 'The save reply was lost.'),
    );
    fireEvent.change(sound, { target: { value: 'ping' } });
    await screen.findByTestId('settings-error');
    expect(nextSoundPreview).not.toHaveBeenCalled();

    nextSoundPreview.mockRejectedValueOnce(
      new AppError('internal', 'Preview unavailable.'),
    );
    fireEvent.change(sound, { target: { value: 'hero' } });
    expect(
      await screen.findByTestId('settings-sound-preview-error'),
    ).toBeVisible();
    expect(sound).toHaveValue('hero');
    expect(nextSoundPreview).toHaveBeenCalledOnce();
    expect(nextSoundPreview).toHaveBeenCalledWith({ sound: 'hero' });
  });

  it('saves the archive policy in the disposable user profile and reloads it', async () => {
    const { nextUserWrite } = installDisposableApi();
    const openGitSettings = async () => {
      fireEvent.click(await screen.findByTestId('settings-nav-git'));
      return screen.findByTestId('setting-input-git.deleteWorktreeOnArchive');
    };
    const { unmount } = render(<SettingsPanel />);
    const archivePolicy = await openGitSettings();
    expect(archivePolicy).toBeChecked();
    fireEvent.click(archivePolicy);
    await waitFor(() =>
      expect(nextUserWrite).toHaveBeenCalledWith({
        layer: 'user',
        keyPath: 'git.deleteWorktreeOnArchive',
        value: false,
      }),
    );
    expect(archivePolicy).not.toBeChecked();
    unmount();
    render(<SettingsPanel />);
    expect(await openGitSettings()).not.toBeChecked();
  });

  it('exposes project Settings for the registered fixture and clears it after removal', async () => {
    const { nextProjectList, nextProjectRead, listeners } =
      installDisposableApi();
    const registered = {
      ...FIXTURE_PROJECT,
      id: '19000000-0000-7000-8000-000000000000',
      name: 'Registered fixture',
      repoPath: 'synthetic://dev-shell/project-registration',
    };
    const unauthorized = {
      ...registered,
      id: '19000000-0000-7000-8000-000000000001',
      name: 'Unauthorized test row',
      repoPath: 'synthetic://dev-shell/other',
    };
    nextProjectList.mockResolvedValue([
      FIXTURE_PROJECT,
      registered,
      unauthorized,
    ]);
    nextProjectRead.mockImplementation(async ({ projectId }) => ({
      settings: {
        ...EFFECTIVE,
        scripts: {
          ...EFFECTIVE.scripts,
          run_mode: projectId === registered.id ? 'concurrent' : 'single',
        },
      },
      provenance: {},
      issues: [],
    }));
    render(<SettingsPanel initialProjectId={registered.id} />);
    await waitFor(() =>
      expect(screen.getByTestId('repo-run-mode')).toHaveValue('concurrent'),
    );
    expect(screen.getByTestId(`repo-project-${registered.id}`)).toBeVisible();
    expect(screen.queryByText('Unauthorized test row')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('repo-project-dev-project'));
    await waitFor(() =>
      expect(screen.getByTestId('repo-run-mode')).toHaveValue('single'),
    );
    fireEvent.click(screen.getByTestId(`repo-project-${registered.id}`));
    await waitFor(() =>
      expect(screen.getByTestId('repo-run-mode')).toHaveValue('concurrent'),
    );

    nextProjectList.mockResolvedValue([FIXTURE_PROJECT, unauthorized]);
    await act(async () => {
      for (const listener of listeners) listener({});
    });
    expect(
      screen.queryByTestId(`repo-project-${registered.id}`),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('repo-run-mode')).toHaveValue('single');
    expect(nextProjectRead).toHaveBeenLastCalledWith({
      projectId: FIXTURE_PROJECT.id,
    });
  });

  it('applies the saved theme through the real provider and hydrates it on remount', async () => {
    const { invoke, forbidden, listeners } = installDisposableApi();

    const previousTheme = document.documentElement.getAttribute('data-theme');
    const app = () => (
      <Providers>
        <SettingsPanel />
      </Providers>
    );
    let view = render(app());
    try {
      fireEvent.click(await screen.findByTestId('settings-nav-appearance'));
      const select = await screen.findByTestId(
        'setting-input-appearance.theme',
      );
      fireEvent.change(select, { target: { value: 'light' } });
      await waitFor(() =>
        expect(document.documentElement).toHaveAttribute('data-theme', 'light'),
      );
      expect(select).toHaveValue('light');
      expect(invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'appearance.theme',
        value: 'light',
      });
      expect(screen.queryByTestId('settings-error')).not.toBeInTheDocument();
      view.unmount();
      expect(listeners.size).toBe(0);
      document.documentElement.setAttribute('data-theme', 'dark');
      view = render(app());
      await waitFor(() =>
        expect(document.documentElement).toHaveAttribute('data-theme', 'light'),
      );
      expect(forbidden).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      if (previousTheme === null)
        document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', previousTheme);
    }
    expect(listeners.size).toBe(0);
  });

  it('applies the recovered theme to the window when the save reply and event are lost', async () => {
    const { nextEffectiveRead, nextUserWrite } = installDisposableApi();
    const previousTheme = document.documentElement.getAttribute('data-theme');
    const view = render(
      <Providers>
        <SettingsPanel />
      </Providers>,
    );
    try {
      fireEvent.click(await screen.findByTestId('settings-nav-appearance'));
      const theme = await screen.findByTestId('setting-input-appearance.theme');
      expect(theme).toHaveValue('dark');
      expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
      nextUserWrite.mockRejectedValueOnce(
        new AppError('internal', 'The save reply was lost.'),
      );
      nextEffectiveRead.mockResolvedValueOnce({
        ...EFFECTIVE,
        appearance: { theme: 'light' },
      });

      fireEvent.change(theme, { target: { value: 'light' } });

      expect(await screen.findByTestId('settings-error')).toHaveTextContent(
        /could not confirm|reply was lost/i,
      );
      expect(theme).toHaveValue('light');
      await waitFor(() =>
        expect(document.documentElement).toHaveAttribute('data-theme', 'light'),
      );
      expect(nextUserWrite).toHaveBeenCalledOnce();
    } finally {
      view.unmount();
      if (previousTheme === null)
        document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', previousTheme);
    }
  });

  it('keeps navigation usable without probing live tools, accounts or system settings', async () => {
    const { invoke, forbidden } = installDisposableApi();
    render(<SettingsPanel />);
    const sound = await screen.findByTestId(
      'setting-input-notifications.completionSound',
    );
    fireEvent.change(sound, { target: { value: 'ping' } });
    await waitFor(() => expect(sound).toHaveValue('ping'));
    expect(invoke).toHaveBeenCalledWith('settings:set', {
      layer: 'user',
      keyPath: 'notifications.completionSound',
      value: 'ping',
    });

    for (const section of [
      'models',
      'agents',
      'git',
      'environment',
      'integrations',
      'privacy',
      'advanced',
    ]) {
      fireEvent.click(screen.getByTestId(`settings-nav-${section}`));
      expect(screen.getByTestId(`settings-section-${section}`)).toBeVisible();
    }
    expect(screen.queryByTestId('settings-error')).not.toBeInTheDocument();
    expect(forbidden).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('settings-search'), {
      target: { value: 'appear' },
    });
    expect(screen.getByTestId('settings-nav-appearance')).toBeVisible();
    expect(
      screen.queryByTestId('settings-nav-integrations'),
    ).not.toBeInTheDocument();
  });

  it('explains the offline fixture and saves its result limit through project Settings', async () => {
    const { invoke, forbidden } = installDisposableApi(false, true);
    render(<SettingsPanel initialProjectId="dev-project" />);
    fireEvent.click(await screen.findByTestId('repo-settings-tab-knowledge'));
    expect(
      await screen.findByText(/read-only sample pages offline/),
    ).toBeVisible();
    const input = screen.getByTestId(
      'setting-input-knowledge.search.max_results',
    );
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'dev-project',
        keyPath: 'knowledge.search.max_results',
        value: 2,
      }),
    );
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('targets all four Knowledge preferences locally, keeps the shared default and explains masked edits', async () => {
    const { invoke, nextProjectWrite, forbidden } = installDisposableApi(
      false,
      true,
    );
    render(<SettingsPanel initialProjectId="dev-project" />);
    fireEvent.click(await screen.findByTestId('repo-settings-tab-knowledge'));
    const selector = await screen.findByTestId('repo-knowledge-layer');
    const input = (key: string) => screen.getByTestId('setting-input-' + key);
    const source = (key: string) =>
      within(screen.getByTestId('setting-row-' + key)).getByTestId(
        'provenance-badge',
      );
    const wiki = 'knowledge.enabled';
    const enabled = 'knowledge.search.enabled';
    const provider = 'knowledge.search.provider';
    const limit = 'knowledge.search.max_results';
    expect(selector).toHaveValue('project-shared');
    expect(input(wiki)).toBeChecked();
    expect(source(wiki)).toHaveAttribute('data-layer', 'project-shared');
    expect(input(enabled)).toBeChecked();
    expect(input(provider)).toHaveValue('basic');
    expect(
      within(input(provider))
        .getAllByRole('option')
        .map((option) => option.getAttribute('value'))
        .sort(),
    ).toEqual(['basic', 'none']);
    expect(input(limit)).toHaveValue(12);
    fireEvent.change(selector, { target: { value: 'project-local' } });
    const local: ProjectSettingsSnapshot = {
      settings: structuredClone(EFFECTIVE),
      provenance: {},
      issues: [],
    };
    local.settings.knowledge.enabled = true;
    for (const [key, value] of [
      [limit, 2],
      [provider, 'none'],
      [enabled, false],
      [wiki, false],
      [wiki, true],
    ] as const) {
      if (key === limit) local.settings.knowledge.search.max_results = value;
      if (key === provider) local.settings.knowledge.search.provider = value;
      if (key === enabled) local.settings.knowledge.search.enabled = value;
      if (key === wiki) local.settings.knowledge.enabled = value;
      local.provenance[key] = 'project-local';
      nextProjectWrite.mockResolvedValueOnce(structuredClone(local));
      if (typeof value === 'boolean') fireEvent.click(input(key));
      else {
        fireEvent.change(input(key), { target: { value: String(value) } });
        if (key === limit) fireEvent.blur(input(key));
      }
      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith('settings:setProjectLayer', {
          projectId: 'dev-project',
          layer: 'project-local',
          keyPath: key,
          value,
        });
        expect(source(key)).toHaveAttribute('data-layer', 'project-local');
        if (typeof value === 'boolean')
          expect(input(key)).toHaveAttribute('aria-checked', String(value));
        else expect(input(key)).toHaveValue(value);
      });
    }
    fireEvent.change(selector, { target: { value: 'project-shared' } });
    expect(screen.getByTestId('repo-settings-content')).toHaveTextContent(
      /local override|local value|takes precedence/i,
    );
    nextProjectWrite.mockResolvedValueOnce(local);
    await act(async () => {
      fireEvent.change(input(limit), { target: { value: '3' } });
      fireEvent.blur(input(limit));
    });
    expect(invoke).toHaveBeenCalledWith('settings:setProject', {
      projectId: 'dev-project',
      keyPath: limit,
      value: 3,
    });
    expect(input(limit)).toHaveValue(2);
    expect(source(limit)).toHaveAttribute('data-layer', 'project-local');
    expect(nextProjectWrite).toHaveBeenCalledTimes(6);
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('keeps committed Knowledge settings on failure and refetches a lost save without replaying it', async () => {
    const { nextProjectRead, nextProjectWrite, forbidden } =
      installDisposableApi(false, true);
    render(<SettingsPanel initialProjectId="dev-project" />);
    fireEvent.click(await screen.findByTestId('repo-settings-tab-knowledge'));
    const wiki = () => screen.getByTestId('setting-input-knowledge.enabled');
    expect(wiki()).toBeChecked();
    nextProjectWrite.mockRejectedValueOnce(
      new AppError('invalid_input', 'Preference could not be saved'),
    );
    fireEvent.click(wiki());
    await waitFor(() =>
      expect(screen.getByTestId('repo-settings-content')).toHaveTextContent(
        /could not be saved|could not confirm/i,
      ),
    );
    expect(wiki()).toBeChecked();
    const reads = nextProjectRead.mock.calls.length;
    nextProjectWrite.mockRejectedValueOnce(
      new AppError('internal', 'The save reply was lost.'),
    );
    nextProjectRead.mockResolvedValueOnce({
      settings: EFFECTIVE,
      provenance: { 'knowledge.enabled': 'project-shared' },
      issues: [],
    });
    fireEvent.click(wiki());
    await waitFor(() => expect(wiki()).not.toBeChecked());
    expect(nextProjectRead).toHaveBeenCalledTimes(reads + 1);
    expect(nextProjectWrite).toHaveBeenCalledTimes(2);
    expect(nextProjectWrite).toHaveBeenLastCalledWith({
      projectId: 'dev-project',
      keyPath: 'knowledge.enabled',
      value: false,
    });
    expect(forbidden).not.toHaveBeenCalled();
  });

  it.each(
    ['page', 'history', 'review'].flatMap((view) =>
      [false, true].map((closed) => ({ view, closed })),
    ),
  )(
    'revokes an open reader after a committed disable loses both event and reply ($view, Settings closed $closed)',
    async ({ view, closed }) => {
      const { invoke, nextProjectRead, nextProjectWrite } =
        installDisposableApi(false, true);
      const page = {
        id: 'sample',
        path: 'sample.md',
        title: 'Sample page',
        type: 'Note',
        status: 'canonical',
        tags: [],
      };
      const standardInvoke = invoke.getMockImplementation()!;
      let enabled = true;
      invoke.mockImplementation((channel, request) => {
        switch (channel) {
          case 'knowledge:config':
            return Promise.resolve({
              enabled,
              storage: 'local',
              proposalMode: 'review_required',
              injectContext: false,
              extractAfterTurn: false,
              search: {
                enabled: true,
                provider: 'basic',
                maxResults: 12,
                rerank: false,
              },
              format: { name: 'okf', version: '0.1' },
            });
          case 'knowledge:listPages':
            return Promise.resolve([page]);
          case 'knowledge:history':
            return Promise.resolve([
              {
                commit: 'a'.repeat(40),
                subject: 'Sample revision',
                author: 'Sample author',
                timestamp: 1715000000000,
              },
            ]);
          case 'knowledge:listProposals':
            return Promise.resolve([
              {
                id: 'update',
                projectId: 'dev-project',
                baseWikiCommit: 'a'.repeat(40),
                title: 'Sample proposal',
                summary: 'Update sample',
                status: 'pending_review',
                createdAt: 1715000000000,
                operations: [
                  { op: 'update', path: page.path, content: 'Sample update' },
                ],
              },
            ]);
          case 'knowledge:getPage':
            return Promise.resolve({
              ...page,
              body: 'Sample body',
              content: 'Sample body',
              frontmatter: {},
            });
          case 'metaAgent:list':
            return Promise.resolve([]);
          default:
            return standardInvoke(channel, request);
        }
      });
      render(
        <TasksPanel
          workspaceId={null}
          projectId="dev-project"
          requestedTab="knowledge"
        />,
      );
      if (view === 'page') {
        fireEvent.click(await screen.findByText(page.title));
        expect(await screen.findByTestId('knowledge-page')).toHaveTextContent(
          'Sample body',
        );
      } else {
        fireEvent.click(await screen.findByTestId(`knowledge-view-${view}`));
        expect(
          await screen.findByText(
            view === 'history' ? 'Sample revision' : 'Sample proposal',
          ),
        ).toBeVisible();
        expect(
          screen.queryByRole('button', { name: /approve changes|reject/i }),
        ).not.toBeInTheDocument();
      }
      const settings = render(<SettingsPanel initialProjectId="dev-project" />);
      fireEvent.click(await screen.findByTestId('repo-settings-tab-knowledge'));
      let loseReply!: (reason: Error) => void;
      nextProjectWrite.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            loseReply = reject;
          }),
      );
      nextProjectRead.mockResolvedValueOnce({
        settings: EFFECTIVE,
        provenance: { 'knowledge.enabled': 'project-shared' },
        issues: [],
      });
      fireEvent.click(screen.getByTestId('setting-input-knowledge.enabled'));
      expect(nextProjectWrite).toHaveBeenCalledExactlyOnceWith({
        projectId: 'dev-project',
        keyPath: 'knowledge.enabled',
        value: false,
      });
      if (closed) settings.unmount();
      // The sidecar committed but the renderer received neither acknowledgement nor invalidation.
      enabled = false;
      await act(async () =>
        loseReply(new AppError('internal', 'The save reply was lost.')),
      );
      expect(screen.queryByTestId('knowledge-page')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('knowledge-proposal-list'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('knowledge-history-list'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('tablist', { name: 'Knowledge views' }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Knowledge is disabled')).toBeVisible();
      expect(nextProjectWrite).toHaveBeenCalledOnce();
    },
  );

  it('never expands Knowledge controls to a registered project via the window grant alone', async () => {
    const { nextProjectList, forbidden } = installDisposableApi(false, true);
    const registered = {
      ...FIXTURE_PROJECT,
      id: '19000000-0000-7000-8000-000000000000',
      name: 'Registered fixture',
      repoPath: 'synthetic://dev-shell/project-registration',
    };
    nextProjectList.mockResolvedValue([FIXTURE_PROJECT, registered]);
    render(<SettingsPanel initialProjectId={registered.id} />);
    fireEvent.click(await screen.findByTestId('repo-settings-tab-knowledge'));
    expect(
      screen.queryByTestId('repo-knowledge-layer'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('setting-input-knowledge.enabled'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('setting-input-knowledge.search.provider'),
    ).not.toBeInTheDocument();
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('opens the fixture Actions shortcut and supports both reviewed delegation layers', async () => {
    const { invoke, forbidden } = installDisposableApi();
    render(<SettingsPanel initialProjectId="dev-project" />);
    const mode = await screen.findByTestId('repo-run-mode');
    expect(mode).toHaveValue('single');
    expect(screen.queryByText('Other Project')).not.toBeInTheDocument();
    expect(screen.queryByTestId('repo-setup-script')).not.toBeInTheDocument();
    fireEvent.change(mode, { target: { value: 'concurrent' } });
    await waitFor(() =>
      expect(
        screen.getByTestId('repo-actions-run-mode-source'),
      ).toHaveAttribute('data-layer', 'project-shared'),
    );
    expect(invoke).toHaveBeenCalledWith('settings:setProject', {
      projectId: 'dev-project',
      keyPath: 'scripts.run_mode',
      value: 'concurrent',
    });

    fireEvent.click(screen.getByTestId('repo-settings-tab-delegation'));
    const layer = screen.getByTestId('repo-delegation-layer');
    expect(layer).toHaveValue('project-shared');
    const threshold = screen.getByTestId(
      'setting-input-delegation.bulkReader.minLines',
    );
    fireEvent.change(threshold, { target: { value: '550' } });
    fireEvent.blur(threshold);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('settings:setProjectLayer', {
        projectId: 'dev-project',
        layer: 'project-shared',
        keyPath: 'delegation.bulkReader.minLines',
        value: 550,
      }),
    );
    fireEvent.change(layer, { target: { value: 'project-local' } });
    fireEvent.change(
      screen.getByTestId('setting-input-delegation.bulkReader.minLines'),
      { target: { value: '850' } },
    );
    fireEvent.blur(
      screen.getByTestId('setting-input-delegation.bulkReader.minLines'),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('settings:setProjectLayer', {
        projectId: 'dev-project',
        layer: 'project-local',
        keyPath: 'delegation.bulkReader.minLines',
        value: 850,
      }),
    );
    expect(
      screen.queryByRole('button', { name: 'Recheck CLIs' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('repo-settings-tab-knowledge'));
    const knowledge = screen.getByRole('tabpanel', {
      name: 'Project knowledge',
    });
    expect(knowledge).toHaveTextContent('Knowledge is off.');
    expect(
      within(knowledge).queryByRole('switch', {
        name: 'Enable project knowledge wiki',
      }),
    ).not.toBeInTheDocument();
    expect(within(knowledge).getByText(/extract/i)).toBeVisible();
    fireEvent.click(screen.getByTestId('repo-settings-tab-jira'));
    expect(screen.getByTestId('repo-settings-tab-jira')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('keeps the last good User snapshot on failure and recovers with a valid save', async () => {
    const { nextUserWrite } = installDisposableApi();
    nextUserWrite.mockRejectedValueOnce(
      new AppError('invalid_input', 'Preference could not be saved'),
    );
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-appearance'));
    const select = await screen.findByTestId('setting-input-appearance.theme');
    fireEvent.change(select, { target: { value: 'light' } });
    expect(await screen.findByTestId('settings-error')).toHaveTextContent(
      'Preference could not be saved',
    );
    expect(select).toHaveValue('dark');
    fireEvent.change(select, { target: { value: 'light' } });
    await waitFor(() => expect(select).toHaveValue('light'));
    expect(screen.queryByTestId('settings-error')).not.toBeInTheDocument();
  });

  it('ignores a superseded User read after a later save', async () => {
    const { nextEffectiveRead, listeners } = installDisposableApi();
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-appearance'));
    const select = await screen.findByTestId('setting-input-appearance.theme');
    let staleRead: (settings: EffectiveSettings) => void = () => {};
    nextEffectiveRead.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          staleRead = resolve;
        }),
    );
    act(() => {
      for (const listener of listeners) listener({});
    });
    fireEvent.change(select, { target: { value: 'light' } });
    await waitFor(() => expect(select).toHaveValue('light'));
    await act(async () => {
      staleRead(EFFECTIVE);
    });
    expect(select).toHaveValue('light');
  });

  it('reads a committed project value after a lost reply without retrying the write', async () => {
    const { invoke, nextProjectRead, nextProjectWrite } =
      installDisposableApi();
    render(<SettingsPanel initialProjectId="dev-project" />);
    const mode = await screen.findByTestId('repo-run-mode');
    expect(mode).toHaveValue('single');
    expect(nextProjectRead).toHaveBeenCalledOnce();
    nextProjectWrite.mockRejectedValueOnce(
      new AppError('internal', 'The save reply was lost.'),
    );
    nextProjectRead.mockResolvedValueOnce({
      settings: {
        ...EFFECTIVE,
        scripts: { ...EFFECTIVE.scripts, run_mode: 'concurrent' },
      },
      provenance: { 'scripts.run_mode': 'project-shared' },
      issues: [],
    });

    fireEvent.change(mode, { target: { value: 'concurrent' } });

    await waitFor(() =>
      expect(screen.getByTestId('repo-run-mode')).toHaveValue('concurrent'),
    );
    expect(screen.getByTestId('repo-actions-run-mode-source')).toHaveAttribute(
      'data-layer',
      'project-shared',
    );
    expect(
      within(screen.getByTestId('repo-settings-content')).getByText(
        /could not confirm|reply was lost/i,
      ),
    ).toBeVisible();
    expect(nextProjectWrite).toHaveBeenCalledOnce();
    expect(nextProjectRead).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('settings:getProject', {
      projectId: 'dev-project',
    });
  });

  it('copies an effective local delegation value to the shared layer without replacing the override', async () => {
    const { invoke, nextProjectRead, nextProjectWrite } =
      installDisposableApi();
    const overridden: ProjectSettingsSnapshot = {
      settings: {
        ...EFFECTIVE,
        delegation: {
          ...EFFECTIVE.delegation,
          bulkReader: { ...EFFECTIVE.delegation.bulkReader, minLines: 850 },
        },
      },
      provenance: { 'delegation.bulkReader.minLines': 'project-local' },
      issues: [],
    };
    nextProjectRead.mockResolvedValueOnce(overridden);
    nextProjectWrite.mockResolvedValueOnce(overridden);
    render(<SettingsPanel initialProjectId="dev-project" />);
    fireEvent.click(await screen.findByTestId('repo-settings-tab-delegation'));
    const layer = screen.getByTestId('repo-delegation-layer');
    const row = screen.getByTestId(
      'setting-row-delegation.bulkReader.minLines',
    );
    const actionName =
      'Use local value for Bulk reader minimum lines in project shared';
    expect(layer).toHaveValue('project-shared');
    expect(
      within(row).getByTestId('setting-input-delegation.bulkReader.minLines'),
    ).toHaveValue(850);
    expect(within(row).getByTestId('provenance-badge')).toHaveAttribute(
      'data-layer',
      'project-local',
    );
    expect(nextProjectWrite).not.toHaveBeenCalled();

    fireEvent.change(layer, { target: { value: 'project-local' } });
    expect(
      screen.queryByRole('button', { name: actionName }),
    ).not.toBeInTheDocument();
    fireEvent.change(layer, { target: { value: 'project-shared' } });
    fireEvent.click(screen.getByRole('button', { name: actionName }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('settings:setProjectLayer', {
        projectId: 'dev-project',
        layer: 'project-shared',
        keyPath: 'delegation.bulkReader.minLines',
        value: 850,
      }),
    );
    expect(nextProjectWrite).toHaveBeenCalledOnce();
    expect(
      within(row).getByTestId('setting-input-delegation.bulkReader.minLines'),
    ).toHaveValue(850);
    expect(within(row).getByTestId('provenance-badge')).toHaveAttribute(
      'data-layer',
      'project-local',
    );
  });

  it('does not apply a delayed project reply after leaving and reopening Projects', async () => {
    const { nextProjectWrite } = installDisposableApi();
    let staleReply: (snapshot: ProjectSettingsSnapshot) => void = () => {};
    nextProjectWrite.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          staleReply = resolve;
        }),
    );
    render(<SettingsPanel initialProjectId="dev-project" />);
    fireEvent.change(await screen.findByTestId('repo-run-mode'), {
      target: { value: 'concurrent' },
    });
    expect(nextProjectWrite).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'User' }));
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    expect(await screen.findByTestId('repo-run-mode')).toHaveValue('single');
    await act(async () =>
      staleReply({
        settings: {
          ...EFFECTIVE,
          scripts: { ...EFFECTIVE.scripts, run_mode: 'concurrent' },
        },
        provenance: { 'scripts.run_mode': 'project-shared' },
        issues: [],
      }),
    );
    expect(screen.getByTestId('repo-run-mode')).toHaveValue('single');
    expect(screen.getByTestId('repo-actions-run-mode-source')).toHaveAttribute(
      'data-layer',
      'default',
    );
  });
});

describe('SettingsPanel rendering', () => {
  it('keeps scrolling inside the navigation and content panes', async () => {
    installApi();
    render(<SettingsPanel onClose={vi.fn()} />);

    expect(await screen.findByTestId('settings-panel')).toHaveClass(
      'overflow-hidden',
    );
    expect(screen.getByTestId('settings-header')).toHaveTextContent('Settings');
    expect(
      screen.getByRole('button', { name: 'Close settings' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('settings-nav-scroll')).toHaveClass(
      'overflow-y-auto',
    );
    expect(screen.getByTestId('settings-content-scroll')).toHaveClass(
      'overflow-y-auto',
    );
  });

  it('filters the settings navigation from the sidebar search', async () => {
    installApi();
    render(<SettingsPanel />);

    const search = await screen.findByTestId('settings-search');
    fireEvent.change(search, { target: { value: 'appear' } });

    expect(screen.getByTestId('settings-nav-appearance')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-nav-general')).toBeNull();

    fireEvent.change(search, { target: { value: 'not a real section' } });
    expect(screen.getByText(/No settings match/)).toBeInTheDocument();
  });

  it('shows and changes the Harness root directory', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-advanced'));
    expect(await screen.findByTestId('advanced-root-directory')).toHaveValue(
      '/Users/test/harness',
    );

    fireEvent.click(screen.getByTestId('advanced-root-browse'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('app:setRootDirectory', {
        path: '/Volumes/Work/harness',
      }),
    );
    expect(screen.getByTestId('advanced-root-directory')).toHaveValue(
      '/Volumes/Work/harness',
    );
  });

  it('confirms and requests a development data reset', async () => {
    const { api } = installApi();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-advanced'));
    fireEvent.click(
      await screen.findByTestId('advanced-reset-development-data'),
    );

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'app:resetDevelopmentData',
        undefined,
      ),
    );
  });

  it('renders values + provenance badges from getEffective/getProvenance', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-git'));

    // A text row shows the effective value.
    const branch = screen.getByTestId('setting-input-git.branchPrefix');
    expect(branch).toHaveValue('agent');

    // Provenance badge reflects the supplying layer.
    const row = screen.getByTestId('setting-row-git.branchPrefix');
    expect(
      row.querySelector('[data-testid="provenance-badge"]'),
    ).toHaveAttribute('data-layer', 'user');
    // A leaf with no provenance entry falls back to `default`.
    const mergeRow = screen.getByTestId('setting-row-git.mergeStrategy');
    expect(
      mergeRow.querySelector('[data-testid="provenance-badge"]'),
    ).toHaveAttribute('data-layer', 'default');
  });

  it('offers login again and logout for an expired GitHub CLI session', async () => {
    const { api } = installApi([], EFFECTIVE, {
      accounts: [{ id: 'gh-1', login: 'octo', kind: 'github' }],
      cli: {
        available: true,
        authenticated: false,
        login: 'octo',
        message: 'The token is invalid.',
      },
    });
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-git'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Log in again' }),
    );
    expect(
      await screen.findByTestId('settings-login-terminal'),
    ).toHaveTextContent('github');

    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('github:logoutGhCli', undefined),
    );
  });

  it('shows the token form only when personal access token auth is selected', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-git'));
    expect(screen.queryByTestId('github-settings-token-input')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Use personal access token authentication',
      }),
    );
    expect(screen.getByTestId('github-settings-token-input')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: 'Use GitHub CLI authentication' }),
    );
    expect(screen.queryByTestId('github-settings-token-input')).toBeNull();
  });

  it('renders model defaults without offering a global plan-mode default', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-models'));

    expect(screen.getByTestId('models-default-model')).toHaveValue(
      'claude-opus-5-5',
    );
    expect(screen.getByTestId('models-default-model')).toHaveTextContent(
      'GPT-5.6 Sol',
    );
    expect(screen.getByTestId('models-review-effort')).toHaveValue('high');
    fireEvent.change(screen.getByTestId('models-default-model'), {
      target: { value: 'codex-gpt-5-6-sol' },
    });
    expect(window.localStorage.getItem('harness:model-preferences')).toContain(
      'codex-gpt-5-6-sol',
    );
    expect(screen.queryByTestId('models-plan-mode')).not.toBeInTheDocument();
    expect(screen.queryByText('Default to plan mode')).not.toBeInTheDocument();
  });

  it('labels harness settings as Agents and shows detected agent status', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-agents'));

    expect(
      await screen.findByTestId('settings-section-agents'),
    ).toHaveTextContent('Agents');
    expect(screen.getByTestId('agent-tab-claude_code')).toHaveTextContent(
      'Claude Code',
    );
    expect(screen.getByTestId('agent-connection-status')).toHaveTextContent(
      'Connected',
    );
    expect(screen.getByTestId('agent-auth-cli')).toHaveTextContent('CLI');
    expect(screen.getByTestId('agent-auth-api_key')).toHaveTextContent(
      'API Key',
    );
    expect(screen.getByTestId('agent-auth-cli')).toHaveAttribute(
      'data-selected',
      'true',
    );
    expect(screen.getByTestId('agent-auth-api_key')).toHaveAttribute(
      'data-selected',
      'false',
    );
    expect(screen.queryByTestId('agent-tab-opencode')).toBeNull();
    expect(screen.queryByText('Harnesses')).toBeNull();
    expect(
      screen.getByTestId('setting-input-agent.claudeCodeIdleWatchdogMinutes'),
    ).toHaveValue(10);
    expect(
      screen.queryByTestId('setting-input-agent.codexIdleWatchdogMinutes'),
    ).toBeNull();
    const cliDetails = screen.getByTestId('agent-cli-details');
    expect(cliDetails).toHaveTextContent('anthropic');
    expect(cliDetails).toHaveTextContent('Max');
    expect(cliDetails).toHaveTextContent('Claude login');
    expect(cliDetails).toHaveTextContent('person@example.com');
    fireEvent.click(screen.getByTestId('agent-cli-relogin'));
    expect(screen.getByTestId('settings-login-terminal')).toHaveTextContent(
      'claude:cli',
    );
  });

  it('shows connected Codex CLI account details and can run login again', async () => {
    installApi([], EFFECTIVE, {
      agents: [
        {
          id: 'codex',
          capabilities: {
            supportsResume: true,
            supportsMcp: true,
            supportsPlanMode: true,
            rawTerminalFallback: true,
          },
          detect: {
            installed: true,
            authenticated: true,
            version: '0.145.0',
            authMethod: 'cli',
            providerLabel: 'openai',
            planLabel: 'Plus',
            authLabel: 'ChatGPT login',
            accountLabel: 'person@example.com',
          },
        },
      ],
    });
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    fireEvent.click(screen.getByTestId('agent-tab-codex'));

    expect(
      screen.getByTestId('setting-input-agent.codexIdleWatchdogMinutes'),
    ).toHaveValue(10);
    expect(
      screen.queryByTestId('setting-input-agent.claudeCodeIdleWatchdogMinutes'),
    ).toBeNull();

    expect(screen.getByTestId('agent-connection-status')).toHaveTextContent(
      'Connected',
    );
    const details = screen.getByTestId('agent-cli-details');
    expect(details).toHaveTextContent('openai');
    expect(details).toHaveTextContent('Plus');
    expect(details).toHaveTextContent('ChatGPT login');
    expect(details).toHaveTextContent('person@example.com');
    expect(screen.getByTestId('agent-cli-relogin')).toHaveTextContent(
      'Run codex login',
    );
  });

  it('offers auto-compact presets only for Claude and persists the user selection', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    const id = 'setting-input-agent.claudeAutoCompactWindow';
    const select = await screen.findByTestId(id);
    expect(select).toHaveValue('inherit');
    fireEvent.change(select, { target: { value: '400k' } });
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'agent.claudeAutoCompactWindow',
        value: '400k',
      }),
    );
    fireEvent.click(screen.getByTestId('agent-tab-codex'));
    expect(screen.queryByTestId(id)).not.toBeInTheDocument();
  });

  it('writes independent Claude Code and Codex idle watchdog overrides', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    fireEvent.change(
      screen.getByTestId('setting-input-agent.claudeCodeIdleWatchdogMinutes'),
      { target: { value: '45' } },
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'agent.claudeCodeIdleWatchdogMinutes',
        value: 45,
      }),
    );

    fireEvent.click(screen.getByTestId('agent-tab-codex'));
    fireEvent.change(
      screen.getByTestId('setting-input-agent.codexIdleWatchdogMinutes'),
      { target: { value: '60' } },
    );
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'agent.codexIdleWatchdogMinutes',
        value: 60,
      }),
    );
  });

  it('shows the active Codex method and can switch to CLI auth', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    fireEvent.click(screen.getByTestId('agent-tab-codex'));

    expect(screen.getByTestId('agent-connection-status')).toHaveTextContent(
      'Connected',
    );
    expect(screen.getByTestId('agent-auth-api_key')).toHaveAttribute(
      'data-selected',
      'true',
    );
    expect(screen.getByTestId('agent-auth-cli')).toHaveAttribute(
      'data-selected',
      'false',
    );
    expect(screen.getByTestId('agent-api-key-details')).toHaveTextContent(
      'OpenAI API',
    );
    fireEvent.click(screen.getByRole('button', { name: 'View API key' }));
    expect(await screen.findByText('sk-openai-revealed-C0DX')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide API key' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit API key' }));
    expect(screen.getByLabelText('OpenAI API key')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete API key' }));
    await waitFor(() =>
      expect(window.api.invoke).toHaveBeenCalledWith(
        'agent:deleteCodexApiKey',
        undefined,
      ),
    );

    fireEvent.click(screen.getByTestId('agent-auth-cli'));
    expect(screen.queryByTestId('settings-login-terminal')).toBeNull();
    expect(screen.getByTestId('agent-connection-status')).toHaveTextContent(
      'CLI not authenticated',
    );
    fireEvent.click(screen.getByTestId('agent-auth-login'));
    const terminal = screen.getByTestId('settings-login-terminal');
    expect(terminal).toHaveTextContent('codex:cli');
    expect(
      screen
        .getByTestId('agent-auth-api_key')
        .compareDocumentPosition(terminal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByTestId('agent-auth-login').compareDocumentPosition(terminal) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows connected Claude API-key details without exposing the key', async () => {
    installApi([], EFFECTIVE, {
      agents: [
        {
          id: 'claude_code',
          capabilities: {
            supportsResume: true,
            supportsMcp: true,
            supportsPlanMode: true,
            rawTerminalFallback: true,
          },
          detect: {
            installed: true,
            authenticated: true,
            version: '2.1.220',
            authMethod: 'api_key',
            credentialHint: 'LI0A',
          },
        },
      ],
    });
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-agents'));

    expect(screen.getByTestId('agent-connection-status')).toHaveTextContent(
      'Connected',
    );
    const details = screen.getByTestId('agent-api-key-details');
    expect(details).toHaveTextContent('2.1.220');
    expect(details).toHaveTextContent('Anthropic API');
    expect(details).toHaveTextContent('API key');
    expect(details).toHaveTextContent('••••••••LI0A');
    expect(details).not.toHaveTextContent('sk-ant-');

    fireEvent.click(screen.getByRole('button', { name: 'View API key' }));
    expect(await screen.findByText('sk-ant-revealed-secret-LI0A')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide API key' }));
    expect(screen.getByTestId('agent-api-key-value')).toHaveTextContent(
      '••••••••LI0A',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit API key' }));
    const input = screen.getByLabelText('Anthropic API key');
    fireEvent.change(input, {
      target: { value: 'sk-ant-replacement-key-value' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(window.api.invoke).toHaveBeenCalledWith('agent:setClaudeApiKey', {
        apiKey: 'sk-ant-replacement-key-value',
      }),
    );

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete API key' }));
    await waitFor(() =>
      expect(window.api.invoke).toHaveBeenCalledWith(
        'agent:deleteClaudeApiKey',
        undefined,
      ),
    );
  });

  it('shows Cursor as CLI-only', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    fireEvent.click(screen.getByTestId('agent-tab-cursor'));

    expect(screen.getByTestId('agent-auth-cli')).toHaveAttribute(
      'data-selected',
      'true',
    );
    expect(screen.getByTestId('agent-auth-api_key')).toBeDisabled();
    expect(screen.getByTestId('agent-auth-api_key')).toHaveTextContent(
      'Not supported by the Cursor CLI',
    );
  });
});

describe('SettingsPanel writes', () => {
  it('persists folder reuse through the existing project settings channel', async () => {
    const { api } = installApi();
    render(<SettingsPanel initialProjectId="project-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add folder' }));
    fireEvent.change(screen.getByLabelText('Folder 1'), {
      target: { value: 'node_modules' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save folder reuse' }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'workspace.reuseFolders',
        value: [{ path: 'node_modules', mode: 'clone' }],
      }),
    );
  });

  it('opens directly on the requested project Actions settings', async () => {
    installApi();
    render(<SettingsPanel initialProjectId="project-1" />);

    expect(
      await screen.findByTestId('repo-settings-content'),
    ).toHaveTextContent('Harness');
    expect(screen.getByRole('button', { name: 'Projects' })).toHaveClass(
      'border-fg-1',
    );
    expect(screen.getByTestId('repo-project-project-1')).toHaveClass('bg-bg-4');
    expect(screen.getByTestId('repo-settings-tab-scripts')).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('keeps worker roles off by default, probes CLIs only on request, and stores delegation locally', async () => {
    const { api } = installApi();
    render(<SettingsPanel initialProjectId="project-1" />);

    fireEvent.click(await screen.findByTestId('repo-settings-tab-delegation'));
    expect(
      screen.getByRole('switch', { name: 'Enable bulk reader' }),
    ).not.toBeChecked();
    expect(
      screen.getByRole('switch', { name: 'Enable code writer' }),
    ).not.toBeChecked();
    expect(screen.getByLabelText('Bulk reader provider')).toHaveValue('gemini');
    expect(screen.getByLabelText('Code writer provider')).toHaveValue('kimi');
    expect(screen.getAllByText(/Not checked/)).toHaveLength(2);
    expect(api.invoke).not.toHaveBeenCalledWith(
      'delegation:providers',
      undefined,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Recheck CLIs' }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith(
        'delegation:providers',
        undefined,
      ),
    );
    expect(
      await screen.findByText(
        'CLI available; authentication is checked on the first worker call.',
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: 'Enable bulk reader' }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:setProjectLayer', {
        projectId: 'project-1',
        keyPath: 'delegation.bulkReader.enabled',
        value: true,
        layer: 'project-local',
      }),
    );
  });

  it('shows the active ACLI Jira Cloud account without exposing credentials', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-integrations'));

    expect(await screen.findByTestId('jira-auth-panel')).toHaveTextContent(
      'https://example.atlassian.net',
    );
    expect(screen.getByTestId('jira-auth-panel')).toHaveTextContent(
      'engineer@example.com',
    );
    expect(screen.getByTestId('jira-login')).toHaveTextContent('Sign in again');
  });

  it('preserves the Electron Jira refresh, terminal, busy state, errors and post-logout status read', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);
    const nav = await screen.findByTestId('settings-nav-integrations');
    expect(api.invoke).not.toHaveBeenCalledWith('jira:cliStatus', undefined);
    fireEvent.click(nav);
    const login = await screen.findByTestId('jira-login');
    expect(screen.queryByTestId('offline-integrations')).toBeNull();
    fireEvent.click(login);
    expect(screen.getByTestId('settings-login-terminal')).toHaveTextContent(
      'jira:default',
    );
    const refresh = screen.getByTestId('jira-auth-refresh');
    const logout = screen.getByTestId('jira-logout');
    api.invoke.mockRejectedValueOnce(new Error('fixture unavailable'));
    fireEvent.click(refresh);
    for (const button of [login, refresh, logout])
      expect(button).toBeDisabled();
    expect(await screen.findByTestId('jira-auth-error')).toHaveTextContent(
      'fixture unavailable',
    );
    api.invoke
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ available: false, authenticated: false });
    fireEvent.click(logout);
    expect(
      await screen.findByRole('link', { name: 'Install ACLI' }),
    ).toBeVisible();
    expect(screen.queryByTestId('jira-auth-error')).toBeNull();
    expect(api.invoke.mock.calls.slice(-2)).toEqual([
      ['jira:logout', undefined],
      ['jira:cliStatus', undefined],
    ]);
  });

  it('validates and saves repository Jira project keys', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-jira'));
    fireEvent.change(screen.getByTestId('jira-project-keys'), {
      target: { value: 'team, dev2' },
    });
    fireEvent.click(screen.getByTestId('jira-project-keys-save'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'jira.projectKeys',
        value: ['TEAM', 'DEV2'],
      }),
    );
  });

  it('adds repository Jira statuses and saves their assigned colors', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-jira'));
    expect(screen.getByTestId('jira-status-color-1')).toHaveValue('orange');
    expect(screen.getByTestId('jira-status-color-2')).toHaveValue('teal');

    fireEvent.click(screen.getByTestId('jira-status-add'));
    fireEvent.change(screen.getByTestId('jira-status-name-3'), {
      target: { value: 'UX Review' },
    });
    fireEvent.change(screen.getByTestId('jira-status-color-3'), {
      target: { value: 'pink' },
    });
    fireEvent.click(screen.getByTestId('jira-status-colors-save'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'jira.statusColors',
        value: [
          { status: 'To Do', color: 'gray' },
          { status: 'Ready For QA', color: 'orange' },
          { status: 'On QA', color: 'teal' },
          { status: 'UX Review', color: 'pink' },
        ],
      }),
    );
  });

  it('rejects duplicate Jira status names ignoring capitalization', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-jira'));
    fireEvent.click(screen.getByTestId('jira-status-add'));
    fireEvent.change(screen.getByTestId('jira-status-name-3'), {
      target: { value: 'to do' },
    });
    fireEvent.click(screen.getByTestId('jira-status-colors-save'));

    expect(screen.getByTestId('jira-status-colors-error')).toHaveTextContent(
      'Each Jira status name must be unique.',
    );
  });

  it('validates and saves repository Jira detail-field mappings', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-jira'));
    fireEvent.click(screen.getByTestId('jira-custom-field-add'));
    fireEvent.change(screen.getByTestId('jira-custom-field-id-0'), {
      target: { value: 'customfield_10482' },
    });
    fireEvent.change(screen.getByTestId('jira-custom-field-label-0'), {
      target: { value: 'Acceptance Criteria' },
    });
    fireEvent.change(screen.getByTestId('jira-custom-field-section-0'), {
      target: { value: 'key-details' },
    });
    fireEvent.click(screen.getByTestId('jira-custom-fields-save'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'jira.customFields',
        value: [
          {
            fieldId: 'customfield_10482',
            label: 'Acceptance Criteria',
            section: 'key-details',
          },
        ],
      }),
    );
  });

  it('removes an existing repository Jira detail-field mapping', async () => {
    const projectEffective = structuredClone(EFFECTIVE);
    projectEffective.jira.customFields = [
      {
        fieldId: 'customfield_10482',
        label: 'Acceptance Criteria',
        section: 'key-details',
      },
    ];
    const { api } = installApi([], projectEffective);
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-jira'));
    expect(screen.getByTestId('jira-custom-field-id-0')).toHaveValue(
      'customfield_10482',
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Acceptance Criteria' }),
    );
    expect(screen.queryByTestId('jira-custom-field-id-0')).toBeNull();
    fireEvent.click(screen.getByTestId('jira-custom-fields-save'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'jira.customFields',
        value: [],
      }),
    );
  });

  it('rejects unsafe Jira detail-field IDs before saving', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-jira'));
    fireEvent.click(screen.getByTestId('jira-custom-field-add'));
    fireEvent.change(screen.getByTestId('jira-custom-field-id-0'), {
      target: { value: '--fields' },
    });
    fireEvent.change(screen.getByTestId('jira-custom-field-label-0'), {
      target: { value: 'Unsafe' },
    });
    fireEvent.click(screen.getByTestId('jira-custom-fields-save'));

    expect(screen.getByTestId('jira-custom-fields-error')).toHaveTextContent(
      'Use customfield_N IDs',
    );
    expect(api.invoke).not.toHaveBeenCalledWith(
      'settings:setProject',
      expect.objectContaining({ keyPath: 'jira.customFields' }),
    );
  });

  it('separates repository scripts from project knowledge with top tabs', async () => {
    installApi();
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));

    const scriptsTab = await screen.findByTestId('repo-settings-tab-scripts');
    const knowledgeTab = screen.getByTestId('repo-settings-tab-knowledge');
    expect(scriptsTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('repo-setup-script')).toBeTruthy();
    expect(
      screen.queryByRole('switch', { name: 'Enable project knowledge wiki' }),
    ).toBeNull();

    fireEvent.click(knowledgeTab);

    expect(knowledgeTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('repo-setup-script')).toBeNull();
    expect(
      screen.getByRole('switch', { name: 'Enable project knowledge wiki' }),
    ).toBeTruthy();
  });

  it('imports an existing knowledge ZIP from the project knowledge tab', async () => {
    const projectEffective = structuredClone(EFFECTIVE);
    projectEffective.knowledge.enabled = true;
    const { api } = installApi([], projectEffective);
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-knowledge'));
    fireEvent.click(await screen.findByTestId('knowledge-import-zip'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('knowledge:importZip', {
        projectId: 'project-1',
      }),
    );
    expect(
      await screen.findByTestId('knowledge-import-message'),
    ).toHaveTextContent('Imported 3 files: 2 new, 1 updated.');
  });

  it('updates the knowledge catalog from project settings', async () => {
    const projectEffective = structuredClone(EFFECTIVE);
    projectEffective.knowledge.enabled = true;
    const { api } = installApi([], projectEffective);
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-knowledge'));
    fireEvent.click(await screen.findByTestId('knowledge-update-catalog'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('knowledge:updateCatalog', {
        projectId: 'project-1',
      }),
    );
    expect(
      await screen.findByTestId('knowledge-catalog-message'),
    ).toHaveTextContent(
      'Catalog updated with 4 pages. Repaired 2 statusless pages.',
    );
  });

  it('disables QMD selection when its CLI is not installed', async () => {
    const projectEffective = structuredClone(EFFECTIVE);
    projectEffective.knowledge.enabled = true;
    installApi([], projectEffective);
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(await screen.findByTestId('repo-settings-tab-knowledge'));

    const qmdOption = screen.getByRole('option', {
      name: 'QMD (not installed)',
    }) as HTMLOptionElement;
    expect(qmdOption.disabled).toBe(true);
  });

  it('lists projects and persists all repository script controls', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    expect(await screen.findByText('/src/harness')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Actions' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(
      screen.getByRole('heading', { name: 'Custom actions' }),
    ).toBeTruthy();

    const setup = await screen.findByTestId('repo-setup-script');
    fireEvent.change(setup, { target: { value: 'npm install' } });
    fireEvent.blur(setup);

    fireEvent.change(screen.getByTestId('repo-run-mode'), {
      target: { value: 'concurrent' },
    });
    fireEvent.click(screen.getByTestId('repo-run-add'));

    await waitFor(() => {
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'scripts.setup',
        value: 'npm install',
      });
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'scripts.run_mode',
        value: 'concurrent',
      });
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'scripts.run',
        value: [{ name: 'action-1', command: '' }],
      });
    });
  });

  it('publishes project action updates after scripts are saved', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToProjectActionUpdates(listener);

    try {
      installApi();
      render(<SettingsPanel initialProjectId="project-1" />);

      fireEvent.click(await screen.findByTestId('repo-run-add'));

      await waitFor(() => expect(listener).toHaveBeenCalledWith('project-1'));
    } finally {
      unsubscribe();
    }
  });

  it('persists multiline custom actions without a tinted row background', async () => {
    const projectEffective = structuredClone(EFFECTIVE);
    projectEffective.scripts.run = [
      { name: 'verify', label: 'Verify', command: 'npm run lint' },
    ];
    const { api } = installApi([], projectEffective);
    render(<SettingsPanel initialProjectId="project-1" />);

    const command = await screen.findByTestId('repo-run-command-0');
    expect(command.tagName).toBe('TEXTAREA');
    expect(screen.getByTestId('repo-run-row-0')).not.toHaveClass(
      'bg-surface-well',
    );

    fireEvent.change(command, {
      target: { value: 'npm run lint\nnpm run test\nnpm run build' },
    });
    fireEvent.blur(command);

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'scripts.run',
        value: [
          {
            name: 'verify',
            label: 'Verify',
            command: 'npm run lint\nnpm run test\nnpm run build',
          },
        ],
      }),
    );
  });

  it('persists custom action order after drag and drop', async () => {
    const projectEffective = structuredClone(EFFECTIVE);
    projectEffective.scripts.run = [
      { name: 'api', label: 'Start API', command: 'npm run api' },
      { name: 'web', label: 'Start Web', command: 'npm run web' },
      { name: 'test', label: 'Run tests', command: 'npm test' },
    ];
    const { api } = installApi([], projectEffective);
    render(<SettingsPanel initialProjectId="project-1" />);

    const dataTransfer = {
      dropEffect: 'move',
      effectAllowed: 'move',
      setData: vi.fn(),
      getData: vi.fn(),
    };
    const dragHandle = await screen.findByTestId('repo-run-drag-0');
    const dropTarget = screen.getByTestId('repo-run-row-2');

    fireEvent.dragStart(dragHandle, { dataTransfer });
    fireEvent.dragOver(dropTarget, { dataTransfer });
    fireEvent.drop(dropTarget, { dataTransfer });

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:setProject', {
        projectId: 'project-1',
        keyPath: 'scripts.run',
        value: [
          { name: 'web', label: 'Start Web', command: 'npm run web' },
          { name: 'test', label: 'Run tests', command: 'npm test' },
          { name: 'api', label: 'Start API', command: 'npm run api' },
        ],
      }),
    );
  });

  it('writes the delete-worktree-on-archive toggle', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-git'));
    fireEvent.click(
      screen.getByTestId('setting-input-git.deleteWorktreeOnArchive'),
    );

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'git.deleteWorktreeOnArchive',
        value: false,
      }),
    );
  });

  it('keeps Claude browser authority opt-in and writes it only to user settings', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.change(await screen.findByTestId('settings-search'), {
      target: { value: 'Chrome' },
    });
    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    const toggle = await screen.findByRole('switch', {
      name: 'Disable built-in browser',
    });
    expect(toggle).toHaveAccessibleDescription(/Claude in Chrome/);
    expect(toggle).not.toBeChecked();
    fireEvent.keyDown(toggle, { key: ' ' });

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'agent.claudeChromeEnabled',
        value: true,
      }),
    );
  });

  it('invokes settings:set on the user layer when a select changes', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-git'));
    const select = screen.getByTestId('setting-input-git.mergeStrategy');
    fireEvent.change(select, { target: { value: 'rebase' } });

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'git.mergeStrategy',
        value: 'rebase',
      }),
    );
  });

  it('writes a notification toggle (Track G) via settings:set', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    const toggle = await screen.findByTestId(
      'setting-input-notifications.onError',
    );
    fireEvent.click(toggle); // true → false

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'notifications.onError',
        value: false,
      }),
    );
  });

  it('persists and previews a selected completion sound', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    const sound = await screen.findByTestId(
      'setting-input-notifications.completionSound',
    );
    fireEvent.change(sound, { target: { value: 'ping' } });

    await waitFor(() => {
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'notifications.completionSound',
        value: 'ping',
      });
      expect(api.invoke).toHaveBeenCalledWith('notifications:previewSound', {
        sound: 'ping',
      });
    });
  });

  it('writes the selected appearance theme', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-appearance'));
    const theme = await screen.findByTestId('setting-input-appearance.theme');
    fireEvent.change(theme, { target: { value: 'light' } });

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'appearance.theme',
        value: 'light',
      }),
    );
  });

  it('commits a text edit on blur (not per keystroke)', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-git'));
    const input = screen.getByTestId('setting-input-git.branchPrefix');
    fireEvent.change(input, { target: { value: 'feature' } });
    // No write yet — only on blur.
    expect(
      api.invoke.mock.calls.filter((c) => c[0] === 'settings:set'),
    ).toHaveLength(0);

    fireEvent.blur(input);
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'git.branchPrefix',
        value: 'feature',
      }),
    );
  });
});

describe('RunScriptEditor (Track B2)', () => {
  it('adds, edits, and removes a run script via settings:set (whole-array writes)', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-environment'));

    // Add an (empty) run script — a whole-array write appending one entry.
    const add = await screen.findByTestId('scripts-run-add');
    fireEvent.click(add);
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'scripts.run',
        value: [{ name: '', command: '' }],
      }),
    );

    // Fill in name + command, commit on blur — the ENTIRE array is rewritten.
    fireEvent.change(screen.getByTestId('scripts-run-name-0'), {
      target: { value: 'dev' },
    });
    fireEvent.change(screen.getByTestId('scripts-run-command-0'), {
      target: { value: 'npm run dev' },
    });
    fireEvent.blur(screen.getByTestId('scripts-run-command-0'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'scripts.run',
        value: [{ name: 'dev', command: 'npm run dev' }],
      }),
    );

    // Remove it — the array is written back empty.
    fireEvent.click(screen.getByTestId('scripts-run-remove-0'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'scripts.run',
        value: [],
      }),
    );
  });

  it('writes run_mode and an env variable as whole-value writes', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-environment'));

    const mode = await screen.findByTestId('scripts-run-mode');
    fireEvent.change(mode, { target: { value: 'concurrent' } });
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'scripts.run_mode',
        value: 'concurrent',
      }),
    );

    fireEvent.click(screen.getByTestId('env-add'));
    fireEvent.change(screen.getByTestId('env-key-0'), {
      target: { value: 'API_URL' },
    });
    fireEvent.change(screen.getByTestId('env-value-0'), {
      target: { value: 'https://x' },
    });
    fireEvent.blur(screen.getByTestId('env-value-0'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'env',
        value: { API_URL: 'https://x' },
      }),
    );
  });

  it('adds the official Playwright MCP preset as discrete command arguments', async () => {
    const { api } = installApi();
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-environment'));
    fireEvent.click(await screen.findByTestId('mcp-add-playwright'));

    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'mcp',
        value: [
          {
            name: 'playwright',
            command: 'npx',
            args: ['-y', '@playwright/mcp@latest'],
          },
        ],
      }),
    );
  });

  it('edits MCP arguments and environment variables as structured whole-array values', async () => {
    const configured: EffectiveSettings = {
      ...EFFECTIVE,
      mcp: [{ name: 'custom', command: 'runner' }],
    };
    const { api } = installApi([], EFFECTIVE, {}, configured);
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-environment'));

    fireEvent.click(await screen.findByTestId('mcp-arg-add-0'));
    fireEvent.change(screen.getByTestId('mcp-arg-0-0'), {
      target: { value: '--headless' },
    });
    fireEvent.blur(screen.getByTestId('mcp-arg-0-0'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'mcp',
        value: [{ name: 'custom', command: 'runner', args: ['--headless'] }],
      }),
    );

    fireEvent.click(screen.getByTestId('mcp-env-add-0'));
    fireEvent.change(screen.getByTestId('mcp-env-key-0-0'), {
      target: { value: 'TOKEN' },
    });
    fireEvent.change(screen.getByTestId('mcp-env-value-0-0'), {
      target: { value: 'secret' },
    });
    fireEvent.blur(screen.getByTestId('mcp-env-value-0-0'));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('settings:set', {
        layer: 'user',
        keyPath: 'mcp',
        value: [
          {
            name: 'custom',
            command: 'runner',
            args: ['--headless'],
            env: { TOKEN: 'secret' },
          },
        ],
      }),
    );
  });

  it('masks MCP environment values until the user explicitly reveals them', async () => {
    const configured: EffectiveSettings = {
      ...EFFECTIVE,
      mcp: [
        {
          name: 'private-server',
          command: 'runner',
          env: { TOKEN: 'sensitive-value' },
        },
      ],
    };
    installApi([], EFFECTIVE, {}, configured);
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-environment'));
    const value = await screen.findByTestId('mcp-env-value-0-0');
    expect(value).toHaveAttribute('type', 'password');

    fireEvent.click(
      screen.getByRole('button', { name: 'Show value for TOKEN' }),
    );
    expect(value).toHaveAttribute('type', 'text');

    fireEvent.click(
      screen.getByRole('button', { name: 'Hide value for TOKEN' }),
    );
    expect(value).toHaveAttribute('type', 'password');
  });

  it('masks a different secret that shifts into a previously revealed row index', async () => {
    const configured: EffectiveSettings = {
      ...EFFECTIVE,
      mcp: [
        {
          name: 'private-server',
          command: 'runner',
          env: { FIRST_TOKEN: 'first-secret', SECOND_TOKEN: 'second-secret' },
        },
      ],
    };
    installApi([], EFFECTIVE, {}, configured);
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-environment'));
    const first = await screen.findByTestId('mcp-env-value-0-0');
    fireEvent.click(
      screen.getByRole('button', { name: 'Show value for FIRST_TOKEN' }),
    );
    expect(first).toHaveAttribute('type', 'text');

    fireEvent.click(screen.getByTestId('mcp-env-remove-0-0'));

    const shifted = screen.getByTestId('mcp-env-value-0-0');
    expect(shifted).toHaveValue('second-secret');
    expect(shifted).toHaveAttribute('type', 'password');
  });

  it('rejects duplicate MCP environment keys without collapsing them into a write', async () => {
    const configured: EffectiveSettings = {
      ...EFFECTIVE,
      mcp: [
        {
          name: 'private-server',
          command: 'runner',
          env: { TOKEN: 'first' },
        },
      ],
    };
    const { api } = installApi([], EFFECTIVE, {}, configured);
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-environment'));
    fireEvent.click(await screen.findByTestId('mcp-env-add-0'));
    const writesAfterAdd = api.invoke.mock.calls.filter(
      ([channel]) => channel === 'settings:set',
    ).length;

    const duplicate = screen.getByTestId('mcp-env-key-0-1');
    fireEvent.change(duplicate, { target: { value: 'TOKEN' } });
    fireEvent.blur(duplicate);

    expect(await screen.findByTestId('mcp-env-error-0')).toHaveTextContent(
      'TOKEN',
    );
    expect(
      api.invoke.mock.calls.filter(([channel]) => channel === 'settings:set'),
    ).toHaveLength(writesAfterAdd);
  });
});

describe('SettingsPanel validation issues banner', () => {
  it('surfaces settings:getIssues rows and hides them on dismiss', async () => {
    const issues: SettingsIssue[] = [
      {
        file: '/home/u/.config/harness/settings.toml',
        keyPath: 'git.mergeStrategy',
        message: 'Invalid enum value',
      },
    ];
    installApi(issues);
    render(<SettingsPanel />);

    // The banner lists the offending file + key + message.
    const banner = await screen.findByTestId('settings-issues');
    expect(banner).toHaveTextContent('git.mergeStrategy');
    expect(banner).toHaveTextContent('Invalid enum value');

    // Dismiss removes the banner.
    fireEvent.click(screen.getByTestId('settings-issues-dismiss'));
    await waitFor(() =>
      expect(screen.queryByTestId('settings-issues')).toBeNull(),
    );
  });

  it('renders no banner when every layer parsed cleanly', async () => {
    installApi([]);
    render(<SettingsPanel />);
    await screen.findByTestId('setting-input-notifications.onError');
    expect(screen.queryByTestId('settings-issues')).toBeNull();
  });
});

describe('SettingsPanel settings:changed subscription', () => {
  it('refetches on settings:changed and unsubscribes on unmount', async () => {
    const { api, listeners, unsubscribe } = installApi();
    const { unmount } = render(<SettingsPanel />);

    await screen.findByTestId('setting-input-notifications.onError');
    const before = api.invoke.mock.calls.filter(
      (c) => c[0] === 'settings:getEffective',
    ).length;

    listeners['settings:changed']?.forEach((cb) => cb({}));
    await waitFor(() => {
      const after = api.invoke.mock.calls.filter(
        (c) => c[0] === 'settings:getEffective',
      ).length;
      expect(after).toBeGreaterThan(before);
    });

    expect(unsubscribe).not.toHaveBeenCalled();
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
