// MCP passthrough (Phase 6, Track F — verify-only). Proves the `[mcp]` settings that
// flow into `StartTurnOpts.mcpConfig` (register.ts turn:start producer) reach the
// Claude Code adapter as a written `.mcp.json` + a `--mcp-config` flag. Asserts
// against `buildArgs` directly (no real `claude` spawn).

import { logger } from '../logging';
import { describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withLoginPath } from '../process/withLoginPath';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';

import type { AgentEvent, StartTurnOpts } from '@shared/harness';
import type { McpServerConfig } from '@shared/harness';
import type { StreamSink } from '@shared/ipc';
import type {
  RawPtyHandle,
  RawPtySpawner,
  RawPtySpawnOptions,
} from './raw-terminal';
import {
  buildArgs,
  ClaudeCodeHarness,
  parseClaudeAuthDetails,
  parseClaudeAuthStatus,
  parseClaudeCliMetadata,
  resolveClaudeAuthDetails,
} from './claude-code';

describe('Claude Code adapter — authentication status', () => {
  it('accepts only valid logged-in JSON', () => {
    expect(parseClaudeAuthStatus('{"loggedIn":true}')).toBe(true);
    expect(parseClaudeAuthStatus('{"loggedIn":false}')).toBe(false);
    expect(parseClaudeAuthStatus('not json')).toBe(false);
  });

  it('distinguishes Claude subscription and Console billing', () => {
    expect(
      parseClaudeAuthDetails(
        JSON.stringify({
          loggedIn: true,
          authMethod: 'claude.ai',
          apiProvider: 'firstParty',
        }),
      ),
    ).toEqual({ authenticated: true, authMethod: 'cli' });
    expect(
      parseClaudeAuthDetails(
        JSON.stringify({
          loggedIn: true,
          authMethod: 'console',
          apiProvider: 'firstParty',
        }),
      ),
    ).toEqual({ authenticated: true, authMethod: 'api_key' });
    expect(
      parseClaudeAuthDetails(
        JSON.stringify({ loggedIn: false, authMethod: 'none' }),
      ),
    ).toEqual({ authenticated: false, authMethod: 'none' });
  });

  it('prefers an API credential over account login status', () => {
    expect(
      resolveClaudeAuthDetails(
        JSON.stringify({ loggedIn: false, authMethod: 'none' }),
        true,
      ),
    ).toEqual({ authenticated: true, authMethod: 'api_key' });
    expect(
      resolveClaudeAuthDetails(
        JSON.stringify({
          loggedIn: true,
          authMethod: 'claude.ai',
          apiProvider: 'firstParty',
        }),
        true,
      ),
    ).toEqual({ authenticated: true, authMethod: 'api_key' });
  });

  it('reads non-secret Claude account and plan metadata', () => {
    expect(
      parseClaudeCliMetadata(
        JSON.stringify({
          oauthAccount: {
            emailAddress: 'person@example.com',
            organizationRateLimitTier: 'default_claude_max_20x',
          },
        }),
      ),
    ).toEqual({
      providerLabel: 'anthropic',
      planLabel: 'Max',
      authLabel: 'Claude login',
      accountLabel: 'person@example.com',
    });
  });
});

/** Minimal valid StartTurnOpts with the given MCP servers. */
function opts(
  mcpConfig: McpServerConfig[],
  overrides: Partial<StartTurnOpts> = {},
): StartTurnOpts {
  return {
    workspaceDir: '/tmp/ws',
    prompt: 'do the thing',
    attachments: [],
    mcpConfig,
    permissionPolicy: {},
    ...overrides,
  };
}

/** Read the `--mcp-config <path>` value out of an argv, or undefined if absent. */
function mcpConfigPath(args: string[]): string | undefined {
  const i = args.indexOf('--mcp-config');
  return i >= 0 ? args[i + 1] : undefined;
}

function recordingSink(): {
  sink: StreamSink<AgentEvent>;
  events: AgentEvent[];
  endCount: () => number;
} {
  const events: AgentEvent[] = [];
  let ends = 0;
  return {
    events,
    endCount: () => ends,
    sink: {
      push: (e) => events.push(e),
      end: () => {
        ends += 1;
      },
      error: () => {
        ends += 1;
      },
    },
  };
}

function withoutSessionActivity(events: AgentEvent[]): AgentEvent[] {
  return events.filter((event) => event.kind !== 'session_activity');
}

