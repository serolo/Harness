import { describe, expect, it } from 'vitest';

import {
  assertProfileFixtureEvidence,
  assertProfileSmokeResult,
  parseProfileSmokeArgs,
} from './tauri-dev-shell-profile-smoke.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

function validResult(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    status: 'passed',
    routeCount: 4,
    projectCount: 2,
    workspaceCount: 3,
    sourceUnchanged: true,
    destinationReadOnly: true,
    persistedAcrossRestart: true,
    pathsRedacted: true,
    mutationDenied: true,
    streamsDenied: true,
    eventsDisabled: true,
    credentialsRequireReauthentication: true,
    settingsInactive: true,
    rollbackProven: true,
    deterministicShutdown: true,
    restartCount: 1,
  };
}

describe('Tauri imported-profile smoke evidence', () => {
  it('accepts only the complete content-free two-launch proof', () => {
    expect(assertProfileSmokeResult(validResult())).toEqual(validResult());
  });

  it.each([
    [
      'missing proof',
      (() => {
        const result = validResult();
        delete result.sourceUnchanged;
        return result;
      })(),
    ],
    ['false source invariant', { ...validResult(), sourceUnchanged: false }],
    ['writable destination', { ...validResult(), destinationReadOnly: false }],
    [
      'missing relaunch persistence',
      { ...validResult(), persistedAcrossRestart: false },
    ],
    ['wrong route count', { ...validResult(), routeCount: 5 }],
    ['wrong restart count', { ...validResult(), restartCount: 0 }],
    ['extra source path', { ...validResult(), sourcePath: '/private/profile' }],
    [
      'extra project identity',
      { ...validResult(), projectId: 'project-secret' },
    ],
    ['extra configuration', { ...validResult(), settings: 'token = "secret"' }],
    ['extra token reference', { ...validResult(), tokenRef: 'legacy.enc' }],
  ])('rejects %s', (_label, result) => {
    expect(() => assertProfileSmokeResult(result)).toThrow(
      expect.objectContaining({ category: 'incomplete-proof' }),
    );
  });

  it('accepts only native-host fixture-smoke arguments and no profile paths', () => {
    const native = nativeHostTarget();
    const other =
      native === 'aarch64-apple-darwin'
        ? 'x86_64-apple-darwin'
        : 'aarch64-apple-darwin';

    expect(parseProfileSmokeArgs([])).toEqual({ target: native });
    expect(parseProfileSmokeArgs(['--target', native])).toEqual({
      target: native,
    });
    expect(() => parseProfileSmokeArgs(['--target', other])).toThrow(
      expect.objectContaining({ category: 'non-native-target' }),
    );
    for (const args of [
      ['--source', '/private/electron'],
      ['--destination', '/private/tauri'],
      ['--profile', 'live'],
      ['--target'],
      ['--unknown'],
    ]) {
      expect(() => parseProfileSmokeArgs(args)).toThrow(
        expect.objectContaining({ category: 'invalid' }),
      );
    }
  });

  it('accepts only exact content-free fixture migration evidence', () => {
    const evidence = {
      schemaVersion: 1,
      dryRun: true,
      applied: true,
      projectCount: 2,
      workspaceCount: 3,
      credentials: 'reauthentication_required',
      settingsInactive: true,
    };
    expect(assertProfileFixtureEvidence(evidence)).toEqual(evidence);

    for (const invalid of [
      { ...evidence, dryRun: false },
      { ...evidence, applied: false },
      { ...evidence, projectCount: 0 },
      { ...evidence, workspaceCount: 1.5 },
      { ...evidence, credentials: 'connected' },
      { ...evidence, settingsInactive: false },
      { ...evidence, sourcePath: '/private/electron-profile' },
      { ...evidence, projectId: 'private-project-id' },
      { ...evidence, tokenRef: 'legacy-token.enc' },
    ]) {
      expect(() => assertProfileFixtureEvidence(invalid)).toThrow(
        expect.objectContaining({ category: 'fixture-evidence' }),
      );
    }
  });
});
