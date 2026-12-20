#!/usr/bin/env node

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { runDevShell } from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

export const DEV_SHELL_SMOKE_RESULT_FIELDS = Object.freeze([
  'schemaVersion',
  'status',
  'routeCount',
  'eventCount',
  'rendererBooted',
  'rendererTerminalOpened',
  'rendererEventFeedRegistered',
  'rendererLifecycleObserved',
  'terminalStartedFirst',
  'explicitPtyClosed',
  'unicode',
  'resize',
  'backpressure',
  'abortClosed',
  'crashFailedOnce',
  'postRestartTerminalOpened',
  'secondCrashFailedOnce',
  'circuitOpenRejected',
  'restartCount',
  'lifecycleReads',
  'createProgressOrdered',
  'createdEventBeforeChunk',
  'updateEventsOrdered',
  'archivePreviewProtected',
  'archiveProgressOrdered',
  'archivedEventBeforeComplete',
  'restoreObserved',
  'eventFeedSurvivedRestart',
  'runtimeProfileReused',
  'mutationNotReplayed',
  'cancellationCompensated',
  'deterministicShutdown',
]);

export class DevShellSmokeError extends Error {
  constructor(stage, category, options) {
    super(`Tauri dev-shell smoke failed at ${stage} (${category})`, options);
    this.name = 'DevShellSmokeError';
    this.stage = stage;
    this.category = category;
  }
}

export function assertDevShellSmokeResult(value) {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== DEV_SHELL_SMOKE_RESULT_FIELDS.length ||
    DEV_SHELL_SMOKE_RESULT_FIELDS.some(
      (field) => !Object.hasOwn(value, field),
    ) ||
    value.schemaVersion !== 2 ||
    value.status !== 'passed' ||
    value.routeCount !== 25 ||
    value.eventCount !== 4 ||
    value.restartCount !== 1 ||
    [
      'rendererBooted',
      'rendererTerminalOpened',
      'rendererEventFeedRegistered',
      'rendererLifecycleObserved',
      'terminalStartedFirst',
      'explicitPtyClosed',
      'unicode',
      'resize',
      'backpressure',
      'abortClosed',
      'crashFailedOnce',
      'postRestartTerminalOpened',
      'secondCrashFailedOnce',
      'circuitOpenRejected',
      'lifecycleReads',
      'createProgressOrdered',
      'createdEventBeforeChunk',
      'updateEventsOrdered',
      'archivePreviewProtected',
      'archiveProgressOrdered',
      'archivedEventBeforeComplete',
      'restoreObserved',
      'eventFeedSurvivedRestart',
      'runtimeProfileReused',
      'mutationNotReplayed',
      'cancellationCompensated',
      'deterministicShutdown',
    ].some((field) => value[field] !== true)
  ) {
    throw new DevShellSmokeError('result', 'incomplete-proof');
  }
  return value;
}

export function parseSmokeArgs(argv) {
  if (argv.length === 0) return { target: nativeHostTarget() };
  if (argv.length !== 2 || argv[0] !== '--target') {
    throw new DevShellSmokeError('arguments', 'invalid');
  }
  if (argv[1] !== nativeHostTarget()) {
    throw new DevShellSmokeError('arguments', 'non-native-target');
  }
  return { target: argv[1] };
}

export async function runDevShellSmoke(options = parseSmokeArgs([])) {
  const evidence = await runDevShell({ smoke: true, target: options.target });
  if (evidence.sourceDigestUnchanged !== true) {
    throw new DevShellSmokeError('fixture', 'source-mutated');
  }
  return assertDevShellSmokeResult(evidence.result);
}

async function main() {
  const result = await runDevShellSmoke(parseSmokeArgs(process.argv.slice(2)));
  process.stdout.write(
    `${JSON.stringify({
      routeCount: result.routeCount,
      restartCount: result.restartCount,
      status: result.status,
    })}\n`,
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Tauri dev-shell smoke failed'}\n`,
    );
    process.exitCode = 1;
  });
}