function fakeSpawner(kill?: () => void): {
  spawner: RawPtySpawner;
  emit: (chunk: string) => void;
  exit: (code: number) => void;
  spawnOptions: () => RawPtySpawnOptions | undefined;
} {
  let dataCb: ((chunk: string) => void) | undefined;
  let exitCb: ((e: { exitCode: number }) => void) | undefined;
  let seen: RawPtySpawnOptions | undefined;

  const handle: RawPtyHandle = {
    ptyId: 'pty-1',
    onData: (cb) => {
      dataCb = cb;
    },
    onExit: (cb) => {
      exitCb = cb;
    },
    kill: kill ?? (() => exitCb?.({ exitCode: 0 })),
  };

  return {
    spawner: {
      spawn: (options) => {
        seen = options;
        return Promise.resolve(handle);
      },
    },
    emit: (chunk) => dataCb?.(chunk),
    exit: (code) => exitCb?.({ exitCode: code }),
    spawnOptions: () => seen,
  };
}

function appendCapturedStdout(
  fake: {
    spawnOptions: () => RawPtySpawnOptions | undefined;
  },
  chunk: string | Buffer,
): void {
  const stdout = fake.spawnOptions()?.env?.['HARNESS_AGENT_STDOUT'];
  if (stdout === undefined) {
    throw new Error('missing HARNESS_AGENT_STDOUT');
  }
  writeFileSync(stdout, chunk, { flag: 'a' });
}

