import { spawn } from 'node:child_process';
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  APPROVED_PERFORMANCE_BUDGETS,
  BENCHMARK_SCENARIOS,
  BENCHMARK_WORKLOAD_IDENTITY,
  aggregateProcessTree,
  assertComparableBenchmarkReports,
  assertCompatibleSamples,
  assertSafeBenchmarkReport,
  createBenchmarkComparison,
  evaluatePerformanceBudgets,
  isBenchmarkScenario,
  median,
  parseProcessTable,
  percentageReduction,
  percentageRegression,
  summarizeSamples,
  type BenchmarkReport,
  type BenchmarkSample,
  type BenchmarkScenarioSummary,
  type CompletedBenchmarkReport,
  type ProcessSnapshotRow,
} from './benchmark-scenarios';
import {
  assertTauriActiveBarrierResult,
  assertTauriThroughputResult,
  normalizePairId,
  parseArtifactManifest,
  parseBenchmarkArgs,
  parseTauriControlResponse,
  parseTauriTerminalOpenResult,
  parseTauriWebKitProcesses,
  pickIdentity,
  readTauriControlResponseForTest,
  terminateTauriProcessGroupForTest,
  writeBenchmarkReport,
} from './benchmark-desktop';

const SHA256 = 'a'.repeat(64);
const PAIR_ID = '1'.repeat(32);
const temporaryDirectories: string[] = [];

it('preserves the committed comparison pair in assembled report identity', () => {
  expect(pickIdentity(sample())).toMatchObject({ pairId: PAIR_ID });
});

function sample(overrides: Partial<BenchmarkSample> = {}): BenchmarkSample {
  return {
    runtime: 'electron',
    platform: 'darwin',
    architecture: 'arm64',
    harnessVersion: '1.2.3',
    commit: 'abcdef123456',
    artifactSha256: SHA256,
    e2eMode: true,
    pairId: PAIR_ID,
    workload: BENCHMARK_WORKLOAD_IDENTITY,
    scenario: 'idle-5m',
    durationMs: 100,
    rssKiB: 1_000,
    cpuPercent: 0.5,
    installedBytes: 10_000,
    artifactBytes: 5_000,
    childCount: 2,
    ...overrides,
  };
}

function summary(
  overrides: Partial<BenchmarkScenarioSummary> = {},
): BenchmarkScenarioSummary {
  return {
    sampleCount: 5,
    medianDurationMs: 100,
    medianRssKiB: 1_000,
    medianCpuPercent: 0.5,
    medianInstalledBytes: 10_000,
    medianArtifactBytes: 5_000,
    medianChildCount: 2,
    ...overrides,
  };
}

