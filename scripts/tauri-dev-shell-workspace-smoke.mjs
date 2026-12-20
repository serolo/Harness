#!/usr/bin/env node

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { runDevShell } from './tauri-dev-shell.mjs';
import {
  assertDevShellSmokeResult,
  parseSmokeArgs,
} from './tauri-dev-shell-smoke.mjs';

export class DevShellWorkspaceSmokeError extends Error {
  constructor(stage, category, options) {
    super(`Tauri workspace smoke failed at ${stage} (${category})`, options);
    this.name = 'DevShellWorkspaceSmokeError';
    this.stage = stage;
    this.category = category;
  }
}

export function assertDevShellWorkspaceSmokeResult(value) {
  try {
    return assertDevShellSmokeResult(value);
  } catch {
    // Do not preserve the rejected value or upstream cause: smoke evidence must never echo
    // workspace DTOs, paths, Git output, event payloads, or terminal content.
    throw new DevShellWorkspaceSmokeError('result', 'incomplete-proof');
  }
}

export function parseWorkspaceSmokeArgs(argv) {
  try {
    return parseSmokeArgs(argv);
  } catch (cause) {
    throw new DevShellWorkspaceSmokeError('arguments', 'invalid', { cause });
  }
}

export async function runDevShellWorkspaceSmoke(
  options = parseWorkspaceSmokeArgs([]),
) {
  const evidence = await runDevShell({
    smoke: true,
    target: options.target,
  });
  if (evidence.sourceDigestUnchanged !== true) {
    throw new DevShellWorkspaceSmokeError('fixture', 'source-mutated');
  }
  return assertDevShellWorkspaceSmokeResult(evidence.result);
}

async function main() {
  const result = await runDevShellWorkspaceSmoke(
    parseWorkspaceSmokeArgs(process.argv.slice(2)),
  );
  process.stdout.write(
    `${JSON.stringify({
      eventCount: result.eventCount,
      rendererLifecycleObserved: result.rendererLifecycleObserved,
      restartCount: result.restartCount,
      routeCount: result.routeCount,
      status: result.status,
    })}\n`,
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main().catch((error) => {
    process.stderr.write(
      `${
        error instanceof DevShellWorkspaceSmokeError
          ? error.message
          : 'Tauri workspace smoke failed'
      }\n`,
    );
    process.exitCode = 1;
  });
}
