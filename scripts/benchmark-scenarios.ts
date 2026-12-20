/**
 * Pure types and aggregation helpers for desktop benchmarks.
 *
 * This module deliberately has no Electron, Playwright, filesystem, or process imports. Keeping the
 * report model pure makes it straightforward to replay and validate benchmark evidence without
 * launching the application or exposing transient process details.
 */

export const BENCHMARK_SCHEMA_VERSION = 3 as const;
export const BENCHMARK_COMPARISON_SCHEMA_VERSION = 1 as const;

export const BENCHMARK_SCENARIOS = [
  'cold-start',
  'idle-5m',
  'workspace-idle',
  'terminal-idle',
  'terminal-throughput',
] as const;

export type BenchmarkScenario = (typeof BENCHMARK_SCENARIOS)[number];
export type BenchmarkRuntime = 'electron' | 'tauri';

export const BENCHMARK_WORKLOAD_IDENTITY = {
  protocolVersion: 2,
  digest: 'b0db4120598aa3beb903ef1ea48a2b0f21d629fb160e68838a5aa35f14cf900c',
  evidenceClass: 'architecture-candidate',
  buildClass: 'release-equivalent',
  telemetry: 'disabled',
  processTree: 'root-descendants-and-webkit',
} as const;

export type BenchmarkWorkloadIdentity = typeof BENCHMARK_WORKLOAD_IDENTITY;

export interface ProcessSnapshotRow {
  pid: number;
  parentPid: number;
  rssKiB: number;
  cpuPercent: number;
}

export interface ProcessTreeMeasurement {
  rssKiB: number;
  cpuPercent: number;
  childCount: number;
  ownedPids: number[];
}

export interface BenchmarkIdentity {
  runtime: BenchmarkRuntime;
  platform: 'darwin';
  architecture: 'arm64' | 'x64';
  harnessVersion: string;
  commit: string;
  artifactSha256: string;
  e2eMode: true;
  pairId: string;
  workload: BenchmarkWorkloadIdentity;
}

export interface BenchmarkSample extends BenchmarkIdentity {
  scenario: BenchmarkScenario;
  durationMs: number;
  rssKiB: number;
  cpuPercent: number;
  installedBytes: number;
  artifactBytes: number;
  childCount: number;
}

export interface BenchmarkScenarioSummary {
  sampleCount: number;
  medianDurationMs: number;
  medianRssKiB: number;
  medianCpuPercent: number;
  medianInstalledBytes: number;
  medianArtifactBytes: number;
  medianChildCount: number;
}

export interface CompletedBenchmarkReport extends BenchmarkIdentity {
  schemaVersion: typeof BENCHMARK_SCHEMA_VERSION;
  status: 'complete';
  capturedAt: string;
  machine: {
    osVersion: string;
    cpuModel: string;
  };
  runtimeProof: {
    workspaceOwner: 'git-worktree';
    ptyOwner: 'node-pty';
    activeBarrierBytes: 65536;
    throughputBytes: 10485760;
  };
  scenarios: Partial<Record<BenchmarkScenario, BenchmarkScenarioSummary>>;
}

export interface PendingBenchmarkTarget {
  platform: 'darwin';
  architecture: 'arm64' | 'x64';
  status: 'pending';
  reason:
    | 'packaged-artifact-unavailable'
    | 'architecture-hardware-unavailable'
    | 'controlled-run-pending';
}

export interface PendingBenchmarkReport {
  schemaVersion: typeof BENCHMARK_SCHEMA_VERSION;
  status: 'pending';
  runtime: BenchmarkRuntime;
  targets: PendingBenchmarkTarget[];
}

export type BenchmarkReport = CompletedBenchmarkReport | PendingBenchmarkReport;

export const APPROVED_PERFORMANCE_BUDGETS = {
  idleRssReductionPercent: 35,
  activeRssReductionPercent: 25,
  installedFootprintReductionPercent: 50,
  maximumColdStartRegressionPercent: 10,
  maximumSettledIdleCpuPercent: 1,
} as const;

export interface BenchmarkBudgetResult {
  name: keyof typeof APPROVED_PERFORMANCE_BUDGETS;
  required: number;
  actual: number;
  passed: boolean;
}