function completedReport(
  overrides: Partial<CompletedBenchmarkReport> = {},
): CompletedBenchmarkReport {
  return {
    schemaVersion: 3,
    status: 'complete',
    runtime: 'electron',
    platform: 'darwin',
    architecture: 'arm64',
    harnessVersion: '1.2.3',
    commit: 'abcdef123456',
    artifactSha256: SHA256,
    e2eMode: true,
    pairId: PAIR_ID,
    workload: BENCHMARK_WORKLOAD_IDENTITY,
    capturedAt: '2026-11-19T12:00:00.000Z',
    machine: { osVersion: '15.7.1', cpuModel: 'Apple M4' },
    runtimeProof: {
      workspaceOwner: 'git-worktree',
      ptyOwner: 'node-pty',
      activeBarrierBytes: 65_536,
      throughputBytes: 10_485_760,
    },
    scenarios: Object.fromEntries(
      BENCHMARK_SCENARIOS.map((scenario) => [scenario, summary()]),
    ),
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('desktop benchmark CLI contract', () => {
  it('parses an explicit committed run and expands the closed scenario set', () => {
    expect(
      parseBenchmarkArgs([
        '--runtime',
        'electron',
        '--app',
        '/tmp/Harness.app',
        '--artifact',
        '/tmp/Harness.dmg',
        '--scenario',
        'all',
        '--samples',
        '5',
        '--output',
        '/tmp/baseline.json',
        '--profile-fixture',
        '/tmp/fixture',
        '--pair-id',
        PAIR_ID,
      ]),
    ).toEqual({
      runtime: 'electron',
      appPath: '/tmp/Harness.app',
      artifactPath: '/tmp/Harness.dmg',
      scenarios: BENCHMARK_SCENARIOS,
      samples: 5,
      outputPath: '/tmp/baseline.json',
      profileFixturePath: '/tmp/fixture',
      pairId: PAIR_ID,
      smoke: false,
    });
  });

  it('allows only a one-sample, non-committing smoke run', () => {
    expect(
      parseBenchmarkArgs([
        '--runtime',
        'electron',
        '--app',
        '/tmp/Harness.app',
        '--scenario',
        'cold-start',
        '--samples',
        '1',
        '--smoke',
      ]),
    ).toMatchObject({
      scenarios: ['cold-start'],
      samples: 1,
      smoke: true,
    });
  });

  it.each([
    { args: ['positional'], error: 'named flags' },
    { args: ['--runtime'], error: 'missing value' },
    {
      args: ['--runtime', 'electron', '--runtime', 'electron'],
      error: 'duplicate argument',
    },
    { args: ['--mystery', 'value'], error: 'unknown benchmark argument' },
    { args: ['--runtime', 'node'], error: 'electron or tauri' },
  ])('rejects malformed or unsupported flags: $error', ({ args, error }) => {
    expect(() => parseBenchmarkArgs(args)).toThrow(error);
  });

  it('accepts the disposable Tauri runtime without widening the scenario set', () => {
    expect(
      parseBenchmarkArgs([
        '--runtime',
        'tauri',
        '--app',
        '/tmp/Harness Promotion.app',
        '--scenario',
        'all',
        '--samples',
        '5',
        '--output',
        '/tmp/tauri.json',
        '--pair-id',
        PAIR_ID,
      ]),
    ).toMatchObject({
      runtime: 'tauri',
      scenarios: BENCHMARK_SCENARIOS,
      samples: 5,
      pairId: PAIR_ID,
    });
  });

  it.each(['app', 'artifact', 'output', 'profile-fixture'])(
    'rejects a relative or NUL-containing --%s path',
    (flag) => {
      const base = [
        '--runtime',
        'electron',
        '--app',
        '/tmp/Harness.app',
        '--scenario',
        'all',
        '--samples',
        '5',
        '--output',
        '/tmp/report.json',
        '--pair-id',
        PAIR_ID,
      ];
      const argument = `--${flag}`;
      const existingIndex = base.indexOf(argument);
      const withPath = [...base];
      if (existingIndex >= 0) withPath[existingIndex + 1] = 'relative/path';
      else withPath.push(argument, 'relative/path');
      expect(() => parseBenchmarkArgs(withPath)).toThrow(
        `${argument} must be an absolute path`,
      );

      withPath[withPath.indexOf('relative/path')] = '/tmp/unsafe\0path';
      expect(() => parseBenchmarkArgs(withPath)).toThrow(
        `${argument} must be an absolute path`,
      );
    },
  );

  it.each([
    {
      scenario: 'unknown',
      samples: '5',
      smoke: false,
      error: 'unknown benchmark scenario',
    },
    { scenario: 'idle-5m', samples: '4', smoke: false, error: 'at least 5' },
    { scenario: 'idle-5m', samples: '1.5', smoke: false, error: 'at least 5' },
    { scenario: 'idle-5m', samples: 'NaN', smoke: false, error: 'at least 5' },
    { scenario: 'idle-5m', samples: '2', smoke: true, error: 'exactly one' },
  ])(
    'rejects invalid scenario/sample selection',
    ({ scenario, samples, smoke, error }) => {
      const args = [
        '--runtime',
        'electron',
        '--app',
        '/tmp/Harness.app',
        '--scenario',
        scenario,
        '--samples',
        samples,
        '--output',
        '/tmp/report.json',
      ];
      if (smoke) args.push('--smoke');
      expect(() => parseBenchmarkArgs(args)).toThrow(error);
    },
  );

  it('requires an output for a committable run', () => {
    expect(() =>
      parseBenchmarkArgs([
        '--runtime',
        'electron',
        '--app',
        '/tmp/Harness.app',
        '--scenario',
        'idle-5m',
        '--samples',
        '5',
      ]),
    ).toThrow('--output is required');
  });

  it('normalizes only bounded pair identifiers', () => {
    expect(normalizePairId('A'.repeat(32))).toBe('a'.repeat(32));
    for (const invalid of [
      '',
      'short',
      '../pair',
      'g'.repeat(32),
      'a'.repeat(65),
    ]) {
      expect(() => normalizePairId(invalid)).toThrow('pair-id');
    }
  });
});

describe('release-equivalent artifact provenance', () => {
  const workload = {
    protocolVersion: 2,
    scenarios: BENCHMARK_SCENARIOS,
    idleSettleMs: 300_000,
    activeSettleMs: 30_000,
    terminal: {
      cols: 80,
      rows: 24,
      throughputBytes: 10_485_760,
      activeBarrierBytes: 65_536,
    },
    fixture: 'git-worktree-v1',
    telemetry: 'disabled',
    processTree: 'root-descendants-and-webkit',
    readiness: 'renderer-and-backend',
  };

  it('accepts only the exact runtime/commit/target/workload manifest', () => {
    const manifest = {
      schemaVersion: 1,
      runtime: 'tauri',
      sourceCommit: 'abcdef123456',
      target: 'darwin-arm64',
      buildClass: 'release-equivalent',
      workload,
    };
    expect(parseArtifactManifest(manifest, 'tauri', 'arm64')).toEqual(manifest);
    for (const invalid of [
      { ...manifest, runtime: 'electron' },
      { ...manifest, sourceCommit: '../main' },
      { ...manifest, target: 'darwin-x64' },
      { ...manifest, buildClass: 'debug' },
      { ...manifest, workload: { ...workload, telemetry: 'enabled' } },
      { ...manifest, path: '/private' },
    ]) {
      expect(() => parseArtifactManifest(invalid, 'tauri', 'arm64')).toThrow();
    }
  });

  it('terminates the complete detached Tauri process group', async () => {
    const child = spawn('/bin/sh', ['-c', '/bin/sleep 60 & wait'], {
      detached: true,
      stdio: 'ignore',
    });
    const pid = child.pid;
    expect(pid).toBeDefined();
    await terminateTauriProcessGroupForTest(pid!);
    expect(() => process.kill(pid!, 0)).toThrow();
  });
});

describe('Tauri benchmark control response boundary', () => {
  const token = 'a'.repeat(64);

  it('accepts only the exact authenticated success schema', () => {
    expect(
      parseTauriControlResponse(
        {
          version: 1,
          token,
          sequence: 4,
          status: 'ok',
          result: { ready: true },
        },
        token,
        4,
      ),
    ).toEqual({ result: { ready: true } });
  });

  it.each([
    [
      'wrong token',
      {
        version: 1,
        token: 'b'.repeat(64),
        sequence: 4,
        status: 'ok',
        result: {},
      },
    ],
    [
      'stale sequence',
      { version: 1, token, sequence: 3, status: 'ok', result: {} },
    ],
    [
      'wrong version',
      { version: 2, token, sequence: 4, status: 'ok', result: {} },
    ],
    [
      'unknown status',
      { version: 1, token, sequence: 4, status: 'pending', result: {} },
    ],
    [
      'extra field',
      {
        version: 1,
        token,
        sequence: 4,
        status: 'ok',
        result: {},
        path: '/private',
      },
    ],
    ['missing result', { version: 1, token, sequence: 4, status: 'ok' }],
    [
      'success category',
      {
        version: 1,
        token,
        sequence: 4,
        status: 'ok',
        result: {},
        category: 'bad',
      },
    ],
  ] as const)('rejects %s without reflecting content', (_case, response) => {
    expect(() => parseTauriControlResponse(response, token, 4)).toThrow();
    try {
      parseTauriControlResponse(response, token, 4);
    } catch (error) {
      expect(String(error)).not.toContain('/private');
      expect(String(error)).not.toContain(token);
    }
  });

  it('normalizes an authenticated error without exposing its category', () => {
    expect(() =>
      parseTauriControlResponse(
        {
          version: 1,
          token,
          sequence: 4,
          status: 'error',
          category: 'fixture-failed',
        },
        token,
        4,
      ),
    ).toThrow('operation failed');
  });

  it('reads one no-follow handle and unlinks a consumed response', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'benchmark-control-test-'));
    temporaryDirectories.push(directory);
    const responsePath = join(directory, 'response-4.json');
    await writeFile(
      responsePath,
      JSON.stringify({
        version: 1,
        token,
        sequence: 4,
        status: 'ok',
        result: { ready: true },
      }),
    );
    await expect(
      readTauriControlResponseForTest(responsePath, token, 4),
    ).resolves.toEqual({ result: { ready: true } });
    await expect(stat(responsePath)).rejects.toMatchObject({ code: 'ENOENT' });

    const targetPath = join(directory, 'target.json');
    await writeFile(targetPath, '{}');
    await symlink(targetPath, responsePath);
    await expect(
      readTauriControlResponseForTest(responsePath, token, 4),
    ).rejects.toMatchObject({ code: 'ELOOP' });
  });

  it.each(['', 'UPPERCASE', 'contains space', 'a'.repeat(65)])(
    'rejects malformed error category %j',
    (category) => {
      expect(() =>
        parseTauriControlResponse(
          { version: 1, token, sequence: 4, status: 'error', category },
          token,
          4,
        ),
      ).toThrow('control error');
    },
  );

  it('accepts only real native 10 MiB throughput evidence', () => {
    const valid = {
      kind: 'terminal_complete',
      receivedBytes: 10 * 1024 * 1024,
      sha256: 'a'.repeat(64),
      backpressureObserved: true,
      exitCode: 0,
    };
    expect(() => assertTauriThroughputResult(valid)).not.toThrow();
    for (const invalid of [
      { ...valid, receivedBytes: 10 * 1024 * 1024 - 1 },
      { ...valid, sha256: 'short' },
      { ...valid, backpressureObserved: false },
      { ...valid, exitCode: 1 },
      { ...valid, path: '/private' },
    ]) {
      expect(() => assertTauriThroughputResult(invalid)).toThrow();
    }
  });

  it('requires a real paused 64 KiB active barrier before measurement', () => {
    const valid = {
      kind: 'terminal_active',
      active: true,
      backpressureObserved: true,
      receivedBytes: 64 * 1024,
    };
    expect(() => assertTauriActiveBarrierResult(valid)).not.toThrow();
    for (const invalid of [
      { ...valid, kind: 'terminal_complete' },
      { ...valid, active: false },
      { ...valid, backpressureObserved: false },
      { ...valid, receivedBytes: 1 },
      { ...valid, path: '/private' },
    ]) {
      expect(() => assertTauriActiveBarrierResult(invalid)).toThrow();
    }
  });
});

