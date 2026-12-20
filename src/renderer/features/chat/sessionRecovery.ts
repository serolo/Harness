import type { RenderedTurn } from '@renderer/stores/chat';
import {
  prepareSessionRecoveryPrompt as prepare,
  type SessionRecoveryPrompt,
} from '@shared/sessionRecovery';

export {
  RESUME_PROMPT,
  SESSION_RECOVERY_TRANSCRIPT_LIMIT,
  type SessionRecoveryPrompt,
} from '@shared/sessionRecovery';

export function prepareSessionRecoveryPrompt(
  prompt: string,
  turns: readonly RenderedTurn[],
  sessionId?: string | null,
): SessionRecoveryPrompt {
  return prepare(prompt, turns, sessionId);
}
