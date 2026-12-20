import { spawn } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import {
  PROMOTION_SCENARIOS,
  assertNoLiveProcesses,
  assertNoLiveProcessGroups,
  assertPromotionSmokeResult,
  parseSmokeArgs,
} from './tauri-promotion-smoke.mjs';

function validResult(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    status: 'passed',
    scenario: 'all',
    architecture: 'arm64',
    nativeExecution: true,
    controlAuthenticated: true,
    workspaceOpened: true,
    terminalOpened: true,
    terminalNative: true,
    throughputBytes: 10 * 1024 * 1024,
    throughputSha256: 'a'.repeat(64),
    backpressureObserved: true,
    ownershipExclusive: true,
    staleRecoveryRejected: true,
    legacyCredentialUnchanged: true,
    credentialRollbackClean: true,
    updaterSignatureModelAccepted: true,
    updaterFailureModelPreservedKnownGood: true,
    realUpdaterInstallProven: false,
    deterministicShutdown: true,
    processesGone: true,
    temporaryStateRemoved: true,
    ...overrides,
  };
}

describe('Tauri promotion packaged smoke arguments', () => {
  it('defaults to the native target-specific packaged application', () => {
    const parsed = parseSmokeArgs([]);
    expect(parsed.appPath).toContain(
      process.arch === 'arm64'
        ? '/target/aarch64-apple-darwin/'
        : '/target/x86_64-apple-darwin/',
    );
  });

  it('accepts only an absolute app, bounded timeout, and closed scenario', () => {
    expect(
      parseSmokeArgs([
        '--app',
        '/tmp/Harness Tauri Promotion Proof.app',
        '--timeout-ms',
        '45000',
        '--scenario',
        'all',
      ]),
    ).toEqual({
      appPath: '/tmp/Harness Tauri Promotion Proof.app',
      timeoutMs: 45_000,
      scenario: 'all',
    });
    expect(PROMOTION_SCENARIOS).toEqual([
      'all',
      'db-ownership',
      'credential-reauth',
      'updater-all',
      'lifecycle',
    ]);
  });

  it.each([
    ['--app', 'relative.app'],
    ['--app', '/tmp/not-an-app'],
    ['--timeout-ms', '999'],
    ['--timeout-ms', '300001'],
    ['--scenario', 'live-user-profile'],
    ['--unknown', 'value'],
  ])('rejects unsafe or widened arguments: %j', (args) => {
    expect(() => parseSmokeArgs(args)).toThrow();
  });
});

describe('Tauri promotion proof marker', () => {
  it('accepts only the complete privacy-safe all-scenario proof', () => {
    expect(assertPromotionSmokeResult(validResult())).toEqual(validResult());
    expect(
      assertPromotionSmokeResult(validResult({ architecture: 'x64' })),
    ).toMatchObject({ architecture: 'x64' });
  });

  it.each([
    ['unknown field', { localPath: '/Users/private' }],
    ['wrong schema', { schemaVersion: 2 }],
    ['cross build', { nativeExecution: false }],
    ['unauthenticated', { controlAuthenticated: false }],
    ['missing workspace', { workspaceOpened: false }],
    ['missing terminal', { terminalOpened: false }],
    ['non-native terminal', { terminalNative: false }],
    ['short throughput', { throughputBytes: 1_024 }],
    ['invalid throughput digest', { throughputSha256: 'short' }],
    ['missing backpressure', { backpressureObserved: false }],
    ['ownership not exclusive', { ownershipExclusive: false }],
    ['stale recovery accepted', { staleRecoveryRejected: false }],
    ['legacy changed', { legacyCredentialUnchanged: false }],
    ['credential residue', { credentialRollbackClean: false }],
    ['signature model rejected', { updaterSignatureModelAccepted: false }],
    [
      'model known-good replaced',
      { updaterFailureModelPreservedKnownGood: false },
    ],
    ['fabricated real updater proof', { realUpdaterInstallProven: true }],
    ['shutdown residue', { processesGone: false }],
    ['temporary residue', { temporaryStateRemoved: false }],
  ] as const)('rejects %s with content-free error', (_case, mutation) => {
    const invalid = validResult(mutation);
    expect(() => assertPromotionSmokeResult(invalid)).toThrow();
    try {
      assertPromotionSmokeResult(invalid);
    } catch (error) {
      expect(String(error)).not.toContain('/Users/private');
      expect(String(error)).not.toContain('opaque');
    }
  });

  it.each([
    ['db-ownership', { ownershipExclusive: true, staleRecoveryRejected: true }],
    [
      'credential-reauth',
      { legacyCredentialUnchanged: true, credentialRollbackClean: true },
    ],
    [
      'updater-all',
      {
        updaterSignatureModelAccepted: true,
        updaterFailureModelPreservedKnownGood: true,
      },
    ],
  ] as const)('requires targeted evidence for %s', (scenario, relevant) => {
    const base = validResult({
      scenario,
      workspaceOpened: false,
      terminalOpened: false,
      terminalNative: false,
      throughputBytes: 0,
      throughputSha256: null,
      backpressureObserved: false,
    });
    expect(assertPromotionSmokeResult({ ...base, ...relevant })).toBeDefined();
    for (const key of Object.keys(relevant)) {
      expect(() =>
        assertPromotionSmokeResult({ ...base, ...relevant, [key]: false }),
      ).toThrow();
    }
  });

  it('detects a live owned process without signalling it', async () => {
    await expect(assertNoLiveProcesses([process.pid])).rejects.toMatchObject({
      stage: 'cleanup',
      category: 'process-survived',
    });
    await expect(
      assertNoLiveProcesses([2_147_483_647]),
    ).resolves.toBeUndefined();
  });

  it('detects a live owned process group without signalling it', async () => {
    const child = spawn('/bin/sleep', ['30'], {
      detached: true,
      stdio: 'ignore',
    });
    expect(child.pid).toBeTypeOf('number');
    try {
      await expect(
        assertNoLiveProcessGroups([child.pid as number]),
      ).rejects.toMatchObject({
        stage: 'cleanup',
        category: 'process-group-survived',
      });
    } finally {
      process.kill(-(child.pid as number), 'SIGKILL');
    }
    await expect(
      assertNoLiveProcessGroups([2_147_483_647]),
    ).resolves.toBeUndefined();
  });
});