describe('Claude Code adapter — MCP passthrough (settings → .mcp.json)', () => {
  it('uses native read-only planning mode and keeps other modes non-blocking', () => {
    const planArgs = buildArgs(opts([], { mode: 'plan' }));
    expect(planArgs).toContain('--permission-mode');
    expect(planArgs).toContain('plan');
    expect(planArgs).not.toContain('--dangerously-skip-permissions');

    for (const mode of ['default', 'auto_accept'] as const) {
      const args = buildArgs(opts([], { mode }));
      expect(args).toContain('--dangerously-skip-permissions');
      expect(args).not.toContain('--permission-mode');
    }
  });

  it('uses sandboxed accept-edits mode for writable meta children', () => {
    const args = buildArgs(
      opts([], {
        mode: 'default',
        scopedWriteMode: true,
        metaRunId: 'run-1',
      }),
    );
    const settingsIndex = args.indexOf('--settings');

    expect(args).toContain('--permission-mode');
    expect(args).toContain('acceptEdits');
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(JSON.parse(args[settingsIndex + 1]!) as unknown).toMatchObject({
      sandbox: {
        enabled: true,
        failIfUnavailable: true,
        allowUnsandboxedCommands: false,
      },
    });
  });

  it('merges the temporary delegation hook into the single per-turn settings overlay', () => {
    const args = buildArgs(
      opts([], {
        mode: 'default',
        scopedWriteMode: true,
        workerDelegationTrace: {
          runId: 'run-1',
          cleanupDir: '/private/run-1',
          stateFile: '/private/run-1/state.json',
          hookCommand: '/bin/sh',
          hookArgs: ['/private/run-1/hook.sh'],
        },
      }),
    );
    const settingsIndexes = args.flatMap((arg, index) =>
      arg === '--settings' ? [index] : [],
    );

    expect(settingsIndexes).toHaveLength(1);
    const runtime = JSON.parse(args[settingsIndexes[0]! + 1]!) as Record<
      string,
      unknown
    >;
    expect(runtime).toMatchObject({
      sandbox: { enabled: true, failIfUnavailable: true },
      hooks: {
        PreToolUse: [
          {
            matcher: 'Read',
            hooks: [
              {
                type: 'command',
                command: '/bin/sh',
                args: ['/private/run-1/hook.sh'],
                timeout: 10,
                onFailure: 'continue',
              },
            ],
          },
          { matcher: 'Bash' },
        ],
      },
    });
  });

  it('appends every passive activity hook without overwriting delegation routing', () => {
    const args = buildArgs(
      opts([], {
        workerDelegationTrace: {
          runId: 'run-1',
          cleanupDir: '/private/run-1',
          stateFile: '/private/run-1/state.json',
          hookCommand: '/bin/sh',
          hookArgs: ['/private/run-1/delegation.sh'],
        },
      }),
      undefined,
      { command: '/bin/sh', args: ['/private/run-1/activity.sh'] },
    );
    const settingsIndexes = args.flatMap((arg, index) =>
      arg === '--settings' ? [index] : [],
    );
    expect(settingsIndexes).toHaveLength(1);
    const runtime = JSON.parse(args[settingsIndexes[0]! + 1]!) as {
      hooks: Record<
        string,
        { matcher?: string; hooks: { args: string[] }[] }[]
      >;
    };
    expect(Object.keys(runtime.hooks)).toEqual(
      expect.arrayContaining([
        'SessionStart',
        'UserPromptSubmit',
        'PreToolUse',
        'PermissionRequest',
        'PostToolUse',
        'PostToolUseFailure',
        'PermissionDenied',
        'SubagentStart',
        'SubagentStop',
        'Stop',
        'StopFailure',
        'PreCompact',
        'PostCompact',
        'PreModelSwitch',
        'PostModelSwitch',
        'SessionEnd',
      ]),
    );
    expect(runtime.hooks.PreToolUse).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ matcher: 'Read' }),
        expect.objectContaining({ matcher: 'Bash' }),
        expect.objectContaining({
          hooks: [
            expect.objectContaining({ args: ['/private/run-1/activity.sh'] }),
          ],
        }),
      ]),
    );
  });

  it('reports coordinator and scoped-write enforcement capabilities', () => {
    expect(new ClaudeCodeHarness(fakeSpawner().spawner).capabilities()).toEqual(
      {
        supportsResume: true,
        supportsMcp: true,
        supportsPlanMode: true,
        rawTerminalFallback: true,
        supportsReadOnlyMode: true,
        supportsReadOnlyMcp: true,
        supportsScopedWriteMode: true,
        activityFidelity: {
          level: 'full',
          protocol: 'claude-stream-json+hooks-v2',
        },
      },
    );
  });

  it('writes the configured servers to .mcp.json and passes --mcp-config', () => {
    const servers: McpServerConfig[] = [
      {
        name: 'my-server',
        command: 'my-cmd',
        args: ['--flag'],
        env: { TOKEN: 'secret' },
      },
    ];
    const args = buildArgs(opts(servers));

    const path = mcpConfigPath(args);
    expect(path).toBeDefined();

    const written = JSON.parse(readFileSync(path!, 'utf8')) as {
      mcpServers: Record<
        string,
        { command: string; args?: string[]; env?: Record<string, string> }
      >;
    };
    expect(written.mcpServers['my-server']).toEqual({
      command: 'my-cmd',
      args: ['--flag'],
      env: { TOKEN: 'secret' },
    });
  });

  it('strictly isolates a meta coordinator to the four control broker tools', () => {
    const control: McpServerConfig = {
      name: 'harness-meta-control',
      command: process.execPath,
      args: ['/private/mcp-stdio.js'],
    };
    const args = buildArgs(
      opts([control], {
        mode: 'plan',
        readOnlyMode: true,
        metaRunId: 'run-1',
      }),
    );
    const allowedIndex = args.indexOf('--allowedTools');

    expect(args).toContain('--strict-mcp-config');
    expect(args[allowedIndex + 1]?.split(',')).toEqual([
      'mcp__harness-meta-control__dispatch',
      'mcp__harness-meta-control__continue_dispatch',
      'mcp__harness-meta-control__await_dispatches',
      'mcp__harness-meta-control__cancel_dispatch',
    ]);
    expect(() =>
      buildArgs(
        opts([control, { name: 'extra', command: 'extra' }], {
          metaRunId: 'run-1',
        }),
      ),
    ).toThrow('must contain only the control server');
  });

  it('omits --mcp-config entirely when there are no MCP servers', () => {
    const args = buildArgs(opts([]));
    expect(args).not.toContain('--mcp-config');
  });

  it('requests early input usage while preserving native instruction discovery and inherited compaction', () => {
    const args = buildArgs(opts([]));
    expect(args).toContain('--include-partial-messages');
    for (const flag of [
      '--bare',
      '--safe-mode',
      '--setting-sources',
      '--system-prompt',
      '--autocompact',
      '--settings',
    ]) {
      expect(args).not.toContain(flag);
    }
  });

  it('merges the auto-compact window with the existing hook overlay on resume', () => {
    const args = buildArgs(
      opts([], { sessionId: 'existing', claudeAutoCompactWindow: 400_000 }),
      undefined,
      { command: '/bin/sh', args: ['/private/run-1/activity.sh'] },
    );
    expect(args.filter((arg) => arg === '--settings')).toHaveLength(1);
    expect(JSON.parse(args[args.indexOf('--settings') + 1]!)).toMatchObject({
      autoCompactWindow: 400_000,
      hooks: { SessionStart: expect.any(Array) },
    });
  });

  it('passes Chrome as one native flag only when the prepared turn enables it', () => {
    const enabled = buildArgs(opts([], { chromeEnabled: true }));
    const disabled = buildArgs(opts([], { chromeEnabled: false }));
    const unspecified = buildArgs(opts([]));

    expect(enabled.filter((arg) => arg === '--chrome')).toEqual(['--chrome']);
    expect(disabled).not.toContain('--chrome');
    expect(unspecified).not.toContain('--chrome');
  });
});

