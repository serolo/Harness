import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { McpServerConfig } from '@shared/harness';

export const PROGRESS_CHECKLIST_INSTRUCTION =
  'Progress checklist: For work that requires two or more distinct actions, call the harness-progress update_tasks tool before starting. Keep the same task ids and call it again whenever an item moves from pending to in_progress to completed. Keep exactly one item in_progress while work is active. Skip the checklist for a simple one-step answer.';

/**
 * Harness-owned progress bridge. Tool arguments are projected from Claude's
 * stream into the existing provider-neutral todo_update event by parser.ts.
 */
export function progressChecklistMcp(): McpServerConfig {
  return {
    name: 'harness-progress',
    command: process.execPath,
    args: [join(dirname(fileURLToPath(import.meta.url)), 'progress-mcp.js')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  };
}
