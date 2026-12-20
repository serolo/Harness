#!/usr/bin/env node

import { pathToFileURL } from 'node:url';

import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import { DevShellLaunchError, runDevShell } from './tauri-dev-shell.mjs';

const PROOFS = {
  retention: [
    'previewPlayedAndStopped',
    'archiveChoicesObserved',
    'archivedTerminalDenied',
    'restoredTerminalOpened',
  ],
  registration: [
    'rendererProjectRegistrationObserved',
    'scopesIsolatedAfterRestart',
    'freshRegistrationDefaults',
  ],
};

export function assertSettingsBehaviorResult(value, variant) {
  const proofs = Object.hasOwn(PROOFS, variant) ? PROOFS[variant] : [];
  if (
    proofs.length === 0 ||
    value === null ||
    typeof value !== 'object' ||
    Object.keys(value).length !== proofs.length + 5 ||
    value.schemaVersion !== 1 ||
    value.status !== 'passed' ||
    value.variant !== variant ||
    value.restartCount !== 1 ||
    ![...proofs, 'deterministicShutdown'].every(
      (key) => Object.hasOwn(value, key) && value[key] === true,
    )
  ) {
    throw new DevShellLaunchError('settings-behavior-smoke', 'invalid-result');
  }
  return value;
}

async function main() {
  if (process.argv.length !== 2) {
    throw new DevShellLaunchError('settings-behavior-smoke', 'invalid-options');
  }
  try {
    await buildDevShellSmokeBundle();
  } catch (error) {
    const category =
      error?.category === 'bundle-stage' ? 'bundle-stage' : 'bundle-build';
    throw new DevShellLaunchError('settings-behavior-smoke', category);
  }
  for (const variant of ['retention', 'registration']) {
    const projectRegistration = variant === 'registration';
    const run = await runDevShell(
      { smoke: true, projectRegistration },
      { settingsBehaviorSmoke: true },
    );
    console.log(
      JSON.stringify({
        ...assertSettingsBehaviorResult(run.result, variant),
        sourceProfileUnchanged: run.sourceDigestUnchanged,
        ...(projectRegistration
          ? { registrationRepositoryUnchanged: true }
          : { retainedCheckoutUnchanged: run.retainedCheckoutUnchanged }),
        fixtureRemoved: true,
      }),
    );
  }
  const interrupted = await runDevShell(
    { smoke: true },
    {
      settingsBehaviorSmoke: true,
      interruptAtRetention: true,
    },
  );
  if (
    interrupted.retentionInterrupted !== true ||
    interrupted.sourceDigestUnchanged !== true
  ) {
    throw new DevShellLaunchError(
      'settings-behavior-smoke',
      'interruption-not-observed',
    );
  }
  console.log(
    JSON.stringify({
      interruptedAfterRetainedArchive: true,
      sourceProfileUnchanged: true,
      ownedProcessesExited: true,
      fixtureRemoved: true,
    }),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(
      error instanceof DevShellLaunchError
        ? error.message
        : 'Tauri development Settings behavior smoke could not complete the native bundle proof.',
    );
    process.exitCode = 1;
  });
}
