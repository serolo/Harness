import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type {
  WorkerProvider,
  WorkerProviderStatus,
  WorkerTokenUsage,
} from '@shared/delegation';

export interface WorkerInvocationRequest {
  instruction: string;
  payload: string;
  model?: string;
  cwd: string;
  signal: AbortSignal;
}

export interface WorkerInvocationResult {
  text: string;
  model?: string;
  usage?: WorkerTokenUsage;
}

export interface WorkerAdapter {
  readonly provider: WorkerProvider;
  detect(): Promise<WorkerProviderStatus>;
  invoke(request: WorkerInvocationRequest): Promise<WorkerInvocationResult>;
}

export type SpawnWorker = (
  command: string,
  args: readonly string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
  },
) => ChildProcessWithoutNullStreams;

const COMMON_WORKER_ENV_KEYS = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TMP',
  'TEMP',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'APPDATA',
  'LOCALAPPDATA',
  'SystemRoot',
  'ComSpec',
  'PATHEXT',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
] as const;

const PROVIDER_ENV_KEYS: Record<WorkerProvider, readonly string[]> = {
  gemini: [
    'GEMINI_CLI_HOME',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'GOOGLE_CLOUD_PROJECT',
    'GOOGLE_CLOUD_LOCATION',
    'GOOGLE_GENAI_USE_VERTEXAI',
    'CLOUDSDK_CONFIG',
  ],
  kimi: [
    'KIMI_CODE_HOME',
    'KIMI_API_KEY',
    'KIMI_BASE_URL',
    'KIMI_MODEL_NAME',
    'KIMI_MODEL_API_KEY',
    'KIMI_MODEL_BASE_URL',
  ],
};

/** Preserve provider authentication and custom-home inputs without giving a
 * worker unrelated Harness, Anthropic, OpenAI, GitHub, or IPC secrets. Adapters
 * that process source must replace custom homes when ambient config is unsafe. */
export function workerCliEnv(
  provider: WorkerProvider,
  inherited: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const key of [
    ...COMMON_WORKER_ENV_KEYS,
    ...PROVIDER_ENV_KEYS[provider],
  ]) {
    const value = inherited[key];
    if (value !== undefined) result[key] = value;
  }
  return result;
}

/** Process seam kept injectable for deterministic provider contract tests. */
export const spawnWorker: SpawnWorker = (command, args, options) =>
  spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
