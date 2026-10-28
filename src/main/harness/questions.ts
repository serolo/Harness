import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { McpServerConfig } from '@shared/harness';

export const STRUCTURED_QUESTION_INSTRUCTION =
  'When missing user input would materially change the result, call the harness-questions request_user_input tool instead of writing a questionnaire in chat. For a choice, send one question whose options contain every mutually exclusive answer; never send each option as a separate question. Put the recommended option first and mark it “(Recommended)”. Omit options only for genuinely free-form input. Do not repeat the choices in prose, and end the turn after the tool call to wait for the user’s next message.';

/**
 * Harness-owned question bridge for Codex exec turns. The tool itself is synchronous:
 * its arguments are projected from Codex JSONL into the existing question_request
 * event, and the user's answer resumes the same provider session in the next turn.
 */
export function structuredQuestionMcp(): McpServerConfig {
  return {
    name: 'harness-questions',
    command: process.execPath,
    args: [join(dirname(fileURLToPath(import.meta.url)), 'question-mcp.js')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  };
}
