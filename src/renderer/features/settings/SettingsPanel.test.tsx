// SettingsPanel test (Phase 6, Track B/G). Runs under jsdom with a stubbed `window.api`
// (the only main-process access point), mirroring ChecksPanel.test.tsx so the real
// `@renderer/ipc` funnel + real components run.
//
// Covers: rows render effective values + provenance badges from getEffective/
// getProvenance; a select edit invokes `settings:set` on the user layer; a notification
// toggle (Track G) writes `[notifications]`; a text edit commits on blur; and the
// `settings:changed` subscription refetches then is torn down on unmount.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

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
import { subscribeToProjectActionUpdates } from '../terminal/projectActionUpdates';
import type { ControlGrant, HarnessInfo } from '@shared/ipc';
import type {
  EffectiveSettings,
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
  delete (window as unknown as { api?: unknown }).api;
});

describe('SettingsPanel rendering', () => {
  it('edits just one CLI key by identity and revision without extending its lifetime', async () => {
    const { api } = installApi();
    const grants: ControlGrant[] = ['abcdefgh-123', 'zyxwvuts-123'].map(
      (clientId) => ({
        clientId,
        label: 'Automation',
        projectIds: ['project-1'],
        projectNames: { 'project-1': 'Demo repo' },
        scopes: ['submit'],
        availableActions: ['chat.send'],
        expiresAt: Date.now() - 1,
        lifetime: 'until-revoked',
        revision: 4,
        policy: { version: 1, mode: 'ask', actions: [] },
      }),
    );
    const original = api.invoke.getMockImplementation()!;
    api.invoke.mockImplementation((channel: string, ...rest: unknown[]) => {
      if (channel === 'control:manage')
        return Promise.resolve({
          enabled: true,
          installed: true,
          clients: grants,
        });
      if (channel === 'control:grants') return Promise.resolve(grants);
      if (channel === 'control:updateGrant')
        return Promise.resolve({
          ...grants[1],
          revision: 5,
          policy: { version: 1, mode: 'custom', actions: ['chat.send'] },
        });
      return original(channel, ...rest);
    });
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByTestId('settings-nav-advanced'));
    const buttons = await screen.findAllByRole('button', {
      name: /manage permissions/i,
    });
    expect(buttons).toHaveLength(2);
    expect(screen.getAllByText(/until revoked/i).length).toBeGreaterThanOrEqual(
      2,
    );
    fireEvent.click(buttons[1]!);
    expect(
      await screen.findByRole('radio', { name: /ask each time/i }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /custom/i }));
    expect(
      screen.queryByRole('checkbox', { name: /create workspaces/i }),
    ).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /send messages/i }));
    fireEvent.click(screen.getByRole('button', { name: /save permissions/i }));
    await waitFor(() =>
      expect(api.invoke).toHaveBeenCalledWith('control:updateGrant', {
        clientId: 'zyxwvuts-123',
        expectedRevision: 4,
        policy: { version: 1, mode: 'custom', actions: ['chat.send'] },
      }),
    );
  });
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
      accounts: [
        { id: 'gh-1', login: 'octo', kind: 'github' },
        { id: 'gh-2', login: 'octo', kind: 'github' },
      ],
      cli: {
        available: true,
        authenticated: false,
        login: 'octo',
        message: 'The token is invalid.',
      },
    });
    render(<SettingsPanel />);

    fireEvent.click(await screen.findByTestId('settings-nav-git'));
    expect(await screen.findByText('Saved GitHub account')).toBeTruthy();
    expect(screen.getByText('octo')).toBeTruthy();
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

    fireEvent.click(await screen.findByTestId('settings-nav-agents'));
    const toggle = await screen.findByTestId(
      'setting-input-agent.claudeChromeEnabled',
    );
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);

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
