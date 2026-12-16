import { createHash } from 'node:crypto';
import type { TerminalActionInfo } from '@shared/ipc';
import type { ScriptsSettings } from '@shared/settings';
import { AppError } from '@shared/errors';

/** Convert persisted project scripts into commands the interactive terminal can run. */
export function terminalActionsForScripts(
  scripts: ScriptsSettings,
): TerminalActionInfo[] {
  const actions: TerminalActionInfo[] = [];

  const setupCommand = scripts.setup;
  if (setupCommand?.trim()) {
    actions.push({
      id: 'lifecycle:setup',
      title: 'Setup script',
      command: setupCommand,
      kind: 'setup',
    });
  }

  const archiveCommand = scripts.archive;
  if (archiveCommand?.trim()) {
    actions.push({
      id: 'lifecycle:archive',
      title: 'Archive script',
      command: archiveCommand,
      kind: 'archive',
    });
  }

  // Tab IDs must still resolve on Rerun after a reorder. Legacy settings can
  // contain duplicate names. Disambiguate those commands without exposing them
  // in IDs, and keep ambiguous names out of groups just like the editor does.
  const counts = new Map<string, number>();
  for (const { name } of scripts.run)
    counts.set(name, (counts.get(name) ?? 0) + 1);
  const seen = new Set<string>();
  for (const script of scripts.run) {
    if (!script.name.trim() || !script.command.trim()) continue;
    const unique = counts.get(script.name) === 1;
    const key = unique
      ? '0'
      : createHash('sha256').update(script.command).digest('hex');
    const id = `custom:${key}:${script.name}`;
    if (seen.has(id)) continue;
    seen.add(id);
    actions.push({
      id,
      scriptName: script.name,
      ...(unique && script.groups?.length
        ? { groups: [...new Set(script.groups)] }
        : {}),
      title: script.label?.trim() || script.name,
      command: script.command,
      kind: 'custom',
    });
  }

  return actions;
}

/** Only settings can supply the program. Never execute an IPC value as a command. */
export function resolveTerminalAction(
  scripts: ScriptsSettings,
  actionId: unknown,
): TerminalActionInfo {
  if (typeof actionId !== 'string' || !actionId) {
    throw new AppError('invalid_input', 'Invalid project action ID.');
  }
  const action = terminalActionsForScripts(scripts).find(
    ({ id }) => id === actionId,
  );
  if (!action) {
    throw new AppError(
      'not_found',
      'This project action is no longer configured.',
    );
  }
  return action;
}
