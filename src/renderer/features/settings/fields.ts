// Declarative field catalogue for the Settings panel (Phase 6, Track B/G).
//
// The panel renders sections → rows from these descriptors rather than hand-writing
// each control, so a new editable setting is one entry here. Each field names a dotted
// key path into the effective settings (the SAME path shape `settings:set` +
// provenance use), a control kind, and (for selects) the allowed values. Kept as pure
// data so it is trivially unit-testable and shared by the panel + its tests.

import {
  APPEARANCE_THEMES,
  CLAUDE_AUTO_COMPACT_WINDOWS,
  COMPLETION_SOUNDS,
} from '@shared/settings';
import type { HarnessId } from '@shared/harness';

/** The control a settings row renders. */
export type FieldKind = 'text' | 'number' | 'select' | 'boolean';

/** One editable setting: where it lives + how to edit it. */
export interface FieldDef {
  /** Dotted key path into the effective settings (e.g. `git.branchPrefix`). */
  keyPath: string;
  /** Human label for the row. */
  label: string;
  kind: FieldKind;
  /** Allowed values for a `select`. */
  options?: readonly string[];
  /** Optional user-facing labels keyed by stored select value. */
  optionLabels?: Readonly<Record<string, string>>;
  /** Optional one-line hint under the label. */
  hint?: string;
  min?: number;
  max?: number;
  /** Save a complete number after editing, so intermediate digits never reach IPC. */
  commitNumberOnBlur?: boolean;
  /** Show this setting only on the listed provider tabs. */
  harnesses?: readonly HarnessId[];
  /** Read this setting when the provider-specific key has not been set. */
  fallbackKeyPath?: string;
}

/** A titled group of fields. */
export interface SectionDef {
  title: string;
  fields: readonly FieldDef[];
}

/**
 * The editable settings surface. Scalars / enums / booleans only — array-valued
 * sections (`scripts.run`, `mcp`, `env`) get their own editors (Track B2) and are not
 * listed here. Notification toggles (Track G) are included.
 */
export const SETTINGS_SECTIONS: readonly SectionDef[] = [
  {
    title: 'Git',
    fields: [
      {
        keyPath: 'git.branchPrefix',
        label: 'Branch prefix',
        kind: 'text',
        hint: 'Prefix used for new agent-created branches.',
      },
      {
        keyPath: 'git.mergeStrategy',
        label: 'Merge strategy',
        kind: 'select',
        options: ['merge', 'squash', 'rebase'],
        hint: 'Default strategy used by the Merge button.',
      },
      {
        keyPath: 'git.deleteWorktreeOnArchive',
        label: 'Delete worktree on archive',
        kind: 'boolean',
        hint: 'Remove managed worktrees from disk when archiving a workspace.',
      },
    ],
  },
  {
    title: 'Agent',
    fields: [
      {
        keyPath: 'agent.defaultHarness',
        label: 'Default harness',
        kind: 'select',
        options: ['claude_code', 'codex', 'cursor'],
        hint: 'Harness used for new workspaces unless one is selected.',
      },
      {
        keyPath: 'agent.mode',
        label: 'Run mode',
        kind: 'select',
        options: ['plan', 'default', 'auto_accept'],
        hint: 'Default agent behavior for new turns.',
      },
      {
        keyPath: 'agent.harnessImpl',
        label: 'Harness implementation',
        kind: 'select',
        options: ['auto', 'mock'],
        hint: 'auto = real CLI · mock = scripted harness',
      },
      {
        keyPath: 'agent.claudeChromeEnabled',
        label: 'Disable built-in browser',
        kind: 'boolean',
        hint: 'Closes Browser in all workspaces. Manual Claude Code chats can use your signed-in Chrome session through the Claude in Chrome extension. Requires Claude Code sign-in. Codex loses browser access.',
      },
      {
        keyPath: 'agent.claudeAutoCompactWindow',
        label: 'Auto-compact window',
        kind: 'select',
        harnesses: ['claude_code'],
        options: CLAUDE_AUTO_COMPACT_WINDOWS,
        optionLabels: {
          inherit: 'Use Claude Code settings',
          '200k': '200K tokens',
          '400k': '400K tokens',
          '1m': '1M tokens',
        },
        hint: 'Applies to manual chats. On recent 1M models, Claude typically compacts near 367K with a 400K window. Model limits and environment overrides still apply.',
      },
      {
        keyPath: 'agent.idleWatchdogMinutes',
        label: 'Idle watchdog (minutes)',
        kind: 'number',
        min: 1,
        max: 1440,
        harnesses: ['cursor'],
        hint: 'Stop a Cursor turn when the agent produces no progress for this long.',
      },
      {
        keyPath: 'agent.claudeCodeIdleWatchdogMinutes',
        fallbackKeyPath: 'agent.idleWatchdogMinutes',
        label: 'Idle watchdog (minutes)',
        kind: 'number',
        min: 1,
        max: 1440,
        harnesses: ['claude_code'],
        hint: 'Stop a Claude Code turn when it produces no progress for this long.',
      },
      {
        keyPath: 'agent.codexIdleWatchdogMinutes',
        fallbackKeyPath: 'agent.idleWatchdogMinutes',
        label: 'Idle watchdog (minutes)',
        kind: 'number',
        min: 1,
        max: 1440,
        harnesses: ['codex'],
        hint: 'Stop a Codex turn when it produces no progress for this long.',
      },
      {
        keyPath: 'agent.planTurnWatchdogMinutes',
        label: 'Planning limit (minutes)',
        kind: 'number',
        min: 1,
        max: 1440,
        hint: 'Maximum total wall-clock time for a planning turn.',
      },
    ],
  },
  {
    title: 'Notifications',
    fields: [
      {
        keyPath: 'notifications.completionSound',
        label: 'Work finished sound',
        kind: 'select',
        options: COMPLETION_SOUNDS,
        optionLabels: {
          none: 'None',
          glass: 'Glass',
          hero: 'Hero',
          ping: 'Ping',
          pop: 'Pop',
          submarine: 'Submarine',
        },
        hint: 'Play this sound when work finishes in any chat. Changing it previews the tone.',
      },
      {
        keyPath: 'notifications.enabled',
        label: 'Desktop notifications',
        kind: 'boolean',
        hint: 'Get notified when AI finishes working in a chat.',
      },
      {
        keyPath: 'notifications.onTurnComplete',
        label: 'Completion notifications',
        kind: 'boolean',
        hint: 'Notify when a turn completes cleanly.',
      },
      {
        keyPath: 'notifications.onError',
        label: 'Error notifications',
        kind: 'boolean',
        hint: 'Notify when a turn ends with an error.',
      },
      {
        keyPath: 'notifications.onNeedsAttention',
        label: 'Needs attention',
        kind: 'boolean',
        hint: 'Notify when a turn needs attention.',
      },
    ],
  },
  {
    title: 'Appearance',
    fields: [
      {
        keyPath: 'appearance.theme',
        label: 'Theme',
        kind: 'select',
        options: APPEARANCE_THEMES,
        optionLabels: {
          dark: 'Dark',
          light: 'Light',
        },
        hint: 'Choose the app color theme.',
      },
    ],
  },
] as const;

/** Read the value at a dotted key path from an object, or `undefined` if absent. */
export function getAtPath(obj: unknown, keyPath: string): unknown {
  let cursor: unknown = obj;
  for (const segment of keyPath.split('.')) {
    if (cursor === null || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}
