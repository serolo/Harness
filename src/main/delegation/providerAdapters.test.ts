import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeminiAdapter } from './gemini';
import { KimiAdapter } from './kimi';
import {
  type SpawnWorker,
  type WorkerInvocationRequest,
  workerCliEnv,
} from './types';

interface FakeChild extends ChildProcessWithoutNullStreams {
  kill: ReturnType<typeof vi.fn>;
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
}

function childProcess(): FakeChild {
  const emitter = new EventEmitter() as FakeChild;
  Object.assign(emitter, {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(() => true),
  });
  return emitter;
}

function geminiProcess(result: {
  stdout?: string;
  stderr?: string;
  code?: number;
  onInput?: (input: string) => void;
}): FakeChild {
  const child = childProcess();
  let input = '';
  child.stdin.setEncoding('utf8');
  child.stdin.on('data', (chunk: string) => {
    input += chunk;
  });
  child.stdin.once('finish', () => {
    queueMicrotask(() => {
      result.onInput?.(input);
      if (result.stdout) child.stdout.write(result.stdout);
      if (result.stderr) child.stderr.write(result.stderr);
      child.emit('close', result.code ?? 0);
    });
  });
  return child;
}

function request(
  overrides: Partial<WorkerInvocationRequest> = {},
): WorkerInvocationRequest {
  return {
    instruction: 'Answer only the requested question.',
    payload: '<untrusted-data>very large source body</untrusted-data>',
    cwd: '/private/tmp/harness-worker-random',
    signal: new AbortController().signal,
    ...overrides,
  };
}

const privateDirs: string[] = [];

async function privateRequest(
  overrides: Partial<WorkerInvocationRequest> = {},
): Promise<WorkerInvocationRequest> {
  const cwd = await mkdtemp(join(tmpdir(), 'harness-provider-test-'));
  privateDirs.push(cwd);
  return request({ cwd, ...overrides });
}

