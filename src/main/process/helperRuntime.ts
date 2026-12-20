import { isAbsolute } from 'node:path';

import { childProcessEnv } from './childEnv';

export type HelperRuntimeKind = 'electron-node' | 'node';

/**
 * Executable used for trusted internal JavaScript helpers. Electron remains the
 * production default while Tauri can inject its packaged, ordinary Node runtime.
 */
export interface HelperRuntime {
  executable: string;
  kind: HelperRuntimeKind;
}

/**
 * Resolve and validate the executable before it reaches a spawn/config boundary.
 * Existence is intentionally checked by the eventual launcher because packaged
 * resources may be staged after configuration is assembled.
 */
export function resolveHelperRuntime(
  runtime: HelperRuntime = {
    executable: process.execPath,
    kind: 'electron-node',
  },
): HelperRuntime {
  const hasTraversalSegment = runtime.executable
    .split(/[\\/]/)
    .some((segment) => segment === '.' || segment === '..');
  if (
    runtime.executable.length === 0 ||
    /[\0\r\n]/.test(runtime.executable) ||
    !isAbsolute(runtime.executable) ||
    hasTraversalSegment
  ) {
    throw new Error('Helper runtime executable must be an absolute path');
  }
  if (runtime.kind !== 'electron-node' && runtime.kind !== 'node') {
    throw new Error('Unsupported helper runtime kind');
  }
  return { executable: runtime.executable, kind: runtime.kind };
}

/** Build the sanitized environment for a directly spawned trusted helper. */
export function helperChildProcessEnv(
  runtimeInput?: HelperRuntime,
  extra: Record<string, string | undefined> = {},
): Record<string, string> {
  const runtime = resolveHelperRuntime(runtimeInput);
  if (runtime.kind === 'node') return childProcessEnv(extra);
  return childProcessEnv(
    { ...extra, ELECTRON_RUN_AS_NODE: '1' },
    { preserveElectronRunAsNode: true },
  );
}

/** Environment entries for launchers whose parent owns inheritance/sanitization. */
export function helperRuntimeEnvEntries(
  runtimeInput?: HelperRuntime,
): Record<string, string> {
  const runtime = resolveHelperRuntime(runtimeInput);
  return runtime.kind === 'electron-node' ? { ELECTRON_RUN_AS_NODE: '1' } : {};
}