export interface BenchmarkComparisonReport {
  schemaVersion: typeof BENCHMARK_COMPARISON_SCHEMA_VERSION;
  status: 'pass' | 'fail';
  evidenceClass: BenchmarkWorkloadIdentity['evidenceClass'];
  platform: 'darwin';
  architecture: 'arm64' | 'x64';
  commit: string;
  pairId: string;
  electronArtifactSha256: string;
  tauriArtifactSha256: string;
  workloadDigest: string;
  machine: {
    osVersion: string;
    cpuModel: string;
  };
  budgets: BenchmarkBudgetResult[];
}

export interface PendingBenchmarkComparisonReport {
  schemaVersion: typeof BENCHMARK_COMPARISON_SCHEMA_VERSION;
  status: 'pending';
  evidenceClass: BenchmarkWorkloadIdentity['evidenceClass'];
  reason:
    | 'controlled-run-pending'
    | 'incompatible-reports'
    | 'external-prerequisite-unavailable';
}

export type BenchmarkComparisonEvidence =
  BenchmarkComparisonReport | PendingBenchmarkComparisonReport;

const SHA256 = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{7,64}$/;
const RFC_3339 =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export function isBenchmarkScenario(value: string): value is BenchmarkScenario {
  return (BENCHMARK_SCENARIOS as readonly string[]).includes(value);
}

/** Parse `ps -axo pid=,ppid=,rss=,%cpu=` without retaining command lines. */
export function parseProcessTable(output: string): ProcessSnapshotRow[] {
  const rows: ProcessSnapshotRow[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const fields = trimmed.split(/\s+/);
    if (fields.length !== 4) {
      throw new Error('invalid process snapshot row');
    }
    const [pidValue, parentPidValue, rssValue, cpuValue] = fields;
    const row: ProcessSnapshotRow = {
      pid: Number(pidValue),
      parentPid: Number(parentPidValue),
      rssKiB: Number(rssValue),
      cpuPercent: Number(cpuValue),
    };
    assertNonNegativeFinite(row.pid, 'process pid');
    assertNonNegativeFinite(row.parentPid, 'process parent pid');
    assertNonNegativeFinite(row.rssKiB, 'process RSS');
    assertNonNegativeFinite(row.cpuPercent, 'process CPU');
    if (!Number.isInteger(row.pid) || row.pid < 1) {
      throw new Error('invalid process pid');
    }
    if (!Number.isInteger(row.parentPid)) {
      throw new Error('invalid process parent pid');
    }
    rows.push(row);
  }
  return rows;
}

/** Return the root and all descendants using only the captured PID/PPID graph. */
export function ownedProcessRows(
  rows: readonly ProcessSnapshotRow[],
  rootPid: number,
  additionalRoots: readonly number[] = [],
): ProcessSnapshotRow[] {
  if (!Number.isInteger(rootPid) || rootPid < 1) {
    throw new Error('root pid must be a positive integer');
  }
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  if (!byPid.has(rootPid)) return [];
  if (
    additionalRoots.some(
      (pid) => !Number.isSafeInteger(pid) || pid <= 1 || !byPid.has(pid),
    )
  ) {
    throw new Error('an attributed WebKit process is absent from the snapshot');
  }

  const owned = new Set([rootPid, ...additionalRoots]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (!owned.has(row.pid) && owned.has(row.parentPid)) {
        owned.add(row.pid);
        changed = true;
      }
    }
  }
  return rows.filter((row) => owned.has(row.pid));
}

export function aggregateProcessTree(
  rows: readonly ProcessSnapshotRow[],
  rootPid: number,
  additionalRoots: readonly number[] = [],
): ProcessTreeMeasurement {
  const owned = ownedProcessRows(rows, rootPid, additionalRoots);
  if (owned.length === 0) {
    throw new Error('application process is absent from process snapshot');
  }
  return {
    rssKiB: owned.reduce((total, row) => total + row.rssKiB, 0),
    cpuPercent: owned.reduce((total, row) => total + row.cpuPercent, 0),
    childCount: owned.length - 1,
    ownedPids: owned.map((row) => row.pid).sort((left, right) => left - right),
  };
}

