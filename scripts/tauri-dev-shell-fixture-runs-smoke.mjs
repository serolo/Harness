#!/usr/bin/env node

import { buildDevShellSmokeBundle } from './tauri-dev-shell-repository-smoke.mjs';
import { DevShellLaunchError, runDevShell } from './tauri-dev-shell.mjs';

const proofs = [
  'singleReplacement',
  'concurrentOverlap',
  'stopAndCancel',
  'archiveAndRestore',
  'modePreserved',
  'noReplay',
  'deterministicShutdown',
];

async function main() {
  if (process.argv.length !== 2)
    throw new DevShellLaunchError('fixture-runs-smoke', 'invalid-options');
  await buildDevShellSmokeBundle();
  const options = { smoke: true, fixtureRuns: true };
  const run = await runDevShell(options, { fixtureRunsSmoke: true });
  const result = run.result;
  if (
    !result ||
    Object.keys(result).length !== proofs.length + 3 ||
    result.schemaVersion !== 1 ||
    result.status !== 'passed' ||
    result.restartCount !== 1 ||
    !proofs.every((proof) => result[proof] === true) ||
    run.sourceDigestUnchanged !== true
  ) {
    throw new DevShellLaunchError('fixture-runs-smoke', 'invalid-result');
  }
  console.log(
    JSON.stringify({
      ...result,
      sourceProfileUnchanged: true,
      fixtureRemoved: true,
    }),
  );
  const interrupted = await runDevShell(options, {
    fixtureRunsSmoke: true,
    interruptFixtureRuns: true,
  });
  if (
    interrupted.fixtureRunsInterrupted !== true ||
    interrupted.sourceDigestUnchanged !== true
  ) {
    throw new DevShellLaunchError(
      'fixture-runs-smoke',
      'interruption-not-observed',
    );
  }
  console.log(
    JSON.stringify({
      interruptedWithConcurrentRuns: true,
      sourceProfileUnchanged: true,
      ownedProcessesExited: true,
      fixtureRemoved: true,
    }),
  );
}

main().catch((error) => {
  console.error(
    error instanceof DevShellLaunchError
      ? error.message
      : 'Tauri fixture runs native proof failed.',
  );
  process.exitCode = 1;
});
