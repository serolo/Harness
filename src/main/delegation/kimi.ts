import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type {
  WorkerProviderStatus,
  WorkerTokenUsage,
} from '@shared/delegation';
import {
  collectBounded,
  MAX_WORKER_STDERR_BYTES,
  MAX_WORKER_STDOUT_BYTES,
  WORKER_TIMEOUT_MS,
} from './process';
import {
  spawnWorker,
  type SpawnWorker,
  type WorkerAdapter,
  type WorkerInvocationRequest,
  type WorkerInvocationResult,
  workerCliEnv,
} from './types';

interface JsonRpcMessage {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

const KIMI_CLEANUP_TIMEOUT_MS = 1_500;
const VERSION_PATTERN =
  /(?:^|\s)v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?:\s|$)/;

export interface KimiAdapterOptions {
  inheritedEnv?: NodeJS.ProcessEnv;
  invocationTimeoutMs?: number;
  cleanupTimeoutMs?: number;
}

async function isolatedKimiEnvironment(
  cwd: string,
  inherited: NodeJS.ProcessEnv,
  requestedModel: string | undefined,
): Promise<NodeJS.ProcessEnv> {
  const apiKey = inherited['KIMI_MODEL_API_KEY'] ?? inherited['KIMI_API_KEY'];
  if (!apiKey) {
    throw new AppError(
      'harness',
      'Kimi worker isolation requires environment API-key authentication; profile-only login is unavailable',
    );
  }
  const model = requestedModel ?? inherited['KIMI_MODEL_NAME'];
  if (!model) {
    throw new AppError(
      'harness',
      'Kimi worker isolation requires a model override or KIMI_MODEL_NAME; ambient profile models are unavailable',
    );
  }
  const home = join(cwd, 'home');
  const kimiHome = join(cwd, 'kimi-home');
  const cache = join(cwd, 'cache');
  const config = join(cwd, 'config');
  const data = join(cwd, 'data');
  const baseUrl =
    inherited['KIMI_MODEL_BASE_URL'] ?? inherited['KIMI_BASE_URL'];
  await Promise.all(
    [home, kimiHome, cache, config, data].map((path) =>
      mkdir(path, { recursive: false, mode: 0o700 }),
    ),
  );
  const env: NodeJS.ProcessEnv = {
    ...workerCliEnv('kimi', inherited),
    HOME: home,
    USERPROFILE: home,
    APPDATA: data,
    LOCALAPPDATA: data,
    XDG_CACHE_HOME: cache,
    XDG_CONFIG_HOME: config,
    XDG_DATA_HOME: data,
    KIMI_CODE_HOME: kimiHome,
    KIMI_DISABLE_TELEMETRY: '1',
    KIMI_CODE_NO_AUTO_UPDATE: '1',
    KIMI_CODE_WATCH: '0',
    KIMI_CODE_BUILTIN_PRODUCT_SKILLS: '0',
    KIMI_MODEL_NAME: model,
    KIMI_MODEL_API_KEY: apiKey,
    KIMI_MODEL_PROVIDER_TYPE: 'kimi',
    ...(baseUrl ? { KIMI_MODEL_BASE_URL: baseUrl } : {}),
  };
  // The synthetic KIMI_MODEL_* provider is the documented in-memory channel
  // for CI-style credentials. Do not also expose legacy provider variables to
  // config loaded by the CLI.
  delete env.KIMI_API_KEY;
  delete env.KIMI_BASE_URL;
  delete env.MOONSHOT_API_KEY;
  delete env.MOONSHOT_BASE_URL;
  return env;
}

function eventText(message: JsonRpcMessage): string {
  if (message.method !== 'session/update' || !message.params) return '';
  const params = message.params as Record<string, unknown>;
  const update = params['update'];
  if (!update || typeof update !== 'object') return '';
  const record = update as Record<string, unknown>;
  const content = record['content'];
  if (typeof content === 'string') return content;
  if (content && typeof content === 'object') {
    const text = (content as Record<string, unknown>)['text'];
    if (typeof text === 'string') return text;
  }
  return '';
}

function usageFromMessage(
  message: JsonRpcMessage,
): WorkerTokenUsage | undefined {
  const candidate =
    message.params && typeof message.params === 'object'
      ? (message.params as Record<string, unknown>)['usage']
      : undefined;
  if (!candidate || typeof candidate !== 'object') return undefined;
  const usage = candidate as Record<string, unknown>;
  const number = (key: string): number | undefined => {
    const value = usage[key];
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.round(value))
      : undefined;
  };
  const inputTokens = number('inputTokens') ?? number('input_tokens');
  const outputTokens = number('outputTokens') ?? number('output_tokens');
  const totalTokens = number('totalTokens') ?? number('total_tokens');
  return inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined
    ? undefined
    : { inputTokens, outputTokens, totalTokens };
}

export class KimiAdapter implements WorkerAdapter {
  readonly provider = 'kimi' as const;
  private readonly inheritedEnv: NodeJS.ProcessEnv;
  private readonly invocationTimeoutMs: number;
  private readonly cleanupTimeoutMs: number;

