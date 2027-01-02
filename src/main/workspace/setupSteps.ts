import { connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { AppError } from '@shared/errors';
import type { Workspace, WorkspaceSetupStep } from '@shared/models';
import type { WorkspaceStartupChunk } from '@shared/ipc';
import type { EffectiveSettings } from '@shared/settings';
import { withLoginPath } from '../process/withLoginPath';
import { buildEnv } from '../process/env';
import type { ProcessRunner } from '../process';

const MAX_STEPS = 12;
const EXIT_TIMEOUT_MS = 15 * 60_000;
const PORT_TIMEOUT_MS = 90_000;

interface ResolvedStep extends WorkspaceSetupStep {
  command: string;
  label?: string;
}

// A duplicate is ambiguous (null) even if one definition is blank.
// Missing and blank commands are both unavailable (undefined).
export function indexSetupScripts(
  scripts: EffectiveSettings['scripts']['run'],
) {
  const index = new Map<string, (typeof scripts)[number] | null | undefined>();
  for (const script of scripts) {
    index.set(
      script.name,
      index.has(script.name)
        ? null
        : script.command.trim()
          ? script
          : undefined,
    );
  }
  return index;
}

export function resolveSetupSteps(
  input: unknown,
  scripts: EffectiveSettings['scripts']['run'],
): ResolvedStep[] {
  if (!Array.isArray(input) || input.length > MAX_STEPS) {
    throw new AppError('invalid_input', 'Choose up to 12 setup scripts.');
  }
  const index = indexSetupScripts(scripts);
  const names = new Set<string>();
  const ports = new Set<number>();
  return input.map((value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new AppError('invalid_input', 'Invalid workspace setup step.');
    }
    const { scriptName, waitFor, port } = value as Record<string, unknown>;
    if (
      typeof scriptName !== 'string' ||
      scriptName.length === 0 ||
      scriptName.length > 128 ||
      names.has(scriptName) ||
      (waitFor !== 'exit' && waitFor !== 'port') ||
      (waitFor === 'exit' && port !== undefined) ||
      (waitFor === 'port' &&
        (typeof port !== 'number' ||
          !Number.isInteger(port) ||
          port < 1024 ||
          port > 65535 ||
          ports.has(port)))
    ) {
      throw new AppError(
        'invalid_input',
        'Invalid or duplicate workspace setup step.',
      );
    }
    const script = index.get(scriptName);
    if (script === null)
      throw new AppError('invalid_input', 'Ambiguous setup script.');
    if (!script) {
      throw new AppError(
        'not_found',
        `Setup script “${scriptName}” is no longer configured.`,
      );
    }
    names.add(scriptName);
    if (typeof port === 'number') ports.add(port);
    return {
      scriptName,
      waitFor,
      ...(typeof port === 'number' ? { port } : {}),
      command: script.command,
      ...(script.label ? { label: script.label } : {}),
    };
  });
}

function portOpen(port: number, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port, signal });
    const finish = (open: boolean): void => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(500);
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.once('connect', () => finish(true));
  });
}

export async function runSetupSteps(
  runner: Pick<ProcessRunner, 'start' | 'registry'>,
  workspace: Workspace,
  steps: readonly ResolvedStep[],
  configuredEnv: EffectiveSettings['env'],
  signal: AbortSignal,
  emit: (chunk: WorkspaceStartupChunk) => void,
): Promise<void> {
  const started: string[] = [];
  const servers: Array<{ scriptName: string; hasExited: () => boolean }> = [];
  const cwd = workspace.worktreePath;
  if (!cwd)
    throw new AppError('conflict', 'Workspace checkout is unavailable.');
  signal.throwIfAborted();
  const settingsEnv = steps.length
    ? await withLoginPath(configuredEnv)
    : configuredEnv;
  const env = buildEnv({
    worktreePath: cwd,
    name: workspace.name,
    settingsEnv,
  });

  try {
    for (const step of steps) {
      signal.throwIfAborted();
      const { scriptName, command, port } = step;
      emit({ kind: 'step', scriptName, title: step.label || scriptName });
      if (port !== undefined && (await portOpen(port, signal))) {
        throw new AppError(
          'conflict',
          `Port ${port} is already in use. Check the port for “${scriptName}”.`,
        );
      }
      signal.throwIfAborted();
      let exitCode: number | null | undefined;
      const runId = await runner.start(
        {
          workspaceId: workspace.id,
          name: scriptName,
          command,
          cwd,
          env,
          mode: 'concurrent',
          streamOnly: true,
        },
        {
          onLog: (chunk) =>
            emit({
              kind: 'log',
              scriptName,
              chunk: stripVTControlCharacters(chunk),
            }),
          onExit: (code) => {
            exitCode = code;
            emit({ kind: 'exit', scriptName, code });
          },
        },
      );
      started.push(runId);
      if (exitCode === undefined) emit({ kind: 'started', scriptName, runId });
      const deadline =
        Date.now() + (port === undefined ? EXIT_TIMEOUT_MS : PORT_TIMEOUT_MS);
      let ready = false;
      while (Date.now() < deadline) {
        signal.throwIfAborted();
        const stopped = servers.find((server) => server.hasExited());
        if (stopped)
          throw new AppError(
            'conflict',
            `“${stopped.scriptName}” stopped before workspace setup finished.`,
          );
        if (port === undefined && exitCode === 0) {
          ready = true;
          break;
        }
        if (exitCode !== undefined) {
          throw new AppError(
            'conflict',
            `“${scriptName}” stopped before it was ready (exit ${exitCode ?? 'signal'}).`,
          );
        }
        if (
          port !== undefined &&
          (await portOpen(port, signal)) &&
          exitCode === undefined
        ) {
          servers.push({ scriptName, hasExited: () => exitCode !== undefined });
          ready = true;
          break;
        }
        await delay(250, undefined, { signal });
      }
      if (!ready)
        throw new AppError(
          'conflict',
          `“${scriptName}” timed out during workspace setup.`,
        );
    }
    signal.throwIfAborted();
  } catch (error) {
    await Promise.allSettled(
      started.map((runId) => runner.registry.stop(runId)),
    );
    throw error;
  }
}
