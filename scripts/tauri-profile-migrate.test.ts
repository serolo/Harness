import { describe, expect, it } from 'vitest';

import {
  assertProfileMigrationResult,
  parseProfileMigrationArgs,
} from './tauri-profile-migrate.mjs';

function validResult(): Record<string, unknown> {
  return {
    status: 'ready',
    schemaVersion: 27,
    sourceSchemaVersion: 27,
    projectCount: 2,
    workspaceCount: 3,
    integrationCount: 1,
    preservedSettings: true,
    preservedRootPreference: true,
    credentials: 'reauthentication_required',
  };
}

describe('Tauri profile migration CLI boundary', () => {
  it('defaults to dry-run and requires one exact mutating flag', () => {
    expect(parseProfileMigrationArgs([])).toEqual({ mode: 'dry-run' });
    expect(parseProfileMigrationArgs(['--dry-run'])).toEqual({
      mode: 'dry-run',
    });
    expect(parseProfileMigrationArgs(['--apply'])).toEqual({ mode: 'apply' });
    expect(parseProfileMigrationArgs(['--rollback'])).toEqual({
      mode: 'rollback',
    });
    expect(parseProfileMigrationArgs(['--recover'])).toEqual({
      mode: 'recover',
    });
  });

  it.each([
    ['--source', '/private/electron'],
    ['--destination', '/private/tauri'],
    ['--apply', '--dry-run'],
    ['--rollback', '--apply'],
    ['--apply', '--apply'],
    ['--internal-electron'],
    ['--unknown'],
  ])('rejects arbitrary, duplicate, and mixed arguments: %j', (...args) => {
    expect(() => parseProfileMigrationArgs(args)).toThrow(
      expect.objectContaining({ category: 'invalid-arguments' }),
    );
  });

  it('accepts only the exact content-free result schema', () => {
    expect(assertProfileMigrationResult(validResult())).toEqual(validResult());
    for (const status of ['applied', 'unchanged', 'rolled-back', 'recovered']) {
      expect(
        assertProfileMigrationResult({ ...validResult(), status }),
      ).toMatchObject({ status });
    }
  });

  it.each([
    [
      'missing count',
      (() => {
        const result = validResult();
        delete result.workspaceCount;
        return result;
      })(),
    ],
    ['extra source path', { ...validResult(), sourcePath: '/private/profile' }],
    ['extra token ref', { ...validResult(), tokenRef: 'secret.enc' }],
    ['negative count', { ...validResult(), projectCount: -1 }],
    ['fractional count', { ...validResult(), workspaceCount: 1.5 }],
    ['unknown status', { ...validResult(), status: 'partial' }],
    ['implicit credentials', { ...validResult(), credentials: 'connected' }],
    ['string boolean', { ...validResult(), preservedSettings: 'true' }],
  ])('rejects %s', (_label, result) => {
    expect(() => assertProfileMigrationResult(result)).toThrow(
      expect.objectContaining({ category: 'invalid-result' }),
    );
  });
});
