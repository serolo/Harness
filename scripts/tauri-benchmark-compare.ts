#!/usr/bin/env tsx

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertSafeBenchmarkComparison,
  createBenchmarkComparison,
  parseBenchmarkReport,
  type BenchmarkComparisonReport,
  type CompletedBenchmarkReport,
} from './benchmark-scenarios';

export interface BenchmarkComparisonCliOptions {
  electronPath: string;
  tauriPath: string;
  outputPath: string;
}

export function parseBenchmarkComparisonArgs(
  argv: readonly string[],
): BenchmarkComparisonCliOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (
      !argument?.startsWith('--') ||
      value === undefined ||
      value.startsWith('--')
    ) {
      throw new Error('comparison arguments must use named flag/value pairs');
    }
    if (!['--electron', '--tauri', '--output'].includes(argument)) {
      throw new Error('unknown comparison argument');
    }
    if (values.has(argument)) throw new Error('duplicate comparison argument');
    values.set(argument, value);
  }
  return {
    electronPath: requiredAbsolutePath(values.get('--electron'), '--electron'),
    tauriPath: requiredAbsolutePath(values.get('--tauri'), '--tauri'),
    outputPath: requiredAbsolutePath(values.get('--output'), '--output'),
  };
}

export async function compareBenchmarkReportFiles(
  options: BenchmarkComparisonCliOptions,
): Promise<BenchmarkComparisonReport> {
  const electron = await readCompletedReport(options.electronPath);
  const tauri = await readCompletedReport(options.tauriPath);
  const comparison = createBenchmarkComparison(electron, tauri);
  assertSafeBenchmarkComparison(comparison);
  return comparison;
}

export async function writeBenchmarkComparison(
  outputPath: string,
  comparison: BenchmarkComparisonReport,
): Promise<void> {
  assertSafeBenchmarkComparison(comparison);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(comparison, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

async function readCompletedReport(
  path: string,
): Promise<CompletedBenchmarkReport> {
  const report = parseBenchmarkReport(
    JSON.parse(await readFile(path, 'utf8')) as unknown,
  );
  if (report.status !== 'complete') {
    throw new Error('benchmark comparison requires completed reports');
  }
  return report;
}

function requiredAbsolutePath(value: string | undefined, flag: string): string {
  if (!value || !isAbsolute(value) || value.includes('\0')) {
    throw new Error(`${flag} must be an absolute path`);
  }
  return resolve(value);
}

async function main(): Promise<void> {
  const options = parseBenchmarkComparisonArgs(process.argv.slice(2));
  const comparison = await compareBenchmarkReportFiles(options);
  await writeBenchmarkComparison(options.outputPath, comparison);
  process.stdout.write(
    `${JSON.stringify({ status: comparison.status, architecture: comparison.architecture })}\n`,
  );
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedPath === fileURLToPath(import.meta.url)) {
  void main().catch(() => {
    process.stderr.write('benchmark comparison failed\n');
    process.exitCode = 1;
  });
}
