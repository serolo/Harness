#!/usr/bin/env node

import { pathToFileURL } from 'node:url';

import { DevShellLaunchError, runDevShell } from './tauri-dev-shell.mjs';

const BOOLEAN_PROOFS = [
  'themeApplied',
  'branchSuggestionApplied',
  'projectLayerSaved',
  'unavailableSectionReached',
  'reloadVerified',
  'restartVerified',
  'noReplay',
  'deterministicShutdown',
];

export function parseSettingsSmokeArgs(argv) {
  if (!Array.isArray(argv) || argv.length !== 0) {
    throw new DevShellLaunchError('settings-smoke', 'invalid-options');
  }
  return { smoke: true, profileMode: 'synthetic' };
}

export function assertDevShellSettingsSmokeResult(value) {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== BOOLEAN_PROOFS.length + 4 ||
    value.schemaVersion !== 1 ||
    value.status !== 'passed' ||
    value.routeCount !== 7 ||
    value.restartCount !== 1 ||
    !BOOLEAN_PROOFS.every(
      (key) => Object.hasOwn(value, key) && value[key] === true,
    )
  ) {
    throw new DevShellLaunchError('settings-smoke', 'invalid-result');
  }
  return value;
}

async function main() {
  const options = parseSettingsSmokeArgs(process.argv.slice(2));
  const { result, sourceDigestUnchanged } = await runDevShell(options, {
    settingsSmoke: true,
  });
  const verified = assertDevShellSettingsSmokeResult(result);
  console.log(
    JSON.stringify({
      ...verified,
      sourceProfileUnchanged: sourceDigestUnchanged,
      checkoutUnchanged: true,
      fixtureRemoved: true,
    }),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(
      error instanceof DevShellLaunchError
        ? error.message
        : 'Tauri development Settings smoke failed.',
    );
    process.exitCode = 1;
  });
}
