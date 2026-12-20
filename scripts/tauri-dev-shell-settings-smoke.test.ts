import { describe, expect, it } from 'vitest';

import {
  assertDevShellSettingsSmokeResult,
  parseSettingsSmokeArgs,
} from './tauri-dev-shell-settings-smoke.mjs';

const validSettingsSmoke = {
  schemaVersion: 1,
  status: 'passed',
  routeCount: 7,
  restartCount: 1,
  themeApplied: true,
  branchSuggestionApplied: true,
  projectLayerSaved: true,
  unavailableSectionReached: true,
  reloadVerified: true,
  restartVerified: true,
  noReplay: true,
  deterministicShutdown: true,
};

describe('Tauri disposable Settings smoke evidence', () => {
  it('requires the complete renderer, restart, and cleanup proof', () => {
    expect(assertDevShellSettingsSmokeResult(validSettingsSmoke)).toEqual(
      validSettingsSmoke,
    );
    for (const key of Object.keys(validSettingsSmoke)) {
      const missing: Record<string, unknown> = { ...validSettingsSmoke };
      delete missing[key];
      expect(() => assertDevShellSettingsSmokeResult(missing)).toThrow();
    }
  });

  it.each([
    { projectLayerSaved: false },
    { routeCount: 8 },
    { restartCount: 0 },
    { noReplay: false },
    { themeApplied: 'true' },
    { runtimeProfile: '/private/disposable-profile-path' },
    { projectSettingValue: 'disposable-fixture-value' },
    { pid: 123 },
  ])('rejects incomplete or content-bearing evidence', (override) => {
    expect(() =>
      assertDevShellSettingsSmokeResult({ ...validSettingsSmoke, ...override }),
    ).toThrow();
    expect(() =>
      assertDevShellSettingsSmokeResult({ ...validSettingsSmoke, ...override }),
    ).not.toThrow(/disposable-profile-path|disposable-fixture-value/u);
  });

  it('defaults to the synthetic fixture and accepts no profile override or arbitrary arguments', () => {
    expect(() => parseSettingsSmokeArgs([])).not.toThrow();
    for (const args of [
      ['--profile', 'imported-read-only'],
      ['--path', '/private/profile'],
      ['--target', 'other'],
    ]) {
      expect(() => parseSettingsSmokeArgs(args)).toThrow();
      expect(() => parseSettingsSmokeArgs(args)).not.toThrow(
        /\/private\/profile/u,
      );
    }
  });
});