describe('Claude Code adapter — model threading (Phase 12)', () => {
  it('emits ["--model", value] as two discrete argv elements', () => {
    const args = buildArgs({ ...opts([]), model: 'sonnet' });
    const i = args.indexOf('--model');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(args[i + 1]).toBe('sonnet');
  });

  it('omits --model entirely when opts.model is undefined', () => {
    const args = buildArgs(opts([]));
    expect(args).not.toContain('--model');
  });

  it('passes the selected reasoning effort as discrete argv', () => {
    const args = buildArgs({ ...opts([]), effort: 'high' });
    const i = args.indexOf('--effort');
    expect(args.slice(i, i + 2)).toEqual(['--effort', 'high']);
  });

  it('keeps a hostile model string a SINGLE inert argv element (never shell)', () => {
    // Even a string full of shell metacharacters is passed as ONE argument under
    // spawn(shell:false); it is never split or interpreted. (The IPC boundary rejects
    // such a string via MODEL_PATTERN before it reaches here — this is defense in depth.)
    const hostile = 'sonnet; rm -rf / #$(whoami)';
    const args = buildArgs({ ...opts([]), model: hostile });
    const i = args.indexOf('--model');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(args[i + 1]).toBe(hostile);
    // No other argv element contains a fragment of the injected payload.
    const others = args.filter((_, idx) => idx !== i + 1);
    expect(others.some((a) => a.includes('rm -rf'))).toBe(false);
  });
});

