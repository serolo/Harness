import { Channel, invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import { AppError, isSerializedAppError } from '@shared/errors';

import {
  SPIKE_BRIDGE_COMMANDS,
  type SpikeCommandChannel,
  type SpikeCommandRequest,
  type SpikeCommandResponse,
  type SpikeEventChannel,
  type SpikeEventPayload,
  type SpikeStreamArgument,
  type SpikeStreamChannel,
  type SpikeStreamChunk,
  type StreamFrame,
} from './protocol';

export type Unsubscribe = () => void;

const pendingEventRegistrations = new Set<Promise<void>>();

function reviveError(reason: unknown): AppError {
  if (isSerializedAppError(reason)) {
    return AppError.fromJSON(reason);
  }
  if (typeof reason === 'string' && reason.length <= 4_096) {
    try {
      const parsed: unknown = JSON.parse(reason);
      if (isSerializedAppError(parsed)) return AppError.fromJSON(parsed);
    } catch {
      // Non-JSON transport failures are intentionally collapsed below.
    }
  }
  if (reason instanceof AppError) {
    return reason;
  }
  if (reason instanceof Error) {
    return new AppError('internal', reason.message);
  }
  return new AppError('internal', 'IPC call failed');
}

async function settleEventRegistrations(): Promise<void> {
  if (pendingEventRegistrations.size > 0) {
    await Promise.all([...pendingEventRegistrations]);
  }
}

export async function invoke<C extends SpikeCommandChannel>(
  channel: C,
  req: SpikeCommandRequest<C>,
): Promise<SpikeCommandResponse<C>> {
  try {
    // A caller may subscribe and immediately invoke the command that emits. Waiting here
    // preserves the production funnel's synchronous listener-registration behavior.
    await settleEventRegistrations();
    return await tauriInvoke<SpikeCommandResponse<C>>(
      SPIKE_BRIDGE_COMMANDS.invoke,
      { request: { channel, payload: req ?? null } },
    );
  } catch (reason) {
    throw reviveError(reason);
  }
}

export function onEvent<E extends SpikeEventChannel>(
  event: E,
  callback: (payload: SpikeEventPayload<E>) => void,
): Unsubscribe {
  const id = globalThis.crypto.randomUUID();
  const eventName = `harness-spike:${event}:${id}`;
  let disposed = false;
  let registered = false;
  let unlisten: UnlistenFn | undefined;

  const registration = listen<SpikeEventPayload<E>>(eventName, (message) => {
    if (disposed) return;
    try {
      callback(message.payload);
    } catch {
      // A consumer exception must not corrupt transport ownership or prevent teardown.
    }
  })
    .then(async (stopListening) => {
      unlisten = stopListening;
      if (disposed) {
        stopListening();
        return;
      }
      await tauriInvoke<void>(SPIKE_BRIDGE_COMMANDS.eventSubscribe, {
        request: { id, event, eventName },
      });
      registered = true;
    })
    .catch(() => {
      unlisten?.();
    });

  pendingEventRegistrations.add(registration);
  void registration.finally(() =>
    pendingEventRegistrations.delete(registration),
  );

  return () => {
    if (disposed) return;
    disposed = true;
    unlisten?.();
    void registration.then(async () => {
      if (!registered) return;
      try {
        await tauriInvoke<void>(SPIKE_BRIDGE_COMMANDS.eventUnsubscribe, {
          request: { id },
        });
      } catch {
        // Rust teardown is also tied to WebView destruction; local teardown is complete.
      }
    });
  };
}

export function subscribeStream<S extends SpikeStreamChannel>(
  channel: S,
  arg: SpikeStreamArgument<S>,
  onChunk: (chunk: SpikeStreamChunk<S>) => void,
  opts?: { signal?: AbortSignal },
): Promise<void> {
  const id = globalThis.crypto.randomUUID();
  const signal = opts?.signal;

  if (signal?.aborted) {
    return Promise.reject(new DOMException('stream aborted', 'AbortError'));
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;

    const settle = (result: { error?: unknown } = {}): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      if (result.error === undefined) resolve();
      else reject(result.error);
    };

    const cancelProducer = (): void => {
      void tauriInvoke<void>(SPIKE_BRIDGE_COMMANDS.streamCancel, {
        request: { id },
      }).catch(() => undefined);
    };

    const onAbort = (): void => {
      cancelProducer();
      settle({ error: new DOMException('stream aborted', 'AbortError') });
    };

    const frames = new Channel<StreamFrame<SpikeStreamChunk<S>>>((frame) => {
      if (settled) return;
      if (frame.t === 'end') {
        settle();
        return;
      }
      if (frame.t === 'error') {
        settle({ error: reviveError(frame.error) });
        return;
      }
      try {
        onChunk(frame.chunk);
      } catch {
        cancelProducer();
        settle({
          error: new AppError('internal', 'stream consumer failed'),
        });
      }
    });

    signal?.addEventListener('abort', onAbort, { once: true });

    void tauriInvoke<void>(SPIKE_BRIDGE_COMMANDS.streamStart, {
      request: { id, channel, arg },
      onEvent: frames,
    }).catch((reason: unknown) => {
      settle({ error: reviveError(reason) });
    });
  });
}
