import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  BENCHMARK_SCENARIOS,
  BENCHMARK_WORKLOAD_IDENTITY,
  type BenchmarkScenarioSummary,
  type CompletedBenchmarkReport,
} from './benchmark-scenarios';
import {
  compareBenchmarkReportFiles,
  parseBenchmarkComparisonArgs,
  writeBenchmarkComparison,
} from './tauri-benchmark-compare';

const roots: string[] = [];
const PAIR_ID = '1'.repeat(32);

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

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
    medianChildCount: 3,
    ...overrides,
  };
}

function report(
  runtime: 'electron' | 'tauri',
  overrides: Partial<CompletedBenchmarkReport> = {},
): CompletedBenchmarkReport {
  return {
    schemaVersion: 3,
    status: 'complete',
    runtime,
    platform: 'darwin',
    architecture: 'arm64',
    harnessVersion: '1.0.0',
    commit: 'abcdef123456',
    artifactSha256: (runtime === 'electron' ? 'a' : 'b').repeat(64),
    e2eMode: true,
    pairId: PAIR_ID,
    workload: BENCHMARK_WORKLOAD_IDENTITY,
    capturedAt: '2026-11-21T12:00:00.000Z',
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

describe('benchmark comparison CLI boundary', () => {
  it('accepts exactly three absolute input/output paths', () => {
    expect(
      parseBenchmarkComparisonArgs([
        '--electron',
        '/tmp/electron.json',
        '--tauri',
        '/tmp/tauri.json',
        '--output',
        '/tmp/comparison.json',
      ]),
    ).toEqual({
      electronPath: '/tmp/electron.json',
      tauriPath: '/tmp/tauri.json',
      outputPath: '/tmp/comparison.json',
    });
  });

  it.each([
    [],
    [
      '--electron',
      'relative.json',
      '--tauri',
      '/tmp/t.json',
      '--output',
      '/tmp/o.json',
    ],
    ['--electron', '/tmp/e.json', '--tauri', '/tmp/t.json'],
    [
      '--electron',
      '/tmp/e.json',
      '--electron',
      '/tmp/e2.json',
      '--tauri',
      '/tmp/t.json',
      '--output',
      '/tmp/o.json',
    ],
    [
      '--electron',
      '/tmp/e.json',
      '--tauri',
      '/tmp/t.json',
      '--mystery',
      '/tmp/o.json',
    ],
  ])('rejects malformed or widened arguments: %j', (args) => {
    expect(() => parseBenchmarkComparisonArgs(args)).toThrow();
  });
});

describe('paired benchmark comparison', () => {
  it('reads safe reports and emits a deterministic fail without changing budgets', async () => {
    const root = await temporaryRoot();
    const electronPath = join(root, 'electron.json');
    const tauriPath = join(root, 'tauri.json');
    await writeFile(electronPath, JSON.stringify(report('electron')));
    await writeFile(
      tauriPath,
      JSON.stringify(
        report('tauri', {
          scenarios: Object.fromEntries(
            BENCHMARK_SCENARIOS.map((scenario) => [scenario, summary()]),
          ),
        }),
      ),
    );

    const comparison = await compareBenchmarkReportFiles({
      electronPath,
      tauriPath,
      outputPath: join(root, 'unused.json'),
    });
    expect(comparison.status).toBe('fail');
    expect(comparison.evidenceClass).toBe('architecture-candidate');
    expect(comparison.budgets).toHaveLength(5);

    const output = join(root, 'comparison.json');
    await writeBenchmarkComparison(output, comparison);
    expect((await stat(output)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(output, 'utf8'))).toEqual(comparison);
  });

  it('refuses pending evidence and does not create a decision', async () => {
    const root = await temporaryRoot();
    const electronPath = join(root, 'electron.json');
    const tauriPath = join(root, 'tauri.json');
    await writeFile(electronPath, JSON.stringify(report('electron')));
    await writeFile(
      tauriPath,
      JSON.stringify({
        schemaVersion: 3,
        status: 'pending',
        runtime: 'tauri',
        targets: [
          {
            platform: 'darwin',
            architecture: 'x64',
            status: 'pending',
            reason: 'architecture-hardware-unavailable',
          },
        ],
      }),
    );
    await expect(
      compareBenchmarkReportFiles({
        electronPath,
        tauriPath,
        outputPath: join(root, 'comparison.json'),
      }),
    ).rejects.toThrow('completed reports');
  });

  it.each([
    ['commit', { commit: '1234567' }],
    ['architecture', { architecture: 'x64' }],
    ['machine', { machine: { osVersion: '15.7.1', cpuModel: 'Intel' } }],
    [
      'workload',
      {
        workload: {
          ...BENCHMARK_WORKLOAD_IDENTITY,
          digest: 'c'.repeat(64),
        },
      },
    ],
    ['scenario', { scenarios: { 'idle-5m': summary() } }],
  ] as const)('refuses a mismatched %s pair', async (_case, overrides) => {
    const root = await temporaryRoot();
    const electronPath = join(root, 'electron.json');
    const tauriPath = join(root, 'tauri.json');
    await writeFile(electronPath, JSON.stringify(report('electron')));
    await writeFile(
      tauriPath,
      JSON.stringify(
        report('tauri', overrides as Partial<CompletedBenchmarkReport>),
      ),
    );
    await expect(
      compareBenchmarkReportFiles({
        electronPath,
        tauriPath,
        outputPath: join(root, 'comparison.json'),
      }),
    ).rejects.toThrow();
  });
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tauri-benchmark-compare-'));
  roots.push(root);
  return root;
}
