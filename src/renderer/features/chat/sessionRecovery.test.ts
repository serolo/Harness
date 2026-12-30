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
  it('preserves the exact Electron wrapper, whitespace and role ordering', () => {
    const turns = [
      turn([
        { kind: 'user_message', text: '  inspect "A"' },
        { kind: 'text', delta: 'partial' },
        { kind: 'tool_result', output: 'private' },
        { kind: 'text', delta: 'answer' },
      ]),
    ];
    expect(prepareSessionRecoveryPrompt('Continue', turns, null)).toStrictEqual(
      {
        recovered: true,
        prompt: [
          'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
          'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
          '',
          '<recovered_conversation_json>',
          '[{"role":"user","content":"  inspect \\"A\\""},{"role":"assistant","content":"partial\\nanswer"}]',
          '</recovered_conversation_json>',
          '',
          'Current user message:',
          'Continue',
        ].join('\n'),
      },
    );
  });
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

  it('retains the interrupted request and latest progress when assistant output exceeds the limit', () => {
    const request = 'Inspect the failing tests. Do not edit files or commit.';
    const progress = 'Last checked the database tests.';
    const result = prepareSessionRecoveryPrompt(
      'Continue the interrupted task',
      [
        {
          ...turn([
            { kind: 'user_message', text: request },
            { kind: 'text', delta: '"\\'.repeat(30_000) + progress },
          ]),
          status: 'interrupted',
        },
      ],
      null,
    );
    const transcript = result.prompt.match(
      /<recovered_conversation_json>\n([\s\S]*?)\n<\/recovered_conversation_json>/,
    )?.[1];
    expect(transcript).toBeDefined();
    expect(transcript!.length).toBeLessThanOrEqual(
      SESSION_RECOVERY_TRANSCRIPT_LIMIT,
    );
    const messages = JSON.parse(transcript!) as {
      role: string;
      content: string;
    }[];
    expect(messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(messages[0]?.content).toBe(request);
    expect(messages[1]?.content.endsWith(progress)).toBe(true);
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