export function median(values: readonly number[]): number {
  if (values.length === 0)
    throw new Error('median requires at least one value');
  for (const value of values) assertNonNegativeFinite(value, 'median input');
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

export function summarizeSamples(
  samples: readonly BenchmarkSample[],
  minimumSamples = 5,
): BenchmarkScenarioSummary {
  assertCompatibleSamples(samples, minimumSamples);
  return {
    sampleCount: samples.length,
    medianDurationMs: median(samples.map((sample) => sample.durationMs)),
    medianRssKiB: median(samples.map((sample) => sample.rssKiB)),
    medianCpuPercent: median(samples.map((sample) => sample.cpuPercent)),
    medianInstalledBytes: median(
      samples.map((sample) => sample.installedBytes),
    ),
    medianArtifactBytes: median(samples.map((sample) => sample.artifactBytes)),
    medianChildCount: median(samples.map((sample) => sample.childCount)),
  };
}

export function assertCompatibleSamples(
  samples: readonly BenchmarkSample[],
  minimumSamples = 5,
): void {
  if (!Number.isInteger(minimumSamples) || minimumSamples < 1) {
    throw new Error('minimum sample count must be a positive integer');
  }
  if (samples.length < minimumSamples) {
    throw new Error(`benchmark requires at least ${minimumSamples} samples`);
  }
  const first = samples[0];
  if (!first) throw new Error('benchmark requires samples');
  assertSample(first);
  for (const sample of samples.slice(1)) {
    assertSample(sample);
    for (const field of [
      'runtime',
      'platform',
      'architecture',
      'harnessVersion',
      'commit',
      'artifactSha256',
      'pairId',
      'scenario',
      'e2eMode',
    ] as const) {
      if (sample[field] !== first[field]) {
        throw new Error(`mixed benchmark sample field: ${field}`);
      }
    }
  }
}

export function percentageReduction(
  baseline: number,
  candidate: number,
): number {
  assertPositiveFinite(baseline, 'baseline measurement');
  assertNonNegativeFinite(candidate, 'candidate measurement');
  return ((baseline - candidate) / baseline) * 100;
}

export function percentageRegression(
  baseline: number,
  candidate: number,
): number {
  assertPositiveFinite(baseline, 'baseline measurement');
  assertNonNegativeFinite(candidate, 'candidate measurement');
  return ((candidate - baseline) / baseline) * 100;
}

export function evaluatePerformanceBudgets(
  electron: CompletedBenchmarkReport,
  tauri: CompletedBenchmarkReport,
): BenchmarkBudgetResult[] {
  assertComparableBenchmarkReports(electron, tauri);
  const idleElectron = requiredScenario(electron, 'idle-5m');
  const idleTauri = requiredScenario(tauri, 'idle-5m');
  const workspaceElectron = requiredScenario(electron, 'workspace-idle');
  const workspaceTauri = requiredScenario(tauri, 'workspace-idle');
  const terminalElectron = requiredScenario(electron, 'terminal-idle');
  const terminalTauri = requiredScenario(tauri, 'terminal-idle');
  const coldElectron = requiredScenario(electron, 'cold-start');
  const coldTauri = requiredScenario(tauri, 'cold-start');

  const activeReduction = Math.min(
    percentageReduction(
      workspaceElectron.medianRssKiB,
      workspaceTauri.medianRssKiB,
    ),
    percentageReduction(
      terminalElectron.medianRssKiB,
      terminalTauri.medianRssKiB,
    ),
  );
  const installedReduction = percentageReduction(
    idleElectron.medianInstalledBytes,
    idleTauri.medianInstalledBytes,
  );
  const idleReduction = percentageReduction(
    idleElectron.medianRssKiB,
    idleTauri.medianRssKiB,
  );
  const coldRegression = percentageRegression(
    coldElectron.medianDurationMs,
    coldTauri.medianDurationMs,
  );

  return [
    budgetResult(
      'idleRssReductionPercent',
      idleReduction,
      idleReduction >= APPROVED_PERFORMANCE_BUDGETS.idleRssReductionPercent,
    ),
    budgetResult(
      'activeRssReductionPercent',
      activeReduction,
      activeReduction >= APPROVED_PERFORMANCE_BUDGETS.activeRssReductionPercent,
    ),
    budgetResult(
      'installedFootprintReductionPercent',
      installedReduction,
      installedReduction >=
        APPROVED_PERFORMANCE_BUDGETS.installedFootprintReductionPercent,
    ),
    budgetResult(
      'maximumColdStartRegressionPercent',
      coldRegression,
      coldRegression <=
        APPROVED_PERFORMANCE_BUDGETS.maximumColdStartRegressionPercent,
    ),
    budgetResult(
      'maximumSettledIdleCpuPercent',
      idleTauri.medianCpuPercent,
      idleTauri.medianCpuPercent <
        APPROVED_PERFORMANCE_BUDGETS.maximumSettledIdleCpuPercent,
    ),
  ];
}

/** Refuse budget evaluation unless both reports describe one controlled, equivalent workload. */
export function assertComparableBenchmarkReports(
  electron: CompletedBenchmarkReport,
  tauri: CompletedBenchmarkReport,
): void {
  assertSafeBenchmarkReport(electron);
  assertSafeBenchmarkReport(tauri);
  if (electron.runtime !== 'electron' || tauri.runtime !== 'tauri') {
    throw new Error(
      'benchmark comparison requires an Electron baseline and Tauri candidate',
    );
  }
  if (electron.commit !== tauri.commit) {
    throw new Error('benchmark reports must use the same source commit');
  }
  if (electron.pairId !== tauri.pairId) {
    throw new Error('benchmark reports must use the same pair ID');
  }
  if (
    electron.platform !== tauri.platform ||
    electron.architecture !== tauri.architecture
  ) {
    throw new Error(
      'benchmark reports must use identical platform and architecture',
    );
  }
  if (
    electron.machine.osVersion !== tauri.machine.osVersion ||
    electron.machine.cpuModel !== tauri.machine.cpuModel
  ) {
    throw new Error('benchmark reports must use identical machine OS and CPU');
  }
  if (
    !isApprovedWorkload(electron.workload) ||
    !isApprovedWorkload(tauri.workload)
  ) {
    throw new Error('benchmark workload identities do not match');
  }
  for (const scenario of BENCHMARK_SCENARIOS) {
    requiredScenario(electron, scenario);
    requiredScenario(tauri, scenario);
  }
}

export function createBenchmarkComparison(
  electron: CompletedBenchmarkReport,
  tauri: CompletedBenchmarkReport,
): BenchmarkComparisonReport {
  const budgets = evaluatePerformanceBudgets(electron, tauri);
  return {
    schemaVersion: BENCHMARK_COMPARISON_SCHEMA_VERSION,
    status: budgets.every((budget) => budget.passed) ? 'pass' : 'fail',
    evidenceClass: BENCHMARK_WORKLOAD_IDENTITY.evidenceClass,
    platform: electron.platform,
    architecture: electron.architecture,
    commit: electron.commit,
    pairId: electron.pairId,
    electronArtifactSha256: electron.artifactSha256,
    tauriArtifactSha256: tauri.artifactSha256,
    workloadDigest: electron.workload.digest,
    machine: { ...electron.machine },
    budgets,
  };
}

export function assertSafeBenchmarkComparison(
  comparison: BenchmarkComparisonEvidence,
): void {
  if (comparison.status === 'pending') {
    assertExactKeys(
      comparison,
      ['schemaVersion', 'status', 'evidenceClass', 'reason'],
      'pending benchmark comparison',
    );
    if (
      comparison.schemaVersion !== BENCHMARK_COMPARISON_SCHEMA_VERSION ||
      comparison.evidenceClass !== BENCHMARK_WORKLOAD_IDENTITY.evidenceClass ||
      ![
        'controlled-run-pending',
        'incompatible-reports',
        'external-prerequisite-unavailable',
      ].includes(comparison.reason)
    ) {
      throw new Error('invalid pending benchmark comparison');
    }
    return;
  }
  assertExactKeys(
    comparison,
    [
      'schemaVersion',
      'status',
      'evidenceClass',
      'platform',
      'architecture',
      'commit',
      'pairId',
      'electronArtifactSha256',
      'tauriArtifactSha256',
      'workloadDigest',
      'machine',
      'budgets',
    ],
    'benchmark comparison',
  );
  if (
    comparison.schemaVersion !== BENCHMARK_COMPARISON_SCHEMA_VERSION ||
    (comparison.status !== 'pass' && comparison.status !== 'fail') ||
    comparison.evidenceClass !== BENCHMARK_WORKLOAD_IDENTITY.evidenceClass ||
    comparison.platform !== 'darwin' ||
    (comparison.architecture !== 'arm64' &&
      comparison.architecture !== 'x64') ||
    !COMMIT.test(comparison.commit) ||
    !isPairId(comparison.pairId) ||
    !SHA256.test(comparison.electronArtifactSha256) ||
    !SHA256.test(comparison.tauriArtifactSha256) ||
    comparison.workloadDigest !== BENCHMARK_WORKLOAD_IDENTITY.digest
  ) {
    throw new Error('invalid benchmark comparison identity');
  }
  assertExactKeys(
    comparison.machine,
    ['osVersion', 'cpuModel'],
    'benchmark comparison machine',
  );
  assertSafeLabel(comparison.machine.osVersion, 'OS version');
  assertSafeLabel(comparison.machine.cpuModel, 'CPU model');
  if (comparison.budgets.length !== 5) {
    throw new Error('benchmark comparison requires all approved budgets');
  }
  const expectedNames = new Set(Object.keys(APPROVED_PERFORMANCE_BUDGETS));
  for (const budget of comparison.budgets) {
    assertExactKeys(
      budget,
      ['name', 'required', 'actual', 'passed'],
      'benchmark budget result',
    );
    if (
      !expectedNames.delete(budget.name) ||
      typeof budget.passed !== 'boolean'
    ) {
      throw new Error('invalid or duplicate benchmark budget result');
    }
    assertNonNegativeFinite(budget.required, 'benchmark budget requirement');
    if (!Number.isFinite(budget.actual)) {
      throw new Error('benchmark budget actual must be finite');
    }
  }
  const expectedStatus = comparison.budgets.every((budget) => budget.passed)
    ? 'pass'
    : 'fail';
  if (comparison.status !== expectedStatus) {
    throw new Error('benchmark comparison status does not match its budgets');
  }
}

/** Validate the committed shape and reject fields or strings that could contain user content. */
export function assertSafeBenchmarkReport(report: BenchmarkReport): void {
  assertExactKeys(
    report,
    report.status === 'pending'
      ? ['schemaVersion', 'status', 'runtime', 'targets']
      : [
          'schemaVersion',
          'status',
          'runtime',
          'platform',
          'architecture',
          'harnessVersion',
          'commit',
          'artifactSha256',
          'e2eMode',
          'pairId',
          'workload',
          'capturedAt',
          'machine',
          'runtimeProof',
          'scenarios',
        ],
    'benchmark report',
  );
  if (report.schemaVersion !== BENCHMARK_SCHEMA_VERSION) {
    throw new Error('unsupported benchmark schema version');
  }
  if (report.status === 'pending') {
    if (
      (report.runtime !== 'electron' && report.runtime !== 'tauri') ||
      report.targets.length === 0
    ) {
      throw new Error('invalid pending benchmark report');
    }
    for (const target of report.targets) {
      assertExactKeys(
        target,
        ['platform', 'architecture', 'status', 'reason'],
        'pending benchmark target',
      );
      if (
        target.platform !== 'darwin' ||
        (target.architecture !== 'arm64' && target.architecture !== 'x64') ||
        target.status !== 'pending' ||
        (target.reason !== 'packaged-artifact-unavailable' &&
          target.reason !== 'architecture-hardware-unavailable' &&
          target.reason !== 'controlled-run-pending')
      ) {
        throw new Error('invalid pending benchmark target');
      }
    }
    return;
  }

  assertIdentity(report);
  assertExactKeys(
    report.machine,
    ['osVersion', 'cpuModel'],
    'machine identity',
  );
  if (
    !RFC_3339.test(report.capturedAt) ||
    !Number.isFinite(Date.parse(report.capturedAt))
  ) {
    throw new Error('benchmark timestamp must be RFC 3339');
  }
  assertSafeLabel(report.machine.osVersion, 'OS version');
  assertSafeLabel(report.machine.cpuModel, 'CPU model');
  assertExactKeys(
    report.runtimeProof,
    ['workspaceOwner', 'ptyOwner', 'activeBarrierBytes', 'throughputBytes'],
    'benchmark runtime proof',
  );
  if (
    report.runtimeProof.workspaceOwner !== 'git-worktree' ||
    report.runtimeProof.ptyOwner !== 'node-pty' ||
    report.runtimeProof.activeBarrierBytes !== 65_536 ||
    report.runtimeProof.throughputBytes !== 10_485_760
  ) {
    throw new Error('invalid benchmark runtime proof');
  }
  const entries = Object.entries(report.scenarios);
  if (entries.length === 0)
    throw new Error('completed report has no scenarios');
  for (const [scenario, summary] of entries) {
    if (!isBenchmarkScenario(scenario) || !summary) {
      throw new Error('completed report has an unknown scenario');
    }
    assertExactKeys(
      summary,
      [
        'sampleCount',
        'medianDurationMs',
        'medianRssKiB',
        'medianCpuPercent',
        'medianInstalledBytes',
        'medianArtifactBytes',
        'medianChildCount',
      ],
      'benchmark scenario summary',
    );
    if (!Number.isInteger(summary.sampleCount) || summary.sampleCount < 5) {
      throw new Error('committed report requires at least five samples');
    }
    for (const value of Object.values(summary)) {
      assertNonNegativeFinite(value, 'benchmark summary measurement');
    }
  }
}

export function parseBenchmarkReport(value: unknown): BenchmarkReport {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('benchmark report must be an object');
  }
  const report = value as BenchmarkReport;
  assertSafeBenchmarkReport(report);
  return report;
}

