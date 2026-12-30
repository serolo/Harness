// Contract tests for the Codex harness adapter (plan Task 1). Proves the two
// load-bearing properties NOW: the Codex normalization table (each fixture → the
// expected AgentEvent[] + captured session id) and the `buildArgs` argv shape (the
// command-injection / MCP-passthrough surface). No real `codex` process is spawned.
//
// IMPORTANT — CLI-drift tripwire: the fixtures under ./fixtures/codex are HAND-AUTHORED
// samples of an ASSUMED `codex` JSON event stream (~v0.x). They MUST be re-recorded
// against a real CLI to become a true drift detector; until then they only prove the
// mapping logic, not fidelity to the current CLI output.

import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { describe, it, expect, vi } from 'vitest';

import type {
  AgentEvent,
  McpServerConfig,
  StartTurnOpts,
} from '@shared/harness';
import { ProcessRegistry } from '../process';
import { PtyService } from '../pty';
import { createJsonLineSplitter } from './parser';
import {
  buildArgs,
  buildAppServerArgs,
  buildAppServerThreadParams,
  buildAppServerTurnParams,
  CodexHarness,
  normalizeCodex,
  prepareCodexMcpConfig,
  parseCodexCliMetadata,
  parseCodexAuthMethod,
  resolveCodexAuthMethod,
} from './codex';
import type {
  RawPtyHandle,
  RawPtySpawner,
  RawPtySpawnOptions,
} from './raw-terminal';

describe('Codex adapter — authentication status', () => {
  it('distinguishes ChatGPT and API-key login', () => {
    expect(parseCodexAuthMethod('Logged in using ChatGPT')).toBe('cli');
    expect(parseCodexAuthMethod('Logged in using an API key')).toBe('api_key');
    expect(parseCodexAuthMethod('Not logged in')).toBe('none');
  });

  it('prefers an environment API key over ChatGPT login status', () => {
    expect(resolveCodexAuthMethod('Logged in using ChatGPT', true)).toBe(
      'api_key',
    );
    expect(resolveCodexAuthMethod('', true, false)).toBe('api_key');
    expect(resolveCodexAuthMethod('', false, false)).toBe('none');
  });

  it('detects CLI login from stderr and falls back to a successful status exit', () => {
    expect(
      resolveCodexAuthMethod(
        'WARNING: PATH aliases unavailable\nLogged in using ChatGPT',
        false,
        true,
      ),
    ).toBe('cli');
    expect(resolveCodexAuthMethod('', false, true)).toBe('cli');
  });

  it('reads non-secret account and plan metadata from the local ID token', () => {
    const payload = Buffer.from(
      JSON.stringify({
        email: 'person@example.com',
        'https://api.openai.com/auth.chatgpt_plan_type': 'plus',
      }),
    ).toString('base64url');
    const metadata = parseCodexCliMetadata(
      JSON.stringify({ tokens: { id_token: `header.${payload}.signature` } }),
    );

    expect(metadata).toEqual({
      providerLabel: 'openai',
      planLabel: 'Plus',
      authLabel: 'ChatGPT login',
      accountLabel: 'person@example.com',
    });
  });
});

/** Read a Codex fixture file (resolved relative to this test) as a raw string. */
function readFixture(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`./fixtures/codex/${name}`, import.meta.url)),
    'utf8',
  );
}

/**
 * Feed a whole fixture through the splitter (+flush) and normalize every object,
 * collecting the AgentEvents and any captured session id. This is the same funnel the
 * adapter uses: splitter → normalizeCodex → sink.
 */
function run(raw: string): { events: AgentEvent[]; sessionIds: string[] } {
  const splitter = createJsonLineSplitter();
  const objects = [...splitter.push(raw), ...splitter.flush()];
  const events: AgentEvent[] = [];
  const sessionIds: string[] = [];
  for (const obj of objects) {
    for (const result of normalizeCodex(obj)) {
      if (result.type === 'session') {
        sessionIds.push(result.sessionId);
      } else {
        events.push(result.event);
      }
    }
  }
  return { events, sessionIds };
}

