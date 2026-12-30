import type { TurnStreamChunk } from '@shared/ipc';

/** A local send owns its frames until the transport settles. Only history
 * distinguishes a successful turn_end from an interrupted one. */
export interface FixtureReply {
  owner: string;
  turnId: string | null;
  text: string;
  deltas: number;
  terminal: 'turn_end' | 'error' | null;
}

export function pendingReply(owner: string): FixtureReply {
  return { owner, turnId: null, text: '', deltas: 0, terminal: null };
}

/** Ignore superseded callbacks. Fail the current subscription on bad ordering. */
export function reduceFixtureReply(
  reply: FixtureReply,
  owner: string,
  chunk: TurnStreamChunk,
): FixtureReply | null {
  if (owner !== reply.owner) return reply;
  if (reply.terminal !== null) return null;
  if (chunk.kind === 'started') {
    if (
      reply.turnId !== null ||
      !chunk.turnId ||
      chunk.mode !== 'default' ||
      chunk.sessionId !== ''
    )
      return null;
    return { ...reply, turnId: chunk.turnId };
  }
  if (chunk.kind !== 'event' || reply.turnId === null) return null;
  const event = chunk.event;
  switch (event.kind) {
    case 'text':
      if (!event.delta || reply.deltas >= 4) return null;
      return {
        ...reply,
        text: reply.text + event.delta,
        deltas: reply.deltas + 1,
      };
    case 'turn_end':
    case 'error':
      return { ...reply, terminal: event.kind };
    default:
      return null;
  }
}