function assertExactKeys(
  value: object,
  allowedKeys: readonly string[],
  label: string,
): void {
  const actualKeys = Object.keys(value);
  const allowed = new Set(allowedKeys);
  if (
    actualKeys.some((key) => !allowed.has(key)) ||
    allowedKeys.some((key) => !Object.prototype.hasOwnProperty.call(value, key))
  ) {
    throw new Error(`${label} does not match the closed schema`);
  }
}

function assertSample(sample: BenchmarkSample): void {
  assertIdentity(sample);
  if (!isBenchmarkScenario(sample.scenario)) {
    throw new Error('unknown benchmark scenario');
  }
  for (const [label, value] of [
    ['duration', sample.durationMs],
    ['RSS', sample.rssKiB],
    ['CPU', sample.cpuPercent],
    ['installed size', sample.installedBytes],
    ['artifact size', sample.artifactBytes],
    ['child count', sample.childCount],
  ] as const) {
    assertNonNegativeFinite(value, label);
  }
}

function assertIdentity(identity: BenchmarkIdentity): void {
  if (identity.runtime !== 'electron' && identity.runtime !== 'tauri') {
    throw new Error('unknown benchmark runtime');
  }
  if (
    identity.platform !== 'darwin' ||
    (identity.architecture !== 'arm64' && identity.architecture !== 'x64')
  ) {
    throw new Error('unsupported benchmark platform or architecture');
  }
  assertSafeLabel(identity.harnessVersion, 'Harness version');
  if (!COMMIT.test(identity.commit)) throw new Error('invalid commit hash');
  if (!SHA256.test(identity.artifactSha256)) {
    throw new Error('invalid artifact SHA-256');
  }
  if (identity.e2eMode !== true) throw new Error('benchmark must use E2E mode');
  if (!isPairId(identity.pairId)) throw new Error('invalid benchmark pair ID');
  assertExactKeys(
    identity.workload,
    [
      'protocolVersion',
      'digest',
      'evidenceClass',
      'buildClass',
      'telemetry',
      'processTree',
    ],
    'benchmark workload identity',
  );
  if (!isApprovedWorkload(identity.workload)) {
    throw new Error('unsupported benchmark workload identity');
  }
}