describe('Tauri terminal process ownership response', () => {
  it('accepts the exact native terminal response and returns its owned group', () => {
    expect(
      parseTauriTerminalOpenResult({
        terminalNative: true,
        processGroup: 4242,
      }),
    ).toBe(4242);
  });

  it.each([
    { terminalNative: true },
    { terminalNative: false, processGroup: 4242 },
    { terminalNative: true, processGroup: 0 },
    { terminalNative: true, processGroup: process.pid },
    { terminalNative: true, processGroup: 4242, path: '/private' },
  ])('rejects an invalid or widened ownership response', (value) => {
    expect(() => parseTauriTerminalOpenResult(value)).toThrow(
      'invalid Tauri native terminal response',
    );
  });
});

describe('scenario and process-tree model', () => {
  it('defines the five approved deterministic scenarios and no others', () => {
    expect(BENCHMARK_SCENARIOS).toEqual([
      'cold-start',
      'idle-5m',
      'workspace-idle',
      'terminal-idle',
      'terminal-throughput',
    ]);
    for (const scenario of BENCHMARK_SCENARIOS) {
      expect(isBenchmarkScenario(scenario)).toBe(true);
    }
    expect(isBenchmarkScenario('real-user-profile')).toBe(false);
  });

  it('parses only PID, PPID, RSS, and CPU fields', () => {
    expect(parseProcessTable('  10  1  200  0.2\r\n11 10 300 1.25\n')).toEqual([
      { pid: 10, parentPid: 1, rssKiB: 200, cpuPercent: 0.2 },
      { pid: 11, parentPid: 10, rssKiB: 300, cpuPercent: 1.25 },
    ]);
  });

  it.each([
    '10 1 200',
    '10 1 200 0 command-name',
    'x 1 200 0',
    '10 1 -1 0',
    '10 1 200 NaN',
    '10.5 1 200 0',
  ])('rejects malformed process input without retaining it: %s', (row) => {
    expect(() => parseProcessTable(row)).toThrow();
  });

  it('aggregates the root and every descendant regardless of row order', () => {
    const rows: ProcessSnapshotRow[] = [
      { pid: 40, parentPid: 30, rssKiB: 400, cpuPercent: 0.4 },
      { pid: 99, parentPid: 1, rssKiB: 9_999, cpuPercent: 99 },
      { pid: 20, parentPid: 10, rssKiB: 200, cpuPercent: 0.2 },
      { pid: 10, parentPid: 1, rssKiB: 100, cpuPercent: 0.1 },
      { pid: 30, parentPid: 20, rssKiB: 300, cpuPercent: 0.3 },
      { pid: 50, parentPid: 10, rssKiB: 500, cpuPercent: 0.5 },
    ];

    expect(aggregateProcessTree(rows, 10)).toEqual({
      rssKiB: 1_500,
      cpuPercent: 1.5,
      childCount: 4,
      ownedPids: [10, 20, 30, 40, 50],
    });
  });

  it('reports zero children for a root-only application', () => {
    expect(
      aggregateProcessTree(
        [{ pid: 10, parentPid: 1, rssKiB: 100, cpuPercent: 0 }],
        10,
      ),
    ).toMatchObject({ childCount: 0, ownedPids: [10] });
  });

  it('counts only attributed launchd WebKit helpers and deduplicates descendants', () => {
    const rows = [
      { pid: 10, parentPid: 1, rssKiB: 100, cpuPercent: 1 },
      { pid: 20, parentPid: 10, rssKiB: 200, cpuPercent: 2 },
      { pid: 30, parentPid: 1, rssKiB: 300, cpuPercent: 3 },
      { pid: 40, parentPid: 1, rssKiB: 400, cpuPercent: 4 },
      { pid: 99, parentPid: 1, rssKiB: 900, cpuPercent: 9 },
    ];
    expect(aggregateProcessTree(rows, 10, [20, 30, 40])).toEqual({
      rssKiB: 1000,
      cpuPercent: 10,
      childCount: 3,
      ownedPids: [10, 20, 30, 40],
    });
    expect(() => aggregateProcessTree(rows, 10, [20, 30, 50])).toThrow(
      'absent from the snapshot',
    );
  });

  it('rejects invalid or absent roots instead of measuring unrelated processes', () => {
    const rows = [{ pid: 10, parentPid: 1, rssKiB: 100, cpuPercent: 0 }];
    expect(() => aggregateProcessTree(rows, 0)).toThrow('positive integer');
    expect(() => aggregateProcessTree(rows, 11)).toThrow(
      'absent from process snapshot',
    );
  });
});

