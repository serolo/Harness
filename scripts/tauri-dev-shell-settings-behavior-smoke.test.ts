import { describe, expect, it } from 'vitest';

import { assertSettingsBehaviorResult } from './tauri-dev-shell-settings-behavior-smoke.mjs';
import { createDevShellEnvironment, runDevShell } from './tauri-dev-shell.mjs';

describe('disposable Settings behavior smoke', () => {
  const marker = {
    schemaVersion: 1,
    status: 'passed',
    variant: 'retention',
    restartCount: 1,
    deterministicShutdown: true,
    previewPlayedAndStopped: true,
    archiveChoicesObserved: true,
    archivedTerminalDenied: true,
    restoredTerminalOpened: true,
  };

  it('requires the exact allowlisted result shape', () => {
    expect(assertSettingsBehaviorResult(marker, 'retention')).toEqual(marker);
    expect(() => assertSettingsBehaviorResult(marker, 'registration')).toThrow(
      'invalid-result',
    );
    expect(() =>
      assertSettingsBehaviorResult(
        { ...marker, path: '/unexpected' },
        'retention',
      ),
    ).toThrow('invalid-result');
    expect(() =>
      assertSettingsBehaviorResult(
        { ...marker, previewPlayedAndStopped: false },
        'retention',
      ),
    ).toThrow('invalid-result');
  });

  it('strips ambient activation and rejects imported fixtures before any staging', async () => {
    const key = 'HARNESS_TAURI_DEV_SHELL_SETTINGS_BEHAVIOR_SMOKE';
    const env = createDevShellEnvironment({
      environment: { [key]: '1' },
      sessionRoot: '/synthetic',
      smoke: false,
    });
    expect(env).not.toHaveProperty(key);
    await expect(
      runDevShell(
        { smoke: true, profileMode: 'imported-read-only' },
        { settingsBehaviorSmoke: true },
      ),
    ).rejects.toThrow('invalid-options');
  });
});
