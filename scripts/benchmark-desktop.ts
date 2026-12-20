#!/usr/bin/env tsx

import {
  execFile as execFileCallback,
  spawn,
  type ChildProcess,
} from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants, createReadStream } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { arch, cpus, platform, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

import {
  BENCHMARK_SCENARIOS,
  BENCHMARK_SCHEMA_VERSION,
  BENCHMARK_WORKLOAD_IDENTITY,
  aggregateProcessTree,
  assertSafeBenchmarkReport,
  isBenchmarkScenario,
  parseProcessTable,
  summarizeSamples,
  type BenchmarkIdentity,
  type BenchmarkReport,
  type BenchmarkRuntime,
  type BenchmarkSample,
  type BenchmarkScenario,
  type CompletedBenchmarkReport,
  type ProcessTreeMeasurement,
} from './benchmark-scenarios';

const execFile = promisify(execFileCallback);
const STARTUP_TIMEOUT_MS = 60_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;
const DEFAULT_SETTLE_MS = 30_000;
const IDLE_SETTLE_MS = 5 * 60_000;
const THROUGHPUT_BYTES = 10_485_760;
const THROUGHPUT_ACTIVE_BARRIER_BYTES = 65_536;
const THROUGHPUT_SAMPLE_DELAY_MS = 750;
const TEMP_PREFIX = 'harness-desktop-bench-';
const RAW_OUTPUT_LIMIT_BYTES = 4 * 1024 * 1024;
const CONTROL_FILE_LIMIT_BYTES = 64 * 1024;
const TAURI_CONTROL_PROTOCOL_VERSION = 1;

type BenchmarkStage =
  | 'argument-parsing'
  | 'host-preflight'
  | 'artifact-inspection'
  | 'machine-inspection'
  | 'application-launch'
  | 'window-readiness'
  | 'scenario-setup'
  | 'process-snapshot'
  | 'scenario-completion'
  | 'cleanup'
  | 'cleanup-process-snapshot'
  | 'cleanup-descendants'
  | 'cleanup-profile'
  | 'report-write';

class BenchmarkOperationalError extends Error {
  constructor(
    readonly stage: BenchmarkStage,
    readonly errorClass: string,
    readonly errorCode?: string,
    options?: ErrorOptions,
  ) {
    super(
      `desktop benchmark failed at ${stage} (${errorClass}${errorCode ? `/${errorCode}` : ''})`,
      options,
    );
    this.name = 'BenchmarkOperationalError';
  }
}

export interface BenchmarkCliOptions {
  runtime: BenchmarkRuntime;
  appPath: string;
  artifactPath?: string;
  scenarios: BenchmarkScenario[];
  samples: number;
  outputPath?: string;
  profileFixturePath?: string;
  pairId: string;
  smoke: boolean;
}

interface PreparedScenario {
  complete?: () => Promise<void>;
}

interface ApplicationHandle {
  close(): Promise<void>;
}

interface ScenarioController {
  createWorkspace(repositoryPath: string): Promise<string>;
  openTerminal(workspaceId: string, rootPid: number): Promise<void>;
  startTerminalThroughput(workspaceId: string): Promise<() => Promise<void>>;
}

export interface BenchmarkArtifactManifest {
  schemaVersion: 1;
  runtime: BenchmarkRuntime;
  sourceCommit: string;
  target: 'darwin-arm64' | 'darwin-x64';
  buildClass: 'release-equivalent';
  workload: typeof APPROVED_WORKLOAD_MANIFEST;
}

export const APPROVED_WORKLOAD_MANIFEST = {
  protocolVersion: 2,
  scenarios: BENCHMARK_SCENARIOS,
  idleSettleMs: IDLE_SETTLE_MS,
  activeSettleMs: DEFAULT_SETTLE_MS,
  terminal: {
    cols: 80,
    rows: 24,
    throughputBytes: THROUGHPUT_BYTES,
    activeBarrierBytes: THROUGHPUT_ACTIVE_BARRIER_BYTES,
  },
  fixture: 'git-worktree-v1',
  telemetry: 'disabled',
  processTree: 'root-descendants-and-webkit',
  readiness: 'renderer-and-backend',
} as const;

type WebKitProcessIds = { webContent: number; networking: number; gpu: number };

interface AppSession {
  application: ApplicationHandle;
  controller: ScenarioController;
  rootPid: number;
  profilePath: string;
  repositoryPath?: string;
  workspaceId?: string;
  version: string;
  tauri?: {
    backendPid: number;
    readWebKitProcesses(): Promise<WebKitProcessIds>;
    observedWebKit: Set<number>;
  };
}

export function parseBenchmarkArgs(
  argv: readonly string[],
): BenchmarkCliOptions {
  const values = new Map<string, string>();
  let smoke = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--smoke') {
      smoke = true;
      continue;
    }
    if (!argument?.startsWith('--')) {
      throw new Error('benchmark arguments must use named flags');
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`missing value for ${argument}`);
    }
    if (values.has(argument))
      throw new Error(`duplicate argument: ${argument}`);
    values.set(argument, value);
    index += 1;
  }

  const allowed = new Set([
    '--runtime',
    '--app',
    '--artifact',
    '--scenario',
    '--samples',
    '--output',
    '--profile-fixture',
    '--pair-id',
  ]);
  for (const key of values.keys()) {
    if (!allowed.has(key))
      throw new Error(`unknown benchmark argument: ${key}`);
  }

  const runtime = values.get('--runtime');
  if (runtime !== 'electron' && runtime !== 'tauri') {
    throw new Error('--runtime must be electron or tauri');
  }
  const appPath = requiredAbsolutePath(values.get('--app'), '--app');
  const artifactValue = values.get('--artifact');
  const outputValue = values.get('--output');
  const fixtureValue = values.get('--profile-fixture');
  const pairValue = values.get('--pair-id');
  const scenarioValue = values.get('--scenario');
  if (scenarioValue === undefined) throw new Error('--scenario is required');
  const scenarios =
    scenarioValue === 'all'
      ? [...BENCHMARK_SCENARIOS]
      : isBenchmarkScenario(scenarioValue)
        ? [scenarioValue]
        : (() => {
            throw new Error('unknown benchmark scenario');
          })();

  const samples = Number(values.get('--samples'));
  if (!Number.isInteger(samples) || samples < (smoke ? 1 : 5)) {
    throw new Error(
      smoke ? '--samples must be at least 1' : '--samples must be at least 5',
    );
  }
  if (smoke && samples !== 1) {
    throw new Error('--smoke requires exactly one sample');
  }
  if (!smoke && outputValue === undefined) {
    throw new Error('--output is required for a committed benchmark run');
  }
  if (!smoke && pairValue === undefined) {
    throw new Error('--pair-id is required for a committed benchmark run');
  }
  if (!smoke && scenarios.length !== BENCHMARK_SCENARIOS.length) {
    throw new Error('committed benchmark runs require --scenario all');
  }
  const pairId = pairValue
    ? normalizePairId(pairValue)
    : randomBytes(16).toString('hex');

  return {
    runtime,
    appPath,
    ...(artifactValue
      ? { artifactPath: requiredAbsolutePath(artifactValue, '--artifact') }
      : {}),
    scenarios,
    samples,
    ...(outputValue
      ? { outputPath: requiredAbsolutePath(outputValue, '--output') }
      : {}),
    ...(fixtureValue
      ? {
          profileFixturePath: requiredAbsolutePath(
            fixtureValue,
            '--profile-fixture',
          ),
        }
      : {}),
    pairId,
    smoke,
  };
}