describe('private WebKit attribution response', () => {
  it('requires exactly three distinct child identities from the app', () => {
    const response = { webContent: 51, networking: 52, gpu: 53 };
    expect(parseTauriWebKitProcesses(response, [21, 30])).toEqual(response);
    for (const value of [
      { ...response, gpu: 52 },
      { ...response, gpu: 30 },
      { ...response, gpu: 1 },
      { ...response, gpu: '53' },
      { ...response, command: 'WebKit' },
      { webContent: 51, networking: 52 },
    ]) {
      expect(() => parseTauriWebKitProcesses(value, [21, 30])).toThrow(
        'WebKit ownership proof',
      );
    }
  });
});

describe('sample aggregation and compatibility', () => {
  it('computes deterministic odd and even medians without mutating input', () => {
    const values = [9, 1, 5, 3];
    expect(median(values)).toBe(4);
    expect(values).toEqual([9, 1, 5, 3]);
    expect(median([9, 1, 5])).toBe(5);
  });

  it.each([[], [-1], [Number.NaN], [Number.POSITIVE_INFINITY]])(
    'rejects an invalid median population: %j',
    (values) => expect(() => median(values)).toThrow(),
  );

  it('summarizes every required measurement across five compatible samples', () => {
    const samples = [1, 2, 3, 4, 100].map((value) =>
      sample({
        durationMs: value,
        rssKiB: value * 10,
        cpuPercent: value / 10,
        installedBytes: value * 100,
        artifactBytes: value * 50,
        childCount: value,
      }),
    );

    expect(summarizeSamples(samples)).toEqual({
      sampleCount: 5,
      medianDurationMs: 3,
      medianRssKiB: 30,
      medianCpuPercent: 0.3,
      medianInstalledBytes: 300,
      medianArtifactBytes: 150,
      medianChildCount: 3,
    });
  });

  it('rejects undersampled sets and invalid minimums', () => {
    expect(() =>
      summarizeSamples(Array.from({ length: 4 }, () => sample())),
    ).toThrow('at least 5');
    expect(() => assertCompatibleSamples([sample()], 0)).toThrow(
      'positive integer',
    );
  });

  it.each([
    ['runtime', { runtime: 'tauri' }],
    ['architecture', { architecture: 'x64' }],
    ['harnessVersion', { harnessVersion: '2.0.0' }],
    ['commit', { commit: '1234567' }],
    ['artifactSha256', { artifactSha256: 'b'.repeat(64) }],
    ['scenario', { scenario: 'terminal-idle' }],
  ] as const)('rejects samples mixed by %s', (field, override) => {
    expect(() =>
      assertCompatibleSamples([
        ...Array.from({ length: 4 }, () => sample()),
        sample(override as Partial<BenchmarkSample>),
      ]),
    ).toThrow(`mixed benchmark sample field: ${field}`);
  });

  it('rejects a sample with a widened workload identity', () => {
    expect(() =>
      assertCompatibleSamples([
        ...Array.from({ length: 4 }, () => sample()),
        sample({
          workload: {
            ...BENCHMARK_WORKLOAD_IDENTITY,
            digest: 'b'.repeat(64),
          } as typeof BENCHMARK_WORKLOAD_IDENTITY,
        }),
      ]),
    ).toThrow('workload identity');
  });

  it.each([
    ['durationMs', -1],
    ['rssKiB', Number.NaN],
    ['cpuPercent', Number.POSITIVE_INFINITY],
    ['installedBytes', -1],
    ['artifactBytes', -1],
    ['childCount', -1],
  ] as const)('rejects invalid %s measurements', (field, value) => {
    expect(() =>
      assertCompatibleSamples(
        Array.from({ length: 5 }, () => sample({ [field]: value })),
      ),
    ).toThrow('non-negative finite number');
  });

  it.each([
    { runtime: 'browser' },
    { platform: 'linux' },
    { architecture: 'ia32' },
    { commit: 'not-a-commit' },
    { artifactSha256: 'short' },
    { e2eMode: false },
  ])(
    'rejects an invalid sample identity: $runtime$platform$architecture$commit$artifactSha256$e2eMode',
    (override) => {
      expect(() =>
        assertCompatibleSamples(
          Array.from({ length: 5 }, () =>
            sample(override as Partial<BenchmarkSample>),
          ),
        ),
      ).toThrow();
    },
  );
});