  constructor(
    private readonly spawn: SpawnWorker = spawnWorker,
    options: KimiAdapterOptions = {},
  ) {
    this.inheritedEnv = options.inheritedEnv ?? process.env;
    this.invocationTimeoutMs = options.invocationTimeoutMs ?? WORKER_TIMEOUT_MS;
    this.cleanupTimeoutMs = options.cleanupTimeoutMs ?? KIMI_CLEANUP_TIMEOUT_MS;
  }

  async detect(): Promise<WorkerProviderStatus> {
    const controller = new AbortController();
    try {
      const child = this.spawn('kimi', ['--version'], {
        cwd: tmpdir(),
        env: workerCliEnv(this.provider, this.inheritedEnv),
      });
      const result = await collectBounded(child, '', controller.signal, 10_000);
      const version = result.stdout.trim().slice(0, 120);
      const compatible = VERSION_PATTERN.test(version);
      return {
        provider: this.provider,
        installed: true,
        compatible,
        authenticated: false,
        ...(version ? { version } : {}),
        message: compatible
          ? 'ACP compatibility is verified on the first isolated invocation; environment API-key authentication plus a model override or KIMI_MODEL_NAME is required.'
          : 'Kimi CLI returned an unrecognized version; update the official CLI.',
      };
    } catch {
      return {
        provider: this.provider,
        installed: false,
        compatible: false,
        authenticated: false,
        message: 'Install and authenticate the official Kimi CLI.',
      };
    }
  }

