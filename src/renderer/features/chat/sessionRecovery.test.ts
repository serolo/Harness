import { describe, expect, it } from 'vitest';

import type { RenderedTurn } from '@renderer/stores/chat';
import {
  prepareSessionRecoveryPrompt,
  SESSION_RECOVERY_TRANSCRIPT_LIMIT,
} from './sessionRecovery';

function turn(
  events: RenderedTurn['events'],
  sessionId?: string,
): RenderedTurn {
  return {
    turnId: 'turn-1',
    status: 'completed',
    sessionId,
    events,
  };
}

describe('missing-session recovery', () => {
  it('replays only conversational text when prior turns have no session id', () => {
    const result = prepareSessionRecoveryPrompt(
      'Continue the implementation',
      [
        turn([
          { kind: 'user_message', text: 'Implement session continuity' },
          { kind: 'tool_result', output: 'secret tool output' },
          { kind: 'text', delta: 'I found the startup timeout.' },
          {
            kind: 'user_attachments',
            attachments: [{ type: 'image', path: '/private/screenshot.png' }],
          },
        ]),
      ],
      null,
    );

    expect(result.recovered).toBe(true);
    expect(result.prompt).toContain('Implement session continuity');
    expect(result.prompt).toContain('I found the startup timeout.');
    expect(result.prompt).toContain(
      'Current user message:\nContinue the implementation',
    );
    expect(result.prompt).not.toContain('secret tool output');
    expect(result.prompt).not.toContain('/private/screenshot.png');
  });

  it('does not synthesize context when a resumable session id exists', () => {
    const result = prepareSessionRecoveryPrompt(
      'Continue',
      [turn([{ kind: 'text', delta: 'Prior answer' }], 'session-1')],
      'session-1',
    );

    expect(result).toEqual({ prompt: 'Continue', recovered: false });
  });

  it('keeps the serialized recovery transcript within its hard limit', () => {
    const result = prepareSessionRecoveryPrompt(
      'Continue',
      [turn([{ kind: 'text', delta: '"\\'.repeat(30_000) }])],
      null,
    );
    const transcript = result.prompt.match(
      /<recovered_conversation_json>\n([\s\S]*?)\n<\/recovered_conversation_json>/,
    )?.[1];

    expect(transcript).toBeDefined();
    expect(transcript!.length).toBeLessThanOrEqual(
      SESSION_RECOVERY_TRANSCRIPT_LIMIT,
    );
    expect(transcript).toContain('older content truncated');
  });
});
