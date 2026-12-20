import {
  assertNoLivePids,
  assertPidLedger,
  assertSmokeResult,
  parseArgs,
} from './tauri-sidecar-smoke.mjs';

function validResult(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    protocolVersion: 1,
    nodeVersion: 'v22.12.0',
    nodeModuleAbi: '127',
    architecture: 'arm64',
    betterSqlite3Version: '12.11.1',
    nodePtyVersion: '1.1.0',
    nativeModules: true,
    sqlite: true,
    ptyInput: true,
    ptyUnicode: true,
    ptyResize: true,
    ptyExit: true,
    ptyNonzero: true,
    ptyBytes: 10 * 1024 * 1024,
    ptySha256:
      'b5eec3f68ef64d15e82dad91ff908582c5f081e61a62e22427af9bec2cd35f8d',
    maxInFlightBytes: 256 * 1024,
    backpressurePaused: true,
    cancellation: true,
    ptyCommandHelper: true,
    mcpLauncherHelper: true,
    claudeHookHelper: true,
    helperGrandchild: true,
    helperEnvironmentClean: true,
    crashRecovery: true,
    restartCount: 1,
    deterministicShutdown: true,
    tempRootRemoved: true,
    lifecycleScenario: 'normal',
    cancelInProgressAtClose: false,
    recoveryInProgressAtClose: false,
    activeCrashObserved: false,
    pendingFailedExactlyOnce: false,
    noReplayObserved: false,
    oldProcessGroupGone: false,
    faultFailureObserved: false,
    faultCategory: null,
  };
}

describe('Tauri sidecar packaged smoke arguments', () => {
  it('accepts an absolute app bundle and bounded timeout', () => {
    expect(
      parseArgs([
        '--app',
        '/tmp/Harness Tauri Sidecar Spike.app',
        '--timeout-ms',
        '45000',
      ]),
    ).toEqual({
      appPath: '/tmp/Harness Tauri Sidecar Spike.app',
      timeoutMs: 45_000,
    });
  });

  it.each([
    [],
    ['--app', 'relative.app'],
    ['--app', '/tmp/not-an-app'],
    ['--app', '/tmp/Test.app', '--timeout-ms', '999'],
    ['--app', '/tmp/Test.app', '--timeout-ms', '300001'],
    ['--app', '/tmp/Test.app', '--unknown'],
  ])('rejects unsafe arguments without echoing them: %j', (args) => {
    const secret = '/tmp/secret-user-content';
    expect(() => parseArgs([...args, secret])).toThrow();
    try {
      parseArgs([...args, secret]);
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });
});

describe('Tauri sidecar packaged smoke result', () => {
  it('accepts only the complete bounded proof result', () => {
    expect(assertSmokeResult(validResult())).toEqual(validResult());
    expect(
      assertSmokeResult({ ...validResult(), architecture: 'x64' }),
    ).toMatchObject({ architecture: 'x64' });
  });

  it.each([
    ['missing field', ({ ptyBytes: _, ...rest }) => rest],
    ['unknown field', (value) => ({ ...value, localPath: '/Users/private' })],
    ['wrong version', (value) => ({ ...value, protocolVersion: 2 })],
    ['wrong ABI', (value) => ({ ...value, nodeModuleAbi: '148' })],
    [
      'wrong architecture',
      (value) => ({ ...value, architecture: 'universal' }),
    ],
    ['false proof', (value) => ({ ...value, cancellation: false })],
    ['short PTY', (value) => ({ ...value, ptyBytes: 1024 })],
    [
      'excess in-flight bytes',
      (value) => ({ ...value, maxInFlightBytes: 256 * 1024 + 1 }),
    ],
    ['bad checksum', (value) => ({ ...value, ptySha256: 'ABC' })],
    ['wrong restart budget', (value) => ({ ...value, restartCount: 2 })],
  ] as const)(
    'rejects %s with a content-free error',
    (_label, mutate: (value: Record<string, unknown>) => object) => {
      const invalid = mutate(validResult());
      expect(() => assertSmokeResult(invalid)).toThrow();
      try {
        assertSmokeResult(invalid);
      } catch (error) {
        expect(String(error)).not.toContain('/Users/private');
        expect(String(error)).not.toContain('b5eec3f6');
      }
    },
  );
});

describe('Tauri sidecar PID ledger', () => {
  it('accepts a bounded exact ledger of positive safe PIDs', () => {
    expect(
      assertPidLedger({
        schemaVersion: 1,
        pids: [101, 202, 303],
        processGroups: [101],
      }),
    ).toEqual({
      schemaVersion: 1,
      pids: [101, 202, 303],
      processGroups: [101],
    });
  });

  it.each([
    null,
    {},
    { schemaVersion: 2, pids: [101], processGroups: [101] },
    { schemaVersion: 1, pids: [], processGroups: [101] },
    { schemaVersion: 1, pids: [0], processGroups: [101] },
    { schemaVersion: 1, pids: [-1], processGroups: [101] },
    { schemaVersion: 1, pids: [1.5], processGroups: [101] },
    { schemaVersion: 1, pids: [101, 101], processGroups: [101] },
    { schemaVersion: 1, pids: [101], processGroups: [101], path: '/private' },
  ])('rejects malformed or widened PID ownership: %j', (ledger) => {
    expect(() => assertPidLedger(ledger)).toThrow();
  });

  it('detects a still-live recorded PID without signalling it', async () => {
    await expect(assertNoLivePids([process.pid])).rejects.toThrow();
  });

  it('accepts a PID that no longer exists', async () => {
    await expect(assertNoLivePids([2_147_483_647])).resolves.toBeUndefined();
  });
});
