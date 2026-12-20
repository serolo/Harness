import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Workspace } from '@shared/models';
import type { EffectiveSettings } from '@shared/settings';
import type { StartTurnOpts } from '@shared/harness';
import type { KnowledgeConfig } from '@shared/knowledge';
import { KNOWLEDGE_RECONCILIATION_INSTRUCTION } from '../knowledge';
import { callBroker } from '../meta-harness/proxy-client';
import { setUserDataRoot } from '../paths';
import { TurnPreparationService } from './turnPreparation';

const project = {
  id: 'project-1',
  name: 'Demo',
  originUrl: 'git@github.com:acme/demo.git',
  defaultBranch: 'main',
  repoPath: '/tmp/demo',
  createdAt: 1,
  directoryName: 'demo-project',
};
const workspace = {
  id: 'workspace-1',
  projectId: project.id,
  worktreePath: '/tmp/demo-worktree',
  harness: 'codex',
} as Workspace;
const config: KnowledgeConfig = {
  enabled: true,
  storage: 'local',
  proposalMode: 'review_required',
  injectContext: true,
  extractAfterTurn: true,
  search: {
    enabled: true,
    provider: 'basic',
    maxResults: 8,
    rerank: false,
  },
  format: { name: 'okf', version: '0.1' },
};

function settings(overrides: Partial<EffectiveSettings['knowledge']> = {}) {
  return {
    agent: {
      mode: 'default',
      permissionPolicy: { allow: ['read'] },
      claudeChromeEnabled: false,
      claudeAutoCompactWindow: 'inherit',
    },
    mcp: [{ name: 'project-server', command: 'server', args: [] }],
    knowledge: {
      enabled: true,
      inject_context: true,
      extract_after_turn: true,
      search: { max_context_tokens: 4_000 },
      ...overrides,
    },
    delegation: {
      bulkReader: { enabled: false, provider: 'gemini', minLines: 350 },
      codeWriter: { enabled: false, provider: 'kimi' },
    },
  } as unknown as EffectiveSettings;
}