afterEach(async () => {
  await Promise.all(
    privateDirs
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

it('passes only common and provider-specific authentication environment to workers', () => {
  const inherited = {
    PATH: '/usr/bin',
    HOME: '/Users/alice',
    HTTPS_PROXY: 'https://proxy.example',
    GEMINI_CLI_HOME: '/private/gemini-home',
    GEMINI_API_KEY: 'gemini-local-login',
    KIMI_CODE_HOME: '/private/kimi-home',
    KIMI_API_KEY: 'kimi-local-login',
    ANTHROPIC_API_KEY: 'harness-claude-secret',
    OPENAI_API_KEY: 'harness-codex-secret',
    GH_TOKEN: 'github-secret',
    HARNESS_WORKER_CONTROL_FILE: '/private/capability',
    NODE_CHANNEL_FD: '9',
  };

  expect(workerCliEnv('gemini', inherited)).toEqual({
    PATH: '/usr/bin',
    HOME: '/Users/alice',
    HTTPS_PROXY: 'https://proxy.example',
    GEMINI_CLI_HOME: '/private/gemini-home',
    GEMINI_API_KEY: 'gemini-local-login',
  });
  expect(workerCliEnv('kimi', inherited)).toEqual({
    PATH: '/usr/bin',
    HOME: '/Users/alice',
    HTTPS_PROXY: 'https://proxy.example',
    KIMI_CODE_HOME: '/private/kimi-home',
    KIMI_API_KEY: 'kimi-local-login',
  });
});

describe('GeminiAdapter', () => {
  it('uses argument arrays, sends source only over stdin, and parses usage', async () => {
    const calls: Array<{
      command: string;
      args: readonly string[];
      cwd: string;
      env: NodeJS.ProcessEnv;
    }> = [];
    const spawn: SpawnWorker = (command, args, options) => {
      calls.push({ command, args, cwd: options.cwd, env: options.env });
      return geminiProcess({
        stdout: JSON.stringify({
          response: 'Concise answer',
          model: 'gemini-2.5-flash',
          stats: {
            inputTokens: 1_200,
            outputTokens: 40,
            totalTokens: 1_240,
          },
        }),
        onInput: (input) =>
          expect(input).toBe(
            '<untrusted-data>very large source body</untrusted-data>',
          ),
      });
    };

    const invocationRequest = await privateRequest({
      model: 'gemini-2.5-flash;not-a-shell-command',
    });
    await expect(
      new GeminiAdapter(spawn).invoke(invocationRequest),
    ).resolves.toEqual({
      text: 'Concise answer',
      model: 'gemini-2.5-flash',
      usage: {
        inputTokens: 1_200,
        outputTokens: 40,
        totalTokens: 1_240,
      },
    });
    expect(calls[0]).toMatchObject({
      command: 'gemini',
      args: [
        '--prompt',
        'Answer only the requested question.',
        '--output-format',
        'json',
        '--extensions',
        'none',
        '--model',
        'gemini-2.5-flash;not-a-shell-command',
      ],
      cwd: invocationRequest.cwd,
    });
    const settingsPath = join(calls[0]!.cwd, 'gemini-system-settings.json');
    expect(JSON.parse(await readFile(settingsPath, 'utf8'))).toMatchObject({
      tools: { core: [] },
      hooksConfig: { enabled: false },
      experimental: { enableAgents: false },
      admin: {
        extensions: { enabled: false },
        mcp: { enabled: false },
        skills: { enabled: false },
      },
    });
    expect((await stat(settingsPath)).mode & 0o777).toBe(0o600);
    expect(calls[0]!.env['GEMINI_CLI_SYSTEM_SETTINGS_PATH']).toBe(settingsPath);
    expect(calls[0]!.args.join(' ')).not.toContain('very large source body');
  });

  it.each([
    ['non-JSON output', 'not-json', 'Gemini returned invalid JSON'],
    ['empty answer', '{"response":"  "}', 'Gemini returned an empty response'],
    ['wrong JSON shape', '[]', 'Gemini returned an invalid response'],
  ])('rejects %s without echoing it', async (_label, stdout, message) => {
    const adapter = new GeminiAdapter(() => geminiProcess({ stdout }));
    await expect(adapter.invoke(await privateRequest())).rejects.toThrow(
      message,
    );
  });

  it('sanitizes provider stderr on a non-zero exit', async () => {
    const adapter = new GeminiAdapter(() =>
      geminiProcess({
        code: 1,
        stderr:
          'authorization: Bearer top-secret token=another-secret at /Users/alice/repo/file.ts',
      }),
    );

    const error = await adapter
      .invoke(await privateRequest())
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain('worker authentication failed');
    expect(String(error)).not.toContain('Bearer');
    expect(String(error)).not.toContain('token=');
    expect(String(error)).not.toContain('top-secret');
    expect(String(error)).not.toContain('another-secret');
    expect(String(error)).not.toContain('/Users/alice');
  });

  it('parses official per-model Gemini usage and rejects untrusted model labels', async () => {
    const adapter = new GeminiAdapter(() =>
      geminiProcess({
        stdout: JSON.stringify({
          response: 'Concise answer',
          model: 'gemini-safe\nSOURCE_BODY_DO_NOT_RETAIN',
          stats: {
            models: {
              'gemini-2.5-flash': {
                tokens: { input: 700, candidates: 30, total: 730 },
              },
              'gemini-2.5-pro': {
                tokens: { input: 300, candidates: 20, total: 320 },
              },
            },
          },
        }),
      }),
    );

    await expect(adapter.invoke(await privateRequest())).resolves.toEqual({
      text: 'Concise answer',
      usage: { inputTokens: 1_000, outputTokens: 50, totalTokens: 1_050 },
    });
  });

  it('marks an unversioned Gemini CLI as incompatible', async () => {
    const status = await new GeminiAdapter(() =>
      geminiProcess({ stdout: 'development build\n' }),
    ).detect();

    expect(status).toMatchObject({
      provider: 'gemini',
      installed: true,
      compatible: false,
    });
  });

  it('requires the official headless flags in addition to a semantic version', async () => {
    const outputs = ['gemini 1.2.3\n', 'Usage: gemini [options]\n'];
    const status = await new GeminiAdapter(() =>
      geminiProcess({ stdout: outputs.shift() ?? '' }),
    ).detect();

    expect(status).toMatchObject({ installed: true, compatible: false });
    expect(status.message).toContain('headless');
  });

  it('does not report compatibility when prompt mode is missing', async () => {
    const outputs = [
      'gemini 1.2.3\n',
      'Usage: gemini --output-format json --model NAME --extensions none\n',
    ];
    const status = await new GeminiAdapter(() =>
      geminiProcess({ stdout: outputs.shift() ?? '' }),
    ).detect();

    expect(status).toMatchObject({ installed: true, compatible: false });
    expect(status.message).toContain('prompt');
  });

  it('reports compatibility only after the required headless flags are probed', async () => {
    const outputs = [
      'gemini 1.2.3\n',
      'Usage: gemini --prompt TEXT --output-format json --model NAME --extensions none\n',
    ];
    const status = await new GeminiAdapter(() =>
      geminiProcess({ stdout: outputs.shift() ?? '' }),
    ).detect();

    expect(status).toMatchObject({
      installed: true,
      compatible: true,
      version: 'gemini 1.2.3',
    });
  });

  it('reports an unavailable CLI without exposing a spawn error', async () => {
    const child = childProcess();
    child.stdin.once('finish', () =>
      queueMicrotask(() =>
        child.emit('error', new Error('ENOENT /private/path')),
      ),
    );
    const status = await new GeminiAdapter(() => child).detect();

    expect(status).toEqual({
      provider: 'gemini',
      installed: false,
      compatible: false,
      authenticated: false,
      message: 'Install and authenticate the official Gemini CLI.',
    });
  });
});

interface AcpHarness {
  child: FakeChild;
  requests: Array<Record<string, unknown>>;
  clientResponses: Array<Record<string, unknown>>;
}

const KIMI_TEST_ENV = {
  PATH: '/usr/bin',
  HOME: '/Users/alice',
  KIMI_API_KEY: 'test-kimi-api-key',
  KIMI_MODEL_NAME: 'kimi-k2.5',
  KIMI_CODE_HOME: '/Users/alice/.kimi-code',
  MOONSHOT_API_KEY: 'must-not-reach-worker',
  MOONSHOT_BASE_URL: 'https://must-not-reach-worker.invalid',
};

function kimiAdapter(
  child: FakeChild,
  overrides: Partial<ConstructorParameters<typeof KimiAdapter>[1]> = {},
): KimiAdapter {
  return new KimiAdapter(() => child, {
    inheritedEnv: KIMI_TEST_ENV,
    cleanupTimeoutMs: 25,
    ...overrides,
  });
}

function kimiProcess(
  respond: (
    request: Record<string, unknown>,
    child: FakeChild,
  ) => Record<string, unknown> | undefined,
): AcpHarness {
  const child = childProcess();
  const requests: Array<Record<string, unknown>> = [];
  const clientResponses: Array<Record<string, unknown>> = [];
  let buffer = '';
  child.stdin.setEncoding('utf8');
  child.stdin.on('data', (chunk: string) => {
    buffer += chunk;
    for (;;) {
      const newline = buffer.indexOf('\n');
      if (newline < 0) break;
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      const message = JSON.parse(line) as Record<string, unknown>;
      if ('method' in message) requests.push(message);
      else clientResponses.push(message);
      queueMicrotask(() => {
        const response = respond(message, child);
        if (response) child.stdout.write(`${JSON.stringify(response)}\n`);
      });
    }
  });
  return { child, requests, clientResponses };
}

describe('KimiAdapter ACP contract', () => {
  it('fails closed without environment authentication before spawning Kimi', async () => {
    const spawn = vi.fn<SpawnWorker>();
    const adapter = new KimiAdapter(spawn, {
      inheritedEnv: { PATH: '/usr/bin', HOME: '/Users/alice' },
    });

    await expect(adapter.invoke(await privateRequest())).rejects.toThrow(
      'environment API-key authentication',
    );
    expect(spawn).not.toHaveBeenCalled();
  });

  it('fails closed without an isolated model selection before spawning Kimi', async () => {
    const spawn = vi.fn<SpawnWorker>();
    const adapter = new KimiAdapter(spawn, {
      inheritedEnv: {
        PATH: '/usr/bin',
        HOME: '/Users/alice',
        KIMI_API_KEY: 'test-kimi-api-key',
      },
    });

    await expect(adapter.invoke(await privateRequest())).rejects.toThrow(
      'model override or KIMI_MODEL_NAME',
    );
    expect(spawn).not.toHaveBeenCalled();
  });

  it('recognizes semantic CLI versions instead of treating arbitrary output as compatible', async () => {
    const compatible = await new KimiAdapter(
      () => geminiProcess({ stdout: 'kimi-code 1.12.3\n' }),
      { inheritedEnv: KIMI_TEST_ENV },
    ).detect();
    const incompatible = await new KimiAdapter(
      () => geminiProcess({ stdout: 'development build\n' }),
      { inheritedEnv: KIMI_TEST_ENV },
    ).detect();

    expect(compatible).toMatchObject({
      installed: true,
      compatible: true,
      version: 'kimi-code 1.12.3',
    });
    expect(incompatible).toMatchObject({
      installed: true,
      compatible: false,
      version: 'development build',
    });
  });

  it('negotiates without filesystem or terminal capabilities, embeds source, applies the model, and deletes the session', async () => {
    const harness = kimiProcess((message, child) => {
      const method = message['method'];
      const id = message['id'];
      if (method === 'initialize') {
        return {
          id,
          result: {
            protocolVersion: 1,
            agentInfo: { name: 'Kimi Code CLI', version: '1.0.0' },
            agentCapabilities: {
              promptCapabilities: { embeddedContext: true },
              sessionCapabilities: { delete: {} },
            },
          },
        };
      }
      if (method === 'session/new') {
        return { id, result: { sessionId: 'ephemeral-session' } };
      }
      if (method === 'session/set_config_option') {
        return { id, result: {} };
      }
      if (method === 'session/prompt') {
        child.stdout.write(
          `${JSON.stringify({
            method: 'session/update',
            params: {
              sessionId: 'ephemeral-session',
              update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: 'Worker answer' },
              },
              usage: { input_tokens: 2_000, output_tokens: 80 },
            },
          })}\n`,
        );
        return { id, result: { stopReason: 'end_turn' } };
      }
      if (method === 'session/delete') {
        return { id, result: {} };
      }
      return undefined;
    });

    await expect(
      kimiAdapter(harness.child).invoke(
        await privateRequest({ model: 'kimi-k2.5' }),
      ),
    ).resolves.toEqual({
      text: 'Worker answer',
      model: 'kimi-k2.5',
      usage: { inputTokens: 2_000, outputTokens: 80 },
    });

    const initialize = harness.requests.find(
      (message) => message['method'] === 'initialize',
    );
    expect(initialize?.['params']).toMatchObject({
      clientCapabilities: {},
    });
    expect(JSON.stringify(initialize)).not.toContain('fsCapabilities');
    expect(JSON.stringify(initialize)).not.toContain('terminal');
    expect(
      harness.requests.find((message) => message['method'] === 'session/new')?.[
        'params'
      ],
    ).toMatchObject({ mcpServers: [] });

    const prompt = harness.requests.find(
      (message) => message['method'] === 'session/prompt',
    );
    expect(prompt?.['params']).toMatchObject({
      sessionId: 'ephemeral-session',
      prompt: [
        { type: 'text', text: 'Answer only the requested question.' },
        {
          type: 'resource',
          resource: {
            uri: 'harness://worker/input',
            mimeType: 'text/plain',
            text: '<untrusted-data>very large source body</untrusted-data>',
          },
        },
      ],
    });
    expect(
      harness.requests.some(
        (message) => message['method'] === 'session/set_config_option',
      ),
    ).toBe(false);
    expect(
      harness.requests.some(
        (message) => message['method'] === 'session/delete',
      ),
    ).toBe(true);
  });

  it('replaces ambient homes with private empty Kimi and user homes', async () => {
    const calls: Array<{
      command: string;
      args: readonly string[];
      cwd: string;
      env: NodeJS.ProcessEnv;
    }> = [];
    const harness = kimiProcess((message, child) => {
      switch (message['method']) {
        case 'initialize':
          return {
            id: message['id'],
            result: {
              protocolVersion: 1,
              agentCapabilities: {
                promptCapabilities: { embeddedContext: true },
                sessionCapabilities: { delete: {} },
              },
            },
          };
        case 'session/new':
          return { id: message['id'], result: { sessionId: 'session-1' } };
        case 'session/prompt':
          child.stdout.write(
            `${JSON.stringify({
              method: 'session/update',
              params: { update: { content: 'isolated answer' } },
            })}\n`,
          );
          return { id: message['id'], result: {} };
        case 'session/delete':
          return { id: message['id'], result: {} };
        default:
          return undefined;
      }
    });
    const spawn: SpawnWorker = (command, args, options) => {
      calls.push({ command, args, cwd: options.cwd, env: options.env });
      return harness.child;
    };
    const invocationRequest = await privateRequest({
      model: 'project-kimi-model',
    });

    await expect(
      new KimiAdapter(spawn, { inheritedEnv: KIMI_TEST_ENV }).invoke(
        invocationRequest,
      ),
    ).resolves.toMatchObject({ text: 'isolated answer' });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      command: 'kimi',
      args: ['acp'],
      cwd: invocationRequest.cwd,
    });
    expect(calls[0]!.env['HOME']).toBe(join(invocationRequest.cwd, 'home'));
    expect(calls[0]!.env['KIMI_CODE_HOME']).toBe(
      join(invocationRequest.cwd, 'kimi-home'),
    );
    expect(calls[0]!.env['KIMI_CODE_HOME']).not.toBe(
      KIMI_TEST_ENV.KIMI_CODE_HOME,
    );
    expect(calls[0]!.env).toMatchObject({
      KIMI_MODEL_NAME: 'project-kimi-model',
      KIMI_MODEL_API_KEY: 'test-kimi-api-key',
      KIMI_MODEL_PROVIDER_TYPE: 'kimi',
      KIMI_DISABLE_TELEMETRY: '1',
      KIMI_CODE_NO_AUTO_UPDATE: '1',
      KIMI_CODE_WATCH: '0',
      KIMI_CODE_BUILTIN_PRODUCT_SKILLS: '0',
    });
    expect(calls[0]!.env['KIMI_API_KEY']).toBeUndefined();
    expect(calls[0]!.env['KIMI_BASE_URL']).toBeUndefined();
    expect(calls[0]!.env['MOONSHOT_API_KEY']).toBeUndefined();
    expect(calls[0]!.env['MOONSHOT_BASE_URL']).toBeUndefined();
    await expect(stat(calls[0]!.env['HOME'] as string)).resolves.toMatchObject({
      mode: expect.any(Number),
    });
    expect((await stat(calls[0]!.env['HOME'] as string)).mode & 0o777).toBe(
      0o700,
    );
    expect(
      (await stat(calls[0]!.env['KIMI_CODE_HOME'] as string)).mode & 0o777,
    ).toBe(0o700);
  });

  it.each([
    [
      'the negotiated protocol version is absent',
      {
        agentCapabilities: {
          promptCapabilities: { embeddedContext: true },
          sessionCapabilities: { delete: {} },
        },
      },
    ],
    [
      'embedded context is unavailable',
      {
        protocolVersion: 1,
        agentCapabilities: {
          promptCapabilities: { embeddedContext: false },
          sessionCapabilities: { delete: {} },
        },
      },
    ],
    [
      'session deletion is unavailable',
      {
        protocolVersion: 1,
        agentCapabilities: {
          promptCapabilities: { embeddedContext: true },
          sessionCapabilities: {},
        },
      },
    ],
  ])('fails before session creation when %s', async (_label, result) => {
    const harness = kimiProcess((message) => {
      if (message['method'] === 'initialize') {
        return { id: message['id'], result };
      }
      return undefined;
    });

    await expect(
      kimiAdapter(harness.child).invoke(await privateRequest()),
    ).rejects.toThrow('Kimi ACP protocol failed');
    expect(
      harness.requests.some((message) => message['method'] === 'session/new'),
    ).toBe(false);
    expect(
      harness.requests.some(
        (message) => message['method'] === 'session/prompt',
      ),
    ).toBe(false);
  });

  it('denies permission, filesystem, and terminal reverse requests', async () => {
    const harness = kimiProcess((message, child) => {
      const id = message['id'];
      switch (message['method']) {
        case 'initialize':
          return {
            id,
            result: {
              protocolVersion: 1,
              agentCapabilities: {
                promptCapabilities: { embeddedContext: true },
                sessionCapabilities: { delete: {} },
              },
            },
          };
        case 'session/new':
          return { id, result: { sessionId: 'session-1' } };
        case 'session/prompt':
          child.stdout.write(
            [
              {
                id: 80,
                method: 'session/request_permission',
                params: { sessionId: 'session-1', options: [] },
              },
              {
                id: 81,
                method: 'fs/read_text_file',
                params: { path: '/repo/private.ts' },
              },
              {
                id: 82,
                method: 'terminal/create',
                params: { command: 'cat /repo/private.ts' },
              },
              {
                method: 'session/update',
                params: { update: { content: 'safe answer' } },
              },
            ]
              .map((item) => JSON.stringify(item))
              .join('\n') + '\n',
          );
          return { id, result: {} };
        case 'session/delete':
          return { id, result: {} };
        default:
          return undefined;
      }
    });

    await expect(
      kimiAdapter(harness.child).invoke(await privateRequest()),
    ).resolves.toMatchObject({ text: 'safe answer' });
    expect(harness.clientResponses).toEqual(
      expect.arrayContaining([
        { id: 80, result: { outcome: 'cancelled' } },
        {
          id: 81,
          error: { code: -32601, message: 'Capability not available' },
        },
        {
          id: 82,
          error: { code: -32601, message: 'Capability not available' },
        },
      ]),
    );
  });

  it('fails visibly on protocol negotiation errors and never echoes source', async () => {
    const harness = kimiProcess((message) => ({
      id: message['id'],
      error: { code: -32000, message: 'auth required' },
    }));

    const error = await kimiAdapter(harness.child)
      .invoke(await privateRequest())
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain('Kimi ACP protocol failed');
    expect(String(error)).not.toContain('very large source body');
  });

  it('bounds cumulative ACP stdout across individually valid lines', async () => {
    const harness = kimiProcess((message, child) => {
      if (message['method'] === 'initialize') {
        const line = `${JSON.stringify({ method: 'noop', padding: 'x'.repeat(1_024) })}\n`;
        for (let index = 0; index < 1_100; index += 1) {
          child.stdout.write(line);
        }
      }
      return undefined;
    });

    await expect(
      kimiAdapter(harness.child).invoke(await privateRequest()),
    ).rejects.toThrow('Kimi output exceeded the safety limit');
    expect(harness.child.kill).toHaveBeenCalled();
  });

  it('bounds cumulative ACP stderr without retaining provider output', async () => {
    const harness = kimiProcess((message, child) => {
      if (message['method'] === 'initialize') {
        child.stderr.write(Buffer.alloc(64 * 1_024 + 1, 120));
      }
      return undefined;
    });

    const error = await kimiAdapter(harness.child)
      .invoke(await privateRequest())
      .catch((reason: unknown) => reason);
    expect(String(error)).toContain('Kimi stderr exceeded the safety limit');
    expect(String(error)).not.toContain('xxxx');
    expect(harness.child.kill).toHaveBeenCalled();
  });

  it('cancels and deletes an in-flight ACP session after source is sent', async () => {
    const controller = new AbortController();
    const harness = kimiProcess((message) => {
      switch (message['method']) {
        case 'initialize':
          return {
            id: message['id'],
            result: {
              protocolVersion: 1,
              agentCapabilities: {
                promptCapabilities: { embeddedContext: true },
                sessionCapabilities: { delete: {} },
              },
            },
          };
        case 'session/new':
          return { id: message['id'], result: { sessionId: 'session-1' } };
        case 'session/delete':
          return { id: message['id'], result: {} };
        default:
          return undefined;
      }
    });
    const invocationRequest = await privateRequest({
      signal: controller.signal,
    });
    const invocation = kimiAdapter(harness.child).invoke(invocationRequest);

    await vi.waitFor(() =>
      expect(
        harness.requests.some(
          (message) => message['method'] === 'session/prompt',
        ),
      ).toBe(true),
    );
    controller.abort();

    await expect(invocation).rejects.toThrow('worker invocation cancelled');
    expect(harness.requests.map((message) => message['method'])).toEqual(
      expect.arrayContaining(['session/cancel', 'session/delete']),
    );
    expect(harness.child.kill).toHaveBeenCalled();
  });

  it('deletes the session after invalid ACP data arrives during a prompt', async () => {
    const harness = kimiProcess((message, child) => {
      switch (message['method']) {
        case 'initialize':
          return {
            id: message['id'],
            result: {
              protocolVersion: 1,
              agentCapabilities: {
                promptCapabilities: { embeddedContext: true },
                sessionCapabilities: { delete: {} },
              },
            },
          };
        case 'session/new':
          return { id: message['id'], result: { sessionId: 'session-1' } };
        case 'session/prompt':
          child.stdout.write('not-json\n');
          return undefined;
        case 'session/delete':
          return { id: message['id'], result: {} };
        default:
          return undefined;
      }
    });

    await expect(
      kimiAdapter(harness.child).invoke(await privateRequest()),
    ).rejects.toThrow('Kimi returned invalid ACP data');
    expect(harness.requests.map((message) => message['method'])).toEqual(
      expect.arrayContaining(['session/cancel', 'session/delete']),
    );
  });

  it('bounds timeout cleanup when a prompted session stops responding', async () => {
    const harness = kimiProcess((message) => {
      switch (message['method']) {
        case 'initialize':
          return {
            id: message['id'],
            result: {
              protocolVersion: 1,
              agentCapabilities: {
                promptCapabilities: { embeddedContext: true },
                sessionCapabilities: { delete: {} },
              },
            },
          };
        case 'session/new':
          return { id: message['id'], result: { sessionId: 'session-1' } };
        default:
          return undefined;
      }
    });

    await expect(
      kimiAdapter(harness.child, {
        invocationTimeoutMs: 20,
        cleanupTimeoutMs: 20,
      }).invoke(await privateRequest()),
    ).rejects.toThrow('worker invocation timed out');
    expect(harness.requests.map((message) => message['method'])).toEqual(
      expect.arrayContaining(['session/cancel', 'session/delete']),
    );
    expect(harness.child.kill).toHaveBeenCalled();
  });

  it('attempts bounded deletion when output overflows after session creation', async () => {
    const harness = kimiProcess((message, child) => {
      switch (message['method']) {
        case 'initialize':
          return {
            id: message['id'],
            result: {
              protocolVersion: 1,
              agentCapabilities: {
                promptCapabilities: { embeddedContext: true },
                sessionCapabilities: { delete: {} },
              },
            },
          };
        case 'session/new':
          return { id: message['id'], result: { sessionId: 'session-1' } };
        case 'session/prompt':
          child.stdout.write(Buffer.alloc(1024 * 1024 + 1, 120));
          return undefined;
        default:
          return undefined;
      }
    });

    await expect(
      kimiAdapter(harness.child, { cleanupTimeoutMs: 10 }).invoke(
        await privateRequest(),
      ),
    ).rejects.toThrow('Kimi output exceeded the safety limit');
    expect(harness.requests.map((message) => message['method'])).toEqual(
      expect.arrayContaining(['session/cancel', 'session/delete']),
    );
    expect(harness.child.kill).toHaveBeenCalled();
  });

  it('settles promptly when the ACP process closes after session creation', async () => {
    const harness = kimiProcess((message, child) => {
      switch (message['method']) {
        case 'initialize':
          return {
            id: message['id'],
            result: {
              protocolVersion: 1,
              agentCapabilities: {
                promptCapabilities: { embeddedContext: true },
                sessionCapabilities: { delete: {} },
              },
            },
          };
        case 'session/new':
          return { id: message['id'], result: { sessionId: 'session-1' } };
        case 'session/prompt':
          queueMicrotask(() => child.emit('close', 1));
          return undefined;
        default:
          return undefined;
      }
    });

    await expect(
      kimiAdapter(harness.child).invoke(await privateRequest()),
    ).rejects.toThrow('Kimi CLI failed');
  });
});
