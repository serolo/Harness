import { spawn } from 'node:child_process';

import {
  assertNoLiveProcessGroups,
  assertPidLedger,
  assertSmokeResult,
  parseArgs,
} from '../../../../scripts/tauri-sidecar-smoke.mjs';

const EXPECTED_PTY_SHA256 =
  'b5eec3f68ef64d15e82dad91ff908582c5f081e61a62e22427af9bec2cd35f8d';

const LIFECYCLE_SCENARIOS = [
  'normal',
  'startup',
  'database',
  'paused-pty',
  'recovery',
  'helper-grandchild',
  'cancelling-pty',
  'crash-database',
  'crash-paused-pty',
  'crash-helper-grandchild',
  'fault-startup-timeout',
  'fault-early-exit',
  'fault-stderr-flood',
  'fault-native-readiness',
  'fault-stdout-contamination',
] as const;

const FAULT_CATEGORY = {
  'fault-startup-timeout': 'startup-timeout',
  'fault-early-exit': 'terminated',
  'fault-stderr-flood': 'stderr-limit',
  'fault-native-readiness': 'native-readiness',
  'fault-stdout-contamination': 'protocol',
} as const;

function validResult(
  lifecycleScenario: (typeof LIFECYCLE_SCENARIOS)[number] = 'normal',
): Record<string, unknown> {
  const crashScenario = lifecycleScenario.startsWith('crash-');
  const faultCategory =
    lifecycleScenario in FAULT_CATEGORY
      ? FAULT_CATEGORY[lifecycleScenario as keyof typeof FAULT_CATEGORY]
      : null;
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
    ptySha256: EXPECTED_PTY_SHA256,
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
    lifecycleScenario,
    cancelInProgressAtClose: lifecycleScenario === 'cancelling-pty',
    recoveryInProgressAtClose: lifecycleScenario === 'recovery',
    activeCrashObserved: crashScenario,
    pendingFailedExactlyOnce: crashScenario,
    noReplayObserved: crashScenario,
    oldProcessGroupGone: crashScenario,
    faultFailureObserved: faultCategory !== null,
    faultCategory,
  };
}

describe('Tauri sidecar reviewed proof schema', () => {
  it.each(LIFECYCLE_SCENARIOS)(
    'accepts the complete %s lifecycle result',
    (scenario) => {
      expect(assertSmokeResult(validResult(scenario))).toMatchObject({
        lifecycleScenario: scenario,
        ptySha256: EXPECTED_PTY_SHA256,
      });
    },
  );

  it.each([
    ['a different 64-character checksum', { ptySha256: 'a'.repeat(64) }],
    ['a different SQLite version', { betterSqlite3Version: '12.11.0' }],
    ['a different PTY version', { nodePtyVersion: '1.0.0' }],
    ['a missing helper proof', { ptyCommandHelper: false }],
    ['an inherited helper environment', { helperEnvironmentClean: false }],
    ['an unobserved shutdown', { deterministicShutdown: false }],
    ['a leaked temp database root', { tempRootRemoved: false }],
    ['an unknown lifecycle scenario', { lifecycleScenario: 'idle' }],
  ] as const)('rejects %s', (_label, mutation) => {
    expect(() =>
      assertSmokeResult({ ...validResult(), ...mutation }),
    ).toThrow();
  });

  it.each([
    ['pending work failed more than once', { pendingFailedExactlyOnce: false }],
    ['interrupted work was replayed', { noReplayObserved: false }],
    ['the old process group survived', { oldProcessGroupGone: false }],
  ] as const)('rejects a crash proof when %s', (_label, mutation) => {
    expect(() =>
      assertSmokeResult({ ...validResult('crash-database'), ...mutation }),
    ).toThrow();
  });

  it('rejects a fault proof with the wrong bounded category', () => {
    expect(() =>
      assertSmokeResult({
        ...validResult('fault-startup-timeout'),
        faultCategory: 'protocol',
      }),
    ).toThrow();
  });

  it.each(LIFECYCLE_SCENARIOS)(
    'accepts %s as an explicit packaged scenario argument',
    (scenario) => {
      expect(
        parseArgs([
          '--app',
          '/tmp/Harness Tauri Sidecar Spike.app',
          '--scenario',
          scenario,
        ]),
      ).toMatchObject({ lifecycleScenario: scenario });
    },
  );

  it('rejects an unknown fault without reflecting its content', () => {
    const secret = 'fault-secret-user-content';
    try {
      parseArgs([
        '--app',
        '/tmp/Harness Tauri Sidecar Spike.app',
        '--scenario',
        secret,
      ]);
      throw new Error('expected invalid scenario');
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });
});

describe('Tauri sidecar reviewed ownership ledger', () => {
  it('requires explicit PID and process-group ownership', () => {
    expect(
      assertPidLedger({
        schemaVersion: 1,
        pids: [101, 202],
        processGroups: [101, 202],
      }),
    ).toEqual({
      schemaVersion: 1,
      pids: [101, 202],
      processGroups: [101, 202],
    });
    expect(() =>
      assertPidLedger({ schemaVersion: 1, pids: [101, 202] }),
    ).toThrow();
  });

  it('accepts a process group that no longer exists', async () => {
    await expect(
      assertNoLiveProcessGroups([2_147_483_647]),
    ).resolves.toBeUndefined();
  });

  it.runIf(process.platform !== 'win32')(
    'detects a live process group without terminating it',
    async () => {
      const child = spawn(
        process.execPath,
        ['-e', 'setInterval(() => {}, 1000)'],
        {
          detached: true,
          stdio: 'ignore',
        },
      );
      child.unref();
      expect(child.pid).toBeTypeOf('number');
      try {
        await expect(assertNoLiveProcessGroups([child.pid!])).rejects.toThrow();
      } finally {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          // The fixture may have already exited; either outcome is clean.
        }
      }
    },
  );
});