describe('Claude Code adapter — PTY JSON stream fallback', () => {
  it('runs Claude through the injected PTY spawner and parses stream-json output', async () => {
    const fake = fakeSpawner();
    const harness = new ClaudeCodeHarness(fake.spawner);
    const rec = recordingSink();

    const handlePromise = harness.startTurn(opts([]), rec.sink);
    await vi.waitFor(() => expect(fake.spawnOptions()).toBeDefined());

    expect(fake.spawnOptions()?.shell).toBe(process.execPath);
    expect(fake.spawnOptions()?.args).toEqual([
      expect.stringMatching(/pty-command-launcher\.js$/),
    ]);
    const launchConfigPath =
      fake.spawnOptions()?.env?.['HARNESS_PTY_COMMAND_CONFIG'];
    expect(launchConfigPath).toBeDefined();
    const launchConfig = JSON.parse(
      readFileSync(launchConfigPath!, 'utf8'),
    ) as { command: string; args: string[] };
    expect(launchConfig.command).toMatch(/claude(?:\.exe)?$/);
    expect(launchConfig.args).toContain('--output-format');

    // The session id must be known before Claude emits any stream output. Otherwise a
    // slow provider/network startup can resolve the handle with an empty resume id.
    const sessionArgIndex = launchConfig.args.indexOf('--session-id');
    expect(sessionArgIndex).toBeGreaterThanOrEqual(0);
    const allocatedSessionId = launchConfig.args[sessionArgIndex + 1];
    expect(allocatedSessionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    const handle = await handlePromise;
    expect(handle.sessionId).toBe(allocatedSessionId);

    appendCapturedStdout(
      fake,
      `{"type":"system","subtype":"init","session_id":"${allocatedSessionId}"}\r\n`,
    );

    appendCapturedStdout(
      fake,
      `{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"hello"}]},"session_id":"${allocatedSessionId}"}\r\n`,
    );
    appendCapturedStdout(
      fake,
      `{"type":"result","subtype":"success","session_id":"${allocatedSessionId}","usage":{"input_tokens":1,"output_tokens":2},"is_error":false}\r\n`,
    );
    fake.exit(0);

    expect(withoutSessionActivity(rec.events)).toEqual([
      { kind: 'text', delta: 'hello' },
      { kind: 'turn_end', usage: { inputTokens: 1, outputTokens: 2 } },
    ]);
    expect(rec.endCount()).toBe(1);
  });

  it('preserves split UTF-8 across PTY polls and drains large final records without a newline', async () => {
    const fake = fakeSpawner();
    const rec = recordingSink();
    await new ClaudeCodeHarness(fake.spawner).startTurn(opts([]), rec.sink);
    const text = '📚' + 'a'.repeat(140_000);
    const record = Buffer.from(
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text }] },
      }),
    );
    const split = record.indexOf('📚') + 2;
    try {
      appendCapturedStdout(
        fake,
        Buffer.concat([
          Buffer.from('{"type":"system","subtype":"init","model":"sonnet"}\n'),
          record.subarray(0, split),
        ]),
      );
      // The first complete record proves the poll read up to the split.
      await vi.waitFor(() =>
        expect(rec.events).toContainEqual({
          kind: 'model_info',
          model: 'sonnet',
        }),
      );
      appendCapturedStdout(fake, record.subarray(split));
    } finally {
      fake.exit(0);
    }
    const messages = rec.events.filter((event) => event.kind === 'text');
    expect(messages).toHaveLength(1);
    expect(messages[0]?.delta.slice(0, 2)).toBe('📚');
    expect(messages[0]?.delta).toBe(text);
  });

  it('uses --resume without allocating a competing fresh session id', async () => {
    const fake = fakeSpawner();
    const harness = new ClaudeCodeHarness(fake.spawner);
    const rec = recordingSink();

    const handle = await harness.startTurn(
      opts([], { sessionId: 'existing-session' }),
      rec.sink,
    );
    const configPath = fake.spawnOptions()?.env?.['HARNESS_PTY_COMMAND_CONFIG'];
    expect(configPath).toBeDefined();
    const launchConfig = JSON.parse(readFileSync(configPath!, 'utf8')) as {
      args: string[];
    };

    expect(launchConfig.args).toContain('--resume');
    expect(launchConfig.args).toContain('existing-session');
    expect(launchConfig.args).not.toContain('--session-id');
    expect(handle.sessionId).toBe('existing-session');
    fake.exit(0);
  });

  it('forks a resumed provider session without reusing its branch id', async () => {
    const fake = fakeSpawner();
    const harness = new ClaudeCodeHarness(fake.spawner);
    const rec = recordingSink();
    const forkSeed = {
      forkSession: true,
    } as unknown as Partial<StartTurnOpts>;

    const handlePromise = harness.startTurn(
      opts([], { sessionId: 'source-session', ...forkSeed }),
      rec.sink,
    );
    await vi.waitFor(() => expect(fake.spawnOptions()).toBeDefined());
    const configPath = fake.spawnOptions()?.env?.['HARNESS_PTY_COMMAND_CONFIG'];
    expect(configPath).toBeDefined();
    const launchConfig = JSON.parse(readFileSync(configPath!, 'utf8')) as {
      args: string[];
    };

    expect(launchConfig.args).toEqual(
      expect.arrayContaining(['--resume', 'source-session', '--fork-session']),
    );
    expect(launchConfig.args).not.toContain('--session-id');

    appendCapturedStdout(
      fake,
      '{"type":"system","subtype":"init","session_id":"forked-session"}\r\n',
    );
    const handle = await handlePromise;
    expect(handle.sessionId).toBe('forked-session');
    fake.exit(0);
  });

  it('does not expose the source session when a fork exits before a child id', async () => {
    const fake = fakeSpawner();
    const harness = new ClaudeCodeHarness(fake.spawner);
    const rec = recordingSink();
    const handlePromise = harness.startTurn(
      opts([], {
        sessionId: 'source-session',
        forkSession: true,
      } as Partial<StartTurnOpts>),
      rec.sink,
    );

    await vi.waitFor(() => expect(fake.spawnOptions()).toBeDefined());
    fake.exit(1);

    await expect(handlePromise).resolves.toMatchObject({ sessionId: '' });
  });

  it('keeps a fresh turn resumable when provider startup exceeds 15 seconds', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeSpawner();
      const harness = new ClaudeCodeHarness(fake.spawner);
      const rec = recordingSink();

      const handle = await harness.startTurn(opts([]), rec.sink);
      const allocatedSessionId = handle.sessionId;

      await vi.advanceTimersByTimeAsync(15_001);

      expect(handle.sessionId).toBe(allocatedSessionId);
      expect(handle.sessionId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(rec.events).toEqual([]);
      fake.exit(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('updates the returned handle when session metadata arrives late', async () => {
    const fake = fakeSpawner();
    const harness = new ClaudeCodeHarness(fake.spawner);
    const rec = recordingSink();

    const handle = await harness.startTurn(opts([]), rec.sink);
    const initiallyAllocated = handle.sessionId;
    expect(initiallyAllocated).not.toBe('late-provider-session');

    appendCapturedStdout(
      fake,
      '{"type":"assistant","sessionId":"late-provider-session","message":{"role":"assistant","content":[{"type":"text","text":"connected"}]}}\r\n',
    );
    await vi.waitFor(() =>
      expect(handle.sessionId).toBe('late-provider-session'),
    );
    fake.exit(0);

    expect(withoutSessionActivity(rec.events)).toEqual([
      { kind: 'text', delta: 'connected' },
      { kind: 'turn_end' },
    ]);
  });

  it('renders result.result as text when Claude emits only a final result', async () => {
    const fake = fakeSpawner();
    const harness = new ClaudeCodeHarness(fake.spawner);
    const rec = recordingSink();

    const handlePromise = harness.startTurn(opts([]), rec.sink);
    await vi.waitFor(() => expect(fake.spawnOptions()).toBeDefined());

    appendCapturedStdout(
      fake,
      '{"type":"system","subtype":"init","session_id":"sess-result-only"}\r\n',
    );
    await handlePromise;
    appendCapturedStdout(
      fake,
      '{"type":"result","subtype":"success","result":"final answer","session_id":"sess-result-only","is_error":false}\r\n',
    );
    fake.exit(0);

    expect(withoutSessionActivity(rec.events)).toEqual([
      { kind: 'text', delta: 'final answer' },
      { kind: 'turn_end' },
    ]);
  });

  it('does not duplicate result.result when assistant text already streamed', async () => {
    const fake = fakeSpawner();
    const harness = new ClaudeCodeHarness(fake.spawner);
    const rec = recordingSink();

    const handlePromise = harness.startTurn(opts([]), rec.sink);
    await vi.waitFor(() => expect(fake.spawnOptions()).toBeDefined());

    appendCapturedStdout(
      fake,
      '{"type":"system","subtype":"init","session_id":"sess-with-text"}\r\n',
    );
    await handlePromise;
    appendCapturedStdout(
      fake,
      '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"streamed"}]},"session_id":"sess-with-text"}\r\n',
    );
    appendCapturedStdout(
      fake,
      '{"type":"result","subtype":"success","result":"streamed","session_id":"sess-with-text","is_error":false}\r\n',
    );
    fake.exit(0);

    expect(withoutSessionActivity(rec.events)).toEqual([
      { kind: 'text', delta: 'streamed' },
      { kind: 'turn_end' },
    ]);
  });

  it.each([
    'quiet',
    'continued',
    'background',
    'normal exit',
    'nested',
    'partial',
    'error',
  ] as const)(
    'bounds the wait after a Claude result (%s)',
    async (scenario) => {
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      });
      const kill = vi.fn();
      const fake = fakeSpawner(kill);
      const rec = recordingSink();
      const write = (record: object) =>
        appendCapturedStdout(fake, JSON.stringify(record) + '\n');
      const success = {
        type: 'result',
        subtype: 'success',
        usage: { input_tokens: 10, output_tokens: 2 },
      };
      try {
        await new ClaudeCodeHarness(fake.spawner).startTurn(opts([]), rec.sink);
        await vi.advanceTimersByTimeAsync(31000);
        expect(kill).not.toHaveBeenCalled();
        if (scenario === 'background')
          write({ type: 'system', subtype: 'task_started', task_id: 'agent' });
        const resumes = scenario !== 'normal exit' && scenario !== 'quiet';
        if (scenario === 'nested')
          write({ ...success, parent_tool_use_id: 'child' });
        else if (scenario === 'error')
          write({
            type: 'result',
            subtype: 'error_during_execution',
            is_error: true,
          });
        else if (scenario === 'partial')
          appendCapturedStdout(
            fake,
            JSON.stringify(success) + '\n{"type":"assistant"',
          );
        else write(success);
        await vi.advanceTimersByTimeAsync(29000);
        expect(rec.endCount()).toBe(0);
        if (scenario === 'normal exit') fake.exit(0);
        if (scenario === 'continued')
          write({
            type: 'assistant',
            message: {
              role: 'assistant',
              content: [{ type: 'text', text: 'More work' }],
            },
          });
        await vi.advanceTimersByTimeAsync(2000);
        if (resumes) {
          expect(kill).not.toHaveBeenCalled();
          expect(rec.endCount()).toBe(0);
          if (scenario === 'partial') appendCapturedStdout(fake, '}\n');
          if (scenario === 'background')
            write({
              type: 'system',
              subtype: 'task_notification',
              task_id: 'agent',
              status: 'completed',
            });
          write({ ...success, usage: { input_tokens: 20, output_tokens: 4 } });
          await vi.advanceTimersByTimeAsync(31000);
        }
        expect(kill).toHaveBeenCalledTimes(scenario === 'normal exit' ? 0 : 1);
        expect(rec.endCount()).toBe(1);
        fake.exit(1);
        expect(rec.endCount()).toBe(1);
        expect(
          rec.events.filter((e) => e.kind === 'turn_end' || e.kind === 'error'),
        ).toEqual([
          {
            kind: 'turn_end',
            usage: resumes
              ? { inputTokens: 20, outputTokens: 4 }
              : { inputTokens: 10, outputTokens: 2 },
          },
        ]);
      } finally {
        fake.exit(0);
        vi.useRealTimers();
      }
    },
  );

  it.each([
    'notification',
    'progress',
    'heartbeat',
    'continuation',
    'malformed',
    'split',
  ] as const)(
    'handles a successful result followed by %s without waiting for process exit',
    async (scenario) => {
      vi.useFakeTimers();
      const kill = vi.fn();
      const fake = fakeSpawner(kill);
      const rec = recordingSink();
      const write = (record: object) =>
        appendCapturedStdout(fake, JSON.stringify(record) + '\n');
      const task = { type: 'system', task_id: 'worker' };
      try {
        await new ClaudeCodeHarness(fake.spawner).startTurn(opts([]), rec.sink);
        if (scenario !== 'heartbeat')
          write({ ...task, subtype: 'task_started' });
        write({ type: 'result', subtype: 'success' });
        await vi.advanceTimersByTimeAsync(20000);
        if (scenario === 'continuation')
          write({
            type: 'assistant',
            message: { role: 'assistant', content: [] },
          });
        if (scenario !== 'heartbeat')
          write({
            ...task,
            subtype:
              scenario === 'progress' ? 'task_progress' : 'task_notification',
            status: 'completed',
          });
        if (scenario === 'progress')
          write({ ...task, subtype: 'task_notification' });
        if (scenario === 'malformed') appendCapturedStdout(fake, 'bad json\n');
        if (scenario === 'split') {
          appendCapturedStdout(fake, '{"type":"rate_');
          await vi.advanceTimersByTimeAsync(100);
          appendCapturedStdout(fake, 'limit_event"}\n');
        }
        write({ type: 'keep_alive' });
        await vi.advanceTimersByTimeAsync(12000);
        expect(rec.endCount()).toBe(scenario === 'heartbeat' ? 1 : 0);
        await vi.advanceTimersByTimeAsync(20000);
        const expected =
          scenario === 'continuation' || scenario === 'malformed' ? 0 : 1;
        expect(kill).toHaveBeenCalledTimes(expected);
        expect(rec.endCount()).toBe(expected);
      } finally {
        fake.exit(0);
        vi.useRealTimers();
      }
    },
  );

  it.each(['missing result', 'server'] as const)(
    'diagnoses a quiet %s without killing it until explicitly stopped',
    async (scenario) => {
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      });
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
      const kill = vi.fn();
      const fake = fakeSpawner(kill);
      const rec = recordingSink();
      try {
        const turn = await new ClaudeCodeHarness(fake.spawner).startTurn(
          opts([]),
          rec.sink,
        );
        appendCapturedStdout(
          fake,
          JSON.stringify({
            type: 'assistant',
            message: {
              role: 'assistant',
              content: [{ type: 'text', text: 'private reply' }],
            },
          }) + '\n',
        );
        if (scenario === 'server') {
          appendCapturedStdout(
            fake,
            '{"type":"system","subtype":"task_started","task_id":"server","task_type":"local_bash"}\n{"type":"result","subtype":"success"}\n',
          );
        }
        await vi.advanceTimersByTimeAsync(121000);
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'active tasks=' + (scenario === 'server' ? 1 : 0),
          ),
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain('private reply');
        expect(rec.endCount()).toBe(0);
        expect(kill).not.toHaveBeenCalled();
        await turn.interrupt();
        expect(kill).toHaveBeenCalledOnce();
        expect(rec.endCount()).toBe(1);
        expect(withoutSessionActivity(rec.events)).toEqual([
          { kind: 'text', delta: 'private reply' },
          { kind: 'turn_end' },
        ]);
        expect(
          existsSync(fake.spawnOptions()!.env!['HARNESS_AGENT_STDOUT']!),
        ).toBe(false);
      } finally {
        fake.exit(0);
        warn.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it('clears stale task tracking on terminal progress without a separate notification', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    const fake = fakeSpawner();
    const rec = recordingSink();
    try {
      await new ClaudeCodeHarness(fake.spawner).startTurn(opts([]), rec.sink);
      appendCapturedStdout(
        fake,
        '{"type":"system","subtype":"task_started","task_id":"job"}\n{"type":"system","subtype":"task_progress","task_id":"job","status":"completed"}\n{"type":"result","subtype":"success"}\n',
      );
      await vi.advanceTimersByTimeAsync(31000);
      expect(rec.endCount()).toBe(1);
    } finally {
      fake.exit(0);
      vi.useRealTimers();
    }
  });

  it('waits for process exit when a successful result is followed by background-agent output', async () => {
    const fake = fakeSpawner();
    const harness = new ClaudeCodeHarness(fake.spawner);
    const rec = recordingSink();

    const handlePromise = harness.startTurn(opts([]), rec.sink);
    await vi.waitFor(() => expect(fake.spawnOptions()).toBeDefined());

    appendCapturedStdout(
      fake,
      '{"type":"system","subtype":"init","session_id":"sess-background"}\r\n',
    );
    await handlePromise;
    appendCapturedStdout(
      fake,
      '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"One agent is still running."}]},"session_id":"sess-background"}\r\n',
    );
    appendCapturedStdout(
      fake,
      '{"type":"result","subtype":"success","session_id":"sess-background","usage":{"input_tokens":100,"output_tokens":1},"is_error":false}\r\n',
    );

    await vi.waitFor(() =>
      expect(withoutSessionActivity(rec.events)).toEqual([
        { kind: 'text', delta: 'One agent is still running.' },
      ]),
    );
    expect(rec.events).toContainEqual(
      expect.objectContaining({
        kind: 'session_activity',
        mark: 'answer_ready',
        status: 'completed',
      }),
    );
    expect(rec.endCount()).toBe(0);

    appendCapturedStdout(
      fake,
      '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"## Final plan\\n\\n1. Ship the fix."}]},"session_id":"sess-background"}\r\n',
    );
    appendCapturedStdout(
      fake,
      '{"type":"result","subtype":"success","session_id":"sess-background","usage":{"input_tokens":150,"output_tokens":20},"is_error":false}\r\n',
    );
    fake.exit(0);

    expect(withoutSessionActivity(rec.events)).toEqual([
      { kind: 'text', delta: 'One agent is still running.' },
      { kind: 'text', delta: '## Final plan\n\n1. Ship the fix.' },
      { kind: 'turn_end', usage: { inputTokens: 150, outputTokens: 20 } },
    ]);
    expect(rec.endCount()).toBe(1);
  });
});

