import { describe, expect, it } from 'vitest';

import {
  assertDevShellSmokeResult,
  parseSmokeArgs,
} from './tauri-dev-shell-smoke.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

function validResult(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    status: 'passed',
    routeCount: 25,
    eventCount: 4,
    rendererBooted: true,
    rendererTerminalOpened: true,
    rendererEventFeedRegistered: true,
    rendererLifecycleObserved: true,
    terminalStartedFirst: true,
    explicitPtyClosed: true,
    unicode: true,
    resize: true,
    backpressure: true,
    abortClosed: true,
    crashFailedOnce: true,
    postRestartTerminalOpened: true,
    secondCrashFailedOnce: true,
    circuitOpenRejected: true,
    restartCount: 1,
    lifecycleReads: true,
    createProgressOrdered: true,
    createdEventBeforeChunk: true,
    updateEventsOrdered: true,
    archivePreviewProtected: true,
    archiveProgressOrdered: true,
    archivedEventBeforeComplete: true,
    restoreObserved: true,
    eventFeedSurvivedRestart: true,
    runtimeProfileReused: true,
    mutationNotReplayed: true,
    cancellationCompensated: true,
    deterministicShutdown: true,
  };
}

describe('Tauri development-shell smoke evidence', () => {
  it('accepts only the exact complete privacy-safe result schema', () => {
    expect(assertDevShellSmokeResult(validResult())).toEqual(validResult());
    expect(Object.keys(validResult()).sort()).toEqual([
      'abortClosed',
      'archivePreviewProtected',
      'archiveProgressOrdered',
      'archivedEventBeforeComplete',
      'backpressure',
      'cancellationCompensated',
      'circuitOpenRejected',
      'crashFailedOnce',
      'createProgressOrdered',
      'createdEventBeforeChunk',
      'deterministicShutdown',
      'eventCount',
      'eventFeedSurvivedRestart',
      'explicitPtyClosed',
      'lifecycleReads',
      'mutationNotReplayed',
      'postRestartTerminalOpened',
      'rendererBooted',
      'rendererEventFeedRegistered',
      'rendererLifecycleObserved',
      'rendererTerminalOpened',
      'resize',
      'restartCount',
      'restoreObserved',
      'routeCount',
      'runtimeProfileReused',
      'schemaVersion',
      'secondCrashFailedOnce',
      'status',
      'terminalStartedFirst',
      'unicode',
      'updateEventsOrdered',
    ]);
  });

  it.each([
    [
      'missing proof',
      (() => {
        const value = validResult();
        delete value.unicode;
        return value;
      })(),
    ],
    [
      'missing renderer boot proof',
      (() => {
        const value = validResult();
        delete value.rendererBooted;
        return value;
      })(),
    ],
    [
      'missing renderer terminal proof',
      (() => {
        const value = validResult();
        delete value.rendererTerminalOpened;
        return value;
      })(),
    ],
    ['false renderer boot proof', { ...validResult(), rendererBooted: false }],
    [
      'false renderer terminal proof',
      { ...validResult(), rendererTerminalOpened: false },
    ],
    ['false proof', { ...validResult(), backpressure: false }],
    [
      'false explicit close proof',
      { ...validResult(), explicitPtyClosed: false },
    ],
    [
      'false post-restart terminal proof',
      { ...validResult(), postRestartTerminalOpened: false },
    ],
    [
      'false second-crash proof',
      { ...validResult(), secondCrashFailedOnce: false },
    ],
    [
      'false circuit-open rejection proof',
      { ...validResult(), circuitOpenRejected: false },
    ],
    ['previous route count', { ...validResult(), routeCount: 22 }],
    ['wrong event count', { ...validResult(), eventCount: 3 }],
    ['wrong restart count', { ...validResult(), restartCount: 0 }],
    ['extra path', { ...validResult(), profilePath: '/private/profile' }],
    ['extra output', { ...validResult(), terminalOutput: 'secret' }],
  ])('rejects %s', (_label, value) => {
    expect(() => assertDevShellSmokeResult(value)).toThrow(
      expect.objectContaining({ category: 'incomplete-proof' }),
    );
  });

  it('accepts only native-host target arguments', () => {
    const native = nativeHostTarget();
    const other =
      native === 'aarch64-apple-darwin'
        ? 'x86_64-apple-darwin'
        : 'aarch64-apple-darwin';

    expect(parseSmokeArgs([])).toEqual({ target: native });
    expect(parseSmokeArgs(['--target', native])).toEqual({ target: native });
    expect(() => parseSmokeArgs(['--target', other])).toThrow(
      expect.objectContaining({ category: 'non-native-target' }),
    );
    expect(() => parseSmokeArgs(['--smoke'])).toThrow(
      expect.objectContaining({ category: 'invalid' }),
    );
  });
});
