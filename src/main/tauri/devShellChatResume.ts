import type { AgentEvent } from '@shared/harness';
import type { TurnRecord } from '@shared/models';
import {
  RESUME_PROMPT,
  prepareSessionRecoveryPrompt,
  selectFixtureResume,
  type RecoveryTurn,
} from '../../shared/sessionRecovery';

// Unlike a fork, the synthetic handle belongs to a saved turn, never the tab.
export const DELIVERY_SESSION = {
  sessionId: 'fixture-only-codex',
  harness: 'codex',
  model: 'fixture-model',
  mode: 'plan',
} as const;

// Mirror historyToTurns without importing renderer modules or mutating the
// transaction snapshot. Joining adjacent deltas precedes role coalescing.
export function projectResumeHistory(
  turns: readonly TurnRecord[],
): RecoveryTurn[] {
  return turns.map((turn) => {
    const events: AgentEvent[] = [];
    for (const { event } of turn.events) {
      const last = events.at(-1);
      if (last?.kind === 'text' && event.kind === 'text')
        last.delta += event.delta;
      else events.push(structuredClone(event));
    }
    return {
      turnId: turn.id,
      contextId: turn.contextId ?? null,
      status: turn.status,
      mode: turn.mode,
      sessionId: turn.sessionId,
      model: turn.model ?? null,
      harness: turn.harness ?? null,
      events,
    };
  });
}

export function prepareFixtureResume(
  turns: readonly TurnRecord[],
  contextId: string,
  sourceTurnId: string,
  sessionId: string | null,
) {
  const history = projectResumeHistory(
    turns.filter((turn) => turn.contextId === contextId),
  );
  const selected = selectFixtureResume(contextId, history);
  if (
    !selected ||
    selected.sourceTurnId !== sourceTurnId ||
    selected.sessionId !== sessionId
  )
    return null;
  return {
    ...selected,
    ...prepareSessionRecoveryPrompt(RESUME_PROMPT, history, selected.sessionId),
  };
}