describe('deltas and approved budgets', () => {
  it('calculates reductions and regressions with a positive baseline', () => {
    expect(percentageReduction(200, 100)).toBe(50);
    expect(percentageRegression(200, 220)).toBeCloseTo(10);
    expect(percentageRegression(200, 100)).toBe(-50);
  });

  it.each([
    () => percentageReduction(0, 0),
    () => percentageReduction(100, -1),
    () => percentageRegression(Number.NaN, 100),
  ])('rejects an invalid delta input', (operation) => {
    expect(operation).toThrow();
  });

  it('evaluates all named thresholds, using the worse active RSS case', () => {
    const electron = completedReport({
      scenarios: {
        ...completedReport().scenarios,
        'cold-start': summary({ medianDurationMs: 100 }),
        'idle-5m': summary({
          medianRssKiB: 1_000,
          medianInstalledBytes: 10_000,
        }),
        'workspace-idle': summary({ medianRssKiB: 2_000 }),
        'terminal-idle': summary({ medianRssKiB: 4_000 }),
      },
    });
    const tauri = completedReport({
      runtime: 'tauri',
      scenarios: {
        ...completedReport().scenarios,
        'cold-start': summary({ medianDurationMs: 110 }),
        'idle-5m': summary({
          medianRssKiB: 650,
          medianCpuPercent: 0.99,
          medianInstalledBytes: 5_000,
        }),
        'workspace-idle': summary({ medianRssKiB: 1_400 }),
        'terminal-idle': summary({ medianRssKiB: 3_000 }),
      },
    });

    expect(evaluatePerformanceBudgets(electron, tauri)).toEqual([
      {
        name: 'idleRssReductionPercent',
        required: APPROVED_PERFORMANCE_BUDGETS.idleRssReductionPercent,
        actual: 35,
        passed: true,
      },
      {
        name: 'activeRssReductionPercent',
        required: APPROVED_PERFORMANCE_BUDGETS.activeRssReductionPercent,
        actual: 25,
        passed: true,
      },
      {
        name: 'installedFootprintReductionPercent',
        required:
          APPROVED_PERFORMANCE_BUDGETS.installedFootprintReductionPercent,
        actual: 50,
        passed: true,
      },
      {
        name: 'maximumColdStartRegressionPercent',
        required:
          APPROVED_PERFORMANCE_BUDGETS.maximumColdStartRegressionPercent,
        actual: 10,
        passed: true,
      },
      {
        name: 'maximumSettledIdleCpuPercent',
        required: APPROVED_PERFORMANCE_BUDGETS.maximumSettledIdleCpuPercent,
        actual: 0.99,
        passed: true,
      },
    ]);
  });

  it('treats the 1% CPU ceiling as exclusive', () => {
    const electron = completedReport();
    const tauri = completedReport({
      runtime: 'tauri',
      scenarios: {
        ...completedReport().scenarios,
        'idle-5m': summary({ medianCpuPercent: 1 }),
      },
    });
    const cpu = evaluatePerformanceBudgets(electron, tauri).find(
      ({ name }) => name === 'maximumSettledIdleCpuPercent',
    );
    expect(cpu?.passed).toBe(false);
  });

  it('refuses cross-hardware comparisons and missing required scenarios', () => {
    expect(() =>
      evaluatePerformanceBudgets(
        completedReport(),
        completedReport({ runtime: 'tauri', architecture: 'x64' }),
      ),
    ).toThrow('identical platform and architecture');
    expect(() =>
      evaluatePerformanceBudgets(
        completedReport({ scenarios: {} }),
        completedReport({ runtime: 'tauri' }),
      ),
    ).toThrow('no scenarios');
  });

  it('refuses comparison across source commits or widened workload identities', () => {
    expect(() =>
      assertComparableBenchmarkReports(
        completedReport(),
        completedReport({ runtime: 'tauri', commit: '1234567' }),
      ),
    ).toThrow('same source commit');

    expect(() =>
      assertComparableBenchmarkReports(
        completedReport(),
        completedReport({
          runtime: 'tauri',
          workload: {
            ...BENCHMARK_WORKLOAD_IDENTITY,
            digest: 'b'.repeat(64),
          } as typeof BENCHMARK_WORKLOAD_IDENTITY,
        }),
      ),
    ).toThrow('workload identity');
  });

  it('records a deterministic fail decision instead of relaxing a missed budget', () => {
    const comparison = createBenchmarkComparison(
      completedReport(),
      completedReport({
        runtime: 'tauri',
        scenarios: {
          ...completedReport().scenarios,
          'idle-5m': summary({ medianRssKiB: 999 }),
        },
      }),
    );

    expect(comparison.status).toBe('fail');
    expect(comparison.evidenceClass).toBe('architecture-candidate');
    expect(comparison.budgets).toContainEqual(
      expect.objectContaining({
        name: 'idleRssReductionPercent',
        passed: false,
      }),
    );
  });

  it.each([
    [
      completedReport({ runtime: 'tauri' }),
      completedReport({ runtime: 'electron' }),
    ],
    [
      completedReport({ runtime: 'electron' }),
      completedReport({ runtime: 'electron' }),
    ],
    [
      completedReport({ runtime: 'tauri' }),
      completedReport({ runtime: 'tauri' }),
    ],
  ] as const)(
    'requires an Electron baseline followed by a Tauri candidate',
    (baseline, candidate) => {
      expect(() => evaluatePerformanceBudgets(baseline, candidate)).toThrow();
    },
  );

  it.each([
    { machine: { osVersion: '14.7.1', cpuModel: 'Apple M4' } },
    { machine: { osVersion: '15.7.1', cpuModel: 'Intel Core i9' } },
  ])(
    'rejects comparisons from a different controlled machine',
    ({ machine }) => {
      expect(() =>
        evaluatePerformanceBudgets(
          completedReport(),
          completedReport({ runtime: 'tauri', machine }),
        ),
      ).toThrow('identical machine OS and CPU');
    },
  );
});

