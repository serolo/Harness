import type { RenderedTurn } from '@renderer/stores/chat';

const MAX_RECOVERED_TRANSCRIPT_CHARS = 24_000;
const TRUNCATION_MARKER = '…[older content truncated]…';

interface RecoveredMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface SessionRecoveryPrompt {
  prompt: string;
  recovered: boolean;
}

function transcriptMessages(
  turns: readonly RenderedTurn[],
): RecoveredMessage[] {
  const messages: RecoveredMessage[] = [];
  for (const turn of turns) {
    for (const event of turn.events) {
      const message =
        event.kind === 'user_message'
          ? { role: 'user' as const, content: event.text }
          : event.kind === 'text'
            ? { role: 'assistant' as const, content: event.delta }
            : undefined;
      if (message === undefined || message.content.trim() === '') continue;

      const previous = messages.at(-1);
      if (previous?.role === message.role) {
        previous.content += `\n${message.content}`;
      } else {
        messages.push(message);
      }
    }
  }
  return messages;
}

function fitNewestMessage(
  message: RecoveredMessage,
  maxChars: number,
): RecoveredMessage | undefined {
  let low = 0;
  let high = message.content.length;
  let best: RecoveredMessage | undefined;
  while (low <= high) {
    const length = Math.floor((low + high) / 2);
    const candidate: RecoveredMessage = {
      ...message,
      content: `${TRUNCATION_MARKER}${message.content.slice(-length)}`,
    };
    if (JSON.stringify([candidate]).length <= maxChars) {
      best = candidate;
      low = length + 1;
    } else {
      high = length - 1;
    }
  }
  return best;
}

function boundedTranscript(messages: readonly RecoveredMessage[]): string {
  const selected: RecoveredMessage[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    const candidate = [message, ...selected];
    if (JSON.stringify(candidate).length <= MAX_RECOVERED_TRANSCRIPT_CHARS) {
      selected.unshift(message);
      continue;
    }
    if (selected.length === 0) {
      const fitted = fitNewestMessage(message, MAX_RECOVERED_TRANSCRIPT_CHARS);
      if (fitted !== undefined) selected.push(fitted);
    }
    break;
  }
  return JSON.stringify(selected);
}

/**
 * Recover conversational continuity when an older turn has no resumable provider id.
 * The fallback is intentionally text-only and bounded: tool payloads, file contents, and
 * attachments remain outside the synthesized prompt.
 */
export function prepareSessionRecoveryPrompt(
  prompt: string,
  turns: readonly RenderedTurn[],
  sessionId?: string | null,
): SessionRecoveryPrompt {
  if (sessionId) return { prompt, recovered: false };

  const messages = transcriptMessages(turns);
  if (messages.length === 0) return { prompt, recovered: false };

  const transcript = boundedTranscript(messages);
  return {
    recovered: true,
    prompt: [
      'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
      'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
      '',
      '<recovered_conversation_json>',
      transcript,
      '</recovered_conversation_json>',
      '',
      'Current user message:',
      prompt,
    ].join('\n'),
  };
}

export const SESSION_RECOVERY_TRANSCRIPT_LIMIT = MAX_RECOVERED_TRANSCRIPT_CHARS;