describe('normalizeCodex — normalization table (ASSUMED codex format)', () => {
  it('maps the current exec --json thread, message, and turn protocol', () => {
    const { events, sessionIds } = run(
      [
        '{"type":"thread.started","thread_id":"thread-current-1"}',
        '{"type":"turn.started"}',
        '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"hello"}}',
        '{"type":"turn.completed","usage":{"input_tokens":12,"cached_input_tokens":4,"output_tokens":5}}',
      ].join('\n'),
    );
    expect(sessionIds).toEqual(['thread-current-1']);
    expect(events.filter((event) => event.kind !== 'session_activity')).toEqual(
      [
        { kind: 'text', delta: 'hello' },
        {
          kind: 'turn_end',
          usage: {
            inputTokens: 12,
            cachedInputTokens: 4,
            outputTokens: 5,
          },
        },
      ],
    );
  });

  it('maps current item.started events to live activity', () => {
    expect(
      normalizeCodex({
        type: 'item.started',
        item: { id: 'item_0', type: 'agent_message' },
      }),
    ).toEqual([
      {
        type: 'event',
        event: expect.objectContaining({
          kind: 'session_activity',
          operationId: 'item_0',
          station: 'model',
          status: 'running',
        }),
      },
    ]);

    expect(
      normalizeCodex({
        type: 'item.started',
        item: { id: 'item_1', type: 'web_search', query: 'Harness' },
      }),
    ).toEqual([
      {
        type: 'event',
        event: expect.objectContaining({
          kind: 'session_activity',
          operationId: 'item_1',
          station: 'network',
          status: 'running',
        }),
      },
    ]);
  });

  it('maps the Harness MCP question tool to a structured question request', () => {
    const item = {
      id: 'question-call-1',
      type: 'mcp_tool_call',
      server: 'harness-questions',
      tool: 'request_user_input',
      arguments: {
        questions: [
          {
            id: 'database',
            header: 'Database',
            question: 'Which database should I use?',
            options: [
              {
                label: 'PostgreSQL',
                description: 'Recommended for production',
              },
              { label: 'SQLite', description: 'Simpler local setup' },
            ],
          },
        ],
      },
    };

    expect(
      normalizeCodex({ type: 'item.started', item }).filter(
        (result) =>
          result.type !== 'event' || result.event.kind !== 'session_activity',
      ),
    ).toEqual([
      {
        type: 'event',
        event: {
          kind: 'question_request',
          requestId: 'question-call-1',
          questions: [
            {
              id: 'database',
              header: 'Database',
              question: 'Which database should I use?',
              multiSelect: undefined,
              options: [
                {
                  label: 'PostgreSQL',
                  description: 'Recommended for production',
                },
                { label: 'SQLite', description: 'Simpler local setup' },
              ],
            },
          ],
        },
      },
    ]);
    expect(
      normalizeCodex({ type: 'item.completed', item }).filter(
        (result) =>
          result.type !== 'event' || result.event.kind !== 'session_activity',
      ),
    ).toEqual([]);
  });

  it('collapses choice-shaped decision prompts into one single-select question', () => {
    const item = {
      id: 'question-call-choice-batch',
      type: 'mcp_tool_call',
      server: 'harness-questions',
      tool: 'request_user_input',
      arguments: {
        questions: [
          {
            header: 'Decision 1',
            question:
              'Re-fetch search info when leaving the invite -- one extra network call, but reliable',
          },
          {
            header: 'Decision 2',
            question:
              'Use the backend fix -- no extra calls, but touches backend and frontend',
          },
        ],
      },
    };

    expect(
      normalizeCodex({ type: 'item.started', item }).filter(
        (result) =>
          result.type !== 'event' || result.event.kind !== 'session_activity',
      ),
    ).toEqual([
      {
        type: 'event',
        event: {
          kind: 'question_request',
          requestId: 'question-call-choice-batch',
          questions: [
            {
              header: 'Decision',
              question: 'Which option do you prefer?',
              multiSelect: false,
              options: [
                {
                  label: 'Re-fetch search info when leaving the invite',
                  description: 'one extra network call, but reliable',
                },
                {
                  label: 'Use the backend fix',
                  description:
                    'no extra calls, but touches backend and frontend',
                },
              ],
            },
          ],
        },
      },
    ]);
  });

  it('maps app-server questions and approvals to distinct interactions', () => {
    expect(
      normalizeCodex({
        method: 'item/tool/requestUserInput',
        id: 41,
        params: {
          questions: [
            {
              id: 'style',
              header: 'Style',
              question: 'Which style should I use?',
              options: [{ label: 'Compact', description: 'Less detail' }],
            },
          ],
        },
      }),
    ).toEqual([
      {
        type: 'event',
        event: {
          kind: 'question_request',
          requestId: '41',
          questions: [
            {
              id: 'style',
              header: 'Style',
              question: 'Which style should I use?',
              multiSelect: undefined,
              options: [{ label: 'Compact', description: 'Less detail' }],
            },
          ],
        },
      },
    ]);

    expect(
      normalizeCodex({
        method: 'item/commandExecution/requestApproval',
        id: 42,
        params: { command: 'npm publish', reason: 'Writes to the registry' },
      }),
    ).toEqual([
      {
        type: 'event',
        event: {
          kind: 'permission_request',
          requestId: '42',
          title: undefined,
          description: 'Writes to the registry',
          toolName: 'command_execution',
          input: { command: 'npm publish', reason: 'Writes to the registry' },
        },
      },
    ]);
  });

  it('captures the session id and maps text deltas + turn_end (text fixture)', () => {
    const { events, sessionIds } = run(readFixture('text.jsonl'));
    expect(sessionIds).toEqual(['codex-sess-text-001']);
    expect(events).toEqual([
      { kind: 'text', delta: 'Hello, ' },
      { kind: 'text', delta: 'world.' },
      { kind: 'turn_end', usage: { inputTokens: 123, outputTokens: 45 } },
    ]);
  });

  it('maps a tool_call to a tool_use (arguments carried as input)', () => {
    const { events, sessionIds } = run(readFixture('tool_use.jsonl'));
    expect(sessionIds).toEqual(['codex-sess-tool-001']);
    expect(events).toEqual([
      {
        kind: 'tool_use',
        name: 'shell',
        input: { command: 'ls -la', description: 'List files' },
      },
      { kind: 'turn_end', usage: { inputTokens: 200, outputTokens: 30 } },
    ]);
  });

  it('maps file_change add/modify/delete to file_edit ops', () => {
    const { events } = run(readFixture('file_edit.jsonl'));
    expect(events).toEqual([
      { kind: 'file_edit', path: '/repo/src/new.ts', op: 'create' },
      { kind: 'file_edit', path: '/repo/src/existing.ts', op: 'modify' },
      { kind: 'file_edit', path: '/repo/src/old.ts', op: 'delete' },
      { kind: 'turn_end', usage: { inputTokens: 300, outputTokens: 80 } },
    ]);
  });

  it('maps an error event carrying ONLY a string message', () => {
    const { events } = run(readFixture('error.jsonl'));
    expect(events).toEqual([
      { kind: 'error', message: 'The agent hit an unrecoverable error.' },
    ]);
  });

  it('captures session on resume and maps the resumed turn', () => {
    const { events, sessionIds } = run(readFixture('resume.jsonl'));
    expect(sessionIds).toEqual(['codex-sess-resume-abc']);
    expect(events).toEqual([
      { kind: 'text', delta: 'Resuming where we left off.' },
      {
        kind: 'tool_use',
        name: 'apply_patch',
        input: { path: '/repo/src/parser.ts' },
      },
      { kind: 'turn_end', usage: { inputTokens: 500, outputTokens: 60 } },
    ]);
  });

  it('ignores an unknown top-level type (forward-compat)', () => {
    const { events, sessionIds } = run(readFixture('unknown.jsonl'));
    expect(events).toEqual([]);
    expect(sessionIds).toEqual([]);
  });

  it('returns [] for non-record and structurally-empty input', () => {
    expect(normalizeCodex(null)).toEqual([]);
    expect(normalizeCodex(42)).toEqual([]);
    expect(normalizeCodex('a string')).toEqual([]);
    expect(normalizeCodex([])).toEqual([]);
    expect(normalizeCodex({ type: 'session_configured' })).toEqual([]); // no session_id
  });

  it('drops empty text deltas and unmappable/incomplete constructs', () => {
    expect(normalizeCodex({ type: 'agent_message_delta', delta: '' })).toEqual(
      [],
    );
    expect(normalizeCodex({ type: 'tool_call' })).toEqual([]); // no name
    expect(
      normalizeCodex({ type: 'file_change', path: '/x', kind: 'renamed' }),
    ).toEqual([]); // unknown kind
    expect(normalizeCodex({ type: 'file_change', kind: 'add' })).toEqual([]); // no path
  });

  it('falls back to a default message when an error carries no message string', () => {
    expect(normalizeCodex({ type: 'error' })).toEqual([
      { type: 'event', event: { kind: 'error', message: 'agent turn failed' } },
    ]);
  });

  it('omits usage when turn_complete carries none', () => {
    expect(normalizeCodex({ type: 'turn_complete' })).toEqual([
      { type: 'event', event: { kind: 'turn_end' } },
    ]);
  });
});