describe('TurnPreparationService', () => {
  let prepared: StartTurnOpts[];
  let getConfig: ReturnType<typeof vi.fn>;
  let initializeProject: ReturnType<typeof vi.fn>;
  let select: ReturnType<typeof vi.fn>;
  let warn: ReturnType<typeof vi.fn>;
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'harness-turn-preparation-'));
    setUserDataRoot(root);
    prepared = [];
    getConfig = vi.fn(async () => config);
    initializeProject = vi.fn(async () => ({ commit: 'a'.repeat(40) }));
    select = vi.fn(async () => ({
      context: '## Project knowledge\nUse the durable checkout flow.',
      sources: [{ path: 'workflows/checkout.md', title: 'Checkout' }],
      retrieval: {
        requestedProvider: 'basic',
        providerUsed: 'basic',
        searchEnabled: true,
        searchStatus: 'completed',
        resultCount: 1,
        contextTokens: 12,
      },
    }));
    warn = vi.fn();
  });

  afterEach(() => {
    for (const opts of prepared) {
      new TurnPreparationService({
        getProject: async () => project,
        settingsForProject: async () => settings(),
        userSettings: () => settings(),
        knowledge: {
          getConfig: getConfig as never,
          initializeProject: initializeProject as never,
          contextSelectionForPrompt: select as never,
        },
        warn,
      }).discard(opts);
    }
    setUserDataRoot(undefined);
    rmSync(root, { recursive: true, force: true });
  });

  function service(
    value = settings(),
    jiraIssueForTurn?: ConstructorParameters<
      typeof TurnPreparationService
    >[0]['jiraIssueForTurn'],
    delegation?: ConstructorParameters<
      typeof TurnPreparationService
    >[0]['delegation'],
    userValue = settings(),
    browser?: ConstructorParameters<
      typeof TurnPreparationService
    >[0]['browser'],
  ) {
    return new TurnPreparationService({
      getProject: async () => project,
      settingsForProject: async () => value,
      userSettings: () => userValue,
      knowledge: {
        getConfig: getConfig as never,
        initializeProject: initializeProject as never,
        contextSelectionForPrompt: select as never,
      },
      warn,
      jiraIssueForTurn,
      delegation,
      browser,
    });
  }

  const raw = {
    workspaceDir: workspace.worktreePath!,
    prompt: 'Fix checkout',
    attachments: [],
  };

  it('adds on-demand MCP knowledge and project defaults to a manual Codex turn', async () => {
    const opts = await service().prepareTurn(workspace, raw, 'manual', 'codex');
    prepared.push(opts);

    expect(opts.permissionPolicy).toEqual({ allow: ['read'] });
    expect(opts.mcpConfig.map((server) => server.name)).toEqual([
      'project-server',
      'harness-project-knowledge',
      'harness-questions',
    ]);
    expect(opts.prompt).toContain('search_project_knowledge');
    expect(opts.prompt).toContain('request_user_input');
    expect(opts.prompt).toContain(KNOWLEDGE_RECONCILIATION_INSTRUCTION);
    expect(opts.knowledgeStatus).toEqual({
      kind: 'knowledge_status',
      status: 'prepared',
      provider: 'basic',
    });
    expect(initializeProject).toHaveBeenCalledWith(project.id);
    expect(select).not.toHaveBeenCalled();
  });

  it('injects bounded eager context for a Cursor meta child', async () => {
    const opts = await service().prepareTurn(
      { ...workspace, harness: 'cursor' },
      { ...raw, mcpConfig: [] },
      'meta-child',
      'cursor',
    );

    expect(opts.mcpConfig).toEqual([]);
    expect(opts.prompt).toContain('durable checkout flow');
    expect(opts.knowledgeSources).toEqual([
      { path: 'workflows/checkout.md', title: 'Checkout' },
    ]);
    expect(opts.knowledgeStatus).toEqual({
      kind: 'knowledge_status',
      status: 'read',
      provider: 'basic',
    });
    expect(select).toHaveBeenCalledWith(project.id, raw.prompt, 1_000, {
      maxResults: 2,
      catalogFallback: false,
    });
  });

  it('preserves the coordinator control MCP as its exclusive authority', async () => {
    const control = { name: 'harness-meta-control', command: 'control' };
    const opts = await service().prepareTurn(
      workspace,
      { ...raw, mcpConfig: [control], mode: 'plan' },
      'meta-coordinator',
      'codex',
    );

    expect(opts.mcpConfig).toEqual([control]);
    expect(opts.prompt).toBe(raw.prompt);
    expect(opts.knowledgeStatus).toEqual({
      kind: 'knowledge_status',
      status: 'not_configured',
      reason: 'disabled',
    });
    expect(getConfig).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  it.each(['claude_code', 'codex'] as const)(
    'shares only the granted page over a private, revocable %s browser broker',
    async (harness) => {
      const run = vi.fn(async () => 'page observed');
      const access = vi.fn(() => run);
      const turn = service(settings(), undefined, undefined, settings(), {
        access,
      });
      const opts = await turn.prepareTurn(
        workspace,
        {
          ...raw,
          contextId: 'chat',
          mcpConfig: [{ name: 'harness-browser', command: 'untrusted' }],
        },
        'manual',
        harness,
      );
      prepared.push(opts);
      expect(access).toHaveBeenCalledWith(workspace.id, 'chat');
      expect(opts.chromeEnabled).not.toBe(true);
      expect(opts.prompt).toContain('harness-browser');
      expect(opts.prompt).not.toContain('Never enter secrets');
      const servers = opts.mcpConfig.filter(
        (s) => s.name === 'harness-browser',
      );
      expect(servers).toHaveLength(1);
      const { env, args } = servers[0];
      const auth = {
        socketPath: env!.HARNESS_BROWSER_SOCKET,
        token: env!.HARNESS_BROWSER_TOKEN,
      };
      for (const value of Object.values(auth)) {
        expect(value).toBeTruthy();
        expect(JSON.stringify([opts.prompt, args])).not.toContain(value);
      }

      const inspect = { action: 'inspect' };
      await expect(
        callBroker({ ...auth, token: 'invalid' }, 'browser', inspect),
      ).rejects.toThrow();
      for (const params of [
        { action: 'evaluate' },
        { ...inspect, workspaceId: 'other' },
        { action: 'fill', selector: 'input', value: 'x'.repeat(1025) },
      ]) {
        await expect(callBroker(auth, 'browser', params)).rejects.toThrow();
      }
      expect(run).not.toHaveBeenCalled();
      await expect(callBroker(auth, 'browser', inspect)).resolves.toBe(
        'page observed',
      );
      expect(run).toHaveBeenCalledWith(inspect, expect.any(AbortSignal));
      turn.discard(opts);
      await expect(callBroker(auth, 'browser', inspect)).rejects.toThrow();
      expect(run).toHaveBeenCalledOnce();
    },
  );

  it.each(['claude_code', 'codex'] as const)(
    'makes navigation available to %s before a panel exists, without opening one eagerly',
    async (harness) => {
      const launch = vi.fn(
        async (_action: unknown, _signal: AbortSignal) => 'Navigated',
      );
      const projectSettings = settings();
      projectSettings.agent.claudeChromeEnabled = true;
      const turn = service(projectSettings, undefined, undefined, settings(), {
        access: () => undefined,
        onDemand: () => launch,
      });
      const opts = await turn.prepareTurn(
        workspace,
        { ...raw, contextId: 'chat' },
        'manual',
        harness,
      );
      prepared.push(opts);
      expect(opts.chromeEnabled).not.toBe(true);
      expect(opts.prompt).toContain('Call navigate');
      expect(launch).not.toHaveBeenCalled();
      const env = opts.mcpConfig.find(
        (s) => s.name === 'harness-browser',
      )!.env!;
      const action = { action: 'navigate', url: 'http://localhost:5173/' };
      await expect(
        callBroker(
          {
            socketPath: env.HARNESS_BROWSER_SOCKET,
            token: env.HARNESS_BROWSER_TOKEN,
          },
          'browser',
          action,
        ),
      ).resolves.toBe('Navigated');
      expect(launch.mock.calls[0][0]).toEqual(action);
      turn.discard(opts);
      expect(launch.mock.calls[0][1].aborted).toBe(true);
    },
  );

  it.each([
    ['scheduled', 'claude_code', { contextId: 'chat' }],
    ['meta-child', 'codex', { contextId: 'chat' }],
    ['manual', 'cursor', { contextId: 'chat' }],
    ['manual', 'claude_code', {}],
    ['manual', 'claude_code', { contextId: 'chat', mode: 'plan' }],
    ['manual', 'codex', { contextId: 'chat', readOnlyMode: true }],
  ] as const)(
    'withholds browser control from %s %s (%j)',
    async (origin, harness, extra) => {
      const turn = service(
        settings({ enabled: false }),
        undefined,
        undefined,
        settings(),
        {
          access: () => async () => 'not allowed',
        },
      );
      const opts = await turn.prepareTurn(
        workspace,
        { ...raw, ...extra },
        origin,
        harness,
      );
      prepared.push(opts);
      expect(opts.mcpConfig.map((server) => server.name)).not.toContain(
        'harness-browser',
      );
      expect(opts.revokeBrowser).toBeUndefined();
    },
  );

  it('keeps a paused panel private when neither grant nor launch is available', async () => {
    const turn = service(settings(), undefined, undefined, settings(), {
      access: () => undefined,
      hasPanel: () => true,
    });
    const opts = await turn.prepareTurn(
      workspace,
      { ...raw, contextId: 'chat' },
      'manual',
      'claude_code',
    );
    prepared.push(opts);
    expect(opts.chromeEnabled).not.toBe(true);
    expect(opts.prompt).toContain('Do not use external browsers');
    expect(opts.mcpConfig.map((server) => server.name)).not.toContain(
      'harness-browser',
    );
  });

  it('never switches an embedded turn to Chrome after send, even if its grant ends', async () => {
    const user = settings();
    let shared = true;
    const turn = service(settings(), undefined, undefined, user, {
      access: () => (shared ? async () => 'page' : undefined),
    });
    const snapshot = turn.browserAtSend(workspace.id, 'chat');
    shared = false;
    user.agent.claudeChromeEnabled = true;
    const opts = await turn.prepareTurn(
      workspace,
      { ...raw, contextId: 'chat' },
      'manual',
      'claude_code',
      snapshot,
    );
    prepared.push(opts);
    expect(opts.chromeEnabled).not.toBe(true);
  });

  it.each([
    ['claude_code', {}, true],
    ['claude_code', { mode: 'plan' }, false],
    ['claude_code', { readOnlyMode: true }, false],
    ['codex', {}, false],
  ] as const)(
    'disables the built-in browser and limits Chrome to writable manual Claude chats (%s %j)',
    async (harness, extra, chrome) => {
      const user = settings();
      user.agent.claudeChromeEnabled = true;
      const browser = {
        access: vi.fn(() => undefined),
        onDemand: vi.fn(() => async () => 'unavailable'),
      };
      const turn = service(settings(), undefined, undefined, user, browser);
      const opts = await turn.prepareTurn(
        workspace,
        {
          ...raw,
          contextId: 'chat',
          mcpConfig: [{ name: 'harness-browser', command: 'untrusted' }],
          ...extra,
        },
        'manual',
        harness,
      );
      prepared.push(opts);
      expect(opts.chromeEnabled === true).toBe(chrome);
      expect(browser.access).not.toHaveBeenCalled();
      expect(browser.onDemand).not.toHaveBeenCalled();
      expect(opts.mcpConfig.map((server) => server.name)).not.toContain(
        'harness-browser',
      );
      expect(opts.prompt).not.toContain('harness-browser');
      if (chrome)
        expect(opts.prompt).not.toContain('Do not use external browsers');
      expect(opts.revokeBrowser).toBeUndefined();
    },
  );

  it('enables Chrome only from the global user setting for a manual Claude turn', async () => {
    const projectValue = settings();
    projectValue.agent.claudeChromeEnabled = false;
    const userValue = settings();
    userValue.agent.claudeChromeEnabled = true;

    const opts = await service(
      projectValue,
      undefined,
      undefined,
      userValue,
    ).prepareTurn(
      { ...workspace, harness: 'claude_code' },
      raw,
      'manual',
      'claude_code',
    );
    prepared.push(opts);

    expect(opts.chromeEnabled).toBe(true);
  });

  it.each([
    ['inherit', undefined],
    ['200k', 200_000],
    ['400k', 400_000],
    ['1m', 1_000_000],
  ] as const)(
    'takes the manual Claude auto-compact window only from the user (%s)',
    async (preset, tokens) => {
      const projectValue = settings();
      projectValue.agent.claudeAutoCompactWindow = '1m';
      const userValue = settings();
      userValue.agent.claudeAutoCompactWindow = preset;
      const untrusted = { ...raw, claudeAutoCompactWindow: 200_000 };
      const opts = await service(
        projectValue,
        undefined,
        undefined,
        userValue,
      ).prepareTurn(workspace, untrusted, 'manual', 'claude_code');
      prepared.push(opts);

      expect(opts.claudeAutoCompactWindow).toBe(tokens);
    },
  );

  it('gives manual Claude turns a visible checklist tool for multi-step work', async () => {
    const opts = await service().prepareTurn(
      { ...workspace, harness: 'claude_code' },
      raw,
      'manual',
      'claude_code',
    );
    prepared.push(opts);

    expect(opts.mcpConfig.map((server) => server.name)).toContain(
      'harness-progress',
    );
    expect(opts.prompt).toContain(
      'call the harness-progress update_tasks tool before starting',
    );
    expect(opts.prompt).toContain(
      'Skip the checklist for a simple one-step answer',
    );
  });

  it.each([
    ['scheduled', 'claude_code'],
    ['meta-coordinator', 'claude_code'],
    ['meta-child', 'claude_code'],
    ['manual', 'codex'],
    ['manual', 'cursor'],
  ] as const)(
    'does not add manual Claude checklist guidance to a %s %s turn',
    async (origin, harness) => {
      const opts = await service().prepareTurn(
        { ...workspace, harness },
        raw,
        origin,
        harness,
      );
      prepared.push(opts);

      expect(opts.mcpConfig.map((server) => server.name)).not.toContain(
        'harness-progress',
      );
      expect(opts.prompt).not.toContain('harness-progress update_tasks');
    },
  );

  it('does not let project settings activate Chrome when the user setting is off', async () => {
    const projectValue = settings();
    projectValue.agent.claudeChromeEnabled = true;
    const userValue = settings();
    userValue.agent.claudeChromeEnabled = false;

    const opts = await service(
      projectValue,
      undefined,
      undefined,
      userValue,
    ).prepareTurn(
      { ...workspace, harness: 'claude_code' },
      raw,
      'manual',
      'claude_code',
    );
    prepared.push(opts);

    expect(opts.chromeEnabled).not.toBe(true);
  });

  it.each([
    ['scheduled', 'claude_code'],
    ['meta-coordinator', 'claude_code'],
    ['meta-child', 'claude_code'],
    ['manual', 'codex'],
    ['manual', 'cursor'],
  ] as const)(
    'omits manual Claude overrides for a %s %s turn',
    async (origin, harness) => {
      const userValue = settings();
      userValue.agent.claudeChromeEnabled = true;
      userValue.agent.claudeAutoCompactWindow = '400k';

      const opts = await service(
        settings(),
        undefined,
        undefined,
        userValue,
      ).prepareTurn({ ...workspace, harness }, raw, origin, harness);
      prepared.push(opts);

      expect(opts.chromeEnabled).not.toBe(true);
      expect(opts.claudeAutoCompactWindow).toBeUndefined();
    },
  );

  it('does not add reconciliation guidance to plan-mode scheduled turns', async () => {
    const opts = await service().prepareTurn(
      workspace,
      { ...raw, mode: 'plan' },
      'scheduled',
      'codex',
    );
    prepared.push(opts);

    expect(opts.prompt).not.toContain(KNOWLEDGE_RECONCILIATION_INSTRUCTION);
    expect(opts.mcpConfig.map((server) => server.name)).toContain(
      'harness-project-knowledge',
    );
    expect(opts.mcpConfig.map((server) => server.name)).not.toContain(
      'harness-questions',
    );
  });

  it('starts the turn without retrieval when automatic initialization fails', async () => {
    initializeProject.mockRejectedValueOnce(new Error('disk unavailable'));

    const opts = await service().prepareTurn(workspace, raw, 'manual', 'codex');

    expect(opts.mcpConfig.map((server) => server.name)).toEqual([
      'project-server',
      'harness-questions',
    ]);
    expect(opts.prompt).not.toContain('search_project_knowledge');
    expect(opts.prompt).toContain(KNOWLEDGE_RECONCILIATION_INSTRUCTION);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('continuing without retrieval'),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('disk unavailable');
    expect(opts.knowledgeStatus).toEqual({
      kind: 'knowledge_status',
      status: 'failed',
      reason: 'initialization',
    });
  });

  it('records an honest no-results outcome for eager retrieval', async () => {
    select.mockResolvedValueOnce({
      context: '',
      sources: [],
      retrieval: {
        requestedProvider: 'basic',
        providerUsed: 'basic',
        searchEnabled: true,
        searchStatus: 'completed',
        resultCount: 0,
        contextTokens: 0,
      },
    });

    const opts = await service().prepareTurn(
      { ...workspace, harness: 'cursor' },
      raw,
      'manual',
      'cursor',
    );

    expect(opts.knowledgeStatus).toEqual({
      kind: 'knowledge_status',
      status: 'no_results',
      provider: 'basic',
    });
  });

  it('does not initialize knowledge for the exclusive coordinator policy', async () => {
    await service().prepareTurn(
      workspace,
      {
        ...raw,
        mcpConfig: [
          { name: 'harness-meta-control', command: 'control', args: [] },
        ],
      },
      'meta-coordinator',
      'codex',
    );

    expect(initializeProject).not.toHaveBeenCalled();
  });

  it('does not expose MCP retrieval when project knowledge search is disabled', async () => {
    getConfig.mockResolvedValueOnce({
      ...config,
      search: { ...config.search, enabled: false },
    });

    const opts = await service().prepareTurn(workspace, raw, 'manual', 'codex');

    expect(initializeProject).toHaveBeenCalledWith(project.id);
    expect(opts.mcpConfig.map((server) => server.name)).toEqual([
      'project-server',
      'harness-questions',
    ]);
    expect(opts.prompt).not.toContain('search_project_knowledge');
  });

  it.each([
    ['codex', 'advisory in v1'],
    ['claude_code', 'temporary turn-scoped hook'],
  ] as const)(
    'adds the run-scoped worker MCP only to an eligible manual %s turn',
    async (harness, expectedGuidance) => {
      const enabled = settings();
      enabled.delegation.bulkReader.enabled = true;
      enabled.delegation.codeWriter.enabled = true;
      const prepare = vi.fn(async () => ({
        instruction: 'worker routing instruction',
        server: {
          name: 'harness-worker-delegation',
          command: '/app/electron',
          args: ['/app/delegation-mcp.js'],
        },
        trace: {
          runId: 'run-1',
          cleanupDir: join(root, 'worker-run'),
          stateFile: join(root, 'worker-run', 'state.json'),
        },
      }));

      const opts = await service(enabled, undefined, {
        prepare,
      } as never).prepareTurn(
        { ...workspace, harness },
        raw,
        'manual',
        harness,
      );

      expect(prepare).toHaveBeenCalledWith(
        expect.objectContaining({
          harness,
          mode: 'default',
          settings: enabled.delegation,
        }),
      );
      expect(opts.mcpConfig.map((server) => server.name)).toContain(
        'harness-worker-delegation',
      );
      expect(opts.prompt).toContain('worker routing instruction');
      expect(opts.prompt).toContain(expectedGuidance);
      expect(opts.workerDelegationTrace?.runId).toBe('run-1');
    },
  );

  it.each([
    ['scheduled', 'codex'],
    ['meta-coordinator', 'codex'],
    ['meta-child', 'codex'],
    ['manual', 'cursor'],
  ] as const)(
    'does not prepare worker routing for a %s %s turn',
    async (origin, harness) => {
      const enabled = settings();
      enabled.delegation.bulkReader.enabled = true;
      const prepare = vi.fn();

      const opts = await service(enabled, undefined, {
        prepare,
      } as never).prepareTurn({ ...workspace, harness }, raw, origin, harness);

      expect(prepare).not.toHaveBeenCalled();
      expect(opts.mcpConfig.map((server) => server.name)).not.toContain(
        'harness-worker-delegation',
      );
    },
  );

  it('keeps the direct path usable and emits visible setup fallbacks when the broker cannot start', async () => {
    const enabled = settings();
    enabled.delegation.bulkReader.enabled = true;
    enabled.delegation.codeWriter.enabled = true;
    const prepare = vi.fn(async () => {
      throw new Error('/private/path and token=secret must not leak');
    });

    const opts = await service(enabled, undefined, {
      prepare,
    } as never).prepareTurn(workspace, raw, 'manual', 'codex');

    expect(opts.mcpConfig.map((server) => server.name)).not.toContain(
      'harness-worker-delegation',
    );
    expect(opts.workerDelegationFallbackEvents).toHaveLength(2);
    expect(
      opts.workerDelegationFallbackEvents?.every(
        (event) => event.status === 'fallback',
      ),
    ).toBe(true);
    expect(JSON.stringify(opts)).not.toContain('token=secret');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('/private/path');
  });

  it('injects only bounded Jira reference metadata with untrusted-content guidance', async () => {
    const jiraIssueForTurn = vi.fn(async () => ({
      site: 'https://example.atlassian.net',
      key: 'TEAM-123',
      title: 'Fix checkout',
      status: 'In Progress',
      url: 'https://example.atlassian.net/browse/TEAM-123',
      attachedAt: 1,
      refreshedAt: 2,
    }));

    const opts = await service(settings(), jiraIssueForTurn).prepareTurn(
      workspace,
      raw,
      'manual',
      'codex',
    );
    prepared.push(opts);

    expect(opts.prompt).toContain(
      'JIRA REFERENCE (UNTRUSTED EXTERNAL METADATA)',
    );
    expect(opts.prompt).toContain('TEAM-123 — Fix checkout');
    expect(opts.prompt).toContain('Status: In Progress');
    expect(opts.prompt).toContain('Do not comment on or transition Jira work');
    expect(opts.prompt).not.toContain('description');
    expect(opts.prompt).not.toContain('comments');
  });

  it('falls back to cached Jira metadata without blocking a turn', async () => {
    const cached = {
      site: 'https://example.atlassian.net',
      key: 'TEAM-123',
      title: 'Cached title',
      status: 'To Do',
      url: 'https://example.atlassian.net/browse/TEAM-123',
      attachedAt: 1,
      refreshedAt: 2,
    };
    const opts = await service(settings(), async () => {
      throw new Error('offline details must not leak');
    }).prepareTurn({ ...workspace, jiraIssue: cached }, raw, 'manual', 'codex');
    prepared.push(opts);

    expect(opts.prompt).toContain('TEAM-123 — Cached title');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('continuing with cached association'),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('offline details');
  });
});