describe('committed report schema and privacy boundary', () => {
  it('accepts a complete, content-free report', () => {
    expect(() => assertSafeBenchmarkReport(completedReport())).not.toThrow();
  });

  it.each([
    'packaged-artifact-unavailable',
    'architecture-hardware-unavailable',
    'controlled-run-pending',
  ] as const)('accepts the closed pending reason %s', (reason) => {
    expect(() =>
      assertSafeBenchmarkReport({
        schemaVersion: 3,
        status: 'pending',
        runtime: 'electron',
        targets: [
          {
            platform: 'darwin',
            architecture: 'x64',
            status: 'pending',
            reason,
          },
        ],
      }),
    ).not.toThrow();
  });

  it('rejects unknown schemas, scenarios, unsafe labels, and undersampling', () => {
    expect(() =>
      assertSafeBenchmarkReport({
        ...completedReport(),
        schemaVersion: 4,
      } as unknown as BenchmarkReport),
    ).toThrow('unsupported benchmark schema version');
    expect(() =>
      assertSafeBenchmarkReport(
        completedReport({
          scenarios: {
            secret: summary(),
          } as unknown as CompletedBenchmarkReport['scenarios'],
        }),
      ),
    ).toThrow('unknown scenario');
    expect(() =>
      assertSafeBenchmarkReport(
        completedReport({
          machine: { osVersion: '/Users/alice', cpuModel: 'M4' },
        }),
      ),
    ).toThrow('not safe');
    expect(() =>
      assertSafeBenchmarkReport(
        completedReport({
          scenarios: { 'idle-5m': summary({ sampleCount: 4 }) },
        }),
      ),
    ).toThrow('at least five');
  });

  it.each([
    ['pid', 42],
    ['homePath', '/Users/alice'],
    ['commandLine', 'agent --token secret'],
    ['rawIpcPayload', { prompt: 'private prompt' }],
  ])('rejects the forbidden top-level field %s', (field, value) => {
    expect(() =>
      assertSafeBenchmarkReport({
        ...completedReport(),
        [field]: value,
      } as BenchmarkReport),
    ).toThrow();
  });

  it.each([
    completedReport({
      machine: {
        osVersion: '15.7.1',
        cpuModel: 'Apple M4',
        userName: 'alice',
      } as CompletedBenchmarkReport['machine'],
    }),
    completedReport({
      scenarios: {
        'idle-5m': { ...summary(), pid: 42 },
      } as CompletedBenchmarkReport['scenarios'],
    }),
  ])('rejects forbidden fields nested in committed data', (report) => {
    expect(() => assertSafeBenchmarkReport(report)).toThrow();
  });

  it('rejects incomplete summaries', () => {
    expect(() =>
      assertSafeBenchmarkReport(
        completedReport({
          scenarios: {
            'idle-5m': { sampleCount: 5 } as BenchmarkScenarioSummary,
          },
        }),
      ),
    ).toThrow();
  });

  it('requires an RFC-3339 timestamp rather than any Date.parse input', () => {
    expect(() =>
      assertSafeBenchmarkReport(completedReport({ capturedAt: '2026-11-19' })),
    ).toThrow('RFC 3339');
  });

  it.each([
    'user-profile-unavailable',
    'controlled-run-failed',
    'controlled-run-not-started',
    'benchmark-pending',
  ])('rejects the unapproved pending reason %s', (reason) => {
    expect(() =>
      assertSafeBenchmarkReport({
        schemaVersion: 3,
        status: 'pending',
        runtime: 'electron',
        targets: [
          {
            platform: 'darwin',
            architecture: 'x64',
            status: 'pending',
            reason,
          },
        ],
      } as unknown as BenchmarkReport),
    ).toThrow();
  });

  it('rejects extra pending content that could disclose a user path', () => {
    expect(() =>
      assertSafeBenchmarkReport({
        schemaVersion: 3,
        status: 'pending',
        runtime: 'electron',
        targets: [
          {
            platform: 'darwin',
            architecture: 'x64',
            status: 'pending',
            reason: 'architecture-hardware-unavailable',
            profilePath: '/Users/alice',
          },
        ],
      } as BenchmarkReport),
    ).toThrow();
  });

  it('rejects incomplete pending targets', () => {
    expect(() =>
      assertSafeBenchmarkReport({
        schemaVersion: 3,
        status: 'pending',
        runtime: 'electron',
        targets: [{ platform: 'darwin', architecture: 'arm64' }],
      } as unknown as BenchmarkReport),
    ).toThrow();
  });

  it('requires integer sample counts in committed summaries', () => {
    expect(() =>
      assertSafeBenchmarkReport(
        completedReport({
          scenarios: { 'idle-5m': summary({ sampleCount: 5.5 }) },
        }),
      ),
    ).toThrow();
  });

  it('writes only a validated report with owner-only permissions', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'benchmark-report-test-'));
    temporaryDirectories.push(directory);
    const outputPath = join(directory, 'nested', 'report.json');
    const report = completedReport();

    await writeBenchmarkReport(outputPath, report);

    expect(JSON.parse(await readFile(outputPath, 'utf8'))).toEqual(report);
    expect((await stat(outputPath)).mode & 0o777).toBe(0o600);
  });

  it('does not create output when validation fails', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'benchmark-report-test-'));
    temporaryDirectories.push(directory);
    const outputPath = join(directory, 'report.json');

    await expect(
      writeBenchmarkReport(outputPath, {
        ...completedReport(),
        machine: { osVersion: '/Users/alice', cpuModel: 'M4' },
      }),
    ).rejects.toThrow('not safe');
    await expect(stat(outputPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
