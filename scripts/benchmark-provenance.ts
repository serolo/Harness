#!/usr/bin/env tsx

import { execFile as execFileCallback } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { link, mkdir, open, realpath, stat, unlink } from 'node:fs/promises';
import { arch } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  APPROVED_WORKLOAD_MANIFEST,
  parseArtifactManifest,
  type BenchmarkArtifactManifest,
} from './benchmark-desktop';
import type { BenchmarkRuntime } from './benchmark-scenarios';

const execFile = promisify(execFileCallback);

interface ProvenanceCliOptions {
  appPath: string;
  runtime: BenchmarkRuntime;
  sourceCommit: string;
  target: 'darwin-arm64' | 'darwin-x64';
}

export function parseProvenanceArgs(
  argv: readonly string[],
): ProvenanceCliOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (
      !flag?.startsWith('--') ||
      value === undefined ||
      value.startsWith('--')
    ) {
      throw new Error('provenance arguments must use named flag/value pairs');
    }
    if (!['--app', '--runtime', '--commit', '--target'].includes(flag)) {
      throw new Error('unknown provenance argument');
    }
    if (values.has(flag)) throw new Error('duplicate provenance argument');
    values.set(flag, value);
  }
  const runtime = values.get('--runtime');
  const sourceCommit = values.get('--commit');
  const target = values.get('--target');
  if (runtime !== 'electron' && runtime !== 'tauri') {
    throw new Error('--runtime must be electron or tauri');
  }
  if (!sourceCommit || !/^[a-f0-9]{7,64}$/.test(sourceCommit)) {
    throw new Error('--commit must be a lowercase source commit');
  }
  if (target !== 'darwin-arm64' && target !== 'darwin-x64') {
    throw new Error('--target must be darwin-arm64 or darwin-x64');
  }
  const hostArchitecture = normalizedArchitecture();
  if (target !== `darwin-${hostArchitecture}`) {
    throw new Error(
      'provenance target must match the native host architecture',
    );
  }
  return {
    appPath: requiredAbsoluteAppPath(values.get('--app')),
    runtime,
    sourceCommit,
    target,
  };
}

export function createBenchmarkProvenanceManifest(
  runtime: BenchmarkRuntime,
  sourceCommit: string,
  target: 'darwin-arm64' | 'darwin-x64',
): BenchmarkArtifactManifest {
  return parseArtifactManifest(
    {
      schemaVersion: 1,
      runtime,
      sourceCommit,
      target,
      buildClass: 'release-equivalent',
      workload: APPROVED_WORKLOAD_MANIFEST,
    },
    runtime,
    normalizedArchitecture(),
  );
}

export function assertReleaseEquivalentSource(
  expectedCommit: string,
  headCommit: string,
  porcelainStatus: string,
): void {
  if (expectedCommit !== headCommit || porcelainStatus.trim() !== '') {
    throw new Error(
      'release-equivalent provenance requires the exact clean source commit',
    );
  }
}

export async function writeBenchmarkProvenance(
  options: ProvenanceCliOptions,
): Promise<string> {
  const appStats = await stat(options.appPath);
  if (!appStats.isDirectory()) throw new Error('--app must be a directory');
  const canonicalApp = await realpath(options.appPath);
  const resourcesPath = join(canonicalApp, 'Contents', 'Resources');
  await mkdir(resourcesPath, { recursive: true, mode: 0o755 });
  const canonicalResources = await realpath(resourcesPath);
  if (!canonicalResources.startsWith(`${canonicalApp}${sep}`)) {
    throw new Error('benchmark provenance destination escaped the app bundle');
  }
  const manifest = createBenchmarkProvenanceManifest(
    options.runtime,
    options.sourceCommit,
    options.target,
  );
  const destination = join(canonicalResources, 'benchmark-provenance.json');
  const temporary = join(
    canonicalResources,
    `.benchmark-provenance-${randomBytes(8).toString('hex')}.tmp`,
  );
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    // A hard link publishes the fully synced inode atomically and refuses an existing destination.
    await link(temporary, destination);
    await unlink(temporary);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  return destination;
}

function requiredAbsoluteAppPath(value: string | undefined): string {
  if (!value || !isAbsolute(value) || value.includes('\0')) {
    throw new Error('--app must be an absolute path');
  }
  const resolved = resolve(value);
  if (!resolved.endsWith('.app')) {
    throw new Error('--app must point to a staged .app bundle');
  }
  return resolved;
}

function normalizedArchitecture(): 'arm64' | 'x64' {
  const value = arch();
  if (value === 'arm64' || value === 'x64') return value;
  throw new Error('unsupported macOS architecture');
}

async function main(): Promise<void> {
  const options = parseProvenanceArgs(process.argv.slice(2));
  const [{ stdout: headCommit }, { stdout: porcelainStatus }] =
    await Promise.all([
      execFile('/usr/bin/git', ['rev-parse', 'HEAD']),
      execFile('/usr/bin/git', [
        'status',
        '--porcelain=v1',
        '--untracked-files=all',
      ]),
    ]);
  assertReleaseEquivalentSource(
    options.sourceCommit,
    headCommit.trim(),
    porcelainStatus,
  );
  const destination = await writeBenchmarkProvenance(options);
  process.stdout.write(
    `${JSON.stringify({ status: 'written', file: destination.split(sep).at(-1) })}\n`,
  );
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedPath === fileURLToPath(import.meta.url)) {
  void main().catch(() => {
    process.stderr.write('benchmark provenance write failed\n');
    process.exitCode = 1;
  });
}
