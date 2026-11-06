import type { TerminalActionInfo } from '@shared/ipc';
import type { ScriptsSettings } from '@shared/settings';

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

  actions.push(
    ...scripts.run
      .filter((script) => script.name.trim() && script.command.trim())
      .map((script, index) => ({
        id: `custom:${index}:${script.name}`,
        title: script.label?.trim() || script.name,
        command: script.command,
        kind: 'custom' as const,
      })),
  );

  return actions;
}