export async function runDesktopBenchmark(
  options: BenchmarkCliOptions,
): Promise<CompletedBenchmarkReport> {
  await atStage('host-preflight', async () => ensureSupportedHost());
  const executablePath = await atStage('artifact-inspection', async () =>
    resolvePackagedExecutable(options.runtime, options.appPath),
  );
  const artifactManifest = await atStage('artifact-inspection', async () =>
    inspectArtifactManifest(options.appPath, options.runtime),
  );
  const { artifactSha256, installedBytes, artifactBytes } = await atStage(
    'artifact-inspection',
    async () => {
      const installed = await diskUsageBytes(options.appPath);
      return {
        artifactSha256: await sha256File(
          options.artifactPath ?? executablePath,
        ),
        installedBytes: installed,
        artifactBytes: options.artifactPath
          ? await diskUsageBytes(options.artifactPath)
          : installed,
      };
    },
  );
  const machine = await atStage('machine-inspection', async () => {
    const cpuModel = cpus()[0]?.model.trim();
    if (!cpuModel) throw new Error('CPU model is unavailable');
    return {
      osVersion: (
        await fixedCommand('/usr/bin/sw_vers', ['-productVersion'])
      ).trim(),
      cpuModel,
    };
  });

  const grouped = new Map<BenchmarkScenario, BenchmarkSample[]>();
  let identity: BenchmarkIdentity | undefined;
  for (const scenario of options.scenarios) {
    const samples: BenchmarkSample[] = [];
    for (let sampleIndex = 0; sampleIndex < options.samples; sampleIndex += 1) {
      const sample = await runSample({
        options,
        scenario,
        sampleIndex,
        executablePath,
        installedBytes,
        artifactBytes,
        artifactSha256,
        commit: artifactManifest.sourceCommit,
        pairId: options.pairId,
        workload: workloadIdentityFromManifest(artifactManifest),
      });
      identity ??= pickIdentity(sample);
      samples.push(sample);
    }
    grouped.set(scenario, samples);
  }
  if (!identity) throw new Error('benchmark produced no samples');

  const report: CompletedBenchmarkReport = {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    status: 'complete',
    ...identity,
    capturedAt: new Date().toISOString(),
    machine,
    runtimeProof: {
      workspaceOwner: 'git-worktree',
      ptyOwner: 'node-pty',
      activeBarrierBytes: THROUGHPUT_ACTIVE_BARRIER_BYTES,
      throughputBytes: THROUGHPUT_BYTES,
    },
    scenarios: Object.fromEntries(
      [...grouped.entries()].map(([scenario, samples]) => [
        scenario,
        summarizeSamples(samples, options.smoke ? 1 : 5),
      ]),
    ),
  };
  if (!options.smoke) assertSafeBenchmarkReport(report);
  return report;
}

