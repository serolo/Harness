import { describe, expect, it } from 'vitest';

import {
  assertNoLiveProcesses,
  assertPidLedger,
  assertReadModelSmokeResult,
  assertSmokeOwnedFixture,
  EXPECTED_RESPONSE_DIGESTS,
  parseSmokeArgs,
} from './tauri-read-model-smoke.mjs';

function validResult(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    protocolVersion: 1,
    nodeVersion: 'v22.12.0',
    nodeModuleAbi: '127',
    architecture: 'arm64',
    routeCount: 4,
    parityCaseCount: 8,
    errorCategories: [
      'unknown-route',
      'request-fields',
      'payload-limit',
      'id-limit',
      'duplicate-id',
      'authentication',
      'generation',
      'migration-required',
    ],
    responseDigests: [...EXPECTED_RESPONSE_DIGESTS],
    sourceDigestUnchanged: true,
    exclusiveOwnership: true,
    crashRecovery: true,
    pendingFailedExactlyOnce: true,
    noReplayObserved: true,
    restartCount: 1,
    secondCrashOpenedCircuit: true,
    deterministicShutdown: true,
    processGroupsGone: true,
    destinationRemoved: true,
    hostileCloseMatrix: true,
  };
}

describe('Tauri read-model packaged smoke boundary', () => {
  it('accepts only an absolute app, bounded timeout, and the complete scenario', () => {
    expect(
      parseSmokeArgs(['--app', '/tmp/Read Model.app', '--scenario', 'all']),
    ).toEqual({
      appPath: '/tmp/Read Model.app',
      timeoutMs: 90_000,
      scenario: 'all',
    });
    expect(() =>
      parseSmokeArgs(['--app', 'relative.app', '--scenario', 'all']),
    ).toThrow();
    expect(() =>
      parseSmokeArgs(['--app', '/tmp/Read Model.app', '--scenario', 'partial']),
    ).toThrow();
  });

  it('requires fixture confinement beneath the smoke-owned root', () => {
    expect(assertSmokeOwnedFixture('/tmp/smoke/fixture', '/tmp/smoke')).toBe(
      '/tmp/smoke/fixture',
    );
    expect(() =>
      assertSmokeOwnedFixture('/tmp/user-profile', '/tmp/smoke'),
    ).toThrow();
  });

  it('accepts the complete privacy-safe proof and rejects widened markers', () => {
    expect(assertReadModelSmokeResult(validResult())).toEqual(validResult());
    expect(() =>
      assertReadModelSmokeResult({ ...validResult(), localPath: '/private' }),
    ).toThrow();
    expect(() =>
      assertReadModelSmokeResult({ ...validResult(), restartCount: 2 }),
    ).toThrow();
    expect(() =>
      assertReadModelSmokeResult({ ...validResult(), noReplayObserved: false }),
    ).toThrow();
  });

  it('validates cleanup ownership and detects live processes without signalling them', async () => {
    expect(
      assertPidLedger({ schemaVersion: 1, pids: [101], processGroups: [101] }),
    ).toEqual({
      schemaVersion: 1,
      pids: [101],
      processGroups: [101],
    });
    await expect(
      assertNoLiveProcesses({ pids: [process.pid], processGroups: [] }),
    ).rejects.toThrow();
    await expect(
      assertNoLiveProcesses({ pids: [2_147_483_647], processGroups: [] }),
    ).resolves.toBeUndefined();
  });
});
