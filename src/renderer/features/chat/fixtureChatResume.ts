import type { TurnStreamChunk } from '@shared/ipc';
import type { selectFixtureResume } from '@shared/sessionRecovery';
import type { RenderedTurn } from '@renderer/stores/chat';

export type FixtureResume = NonNullable<ReturnType<typeof selectFixtureResume>>;

/** Validate the selected session before adapting to the original stream reducer. */
export function fixtureResumeFrame(
  source: FixtureResume,
  chunk: TurnStreamChunk,
): TurnStreamChunk {
  if (chunk.kind !== 'started') return chunk;
  if (
    chunk.turnId === source.sourceTurnId ||
    chunk.sessionId !== (source.sessionId ?? '') ||
    chunk.mode !== source.mode
  )
    throw new Error('Unexpected offline session');
  return { ...chunk, sessionId: '', mode: 'default' };
}

export function matchesFixtureResume(
  source: FixtureResume,
  turn: RenderedTurn,
): boolean {
  return (
    turn.mode === source.mode &&
    (turn.sessionId ?? null) === source.sessionId &&
    (turn.harness ?? null) === source.harness &&
    (turn.model ?? null) === source.model
  );
}