// ---------------------------------------------------------------------------
// buildArgs — the spawn argv (command-injection + capability surface)
// ---------------------------------------------------------------------------

/** Minimal valid StartTurnOpts, overridable per test. */
function opts(overrides: Partial<StartTurnOpts> = {}): StartTurnOpts {
  return {
    workspaceDir: '/tmp/ws',
    prompt: 'do the thing',
    attachments: [],
    mcpConfig: [],
    permissionPolicy: {},
    ...overrides,
  };
}

function fakeRawPtySpawner(): {
  spawner: RawPtySpawner;
  exit: (code: number) => void;
  spawnOptions: () => RawPtySpawnOptions | undefined;
} {
  let exitCallback: ((event: { exitCode: number }) => void) | undefined;
  let seen: RawPtySpawnOptions | undefined;
  const handle: RawPtyHandle = {
    ptyId: 'codex-test-pty',
    onData: () => undefined,
    onExit: (callback) => {
      exitCallback = callback;
    },
    kill: () => exitCallback?.({ exitCode: 0 }),
  };
  return {
    spawner: {
      spawn: async (options) => {
        seen = options;
        return handle;
      },
    },
    exit: (code) => exitCallback?.({ exitCode: code }),
    spawnOptions: () => seen,
  };
}

function fakeAppServerSpawner(): {
  spawner: RawPtySpawner;
  requests: Record<string, unknown>[];
  notify: (message: Record<string, unknown> | string) => void;
  disconnect: (code: number) => void;
  failWrites: () => void;
} {
  let stdoutPath = '';
  let exitCallback: ((event: { exitCode: number }) => void) | undefined;
  let exited = false;
  let writesFail = false;
  const requests: Record<string, unknown>[] = [];
  const writeServer = (message: Record<string, unknown> | string): void => {
    appendFileSync(
      stdoutPath,
      typeof message === 'string'
        ? `${message}\n`
        : `${JSON.stringify(message)}\n`,
    );
  };
  const disconnect = (code: number): void => {
    if (exited) return;
    exited = true;
    exitCallback?.({ exitCode: code });
  };
  return {
    spawner: {
      bidirectional: true,
      spawn: async (options) => {
        stdoutPath = options.env!.HARNESS_AGENT_STDOUT!;
        return {
          ptyId: 'app-server-test-pty',
          onData: () => undefined,
          onExit: (callback) => {
            exitCallback = callback;
          },
          write: (line) => {
            if (writesFail) throw new Error('simulated closed PTY');
            const request = JSON.parse(line) as Record<string, unknown>;
            requests.push(request);
            if (request.method === 'initialize') {
              writeServer({ id: 1, result: { userAgent: 'codex-test' } });
            } else if (
              request.method === 'thread/start' ||
              request.method === 'thread/resume' ||
              request.method === 'thread/fork'
            ) {
              writeServer({
                id: 2,
                result: { thread: { id: 'thread-v2' } },
              });
            } else if (request.method === 'turn/start') {
              writeServer({ id: 3, result: { turn: { id: 'turn-v2' } } });
            }
          },
          kill: async () => disconnect(0),
          forceKill: async () => disconnect(137),
        };
      },
    },
    requests,
    notify: writeServer,
    disconnect,
    failWrites: () => {
      writesFail = true;
    },
  };
}