export async function writeBenchmarkReport(
  outputPath: string,
  report: BenchmarkReport,
): Promise<void> {
  assertSafeBenchmarkReport(report);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

async function runSample(input: {
  options: BenchmarkCliOptions;
  scenario: BenchmarkScenario;
  sampleIndex: number;
  executablePath: string;
  installedBytes: number;
  artifactBytes: number;
  artifactSha256: string;
  commit: string;
  pairId: string;
  workload: BenchmarkIdentity['workload'];
}): Promise<BenchmarkSample> {
  const startedAt = performance.now();
  const session = await atStage('application-launch', async () =>
    launchSession(input.options, input.executablePath),
  );
  let ownedPids: number[] = [session.rootPid];
  try {
    const prepared = await atStage('scenario-setup', async () =>
      prepareScenario(session, input.scenario, input.options.smoke),
    );
    const durationMs = performance.now() - startedAt;
    const measurement = await atStage('process-snapshot', async () => {
      if (!session.tauri) {
        const descendants = await measureProcessTree(session.rootPid);
        ownedPids = descendants.ownedPids;
        return descendants;
      }
      const before = await session.tauri.readWebKitProcesses();
      const helpers = Object.values(before);
      const rows = await processSnapshot();
      const descendants = aggregateProcessTree(rows, session.rootPid);
      ownedPids = descendants.ownedPids;
      if (!ownedPids.includes(session.tauri.backendPid)) {
        throw new Error('the resident Tauri backend is missing');
      }
      await assertMacWebKitRoles(before);
      const after = await session.tauri.readWebKitProcesses();
      if (Object.values(after).some((pid, index) => pid !== helpers[index])) {
        throw new Error('a WebKit process changed during the snapshot');
      }
      return aggregateProcessTree(rows, session.rootPid, helpers);
    });
    await atStage('scenario-completion', async () => prepared.complete?.());
    return {
      runtime: input.options.runtime,
      platform: 'darwin',
      architecture: normalizedArchitecture(),
      harnessVersion: session.version,
      commit: input.commit,
      artifactSha256: input.artifactSha256,
      e2eMode: true,
      pairId: input.pairId,
      workload: input.workload,
      scenario: input.scenario,
      durationMs,
      rssKiB: measurement.rssKiB,
      cpuPercent: measurement.cpuPercent,
      installedBytes: input.installedBytes,
      artifactBytes: input.artifactBytes,
      childCount: measurement.childCount,
    };
  } finally {
    await atStage('cleanup', async () => cleanupSession(session, ownedPids));
  }
}

async function launchSession(
  options: BenchmarkCliOptions,
  executablePath: string,
): Promise<AppSession> {
  const profilePath = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
  try {
    if (options.profileFixturePath) {
      const fixture = await stat(options.profileFixturePath);
      if (!fixture.isDirectory())
        throw new Error('profile fixture must be a directory');
      await cp(options.profileFixturePath, profilePath, { recursive: true });
    }
    await writeFile(
      join(profilePath, 'onboarding.json'),
      `${JSON.stringify({ version: 3, acknowledged: true })}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  } catch (error) {
    await removeTemporaryProfile(profilePath);
    throw error;
  }

  return options.runtime === 'electron'
    ? launchElectronSession(executablePath, profilePath)
    : launchTauriSession(executablePath, profilePath);
}

async function launchElectronSession(
  executablePath: string,
  profilePath: string,
): Promise<AppSession> {
  let application: ElectronApplication;
  try {
    application = await withTimeout(
      electron.launch({
        executablePath,
        args: [`--user-data-dir=${profilePath}`, '--use-mock-keychain'],
        env: {
          ...process.env,
          AGENTAPP_USER_DATA: profilePath,
          AGENTAPP_E2E: '1',
          ELECTRON_RENDERER_URL: '',
          HARNESS_TELEMETRY_DISABLED: '1',
          SHELL: '/bin/sh',
          ENV: '',
          BASH_ENV: '',
        },
        timeout: STARTUP_TIMEOUT_MS,
      }),
      STARTUP_TIMEOUT_MS,
      'application launch timed out',
    );
  } catch (error) {
    await removeTemporaryProfile(profilePath);
    throw error;
  }
  const rootPid = application.process().pid;
  if (rootPid === undefined) {
    await application.close();
    await removeTemporaryProfile(profilePath);
    throw new Error('launched application has no root pid');
  }

  try {
    return await atStage('window-readiness', async () => {
      const page = await application.firstWindow({
        timeout: STARTUP_TIMEOUT_MS,
      });
      await page.waitForLoadState('domcontentloaded', {
        timeout: STARTUP_TIMEOUT_MS,
      });
      page.setDefaultTimeout(STARTUP_TIMEOUT_MS);
      const info = await withTimeout(
        page.evaluate(async () => {
          const api = (
            window as unknown as {
              api?: {
                invoke(channel: string, request?: unknown): Promise<unknown>;
              };
            }
          ).api;
          if (!api) throw new Error('typed renderer API is unavailable');
          const pong = await api.invoke('app:ping');
          if (pong !== 'ok')
            throw new Error('application readiness check failed');
          return api.invoke('app:info') as Promise<{ version: string }>;
        }),
        STARTUP_TIMEOUT_MS,
        'application readiness timed out',
      );
      return {
        application,
        controller: createElectronScenarioController(page),
        rootPid,
        profilePath,
        version: info.version,
      };
    });
  } catch (error) {
    await application.close().catch(() => undefined);
    await removeTemporaryProfile(profilePath);
    throw error;
  }
}

function createElectronScenarioController(page: Page): ScenarioController {
  return {
    createWorkspace: (repositoryPath) =>
      createElectronFixtureWorkspace(page, repositoryPath),
    openTerminal: (workspaceId, rootPid) =>
      openElectronTerminalPanel(page, workspaceId, rootPid),
    startTerminalThroughput: (workspaceId) =>
      startElectronTerminalThroughput(page, workspaceId),
  };
}

type TauriControlOperation =
  | 'ready'
  | 'processes'
  | 'workspace-open'
  | 'terminal-open'
  | 'terminal-throughput-start'
  | 'terminal-throughput-complete'
  | 'shutdown';

interface TauriControlResponse {
  result: unknown;
}

class TauriFileControlClient {
  private sequence = 0;

  constructor(
    private readonly controlRoot: string,
    private readonly token: string,
  ) {}

  async request(
    operation: TauriControlOperation,
    input: Record<string, unknown> = {},
  ): Promise<unknown> {
    this.sequence += 1;
    const sequence = this.sequence;
    const requestPath = join(this.controlRoot, `request-${sequence}.json`);
    const temporaryPath = join(
      this.controlRoot,
      `.request-${sequence}-${randomBytes(8).toString('hex')}.tmp`,
    );
    const payload = `${JSON.stringify({
      version: TAURI_CONTROL_PROTOCOL_VERSION,
      token: this.token,
      sequence,
      operation,
      input,
    })}\n`;
    if (Buffer.byteLength(payload) > CONTROL_FILE_LIMIT_BYTES) {
      throw new Error('Tauri benchmark control request is too large');
    }
    await writeFile(temporaryPath, payload, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    await rename(temporaryPath, requestPath);
    return this.waitForResponse(sequence);
  }

  private async waitForResponse(sequence: number): Promise<unknown> {
    const responsePath = join(this.controlRoot, `response-${sequence}.json`);
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    while (Date.now() < deadline) {
      try {
        const response = await readTauriControlResponse(
          responsePath,
          this.token,
          sequence,
        );
        return response.result;
      } catch (error) {
        if (!isNoSuchFile(error)) throw error;
      }
      await delay(50);
    }
    throw new Error('Tauri benchmark control response timed out');
  }
}

async function readTauriControlResponse(
  responsePath: string,
  token: string,
  sequence: number,
): Promise<TauriControlResponse> {
  const handle = await open(
    responsePath,
    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
  );
  try {
    const responseStats = await handle.stat();
    if (!responseStats.isFile()) {
      throw new Error('invalid Tauri benchmark control response file');
    }
    if (responseStats.size > CONTROL_FILE_LIMIT_BYTES) {
      throw new Error('Tauri benchmark control response is too large');
    }
    return parseTauriControlResponse(
      JSON.parse(await handle.readFile('utf8')) as unknown,
      token,
      sequence,
    );
  } finally {
    await handle.close();
    await unlink(responsePath).catch((error: unknown) => {
      if (!isNoSuchFile(error)) throw error;
    });
  }
}

export async function readTauriControlResponseForTest(
  responsePath: string,
  token: string,
  sequence: number,
): Promise<TauriControlResponse> {
  return readTauriControlResponse(responsePath, token, sequence);
}

export function parseTauriControlResponse(
  value: unknown,
  expectedToken: string,
  expectedSequence: number,
): TauriControlResponse {
  if (!isRecord(value)) {
    throw new Error('invalid Tauri benchmark control response');
  }
  const keys = Object.keys(value);
  if (
    keys.some(
      (key) =>
        ![
          'version',
          'token',
          'sequence',
          'status',
          'result',
          'category',
        ].includes(key),
    ) ||
    value.version !== TAURI_CONTROL_PROTOCOL_VERSION ||
    value.token !== expectedToken ||
    value.sequence !== expectedSequence ||
    (value.status !== 'ok' && value.status !== 'error')
  ) {
    throw new Error('invalid Tauri benchmark control response');
  }
  if (value.status === 'error') {
    if (
      keys.length !== 5 ||
      typeof value.category !== 'string' ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(value.category)
    ) {
      throw new Error('invalid Tauri benchmark control error');
    }
    const code =
      value.category === 'terminal-backend-setup'
        ? 'E_TERMINAL_BACKEND_SETUP'
        : value.category === 'terminal-renderer-setup'
          ? 'E_TERMINAL_RENDERER_SETUP'
          : 'E_TAURI_CONTROL';
    throw Object.assign(new Error('Tauri benchmark control operation failed'), {
      code,
    });
  }
  if (keys.length !== 5 || !Object.hasOwn(value, 'result')) {
    throw new Error('invalid Tauri benchmark control success');
  }
  return { result: value.result };
}

async function launchTauriSession(
  executablePath: string,
  profilePath: string,
): Promise<AppSession> {
  // macOS exposes /var through a system symlink. Canonicalize the runner-owned root before it
  // crosses the Rust boundary, which deliberately rejects aliases and symlinked inputs.
  const canonicalProfilePath = await realpath(profilePath);
  const controlRoot = join(canonicalProfilePath, 'benchmark-control');
  await mkdir(controlRoot, { mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  const child = spawn(executablePath, ['--harness-promotion-benchmark'], {
    cwd: dirname(executablePath),
    env: {
      ...process.env,
      HARNESS_TELEMETRY_DISABLED: '1',
    },
    shell: false,
    detached: true,
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  const exit = childExit(child);
  const rootPid = child.pid;
  if (!rootPid || !child.stdin) {
    child.kill('SIGKILL');
    await removeTemporaryProfile(profilePath);
    throw new Error('launched Tauri application has no root pid or stdin');
  }
  discardBoundedDiagnostics(child);
  child.stdin.write(
    `${JSON.stringify({
      kind: 'harness-promotion-benchmark',
      version: TAURI_CONTROL_PROTOCOL_VERSION,
      token,
      controlRoot,
      profileRoot: canonicalProfilePath,
    })}\n`,
  );

  const control = new TauriFileControlClient(controlRoot, token);
  const ownedProcessGroups = new Set<number>([rootPid]);
  const cleanupOwnedProcessGroups = async (): Promise<void> => {
    for (const processGroup of ownedProcessGroups) {
      await terminateTauriProcessGroup(
        processGroup,
        processGroup === rootPid ? exit : Promise.resolve(),
      );
    }
  };
  try {
    const ready = await Promise.race([
      control.request('ready'),
      exit.then(() => {
        throw new Error('Tauri application exited before readiness');
      }),
    ]);
    if (
      !isRecord(ready) ||
      !hasExactKeys(ready, ['version', 'processGroup', 'webKit']) ||
      typeof ready.version !== 'string' ||
      ready.version.length === 0 ||
      ready.version.length > 64 ||
      /[/\\\0\r\n]/.test(ready.version)
    ) {
      throw new Error('invalid Tauri benchmark readiness response');
    }
    const backendPid = parseTauriTerminalOpenResult({
      terminalNative: true,
      processGroup: ready.processGroup,
    });
    const descendants = await measureProcessTree(rootPid);
    if (backendPid === rootPid || !descendants.ownedPids.includes(backendPid)) {
      throw new Error('invalid Tauri benchmark backend ownership');
    }
    ownedProcessGroups.add(backendPid);
    const excluded = [rootPid, backendPid, process.pid];
    const observedWebKit = new Set(
      Object.values(parseTauriWebKitProcesses(ready.webKit, excluded)),
    );
    return {
      application: {
        close: async () => {
          await control.request('shutdown').catch(() => undefined);
          child.stdin?.end();
          await cleanupOwnedProcessGroups();
        },
      },
      controller: {
        createWorkspace: async (repositoryPath) => {
          const result = await control.request('workspace-open', {
            repositoryPath: await realpath(repositoryPath),
          });
          if (
            !isRecord(result) ||
            Object.keys(result).length !== 2 ||
            typeof result.workspaceId !== 'string' ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(result.workspaceId) ||
            result.worktreeCreated !== true
          ) {
            throw new Error('invalid Tauri workspace response');
          }
          return result.workspaceId;
        },
        openTerminal: async (workspaceId, applicationPid) => {
          const baseline = await measureProcessTree(applicationPid);
          const result = await control.request('terminal-open', {
            workspaceId,
          });
          if (parseTauriTerminalOpenResult(result) !== backendPid) {
            throw new Error('Tauri terminal did not use the resident backend');
          }
          await waitForTerminalProcess(applicationPid, baseline.ownedPids);
        },
        startTerminalThroughput: async (workspaceId) => {
          const started = await control.request('terminal-throughput-start', {
            workspaceId,
            expectedBytes: THROUGHPUT_BYTES,
            cols: 80,
            rows: 24,
            activeBarrierBytes: THROUGHPUT_ACTIVE_BARRIER_BYTES,
          });
          assertTauriActiveBarrierResult(started);
          return async () => {
            const completed = await control.request(
              'terminal-throughput-complete',
              { workspaceId },
            );
            assertTauriThroughputResult(completed);
          };
        },
      },
      rootPid,
      profilePath,
      version: ready.version,
      tauri: {
        backendPid,
        observedWebKit,
        readWebKitProcesses: async () => {
          const helpers = parseTauriWebKitProcesses(
            await control.request('processes'),
            excluded,
          );
          for (const pid of Object.values(helpers)) observedWebKit.add(pid);
          return helpers;
        },
      },
    };
  } catch (error) {
    await control.request('shutdown').catch(() => undefined);
    child.stdin.end();
    await cleanupOwnedProcessGroups();
    await removeTemporaryProfile(profilePath);
    throw error;
  }
}

export function parseTauriWebKitProcesses(
  value: unknown,
  excluded: readonly number[],
): WebKitProcessIds {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['webContent', 'networking', 'gpu'])
  ) {
    throw new Error('invalid Tauri WebKit ownership proof');
  }
  const pids = Object.values(value);
  if (
    new Set(pids).size !== 3 ||
    pids.some(
      (pid) =>
        typeof pid !== 'number' ||
        !Number.isSafeInteger(pid) ||
        pid <= 1 ||
        pid > 2_147_483_647 ||
        excluded.includes(pid),
    )
  ) {
    throw new Error('invalid Tauri WebKit ownership proof');
  }
  return {
    webContent: value.webContent as number,
    networking: value.networking as number,
    gpu: value.gpu as number,
  };
}

async function assertMacWebKitRoles(
  processes: WebKitProcessIds,
): Promise<void> {
  const data = await fixedCommand('/bin/ps', [
    '-p',
    Object.values(processes).join(','),
    '-o',
    'pid=,comm=',
  ]);
  const expected = new Map([
    [processes.webContent, 'com.apple.WebKit.WebContent'],
    [processes.networking, 'com.apple.WebKit.Networking'],
    [processes.gpu, 'com.apple.WebKit.GPU'],
  ]);
  for (const line of data.trim().split('\n')) {
    const match = /^(\d+)\s+(.+)$/.exec(line.trim());
    if (!match || expected.get(Number(match[1])) !== basename(match[2] ?? '')) {
      throw new Error('unexpected WebKit process role');
    }
    expected.delete(Number(match[1]));
  }
  if (expected.size > 0) throw new Error('a WebKit process is missing');
}

export function parseTauriTerminalOpenResult(value: unknown): number {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['terminalNative', 'processGroup']) ||
    value.terminalNative !== true ||
    !Number.isSafeInteger(value.processGroup) ||
    (value.processGroup as number) <= 1 ||
    (value.processGroup as number) > 2_147_483_647 ||
    value.processGroup === process.pid
  ) {
    throw new Error('invalid Tauri native terminal response');
  }
  return value.processGroup as number;
}

export function assertTauriThroughputResult(value: unknown): void {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 5 ||
    value.kind !== 'terminal_complete' ||
    value.receivedBytes !== THROUGHPUT_BYTES ||
    typeof value.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.sha256) ||
    value.backpressureObserved !== true ||
    value.exitCode !== 0
  ) {
    throw new Error('invalid Tauri terminal completion proof');
  }
}

export function assertTauriActiveBarrierResult(value: unknown): void {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      'kind',
      'active',
      'backpressureObserved',
      'receivedBytes',
    ]) ||
    value.kind !== 'terminal_active' ||
    value.active !== true ||
    value.backpressureObserved !== true ||
    value.receivedBytes !== THROUGHPUT_ACTIVE_BARRIER_BYTES
  ) {
    throw new Error('invalid Tauri terminal active-barrier response');
  }
}

function discardBoundedDiagnostics(child: ChildProcess): void {
  let receivedBytes = 0;
  child.stderr?.on('data', (chunk: Buffer) => {
    receivedBytes += chunk.byteLength;
    if (receivedBytes > RAW_OUTPUT_LIMIT_BYTES) child.kill('SIGKILL');
  });
}

function childExit(child: ChildProcess): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    child.once('error', reject);
    child.once('exit', () => resolvePromise());
  });
}

async function terminateTauriProcessGroup(
  processGroupId: number,
  rootExit: Promise<void>,
): Promise<void> {
  if (!Number.isInteger(processGroupId) || processGroupId <= 1) {
    throw new Error('invalid Tauri process-group identity');
  }
  await Promise.race([rootExit.catch(() => undefined), delay(250)]);
  let survivors = await processGroupPids(processGroupId);
  if (survivors.length > 0) {
    safeKillProcessGroup(processGroupId, 'SIGTERM');
    await delay(1_000);
    survivors = await processGroupPids(processGroupId);
  }
  if (survivors.length > 0) {
    safeKillProcessGroup(processGroupId, 'SIGKILL');
    await delay(1_000);
    survivors = await processGroupPids(processGroupId);
  }
  if (survivors.length > 0) {
    throw new Error('Tauri benchmark process group left survivors');
  }
}

export async function terminateTauriProcessGroupForTest(
  processGroupId: number,
): Promise<void> {
  await terminateTauriProcessGroup(processGroupId, Promise.resolve());
}

async function processGroupPids(processGroupId: number): Promise<number[]> {
  const output = await fixedCommand('/bin/ps', ['-axo', 'pid=,pgid=']);
  const pids: number[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const fields = trimmed.split(/\s+/);
    if (fields.length !== 2) throw new Error('invalid process-group row');
    const pid = Number(fields[0]);
    const processGroup = Number(fields[1]);
    if (
      !Number.isInteger(pid) ||
      pid < 1 ||
      !Number.isInteger(processGroup) ||
      processGroup < 0
    ) {
      throw new Error('invalid process-group identity');
    }
    if (processGroup === processGroupId) pids.push(pid);
  }
  return pids;
}

function safeKillProcessGroup(
  processGroupId: number,
  signal: NodeJS.Signals,
): void {
  try {
    process.kill(-processGroupId, signal);
  } catch (error) {
    if (!isNoSuchProcess(error)) throw error;
  }
}

async function prepareScenario(
  session: AppSession,
  scenario: BenchmarkScenario,
  smoke: boolean,
): Promise<PreparedScenario> {
  if (scenario === 'cold-start') return {};
  if (scenario === 'idle-5m') {
    await delay(smoke ? 1_000 : IDLE_SETTLE_MS);
    return {};
  }

  session.repositoryPath = await createFixtureRepository();
  session.workspaceId = await session.controller.createWorkspace(
    session.repositoryPath,
  );
  if (scenario === 'workspace-idle') {
    await delay(smoke ? 1_000 : DEFAULT_SETTLE_MS);
    return {};
  }

  await session.controller.openTerminal(session.workspaceId, session.rootPid);
  if (scenario === 'terminal-idle') {
    await delay(smoke ? 1_000 : DEFAULT_SETTLE_MS);
    return {};
  }

  const complete = await session.controller.startTerminalThroughput(
    session.workspaceId,
  );
  await delay(smoke ? 100 : THROUGHPUT_SAMPLE_DELAY_MS);
  return { complete };
}

async function createFixtureRepository(): Promise<string> {
  const repositoryPath = await mkdtemp(join(tmpdir(), `${TEMP_PREFIX}repo-`));
  try {
    await fixedCommand('/usr/bin/git', ['init', '-b', 'main', repositoryPath]);
    await fixedCommand('/usr/bin/git', [
      '-C',
      repositoryPath,
      'config',
      'user.email',
      'benchmark@example.invalid',
    ]);
    await fixedCommand('/usr/bin/git', [
      '-C',
      repositoryPath,
      'config',
      'user.name',
      'Harness Benchmark',
    ]);
    await writeFile(join(repositoryPath, 'README.md'), '# benchmark fixture\n');
    await fixedCommand('/usr/bin/git', [
      '-C',
      repositoryPath,
      'add',
      'README.md',
    ]);
    await fixedCommand('/usr/bin/git', [
      '-C',
      repositoryPath,
      'commit',
      '-m',
      'benchmark fixture',
    ]);
    return realpath(repositoryPath);
  } catch (error) {
    await removeTemporaryProfile(repositoryPath);
    throw error;
  }
}

async function createElectronFixtureWorkspace(
  page: Page,
  repositoryPath: string,
): Promise<string> {
  return page.evaluate(async (localPath) => {
    interface Api {
      invoke(channel: string, request?: unknown): Promise<unknown>;
      stream(
        channel: string,
        argument: unknown,
        onChunk: (chunk: unknown) => void,
        options: { id: string },
      ): Promise<void>;
    }
    const api = (window as unknown as { api: Api }).api;
    const project = (await api.invoke('project:add', { localPath })) as {
      id: string;
    };
    let workspaceId = '';
    await api.stream(
      'workspace:create',
      { projectId: project.id, name: 'benchmark-workspace' },
      (chunk) => {
        const frame = chunk as { kind?: string; workspace?: { id?: string } };
        if (frame.kind === 'created') workspaceId = frame.workspace?.id ?? '';
      },
      { id: crypto.randomUUID() },
    );
    if (workspaceId === '')
      throw new Error('benchmark workspace was not created');
    return workspaceId;
  }, repositoryPath);
}

async function openElectronTerminalPanel(
  page: Page,
  workspaceId: string,
  rootPid: number,
): Promise<void> {
  // Direct IPC creation updates main-side state; reload mirrors existing E2E setup so the
  // renderer's workspace store observes that new row before navigation.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page
    .locator(
      `[data-testid="workspace-item"][data-workspace-id="${workspaceId}"]`,
    )
    .click();
  const baseline = await measureProcessTree(rootPid);
  const terminalTool = page.getByTestId('right-tool-terminal');
  if ((await terminalTool.getAttribute('aria-pressed')) !== 'true') {
    await terminalTool.click();
  }
  await page.getByTestId('terminal-panel').waitFor({ state: 'visible' });
  await page
    .locator('[data-testid="terminal-surface"][data-active="true"] .xterm')
    .waitFor({ state: 'visible' });
  await waitForTerminalProcess(rootPid, baseline.ownedPids);
}

async function waitForTerminalProcess(
  rootPid: number,
  baselineOwnedPids: readonly number[],
): Promise<void> {
  const baseline = new Set(baselineOwnedPids);
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const measurement = await measureProcessTree(rootPid);
    if (measurement.ownedPids.some((pid) => !baseline.has(pid))) return;
    await delay(100);
  }
  throw new Error('terminal PTY process did not start');
}

async function startElectronTerminalThroughput(
  page: Page,
  workspaceId: string,
): Promise<() => Promise<void>> {
  await page.evaluate(
    async ({ id, expectedBytes, activeBarrierBytes }) => {
      interface Api {
        invoke(channel: string, request?: unknown): Promise<unknown>;
        stream(
          channel: string,
          argument: unknown,
          onChunk: (chunk: unknown) => void,
          options: { id: string },
        ): Promise<void>;
      }
      const api = (window as unknown as { api: Api }).api;
      let ptyId = '';
      const progress = { receivedBytes: 0 };
      let phase: 'seek-start' | 'payload' | 'done' = 'seek-start';
      let tail = '';
      let resolveStarted: (() => void) | undefined;
      let resolveActive: (() => void) | undefined;
      let resolveOutput: (() => void) | undefined;
      const started = new Promise<void>((resolvePromise) => {
        resolveStarted = resolvePromise;
      });
      const output = new Promise<void>((resolvePromise) => {
        resolveOutput = resolvePromise;
      });
      const active = new Promise<void>((resolvePromise) => {
        resolveActive = resolvePromise;
      });
      const startMarker = '__HARNESS_BENCHMARK_START__';
      const endMarker = '__HARNESS_BENCHMARK_END__';
      const streamId = crypto.randomUUID();
      const stream = api.stream(
        'pty:open',
        { workspaceId: id, cols: 80, rows: 24 },
        (chunk) => {
          const frame = chunk as {
            kind?: string;
            ptyId?: string;
            data?: string;
          };
          if (frame.kind === 'started' && frame.ptyId) {
            ptyId = frame.ptyId;
            resolveStarted?.();
          } else if (frame.kind === 'data') {
            let data = `${tail}${frame.data ?? ''}`;
            tail = '';
            if (phase === 'seek-start') {
              const markerIndex = data.indexOf(startMarker);
              if (markerIndex < 0) {
                tail = data.slice(-(startMarker.length - 1));
                return;
              }
              data = data.slice(markerIndex + startMarker.length);
              phase = 'payload';
            }
            if (phase === 'payload') {
              const markerIndex = data.indexOf(endMarker);
              if (markerIndex >= 0) {
                progress.receivedBytes += new TextEncoder().encode(
                  data.slice(0, markerIndex),
                ).byteLength;
                phase = 'done';
                resolveOutput?.();
                return;
              }
              const retainedLength = Math.min(
                endMarker.length - 1,
                data.length,
              );
              const countable = data.slice(0, data.length - retainedLength);
              tail = data.slice(data.length - retainedLength);
              progress.receivedBytes += new TextEncoder().encode(
                countable,
              ).byteLength;
              if (
                progress.receivedBytes +
                  new TextEncoder().encode(tail).byteLength >=
                activeBarrierBytes
              )
                resolveActive?.();
            }
          }
        },
        { id: streamId },
      );
      const timeout = new Promise<never>((_resolve, reject) => {
        setTimeout(
          () => reject(new Error('terminal throughput timed out')),
          60_000,
        );
      });
      try {
        await Promise.race([started, timeout]);
        await api.invoke('pty:write', {
          ptyId,
          // Split the markers in the typed shell input so the echo cannot start the byte count.
          data: `stty -echo -opost; /usr/bin/printf '%s%s' '${startMarker.slice(0, 2)}' '${startMarker.slice(2)}'; (/usr/bin/yes H | /usr/bin/head -c ${activeBarrierBytes}); read line; (/usr/bin/yes H | /usr/bin/head -c ${expectedBytes - activeBarrierBytes}); /usr/bin/printf '%s%s' '${endMarker.slice(0, 2)}' '${endMarker.slice(2)}'\r`,
        });
        await Promise.race([active, timeout]);
        (
          window as unknown as {
            __harnessBenchmarkThroughput?: {
              output: Promise<void>;
              stream: Promise<void>;
              ptyId: string;
              progress: { receivedBytes: number };
            };
          }
        ).__harnessBenchmarkThroughput = {
          output,
          stream,
          ptyId,
          progress,
        };
      } catch (error) {
        if (ptyId !== '')
          await api.invoke('pty:close', { ptyId }).catch(() => undefined);
        await stream.catch(() => undefined);
        throw error;
      }
    },
    {
      id: workspaceId,
      expectedBytes: THROUGHPUT_BYTES,
      activeBarrierBytes: THROUGHPUT_ACTIVE_BARRIER_BYTES,
    },
  );
  return async () => {
    await page.evaluate(async (expectedBytes) => {
      interface Api {
        invoke(channel: string, request?: unknown): Promise<unknown>;
      }
      const benchmarkWindow = window as unknown as {
        api: Api;
        __harnessBenchmarkThroughput?: {
          output: Promise<void>;
          stream: Promise<void>;
          ptyId: string;
          progress: { receivedBytes: number };
        };
      };
      const state = benchmarkWindow.__harnessBenchmarkThroughput;
      if (!state) throw new Error('terminal throughput state is unavailable');
      const timeout = new Promise<never>((_resolve, reject) => {
        setTimeout(
          () => reject(new Error('terminal throughput timed out')),
          60_000,
        );
      });
      try {
        await benchmarkWindow.api.invoke('pty:write', {
          ptyId: state.ptyId,
          data: 'continue\r',
        });
        await Promise.race([state.output, timeout]);
        if (state.progress.receivedBytes !== expectedBytes) {
          throw new Error('terminal throughput byte count mismatch');
        }
      } finally {
        await benchmarkWindow.api
          .invoke('pty:close', { ptyId: state.ptyId })
          .catch(() => undefined);
        await state.stream.catch(() => undefined);
        delete benchmarkWindow.__harnessBenchmarkThroughput;
      }
    }, THROUGHPUT_BYTES);
  };
}

async function measureProcessTree(
  rootPid: number,
): Promise<ProcessTreeMeasurement> {
  return aggregateProcessTree(await processSnapshot(), rootPid);
}

async function processSnapshot() {
  return parseProcessTable(
    await fixedCommand('/bin/ps', ['-axo', 'pid=,ppid=,rss=,%cpu=']),
  );
}

async function cleanupSession(
  session: AppSession,
  knownOwnedPids: readonly number[],
): Promise<void> {
  const currentRows = await atStage('cleanup-process-snapshot', async () =>
    parseProcessTable(
      await fixedCommand('/bin/ps', ['-axo', 'pid=,ppid=,rss=,%cpu=']),
    ),
  );
  const currentOwnedPids = ownedPidsOrKnown(
    currentRows,
    session.rootPid,
    knownOwnedPids,
  );
  await withTimeout(
    session.application.close(),
    SHUTDOWN_TIMEOUT_MS,
    'application shutdown timed out',
  ).catch(() => undefined);

  const finalSurvivors = await atStage('cleanup-descendants', async () => {
    const survivors = await survivingPids(currentOwnedPids);
    for (const pid of survivors) safeKill(pid, 'SIGTERM');
    if (survivors.length > 0) await delay(1_000);
    for (const pid of await survivingPids(survivors)) safeKill(pid, 'SIGKILL');
    return survivingPids(survivors);
  });

  await atStage('cleanup-profile', async () => {
    await removeTemporaryProfile(session.profilePath);
    if (session.repositoryPath)
      await removeTemporaryProfile(session.repositoryPath);
  });
  if (finalSurvivors.length > 0) {
    throw new Error('benchmark application left owned descendant processes');
  }
  if (session.tauri) {
    const helpers = [...session.tauri.observedWebKit];
    const deadline = Date.now() + 3_000;
    while ((await survivingPids(helpers)).length !== 0) {
      if (Date.now() >= deadline)
        throw new Error('benchmark WebKit processes survived shutdown');
      await delay(50);
    }
  }
}

function ownedPidsOrKnown(
  rows: ReturnType<typeof parseProcessTable>,
  rootPid: number,
  knownOwnedPids: readonly number[],
): number[] {
  try {
    return aggregateProcessTree(rows, rootPid).ownedPids;
  } catch {
    return [...knownOwnedPids];
  }
}

async function survivingPids(pids: readonly number[]): Promise<number[]> {
  if (pids.length === 0) return [];
  const rows = parseProcessTable(
    await fixedCommand('/bin/ps', ['-axo', 'pid=,ppid=,rss=,%cpu=']),
  );
  const active = new Set(rows.map((row) => row.pid));
  return pids.filter((pid) => active.has(pid));
}

function safeKill(pid: number, signal: NodeJS.Signals): void {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return;
  try {
    process.kill(pid, signal);
  } catch (error) {
    if (!isNoSuchProcess(error)) throw error;
  }
}

async function removeTemporaryProfile(path: string): Promise<void> {
  const resolvedTemp = await realpath(tmpdir());
  const resolvedPath = await realpath(path);
  const resolvedParent = dirname(resolvedPath);
  if (
    resolvedParent !== resolvedTemp ||
    !basename(resolvedPath).startsWith(TEMP_PREFIX) ||
    !resolvedPath.startsWith(`${resolvedTemp}${sep}`)
  ) {
    throw new Error('refusing to remove a non-benchmark temporary directory');
  }
  await rm(resolvedPath, { recursive: true, force: true });
}

async function resolvePackagedExecutable(
  runtime: BenchmarkRuntime,
  appPath: string,
): Promise<string> {
  const appStats = await stat(appPath);
  if (!appStats.isDirectory() || !appPath.endsWith('.app')) {
    throw new Error('--app must point to a packaged macOS .app bundle');
  }
  const executableName =
    runtime === 'electron'
      ? 'Harness'
      : await fixedCommand('/usr/bin/plutil', [
          '-extract',
          'CFBundleExecutable',
          'raw',
          join(appPath, 'Contents', 'Info.plist'),
        ]);
  const normalizedName = executableName.trim();
  if (
    normalizedName.length === 0 ||
    normalizedName.length > 128 ||
    normalizedName.includes('/') ||
    normalizedName.includes('\\') ||
    normalizedName.includes('\0') ||
    normalizedName === '.' ||
    normalizedName === '..'
  ) {
    throw new Error('packaged application has an invalid executable name');
  }
  const executablePath = join(appPath, 'Contents', 'MacOS', normalizedName);
  const executableStats = await stat(executablePath);
  if (!executableStats.isFile()) {
    throw new Error('packaged application executable is missing');
  }
  return executablePath;
}

export async function inspectArtifactManifest(
  appPath: string,
  runtime: BenchmarkRuntime,
): Promise<BenchmarkArtifactManifest> {
  const manifestPath = join(
    appPath,
    'Contents',
    'Resources',
    'benchmark-provenance.json',
  );
  const handle = await open(
    manifestPath,
    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
  );
  try {
    const manifestStats = await handle.stat();
    if (
      !manifestStats.isFile() ||
      manifestStats.size > CONTROL_FILE_LIMIT_BYTES
    ) {
      throw new Error('invalid benchmark artifact manifest file');
    }
    return parseArtifactManifest(
      JSON.parse(await handle.readFile('utf8')) as unknown,
      runtime,
      normalizedArchitecture(),
    );
  } finally {
    await handle.close();
  }
}

export function parseArtifactManifest(
  value: unknown,
  runtime: BenchmarkRuntime,
  hostArchitecture: 'arm64' | 'x64',
): BenchmarkArtifactManifest {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      'schemaVersion',
      'runtime',
      'sourceCommit',
      'target',
      'buildClass',
      'workload',
    ]) ||
    value.schemaVersion !== 1 ||
    value.runtime !== runtime ||
    typeof value.sourceCommit !== 'string' ||
    !/^[a-f0-9]{7,64}$/.test(value.sourceCommit) ||
    value.target !== `darwin-${hostArchitecture}` ||
    value.buildClass !== 'release-equivalent' ||
    !isRecord(value.workload) ||
    canonicalJson(value.workload) !== canonicalJson(APPROVED_WORKLOAD_MANIFEST)
  ) {
    throw new Error('invalid benchmark artifact manifest');
  }
  return value as unknown as BenchmarkArtifactManifest;
}

function workloadIdentityFromManifest(
  manifest: BenchmarkArtifactManifest,
): BenchmarkIdentity['workload'] {
  const digest = createHash('sha256')
    .update(canonicalJson(manifest.workload))
    .digest('hex');
  if (digest !== BENCHMARK_WORKLOAD_IDENTITY.digest) {
    throw new Error('benchmark artifact workload digest is not approved');
  }
  return {
    protocolVersion: manifest.workload.protocolVersion,
    digest,
    evidenceClass: BENCHMARK_WORKLOAD_IDENTITY.evidenceClass,
    buildClass: manifest.buildClass,
    telemetry: manifest.workload.telemetry,
    processTree: manifest.workload.processTree,
  };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expectedKeys: readonly string[],
): boolean {
  const actualKeys = Object.keys(value);
  const expected = new Set(expectedKeys);
  return (
    actualKeys.length === expectedKeys.length &&
    actualKeys.every((key) => expected.has(key))
  );
}

async function diskUsageBytes(path: string): Promise<number> {
  const output = await fixedCommand('/usr/bin/du', ['-sk', path]);
  const match = /^(\d+)\s/.exec(output.trim());
  if (!match) throw new Error('could not parse disk usage');
  return Number(match[1]) * 1024;
}

async function sha256File(path: string): Promise<string> {
  const pathStats = await stat(path);
  if (!pathStats.isFile()) {
    throw new Error('--artifact must point to a distributable file');
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function fixedCommand(
  command: string,
  args: readonly string[],
): Promise<string> {
  const { stdout } = await execFile(command, [...args], {
    encoding: 'utf8',
    maxBuffer: RAW_OUTPUT_LIMIT_BYTES,
    timeout: 30_000,
    shell: false,
  });
  return stdout;
}

function requiredAbsolutePath(value: string | undefined, flag: string): string {
  if (!value || !isAbsolute(value) || value.includes('\0')) {
    throw new Error(`${flag} must be an absolute path`);
  }
  return resolve(value);
}

export function normalizePairId(value: string): string {
  const normalized = value.toLowerCase();
  if (
    !/^(?:[a-f0-9]{32,64}|[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(
      normalized,
    )
  ) {
    throw new Error('--pair-id must be a bounded UUID or hexadecimal ID');
  }
  return normalized;
}

function ensureSupportedHost(): void {
  if (platform() !== 'darwin') {
    throw new Error(
      'the first desktop benchmark milestone supports macOS only',
    );
  }
  if (arch() !== 'arm64' && arch() !== 'x64') {
    throw new Error('unsupported macOS architecture');
  }
}

function normalizedArchitecture(): 'arm64' | 'x64' {
  const value = arch();
  if (value === 'arm64' || value === 'x64') return value;
  throw new Error('unsupported macOS architecture');
}

export function pickIdentity(sample: BenchmarkSample): BenchmarkIdentity {
  return {
    runtime: sample.runtime,
    platform: sample.platform,
    architecture: sample.architecture,
    harnessVersion: sample.harnessVersion,
    commit: sample.commit,
    artifactSha256: sample.artifactSha256,
    e2eMode: sample.e2eMode,
    pairId: sample.pairId,
    workload: sample.workload,
  };
}

function isNoSuchProcess(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ESRCH'
  );
}

function isNoSuchFile(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function delay(durationMs: number): Promise<void> {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, durationMs),
  );
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function atStage<T>(
  stage: BenchmarkStage,
  operation: () => T | Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof BenchmarkOperationalError) throw error;
    throw new BenchmarkOperationalError(
      stage,
      safeErrorClass(error),
      safeErrorCode(error),
      { cause: error },
    );
  }
}

function safeErrorClass(error: unknown): string {
  const candidate =
    error instanceof Error ? error.constructor.name : 'UnknownError';
  return /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(candidate)
    ? candidate
    : 'UnknownError';
}

function safeErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/.test(code)
    ? code
    : undefined;
}

async function main(): Promise<void> {
  const options = await atStage('argument-parsing', async () =>
    parseBenchmarkArgs(process.argv.slice(2)),
  );
  const report = await runDesktopBenchmark(options);
  if (options.outputPath) {
    await atStage('report-write', async () =>
      writeBenchmarkReport(options.outputPath!, report),
    );
  } else {
    // Smoke output remains content-free and is deliberately not a committable report.
    process.stdout.write(
      `${JSON.stringify({ status: report.status, scenarios: report.scenarios }, null, 2)}\n`,
    );
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedPath === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    const diagnostic =
      error instanceof BenchmarkOperationalError
        ? error.message
        : `desktop benchmark failed (UnknownError)`;
    process.stderr.write(`${diagnostic}\n`);
    process.exitCode = 1;
  });
}
