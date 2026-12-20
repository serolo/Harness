#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INTERNAL_FLAG = '--internal-electron';

export class TauriProfileMigrationCliError extends Error {
  constructor(category, options) {
    super(`Tauri profile migration failed (${category})`, options);
    this.name = 'TauriProfileMigrationCliError';
    this.category = category;
  }
}

export function parseProfileMigrationArgs(argv) {
  if (argv.length === 0) return { mode: 'dry-run' };
  if (argv.length === 1 && argv[0] === '--dry-run') return { mode: 'dry-run' };
  if (argv.length === 1 && argv[0] === '--apply') return { mode: 'apply' };
  if (argv.length === 1 && argv[0] === '--rollback')
    return { mode: 'rollback' };
  if (argv.length === 1 && argv[0] === '--recover') return { mode: 'recover' };
  throw new TauriProfileMigrationCliError('invalid-arguments');
}

export function assertProfileMigrationResult(value) {
  const keys = [
    'status',
    'schemaVersion',
    'sourceSchemaVersion',
    'projectCount',
    'workspaceCount',
    'integrationCount',
    'preservedSettings',
    'preservedRootPreference',
    'credentials',
  ];
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key)) ||
    !['ready', 'applied', 'unchanged', 'rolled-back', 'recovered'].includes(
      value.status,
    ) ||
    ![
      value.schemaVersion,
      value.sourceSchemaVersion,
      value.projectCount,
      value.workspaceCount,
      value.integrationCount,
    ].every((entry) => Number.isSafeInteger(entry) && entry >= 0) ||
    typeof value.preservedSettings !== 'boolean' ||
    typeof value.preservedRootPreference !== 'boolean' ||
    !['reauthentication_required', 'none'].includes(value.credentials)
  ) {
    throw new TauriProfileMigrationCliError('invalid-result');
  }
  return Object.freeze({ ...value });
}

async function runInternal(argv) {
  const [{ resolveMacProfileMigrationLocations, runProfileMigration }] =
    await Promise.all([import('../src/main/tauri/profileMigration.ts')]);
  const options = parseProfileMigrationArgs(argv);
  const locations = resolveMacProfileMigrationLocations();
  const result = assertProfileMigrationResult(
    await runProfileMigration({ ...locations, ...options }),
  );
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

async function runElectron(argv) {
  const require = createRequire(import.meta.url);
  const electron = require('electron');
  if (typeof electron !== 'string') {
    throw new TauriProfileMigrationCliError('electron-runtime');
  }
  const tsx = resolve(
    REPOSITORY_ROOT,
    'node_modules',
    'tsx',
    'dist',
    'cli.mjs',
  );
  const script = fileURLToPath(import.meta.url);
  const child = spawn(
    electron,
    [
      tsx,
      '--tsconfig',
      resolve(REPOSITORY_ROOT, 'tsconfig.main.json'),
      script,
      INTERNAL_FLAG,
      ...argv,
    ],
    {
      cwd: REPOSITORY_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
      },
    },
  );
  await new Promise((resolveChild, rejectChild) => {
    child.once('error', rejectChild);
    child.once('exit', (code, signal) => {
      if (code === 0 && signal === null) resolveChild();
      else rejectChild(new TauriProfileMigrationCliError('runtime-exit'));
    });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === INTERNAL_FLAG) {
    await runInternal(argv.slice(1));
  } else {
    parseProfileMigrationArgs(argv);
    await runElectron(argv);
  }
}

const invoked = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : undefined;
if (invoked === import.meta.url) {
  main().catch((error) => {
    const category = error?.details?.category;
    process.stderr.write(
      `${error instanceof TauriProfileMigrationCliError ? error.message : typeof category === 'string' && /^[a-z-]{1,64}$/u.test(category) ? `Tauri profile migration failed (${category})` : 'Tauri profile migration failed'}\n`,
    );
    process.exitCode = 1;
  });
}