/** Collect the values supplied through Codex's native `-c key=value` overrides. */
function configOverrides(args: string[]): string[] {
  return args.flatMap((arg, index) =>
    arg === '-c' && args[index + 1] !== undefined ? [args[index + 1]!] : [],
  );
}

describe('Codex adapter — buildArgs', () => {
  it('passes exec --json and the prompt as the final positional after `--`', () => {
    const args = buildArgs(opts());
    expect(args.slice(0, 2)).toEqual(['exec', '--json']);
    // Prompt is the last argument, guarded by a `--` end-of-flags separator so a
    // dash-leading prompt can never be read as a flag (arg-injection defense).
    expect(args[args.length - 2]).toBe('--');
    expect(args[args.length - 1]).toBe('do the thing');
  });

  it('appends serialized attachments to the single prompt argument', () => {
    const args = buildArgs(
      opts({
        attachments: [{ type: 'file', path: '/repo/README.md' }],
      }),
    );
    const prompt = args[args.length - 1];
    expect(prompt).toContain('do the thing');
    expect(prompt).toContain('[Attached file: /repo/README.md]');
  });

  it('uses the exec resume subcommand when resuming a session', () => {
    const args = buildArgs(opts({ sessionId: 'codex-sess-1' }));
    expect(args.slice(0, 3)).toEqual(['exec', 'resume', '--json']);
    expect(args.slice(-3)).toEqual(['--', 'codex-sess-1', 'do the thing']);
  });

  it('uses the provider-native fork subcommand for a fork seed', () => {
    const forkSeed = {
      forkSession: true,
    } as unknown as Partial<StartTurnOpts>;
    const args = buildArgs(
      opts({ sessionId: 'codex-source-session', ...forkSeed }),
    );

    expect(args.slice(0, 3)).toEqual(['exec', 'fork', '--json']);
    expect(args.slice(-3)).toEqual([
      '--',
      'codex-source-session',
      'do the thing',
    ]);
    expect(args).not.toContain('resume');
  });

  it('does not pretend app plan mode is a Codex CLI capability', () => {
    for (const mode of ['default', 'plan', 'auto_accept'] as const) {
      const args = buildArgs(opts({ mode }));
      expect(args).toContain('--dangerously-bypass-approvals-and-sandbox');
      expect(args).not.toContain('--sandbox');
      expect(args).not.toContain('--ask-for-approval');
    }
  });

  it('uses provider-native non-interactive read-only args for review roles', () => {
    const args = buildArgs(
      opts({ mode: 'default', readOnlyMode: true, prompt: '--inspect-only' }),
    );

    expect(args).toContain('--sandbox');
    expect(args).toContain('read-only');
    expect(args).not.toContain('--ask-for-approval');
    expect(configOverrides(args)).toContain('approval_policy="never"');
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(args.slice(-2)).toEqual(['--', '--inspect-only']);
  });

  it('uses workspace-write sandboxing for writable meta children', () => {
    const args = buildArgs(
      opts({ mode: 'default', scopedWriteMode: true, metaRunId: 'run-1' }),
    );

    expect(args).toContain('--sandbox');
    expect(args).toContain('workspace-write');
    expect(args).not.toContain('--ask-for-approval');
    expect(configOverrides(args)).toContain('approval_policy="never"');
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  });

  it('passes the selected reasoning effort through a config override', () => {
    const args = buildArgs(opts({ effort: 'xhigh' }));
    const i = args.indexOf('-c');
    expect(args.slice(i, i + 2)).toEqual([
      '-c',
      'model_reasoning_effort="xhigh"',
    ]);
  });

  it('passes the selected model on fresh and resumed turns', () => {
    for (const sessionId of [undefined, 'codex-sess-1']) {
      const args = buildArgs(opts({ model: 'gpt-6.1-sol', sessionId }));
      const i = args.indexOf('--model');

      expect(args.slice(i, i + 2)).toEqual(['--model', 'gpt-6.1-sol']);
    }
  });

  it('translates model ids persisted by the former Codex catalogue', () => {
    const args = buildArgs(opts({ model: 'codex-gpt-5-6-terra' }));
    const i = args.indexOf('--model');

    expect(args.slice(i, i + 2)).toEqual(['--model', 'gpt-5.6-terra']);
  });

  it('passes MCP servers through Codex-native config overrides', () => {
    const servers: McpServerConfig[] = [
      {
        name: 'my-server',
        command: 'my-cmd',
        args: ['--flag'],
        env: { TOKEN: 'secret' },
      },
    ];
    const prepared = prepareCodexMcpConfig(servers);
    try {
      expect(() => buildArgs(opts({ mcpConfig: servers }))).toThrow(
        'Codex MCP configuration was not prepared',
      );
      const args = buildArgs(opts({ mcpConfig: servers }), prepared.override);
      const override = configOverrides(args).find((value) =>
        value.startsWith('mcp_servers='),
      );
      expect(args).not.toContain('--mcp-config');
      expect(override).toBeDefined();
      expect(override).not.toContain('my-cmd');
      expect(override).not.toContain('secret');

      const parsed = parseToml(override!) as {
        mcp_servers: Record<
          string,
          { command: string; args: string[]; env: Record<string, string> }
        >;
      };
      const proxy = parsed.mcp_servers['my-server'];
      expect(proxy?.command).toBe(process.execPath);
      expect(proxy?.args[0]).toMatch(/mcp-launcher\.js$/);
      expect(proxy?.env.ELECTRON_RUN_AS_NODE).toBe('1');
      const configPath = proxy!.env.HARNESS_MCP_LAUNCH_CONFIG!;
      expect(statSync(configPath).isFile()).toBe(true);
      if (process.platform !== 'win32') {
        expect(statSync(configPath).mode & 0o777).toBe(0o600);
      }
      expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
        command: 'my-cmd',
        args: ['--flag'],
        env: { TOKEN: 'secret' },
      });
      prepared.cleanup();
      expect(existsSync(configPath)).toBe(false);
    } finally {
      prepared.cleanup();
    }
  });

  it('quotes provider configuration so names and values remain inert TOML data', () => {
    const servers: McpServerConfig[] = [
      {
        name: 'server.with spaces',
        command: 'node',
        args: ['$(touch /tmp/nope)', 'line\nbreak'],
        env: { 'TOKEN.NAME': 'a"b\\c' },
      },
    ];
    const prepared = prepareCodexMcpConfig(servers);
    try {
      const args = buildArgs(opts({ mcpConfig: servers }), prepared.override);
      const override = configOverrides(args).find((value) =>
        value.startsWith('mcp_servers='),
      );
      expect(override).toBeDefined();
      expect(override).not.toContain('$(touch /tmp/nope)');
      expect(override).not.toContain('a\\"b');
      expect(parseToml(override!)).toHaveProperty([
        'mcp_servers',
        'server.with spaces',
      ]);
    } finally {
      prepared.cleanup();
    }
  });

  it('omits MCP configuration when there are no MCP servers', () => {
    const prepared = prepareCodexMcpConfig([]);
    const args = buildArgs(opts(), prepared.override);
    expect(args).not.toContain('--mcp-config');
    expect(
      configOverrides(args).some((value) => value.startsWith('mcp_servers=')),
    ).toBe(false);
  });
});