function isApprovedWorkload(value: BenchmarkWorkloadIdentity): boolean {
  return (
    value.protocolVersion === BENCHMARK_WORKLOAD_IDENTITY.protocolVersion &&
    value.digest === BENCHMARK_WORKLOAD_IDENTITY.digest &&
    value.evidenceClass === BENCHMARK_WORKLOAD_IDENTITY.evidenceClass &&
    value.buildClass === BENCHMARK_WORKLOAD_IDENTITY.buildClass &&
    value.telemetry === BENCHMARK_WORKLOAD_IDENTITY.telemetry &&
    value.processTree === BENCHMARK_WORKLOAD_IDENTITY.processTree
  );
}

function isPairId(value: string): boolean {
  return /^(?:[a-f0-9]{32,64}|[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(
    value,
  );
}

function assertSafeLabel(value: string, label: string): void {
  if (
    value.length === 0 ||
    value.length > 200 ||
    /[/\\\0\r\n]/.test(value) ||
    value.includes('..')
  ) {
    throw new Error(`${label} is not safe for a committed report`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a non-negative finite number`);
  }
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a positive finite number`);
  }
}

function requiredScenario(
  report: CompletedBenchmarkReport,
  scenario: BenchmarkScenario,
): BenchmarkScenarioSummary {
  const summary = report.scenarios[scenario];
  if (!summary) throw new Error(`benchmark report is missing ${scenario}`);
  return summary;
}

function budgetResult(
  name: keyof typeof APPROVED_PERFORMANCE_BUDGETS,
  actual: number,
  passed: boolean,
): BenchmarkBudgetResult {
  return {
    name,
    required: APPROVED_PERFORMANCE_BUDGETS[name],
    actual,
    passed,
  };
}
