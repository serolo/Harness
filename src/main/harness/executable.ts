import { accessSync, constants } from 'node:fs';

import { claudeCliPath, codexCliPath } from '../paths';
import { childProcessEnv } from '../process/childEnv';
import { resolveExecutable } from '../process/executable';

export type ManagedHarnessCommand = 'claude' | 'codex';

/** Prefer a system provider CLI, then Harness's verified app-managed installation. */
export function resolveHarnessExecutable(
  command: ManagedHarnessCommand,
  env: Record<string, string> = childProcessEnv(),
): string {
  const system = resolveExecutable(command, { env });
  if (system !== command) return system;

  try {
    // Resolving the managed location ultimately consults Electron's app paths.
    // That API is unavailable in headless/ELECTRON_RUN_AS_NODE processes, so keep
    // the same command fallback used when the managed executable is simply absent.
    const managed = command === 'claude' ? claudeCliPath() : codexCliPath();
    accessSync(managed, constants.X_OK);
    return managed;
  } catch {
    return command;
  }
}

/** Match executable lookup to the PATH inherited by the CLI and its MCP children. */
export async function providerLaunch(
  command: ManagedHarnessCommand,
  loginPath?: Promise<Record<string, string>>,
) {
  const env = childProcessEnv(await loginPath);
  return { command: resolveHarnessExecutable(command, env), env };
}