  async invoke(
    request: WorkerInvocationRequest,
  ): Promise<WorkerInvocationResult> {
    const env = await isolatedKimiEnvironment(
      request.cwd,
      this.inheritedEnv,
      request.model,
    );
    const child = this.spawn('kimi', ['acp'], {
      cwd: request.cwd,
      env,
    });
    return new Promise((resolve, reject) => {
      let nextId = 1;
      let buffer = '';
      let text = '';
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let sessionId: string | undefined;
      let sourceSent = false;
      let usage: WorkerTokenUsage | undefined;
      let state: 'running' | 'finishing' | 'settled' = 'running';
      let childClosed = false;
      let hardStop: NodeJS.Timeout | undefined;
      const pending = new Map<number, (message: JsonRpcMessage) => void>();
      const deadline = setTimeout(() => {
        finish(new AppError('harness', 'worker invocation timed out'));
      }, this.invocationTimeoutMs);
      deadline.unref();
      const cleanup = (): void => {
        clearTimeout(deadline);
        request.signal.removeEventListener('abort', onAbort);
      };
      const stop = (): void => {
        if (childClosed) return;
        child.kill('SIGTERM');
        hardStop = setTimeout(() => child.kill('SIGKILL'), 2_000);
        hardStop.unref();
      };
      const write = (message: JsonRpcMessage): void => {
        if (childClosed || child.stdin.destroyed) {
          throw new Error('ACP transport is closed');
        }
        child.stdin.write(`${JSON.stringify(message)}\n`);
      };
      const call = (
        method: string,
        params: unknown,
      ): Promise<JsonRpcMessage> => {
        const id = nextId++;
        try {
          write({ id, method, params });
        } catch {
          return Promise.resolve({
            id,
            error: { code: -32000, message: 'transport closed' },
          });
        }
        return new Promise((resolveMessage) => pending.set(id, resolveMessage));
      };
      const boundedCall = async (
        method: string,
        params: unknown,
      ): Promise<JsonRpcMessage> => {
        const id = nextId++;
        try {
          write({ id, method, params });
        } catch {
          return {
            id,
            error: { code: -32000, message: 'transport closed' },
          };
        }
        return new Promise((resolveMessage) => {
          const timer = setTimeout(() => {
            pending.delete(id);
            resolveMessage({
              id,
              error: { code: -32000, message: 'cleanup timed out' },
            });
          }, this.cleanupTimeoutMs);
          timer.unref();
          pending.set(id, (message) => {
            clearTimeout(timer);
            resolveMessage(message);
          });
        });
      };
      const deleteSession = async (cancelFirst: boolean): Promise<boolean> => {
        if (!sessionId) return true;
        if (childClosed) return false;
        if (cancelFirst && sourceSent) {
          try {
            // ACP defines cancellation as a notification, so waiting for a
            // response would delay the only cleanup operation that matters.
            write({ method: 'session/cancel', params: { sessionId } });
          } catch {
            // Continue with deletion when the transport still accepts it.
          }
        }
        const deleted = await boundedCall('session/delete', { sessionId });
        if (deleted.error) return false;
        sessionId = undefined;
        return true;
      };
      const finish = (error?: Error, result?: WorkerInvocationResult): void => {
        if (state !== 'running') return;
        state = 'finishing';
        cleanup();
        void (async () => {
          const deleted = await deleteSession(error !== undefined);
          stop();
          state = 'settled';
          if (error) {
            reject(error);
          } else if (!deleted) {
            reject(new AppError('harness', 'Kimi session cleanup failed'));
          } else {
            resolve(result!);
          }
        })();
      };
      const onAbort = (): void =>
        finish(new AppError('harness', 'worker invocation cancelled'));
      request.signal.addEventListener('abort', onAbort, { once: true });
      if (request.signal.aborted) {
        onAbort();
        return;
      }
      child.once('error', () => {
        childClosed = true;
        finish(new AppError('harness', 'Kimi CLI is unavailable'));
      });
      child.once('close', (code) => {
        childClosed = true;
        if (hardStop) clearTimeout(hardStop);
        for (const resolver of pending.values()) {
          resolver({ error: { code: -32000, message: 'transport closed' } });
        }
        pending.clear();
        if (state === 'running') {
          finish(
            new AppError(
              'harness',
              code === 0 ? 'Kimi ACP session ended early' : 'Kimi CLI failed',
            ),
          );
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderrBytes += chunk.length;
        if (stderrBytes > MAX_WORKER_STDERR_BYTES) {
          finish(new AppError('io', 'Kimi stderr exceeded the safety limit'));
        }
      });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdoutBytes += Buffer.byteLength(chunk, 'utf8');
        if (stdoutBytes > MAX_WORKER_STDOUT_BYTES) {
          finish(new AppError('io', 'Kimi output exceeded the safety limit'));
          return;
        }
        buffer += chunk;
        if (Buffer.byteLength(buffer, 'utf8') > MAX_WORKER_STDOUT_BYTES) {
          finish(new AppError('io', 'Kimi output exceeded the safety limit'));
          return;
        }
        for (;;) {
          const newline = buffer.indexOf('\n');
          if (newline < 0) break;
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line) continue;
          let message: JsonRpcMessage;
          try {
            message = JSON.parse(line) as JsonRpcMessage;
          } catch {
            finish(new AppError('harness', 'Kimi returned invalid ACP data'));
            return;
          }
          if (message.id !== undefined && typeof message.id === 'number') {
            const resolver = pending.get(message.id);
            if (resolver) {
              pending.delete(message.id);
              resolver(message);
            }
          }
          if (
            message.id !== undefined &&
            message.method === 'session/request_permission'
          ) {
            try {
              write({ id: message.id, result: { outcome: 'cancelled' } });
            } catch {
              // The terminal cleanup path handles a closed ACP transport.
            }
          } else if (
            message.id !== undefined &&
            message.method &&
            (message.method.startsWith('fs/') ||
              message.method.startsWith('terminal/'))
          ) {
            try {
              write({
                id: message.id,
                error: { code: -32601, message: 'Capability not available' },
              });
            } catch {
              // The terminal cleanup path handles a closed ACP transport.
            }
          }
          text += eventText(message);
          if (Buffer.byteLength(text, 'utf8') > MAX_WORKER_STDOUT_BYTES) {
            finish(new AppError('io', 'Kimi output exceeded the safety limit'));
            return;
          }
          usage = usageFromMessage(message) ?? usage;
        }
      });

      void (async () => {
        const initialized = await call('initialize', {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'harness-worker', version: '1.0.0' },
        });
        if (initialized.error) throw new Error('ACP initialize failed');
        const initializeResult = initialized.result as
          Record<string, unknown> | undefined;
        if (initializeResult?.['protocolVersion'] !== 1) {
          throw new Error('ACP protocol version is unsupported');
        }
        const capabilities = initializeResult?.['agentCapabilities'] as
          Record<string, unknown> | undefined;
        const promptCapabilities = capabilities?.['promptCapabilities'] as
          Record<string, unknown> | undefined;
        const sessionCapabilities = capabilities?.['sessionCapabilities'] as
          Record<string, unknown> | undefined;
        if (promptCapabilities?.['embeddedContext'] !== true) {
          throw new Error('ACP embedded context is unsupported');
        }
        if (
          !sessionCapabilities?.['delete'] ||
          typeof sessionCapabilities['delete'] !== 'object'
        ) {
          throw new Error('ACP session deletion is unsupported');
        }
        const created = await call('session/new', {
          cwd: request.cwd,
          mcpServers: [],
        });
        const result = created.result as Record<string, unknown> | undefined;
        sessionId =
          typeof result?.['sessionId'] === 'string'
            ? result['sessionId']
            : undefined;
        if (!sessionId) throw new Error('ACP session creation failed');
        sourceSent = true;
        const prompted = await call('session/prompt', {
          sessionId,
          prompt: [
            { type: 'text', text: request.instruction },
            {
              type: 'resource',
              resource: {
                uri: 'harness://worker/input',
                mimeType: 'text/plain',
                text: request.payload,
              },
            },
          ],
        });
        if (prompted.error) throw new Error('ACP prompt failed');
        const finalResult = prompted.result as
          Record<string, unknown> | undefined;
        if (typeof finalResult?.['text'] === 'string' && !text) {
          text = finalResult['text'];
        }
        if (!text.trim()) {
          throw new Error('ACP returned an empty response');
        }
        finish(undefined, {
          text,
          model: env.KIMI_MODEL_NAME,
          usage,
        });
      })().catch(() => {
        finish(new AppError('harness', 'Kimi ACP protocol failed'));
      });
    });
  }
}
