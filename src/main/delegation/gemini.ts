import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '@shared/errors';
import type {
  WorkerProviderStatus,
  WorkerTokenUsage,
} from '@shared/delegation';
import { collectBounded } from './process';
import {
  spawnWorker,
  type SpawnWorker,
  type WorkerAdapter,
  type WorkerInvocationRequest,
  type WorkerInvocationResult,
  workerCliEnv,
} from './types';

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined;
}

function parseUsage(value: unknown): WorkerTokenUsage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  const stats =
    record['stats'] && typeof record['stats'] === 'object'
      ? (record['stats'] as Record<string, unknown>)
      : record;
  let inputTokens =
    finiteNumber(stats['inputTokens']) ??
    finiteNumber(stats['promptTokens']) ??
    finiteNumber(stats['input_tokens']);
  let outputTokens =
    finiteNumber(stats['outputTokens']) ??
    finiteNumber(stats['completionTokens']) ??
    finiteNumber(stats['output_tokens']);
  let totalTokens =
    finiteNumber(stats['totalTokens']) ?? finiteNumber(stats['total_tokens']);
  const models =
    stats['models'] &&
    typeof stats['models'] === 'object' &&
    !Array.isArray(stats['models'])
      ? (stats['models'] as Record<string, unknown>)
      : undefined;
  if (
    models !== undefined &&
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined
  ) {
    let sawUsage = false;
    inputTokens = 0;
    outputTokens = 0;
    totalTokens = 0;
    for (const model of Object.values(models)) {
      if (!model || typeof model !== 'object' || Array.isArray(model)) continue;
      const tokens = (model as Record<string, unknown>)['tokens'];
      if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) {
        continue;
      }
      const row = tokens as Record<string, unknown>;
      const input = finiteNumber(row['input']) ?? finiteNumber(row['prompt']);
      const output = finiteNumber(row['candidates']);
      const total = finiteNumber(row['total']);
      if (input !== undefined || output !== undefined || total !== undefined) {
        sawUsage = true;
        inputTokens += input ?? 0;
        outputTokens += output ?? 0;
        totalTokens += total ?? (input ?? 0) + (output ?? 0);
      }
    }
    if (!sawUsage) {
      inputTokens = undefined;
      outputTokens = undefined;
      totalTokens = undefined;
    }
  }
  return inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined
    ? undefined
    : { inputTokens, outputTokens, totalTokens };
}

function safeReportedModel(value: unknown): string | undefined {
  return typeof value === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value)
    ? value
    : undefined;
}

const GEMINI_VERSION_PATTERN =
  /(?:^|\s|v)\d+\.\d+\.\d+(?:[-+][\w.-]+)?(?:$|\s)/;
const REQUIRED_HEADLESS_FLAGS = [
  '--prompt',
  '--output-format',
  '--model',
  '--extensions',
] as const;

export class GeminiAdapter implements WorkerAdapter {
  readonly provider = 'gemini' as const;
  constructor(private readonly spawn: SpawnWorker = spawnWorker) {}

  async detect(): Promise<WorkerProviderStatus> {
    const controller = new AbortController();
    try {
      const child = this.spawn('gemini', ['--version'], {
        cwd: tmpdir(),
        env: workerCliEnv(this.provider),
      });
      const result = await collectBounded(child, '', controller.signal, 10_000);
      const version = result.stdout.trim().slice(0, 120);
      if (!GEMINI_VERSION_PATTERN.test(version)) {
        return {
          provider: this.provider,
          installed: true,
          compatible: false,
          authenticated: false,
          ...(version ? { version } : {}),
          message:
            'Gemini CLI version could not be verified; update the official CLI.',
        };
      }
      let help = '';
      try {
        const helpChild = this.spawn('gemini', ['--help'], {
          cwd: tmpdir(),
          env: workerCliEnv(this.provider),
        });
        help = (await collectBounded(helpChild, '', controller.signal, 10_000))
          .stdout;
      } catch {
        // Installed but missing/failed headless capability discovery.
      }
      const compatible = REQUIRED_HEADLESS_FLAGS.every((flag) =>
        help.includes(flag),
      );
      return {
        provider: this.provider,
        installed: true,
        compatible,
        authenticated: false,
        ...(version ? { version } : {}),
        message: compatible
          ? 'CLI found; authentication is verified on the first invocation.'
          : 'Gemini CLI lacks required headless prompt/JSON/model/extension flags; update the official CLI.',
      };
    } catch {
      return {
        provider: this.provider,
        installed: false,
        compatible: false,
        authenticated: false,
        message: 'Install and authenticate the official Gemini CLI.',
      };
    }
  }

  async invoke(
    request: WorkerInvocationRequest,
  ): Promise<WorkerInvocationResult> {
    const settingsPath = join(request.cwd, 'gemini-system-settings.json');
    await writeFile(
      settingsPath,
      JSON.stringify({
        tools: { core: [] },
        hooksConfig: { enabled: false },
        experimental: {
          enableAgents: false,
          extensionManagement: false,
          extensionConfig: false,
        },
        admin: {
          secureModeEnabled: true,
          extensions: { enabled: false },
          mcp: { enabled: false },
          skills: { enabled: false },
        },
      }),
      { encoding: 'utf8', flag: 'wx', mode: 0o600 },
    );
    const args = [
      '--prompt',
      request.instruction,
      '--output-format',
      'json',
      '--extensions',
      'none',
    ];
    if (request.model) args.push('--model', request.model);
    const child = this.spawn('gemini', args, {
      cwd: request.cwd,
      env: {
        ...workerCliEnv(this.provider),
        GEMINI_CLI_SYSTEM_SETTINGS_PATH: settingsPath,
      },
    });
    const { stdout } = await collectBounded(
      child,
      request.payload,
      request.signal,
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new AppError('harness', 'Gemini returned invalid JSON');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AppError('harness', 'Gemini returned an invalid response');
    }
    const record = parsed as Record<string, unknown>;
    const text =
      typeof record['response'] === 'string'
        ? record['response']
        : typeof record['text'] === 'string'
          ? record['text']
          : undefined;
    if (!text?.trim()) {
      throw new AppError('harness', 'Gemini returned an empty response');
    }
    const usage = parseUsage(record);
    const reportedModel = safeReportedModel(record['model']);
    return {
      text,
      ...(reportedModel === undefined ? {} : { model: reportedModel }),
      ...(usage === undefined ? {} : { usage }),
    };
  }
}