it.runIf(process.platform === 'darwin')(
  'launches a bare Wizard MCP command with login-only Node from a Claude PTY turn',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent profile '));
    const bin = join(root, '.nvm/versions/node/v22.23.4/bin');
    const fake = fakeSpawner();
    try {
      mkdirSync(bin, { recursive: true });
      vi.stubEnv('ZDOTDIR', root);
      vi.stubEnv('SHELL', '/bin/zsh');
      vi.stubEnv('PATH', '/usr/bin:/bin');
      writeFileSync(
        join(root, '.zprofile'),
        'export LOGIN_BIN="$ZDOTDIR/.nvm/versions/node/v22.23.4/bin"\n',
      );
      writeFileSync(
        join(root, '.zshrc'),
        'echo banner\nexport PATH="$LOGIN_BIN:/usr/bin:/bin"\n',
      );
      writeFileSync(
        join(bin, 'claude'),
        `#!/bin/sh
case "$1" in
  --version) echo "2.1.99 (Claude Code)" ;;
  auth) echo '{"loggedIn":true}' ;;
  *) exec wizard mcp ;;
esac
`,
        { mode: 0o755 },
      );
      writeFileSync(join(bin, 'wizard'), '#!/usr/bin/env node\n', {
        mode: 0o755,
      });
      writeFileSync(
        join(bin, 'node'),
        '#!/bin/sh\n[ "$1" = "$ZDOTDIR/.nvm/versions/node/v22.23.4/bin/wizard" ] && echo "wizard $2"\n',
        { mode: 0o755 },
      );
      const harness = new ClaudeCodeHarness(fake.spawner, withLoginPath({}));
      await harness.startTurn(
        opts([], { workspaceDir: root }),
        recordingSink().sink,
      );
      const config = fake.spawnOptions()!.env!.HARNESS_PTY_COMMAND_CONFIG!;
      const launch = JSON.parse(readFileSync(config, 'utf8')) as {
        command: string;
        args: string[];
        env: Record<string, string>;
      };
      expect(launch.command).toBe(join(bin, 'claude'));
      expect(launch.env.LOGIN_BIN).toBeUndefined();
      expect(launch.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
      expect(
        execFileSync(launch.command, launch.args, {
          cwd: root,
          env: launch.env,
          encoding: 'utf8',
        }),
      ).toBe('wizard mcp\n');
      expect((await harness.detect()).version).toBe('2.1.99');
      expect(process.env.PATH).toBe('/usr/bin:/bin');
    } finally {
      fake.exit(0);
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
