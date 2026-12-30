import { visibleModelText, visibleUserText } from '@shared/visibleChatText';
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
      if (message === undefined) continue;

      const previous = messages.at(-1);
      if (previous?.role === message.role) {
        previous.content +=
          message.role === 'assistant'
            ? message.content
            : `\n${message.content}`;
      } else {
        messages.push(message);
      }
    }
  }
  // A provider switch may send recovery text to a different service. Filter
  // after combining deltas so a split proposal tag cannot expose hidden text.
  return messages
    .map(({ role, content }) => ({
      role,
      content:
        role === 'user' ? visibleUserText(content) : visibleModelText(content),
    }))
    .filter((message) => message.content.trim() !== '');
}

function fitMessageTail(
  message: RecoveredMessage,
  prefix: readonly RecoveredMessage[],
): RecoveredMessage | undefined {
  let low = 1;
  let high = Math.min(message.content.length, MAX_RECOVERED_TRANSCRIPT_CHARS);
  let best: RecoveredMessage | undefined;
  while (low <= high) {
    const length = Math.floor((low + high) / 2);
    const candidate: RecoveredMessage = {
      ...message,
      content: `${TRUNCATION_MARKER}${message.content.slice(-length)}`,
    };
    if (
      JSON.stringify([...prefix, candidate]).length <=
      MAX_RECOVERED_TRANSCRIPT_CHARS
    ) {
      best = candidate;
      low = length + 1;
    } else {
      high = length - 1;
    }
  }
  return best;
}

function boundedTranscript(messages: readonly RecoveredMessage[]): string {
  // Adjacent messages of the same role are coalesced. Budget the latest request
  // before its reply so a long partial answer cannot displace the instructions.
  const newestStart =
    messages.at(-1)?.role === 'assistant' && messages.at(-2)?.role === 'user'
      ? messages.length - 2
      : messages.length - 1;
  const selected: RecoveredMessage[] = [];
  for (const message of messages.slice(newestStart)) {
    if (
      JSON.stringify([...selected, message]).length >
      MAX_RECOVERED_TRANSCRIPT_CHARS
    ) {
      const tail = fitMessageTail(message, selected);
      if (tail) selected.push(tail);
      return JSON.stringify(selected);
    }
    selected.push(message);
  }
  for (let index = newestStart - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (
      JSON.stringify([message, ...selected]).length >
      MAX_RECOVERED_TRANSCRIPT_CHARS
    )
      break;
    selected.unshift(message);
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
