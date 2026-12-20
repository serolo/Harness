#!/usr/bin/env node

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  parseDevShellArgs,
  prepareGithubFixture,
  runDevShell,
} from './tauri-dev-shell.mjs';
import {
  assertDevShellSmokeResult,
  DEV_SHELL_SMOKE_RESULT_FIELDS,
} from './tauri-dev-shell-smoke.mjs';

const BASE_RESULT_FIELDS = DEV_SHELL_SMOKE_RESULT_FIELDS;
const GITHUB_RESULT_FIELDS = Object.freeze([
  'githubFixtureEnabled',
  'githubWorkspacePrRead',
  'githubWorkspaceRead',
  'githubPrListRead',
  'githubIssueListRead',
  'githubActivityPageRead',
  'githubActivityPageStatus',
  'credentialReacquiredAfterRestart',
]);
const ALL_RESULT_FIELDS = new Set([
  ...BASE_RESULT_FIELDS,
  ...GITHUB_RESULT_FIELDS,
]);

export class DevShellGithubSmokeError extends Error {
  constructor(stage, category, options) {
    super(`Tauri GitHub smoke failed at ${stage} (${category})`, options);
    this.name = 'DevShellGithubSmokeError';
    this.stage = stage;
    this.category = category;
  }
}

export function assertDevShellGithubSmokeResult(value) {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== ALL_RESULT_FIELDS.size ||
    Object.keys(value).some((field) => !ALL_RESULT_FIELDS.has(field))
  ) {
    throw new DevShellGithubSmokeError('result', 'incomplete-proof');
  }
  const base = Object.fromEntries(
    BASE_RESULT_FIELDS.map((field) => [field, value[field]]),
  );
  try {
    assertDevShellSmokeResult(base);
  } catch {
    throw new DevShellGithubSmokeError('result', 'incomplete-proof');
  }
  const activityStatus = value.githubActivityPageStatus;
  const activityValid =
    (activityStatus === 'passed' && value.githubActivityPageRead === true) ||
    (activityStatus === 'fixture-insufficient' &&
      value.githubActivityPageRead === false);
  if (
    value.githubFixtureEnabled !== true ||
    value.githubWorkspacePrRead !== true ||
    value.githubWorkspaceRead !== true ||
    value.githubPrListRead !== true ||
    value.githubIssueListRead !== true ||
    value.credentialReacquiredAfterRestart !== true ||
    !activityValid
  ) {
    throw new DevShellGithubSmokeError('result', 'incomplete-proof');
  }
  return value;
}

export function parseGithubSmokeArgs(argv) {
  const translated = ['--smoke'];
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const mapped =
      flag === '--repo'
        ? '--github-repo'
        : flag === '--pr'
          ? '--github-pr'
          : flag === '--branch'
            ? '--github-branch'
            : flag === '--resolution'
              ? '--github-resolution'
              : flag;
    translated.push(mapped);
    if (
      ['--repo', '--pr', '--branch', '--resolution', '--target'].includes(flag)
    ) {
      translated.push(argv[index + 1]);
      index += 1;
    }
  }
  const parsed = parseDevShellArgs(translated);
  if (parsed.github === undefined) {
    throw new DevShellGithubSmokeError('arguments', 'fixture-required');
  }
  return { target: parsed.target, github: parsed.github };
}

export async function runDevShellGithubSmoke(
  options,
  environment = process.env,
) {
  const githubFixture = await prepareGithubFixture(options.github, environment);
  const evidence = await runDevShell({
    smoke: true,
    target: options.target,
    githubFixture,
  });
  if (evidence.sourceDigestUnchanged !== true) {
    throw new DevShellGithubSmokeError('fixture', 'source-mutated');
  }
  return assertDevShellGithubSmokeResult(evidence.result);
}

async function main() {
  const result = await runDevShellGithubSmoke(
    parseGithubSmokeArgs(process.argv.slice(2)),
  );
  process.stdout.write(
    `${JSON.stringify({
      status: result.status,
      routeCount: result.routeCount,
      restartCount: result.restartCount,
      activityPageStatus: result.githubActivityPageStatus,
    })}\n`,
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main().catch((error) => {
    process.stderr.write(
      `${
        error instanceof DevShellGithubSmokeError
          ? error.message
          : 'Tauri GitHub smoke failed'
      }\n`,
    );
    process.exitCode = 1;
  });
}
