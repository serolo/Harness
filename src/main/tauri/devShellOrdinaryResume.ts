import type { TurnRecord } from '@shared/models';
import { prepareFixtureResume } from './devShellChatResume';

const SOURCE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Ordinary history is one unseeded conversation. Reject foreign rows
 * before the fixture helper can filter them out or select a saved session. */
export function prepareOrdinaryResume(
  turns: readonly TurnRecord[],
  contextId: string,
  sourceTurnId: string,
  sessionId: string | null | undefined,
) {
  if (
    sessionId !== null ||
    !SOURCE_ID.test(sourceTurnId) ||
    turns.at(-1)?.id !== sourceTurnId ||
    turns.some(
      (turn) =>
        turn.workspaceId !== 'dev-workspace' ||
        turn.contextId !== contextId ||
        turn.mode !== 'default' ||
        turn.sessionId !== null ||
        turn.harness != null ||
        turn.model != null,
    )
  )
    return null;

  const resume = prepareFixtureResume(
    turns,
    contextId,
    sourceTurnId,
    sessionId,
  );
  return resume?.sessionId === null && resume.recovered ? resume : null;
}