describe('Codex adapter — fork session capture', () => {
  it('does not expose the source session when a fork exits before a child id', async () => {
    const fake = fakeRawPtySpawner();
    const harness = new CodexHarness(fake.spawner);
    const sink = {
      push: vi.fn(),
      end: vi.fn(),
      error: vi.fn(),
    };
    const handlePromise = harness.startTurn(
      opts({ sessionId: 'source-session', forkSession: true }),
      sink,
    );

    await vi.waitFor(() => expect(fake.spawnOptions()).toBeDefined());
    fake.exit(1);

    await expect(handlePromise).resolves.toMatchObject({ sessionId: '' });
  });

  it('does not expose the source session when a fork child-id wait times out', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeRawPtySpawner();
      const harness = new CodexHarness(fake.spawner);
      const sink = {
        push: vi.fn(),
        end: vi.fn(),
        error: vi.fn(),
      };
      const handlePromise = harness.startTurn(
        opts({ sessionId: 'source-session', forkSession: true }),
        sink,
      );

      await vi.waitFor(() => expect(fake.spawnOptions()).toBeDefined());
      await vi.advanceTimersByTimeAsync(15_001);
      await expect(handlePromise).resolves.toMatchObject({ sessionId: '' });
      fake.exit(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Codex adapter — app-server v2 transport', () => {
  it.skipIf(process.platform === 'win32')(
    'delivers a long UTF-8 turn/start intact through a real PTY after resume',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'harness-resume-'));
      const pty = new PtyService(new ProcessRegistry());
      const prompt = 'Review '.repeat(190) + '中文🧪'.repeat(600);
      // Keep the adapter, launcher and terminal real. Only replace the provider
      // with a local line-based peer that records what arrived on stdin.
      const peer = `
        const lines = require('node:readline').createInterface({ input: process.stdin });
        lines.on('line', line => {
          const { id, method, params } = JSON.parse(line);
          if (method === 'initialized') return;
          if (method === 'turn/start') {
            require('node:fs').writeFileSync('received', params.input[0].text);
            console.log(JSON.stringify({ id, result: { turn: { id: 'turn' } } }));
            process.exit(0);
          }
          console.log(JSON.stringify({ id, result: { thread: { id: 'source-thread' } } }));
        });
      `;
      const harness = new CodexHarness({
        bidirectional: true,
        spawn: async (options) => {
          const path = options.env!.HARNESS_PTY_COMMAND_CONFIG!;
          const config = JSON.parse(readFileSync(path, 'utf8')) as Record<
            string,
            unknown
          >;
          writeFileSync(
            path,
            JSON.stringify({
              ...config,
              command: process.execPath,
              args: ['-e', peer],
              env: { ELECTRON_RUN_AS_NODE: '1' },
            }),
          );
          return pty.spawnRaw({
            ...options,
            args: [
              fileURLToPath(
                new URL('../pty-command-launcher.ts', import.meta.url),
              ),
            ],
          });
        },
      });
      try {
        await harness.startTurn(
          opts({ workspaceDir: dir, sessionId: 'source-thread', prompt }),
          { push: vi.fn(), end: vi.fn(), error: vi.fn() },
        );
        expect(readFileSync(join(dir, 'received'), 'utf8')).toBe(prompt);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    12_000,
  );

  it('reports the lifecycle signals supported by the production transport', () => {
    const fake = fakeAppServerSpawner();
    expect(
      new CodexHarness(fake.spawner).capabilities().activityFidelity,
    ).toEqual({
      level: 'degraded',
      protocol: 'app-server-v2',
      unavailable: ['skills'],
    });
  });

  it('builds official thread and turn params with provider-enforced sandboxing', () => {
    expect(buildAppServerArgs('mcp_servers={}')).toEqual([
      'app-server',
      '--stdio',
      '-c',
      'mcp_servers={}',
    ]);
    expect(
      buildAppServerThreadParams(
        opts({
          sessionId: 'source-thread',
          scopedWriteMode: true,
          model: 'codex-gpt-5-6-terra',
        }),
      ),
    ).toEqual(
      expect.objectContaining({
        threadId: 'source-thread',
        cwd: '/tmp/ws',
        approvalPolicy: 'never',
        sandbox: 'workspace-write',
        model: 'gpt-5.6-terra',
        excludeTurns: true,
      }),
    );
    expect(
      buildAppServerTurnParams(
        opts({ readOnlyMode: true, effort: 'xhigh' }),
        'thread-v2',
      ),
    ).toEqual(
      expect.objectContaining({
        threadId: 'thread-v2',
        approvalPolicy: 'never',
        effort: 'xhigh',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        input: [{ type: 'text', text: 'do the thing', text_elements: [] }],
      }),
    );
  });

  it.each([
    [undefined, false, 'thread/start'],
    ['source-thread', false, 'thread/resume'],
    ['source-thread', true, 'thread/fork'],
  ] as const)(
    'negotiates initialize and %s/%s through %s',
    async (sessionId, forkSession, threadMethod) => {
      const fake = fakeAppServerSpawner();
      const sink = { push: vi.fn(), end: vi.fn(), error: vi.fn() };
      const handle = await new CodexHarness(fake.spawner).startTurn(
        opts({ sessionId, forkSession }),
        sink,
      );

      expect(handle.sessionId).toBe('thread-v2');
      expect(fake.requests.map((request) => request.method)).toEqual([
        'initialize',
        'initialized',
        threadMethod,
        'turn/start',
      ]);
      const threadRequest = fake.requests.find(
        (request) => request.method === threadMethod,
      );
      if (sessionId) {
        expect(threadRequest?.params).toEqual(
          expect.objectContaining({ threadId: 'source-thread' }),
        );
      }
      fake.notify({
        method: 'turn/completed',
        params: {
          threadId: 'thread-v2',
          turn: { id: 'turn-v2', status: 'completed', error: null },
        },
      });
      await vi.waitFor(() => expect(sink.end).toHaveBeenCalledOnce());
    },
  );

  it('streams official camelCase lifecycle notifications and denies requests', async () => {
    const fake = fakeAppServerSpawner();
    const sink = { push: vi.fn(), end: vi.fn(), error: vi.fn() };
    const handle = await new CodexHarness(fake.spawner).startTurn(opts(), sink);

    fake.notify('not-json');
    fake.notify({
      method: 'item/started',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        startedAtMs: 123,
        item: {
          type: 'collabAgentToolCall',
          id: 'collab-1',
          receiverThreadIds: ['agent-1'],
          status: 'inProgress',
        },
      },
    });
    fake.notify({
      method: 'item/agentMessage/delta',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        itemId: 'message-1',
        delta: 'hello',
      },
    });
    fake.notify({
      method: 'item/started',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        item: {
          type: 'subAgentActivity',
          id: 'background-agent',
          agentThreadId: 'agent-2',
          kind: 'started',
          agentPath: 'agent-2',
        },
      },
    });
    fake.notify({
      method: 'item/completed',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        item: {
          type: 'agentMessage',
          id: 'message-1',
          status: 'completed',
          phase: 'final_answer',
        },
      },
    });
    fake.notify({
      method: 'item/completed',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        item: {
          type: 'subAgentActivity',
          id: 'background-agent',
          agentThreadId: 'agent-2',
          kind: 'completed',
          agentPath: 'agent-2',
        },
      },
    });
    fake.notify({
      method: 'hook/started',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        run: { id: 'hook-1' },
      },
    });
    fake.notify({
      method: 'model/rerouted',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        fromModel: 'a',
        toModel: 'b',
      },
    });
    fake.notify({
      method: 'thread/compacted',
      params: { threadId: 'thread-v2', turnId: 'turn-v2' },
    });
    fake.notify({
      id: 41,
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 'thread-v2', turnId: 'turn-v2', itemId: 'cmd-1' },
    });
    fake.notify({
      id: 'question-1',
      method: 'item/tool/requestUserInput',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        itemId: 'question-item',
        questions: [{ id: 'q1', question: 'Choose', options: [] }],
      },
    });

    await vi.waitFor(() =>
      expect(fake.requests).toContainEqual({
        id: 41,
        result: { decision: 'decline' },
      }),
    );
    expect(fake.requests).toContainEqual({
      id: 'question-1',
      result: { answers: { q1: { answers: [] } } },
    });
    expect(sink.push).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'session_activity',
        operationId: 'collab-1',
        station: 'agents',
        agentId: 'agent-1',
        at: 123,
      }),
    );
    expect(sink.push).toHaveBeenCalledWith({ kind: 'text', delta: 'hello' });
    expect(sink.push).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'session_activity',
        operationId: 'hook-1',
        station: 'hooks',
      }),
    );
    expect(sink.push).toHaveBeenCalledWith(
      expect.objectContaining({ mark: 'model_switch', model: 'b' }),
    );
    expect(sink.push).toHaveBeenCalledWith(
      expect.objectContaining({ mark: 'context_compaction' }),
    );
    const activity = sink.push.mock.calls.map(([event]) => event);
    const answerReadyIndex = activity.findIndex(
      (event) =>
        event.kind === 'session_activity' && event.mark === 'answer_ready',
    );
    const backgroundCompletedIndex = activity.findIndex(
      (event) =>
        event.kind === 'session_activity' &&
        event.operationId === 'background-agent' &&
        event.status === 'completed',
    );
    expect(answerReadyIndex).toBeGreaterThanOrEqual(0);
    expect(backgroundCompletedIndex).toBeGreaterThanOrEqual(0);
    expect(answerReadyIndex).toBeLessThan(backgroundCompletedIndex);

    await handle.interrupt();
    expect(fake.requests).toContainEqual({
      id: 4,
      method: 'turn/interrupt',
      params: { threadId: 'thread-v2', turnId: 'turn-v2' },
    });
    fake.notify({
      method: 'turn/completed',
      params: {
        threadId: 'thread-v2',
        turn: { id: 'turn-v2', status: 'interrupted', error: null },
      },
    });
    await vi.waitFor(() => expect(sink.end).toHaveBeenCalledOnce());
  });

  it('streams progressive token usage and aggregates it into the terminal turn', async () => {
    const fake = fakeAppServerSpawner();
    const sink = { push: vi.fn(), end: vi.fn(), error: vi.fn() };
    await new CodexHarness(fake.spawner).startTurn(opts(), sink);

    fake.notify({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        tokenUsage: {
          total: {
            totalTokens: 140,
            inputTokens: 100,
            cachedInputTokens: 20,
            cacheWriteInputTokens: 5,
            outputTokens: 40,
            reasoningOutputTokens: 10,
          },
          last: {
            totalTokens: 140,
            inputTokens: 100,
            cachedInputTokens: 20,
            cacheWriteInputTokens: 5,
            outputTokens: 40,
            reasoningOutputTokens: 10,
          },
          modelContextWindow: 200_000,
        },
      },
    });
    fake.notify({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thread-v2',
        turnId: 'turn-v2',
        tokenUsage: {
          total: {
            totalTokens: 230,
            inputTokens: 160,
            cachedInputTokens: 30,
            cacheWriteInputTokens: 7,
            outputTokens: 70,
            reasoningOutputTokens: 15,
          },
          last: {
            totalTokens: 90,
            inputTokens: 60,
            cachedInputTokens: 10,
            cacheWriteInputTokens: 2,
            outputTokens: 30,
            reasoningOutputTokens: 5,
          },
          modelContextWindow: 200_000,
        },
      },
    });

    await vi.waitFor(() => {
      expect(sink.push).toHaveBeenCalledWith({
        kind: 'context_usage',
        usage: {
          inputTokens: 100,
          cachedInputTokens: 20,
          cacheWriteInputTokens: 5,
          outputTokens: 40,
        },
      });
      expect(sink.push).toHaveBeenCalledWith({
        kind: 'context_usage',
        usage: {
          inputTokens: 60,
          cachedInputTokens: 10,
          cacheWriteInputTokens: 2,
          outputTokens: 30,
        },
      });
    });

    fake.notify({
      method: 'turn/completed',
      params: {
        threadId: 'thread-v2',
        turn: { id: 'turn-v2', status: 'completed', error: null },
      },
    });

    await vi.waitFor(() => expect(sink.end).toHaveBeenCalledOnce());
    expect(sink.push).toHaveBeenCalledWith({
      kind: 'turn_end',
      usage: {
        inputTokens: 160,
        cachedInputTokens: 30,
        cacheWriteInputTokens: 7,
        outputTokens: 70,
      },
    });
  });

  it('emits one terminal error when the negotiated server disconnects', async () => {
    const fake = fakeAppServerSpawner();
    const sink = { push: vi.fn(), end: vi.fn(), error: vi.fn() };
    await new CodexHarness(fake.spawner).startTurn(opts(), sink);
    fake.disconnect(9);

    await vi.waitFor(() => expect(sink.end).toHaveBeenCalledOnce());
    expect(sink.push).toHaveBeenCalledWith({
      kind: 'error',
      message: 'codex exited with code 9',
    });
  });

  it('does not retry through exec-json when app-server negotiation disconnects', async () => {
    let spawnCount = 0;
    const launches: { args: string[] }[] = [];
    const spawner: RawPtySpawner = {
      bidirectional: true,
      spawn: async (options) => {
        spawnCount += 1;
        const launchConfig = JSON.parse(
          readFileSync(options.env!.HARNESS_PTY_COMMAND_CONFIG!, 'utf8'),
        ) as { args: string[] };
        launches.push(launchConfig);
        let onExit: ((event: { exitCode: number }) => void) | undefined;
        return {
          ptyId: 'failed-app-server',
          onData: () => undefined,
          onExit: (callback) => {
            onExit = callback;
          },
          write: () => setTimeout(() => onExit?.({ exitCode: 1 }), 0),
          kill: async () => undefined,
          forceKill: async () => undefined,
        };
      },
    };
    const sink = { push: vi.fn(), end: vi.fn(), error: vi.fn() };
    await expect(
      new CodexHarness(spawner).startTurn(opts(), sink),
    ).rejects.toThrow('Codex app-server exited during negotiation');

    expect(spawnCount).toBe(1);
    expect(launches[0]?.args.slice(0, 2)).toEqual(['app-server', '--stdio']);
  });

  it('contains PTY write failures during negotiation and after commitment', async () => {
    const spawner: RawPtySpawner = {
      bidirectional: true,
      spawn: async () => ({
        ptyId: 'write-failure',
        onData: () => undefined,
        onExit: () => undefined,
        write: () => {
          throw new Error('simulated closed PTY');
        },
        kill: async () => undefined,
        forceKill: async () => undefined,
      }),
    };
    await expect(
      new CodexHarness(spawner).startTurn(opts(), {
        push: vi.fn(),
        end: vi.fn(),
        error: vi.fn(),
      }),
    ).rejects.toThrow('Codex app-server transport failed');

    const fake = fakeAppServerSpawner();
    const sink = { push: vi.fn(), end: vi.fn(), error: vi.fn() };
    await new CodexHarness(fake.spawner).startTurn(opts(), sink);
    fake.failWrites();
    fake.notify({
      id: 99,
      method: 'item/commandExecution/requestApproval',
      params: { itemId: 'cmd-after-commit' },
    });
    await vi.waitFor(() =>
      expect(sink.push).toHaveBeenCalledWith({
        kind: 'error',
        message: 'Codex app-server transport failed',
      }),
    );
    expect(sink.end).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// capabilities — the point the UI degrades on
// ---------------------------------------------------------------------------

describe('CodexHarness — capabilities', () => {
  it('reports resume + MCP, no plan-mode, raw-terminal fallback', async () => {
    const { CodexHarness } = await import('./codex');
    const harness = new CodexHarness();
    expect(harness.id).toBe('codex');
    expect(harness.capabilities()).toEqual({
      supportsResume: true,
      supportsMcp: true,
      supportsPlanMode: false,
      rawTerminalFallback: true,
      supportsReadOnlyMode: true,
      supportsReadOnlyMcp: false,
      supportsScopedWriteMode: true,
      activityFidelity: {
        level: 'degraded',
        protocol: 'exec-json',
        unavailable: ['skills', 'hooks', 'memory', 'model'],
      },
    });
  });
});
