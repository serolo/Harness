import type { Events, StreamSink, TurnStreamChunk } from '@shared/ipc';

// Desktop senders already own their streams. Only external turns broadcast.
export function chatHub(emit: (frame: Events['control:chatFrame']) => void) {
  return (
    workspaceId: string,
    contextId: string,
    prompt: string,
  ): StreamSink<TurnStreamChunk> => {
    let turnId: string | undefined;
    let sequence = 0;
    let ended = false;
    const finish = (failed: boolean) => {
      if (ended) return;
      ended = true;
      if (turnId)
        emit({
          workspaceId,
          contextId,
          turnId,
          sequence: ++sequence,
          kind: 'ended',
          failed,
        });
    };
    return {
      push(chunk) {
        if (ended) return;
        if (chunk.kind === 'started') {
          if (turnId) return;
          turnId = chunk.turnId;
          emit({
            ...chunk,
            workspaceId,
            contextId,
            prompt,
            sequence: ++sequence,
          });
        } else if (turnId)
          emit({
            ...chunk,
            workspaceId,
            contextId,
            turnId,
            sequence: ++sequence,
          });
      },
      end: () => finish(false),
      error: () => finish(true),
    };
  };
}
