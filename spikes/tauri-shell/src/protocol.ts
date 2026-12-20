import type { AppErrorCode, SerializedAppError } from '@shared/errors';

export interface SpikeCommands {
  'spike:ping': {
    req: { value: string };
    res: { value: string; runtime: 'tauri' };
  };
  'spike:fail': {
    req: { code: AppErrorCode };
    res: void;
  };
  'spike:broadcast': {
    req: { sequence: number };
    res: void;
  };
  'spike:state': {
    req: void;
    res: { activeSubscriptions: number; activeProducers: number };
  };
  'spike:smokeComplete': {
    req: SmokeResult;
    res: void;
  };
}

export interface SpikeEvents {
  'spike:broadcast': { sequence: number; source: 'rust' };
}

export interface SpikeStreams {
  'spike:bytes': {
    arg: {
      totalBytes: number;
      chunkBytes: number;
      failAfterChunks?: number;
    };
    chunk: {
      sequence: number;
      bytes: number;
      checksum: number;
      data: string;
    };
  };
}

export type SpikeCommandChannel = keyof SpikeCommands;
export type SpikeCommandRequest<C extends SpikeCommandChannel> =
  SpikeCommands[C]['req'];
export type SpikeCommandResponse<C extends SpikeCommandChannel> =
  SpikeCommands[C]['res'];
export type SpikeEventChannel = keyof SpikeEvents;
export type SpikeEventPayload<E extends SpikeEventChannel> = SpikeEvents[E];
export type SpikeStreamChannel = keyof SpikeStreams;
export type SpikeStreamArgument<S extends SpikeStreamChannel> =
  SpikeStreams[S]['arg'];
export type SpikeStreamChunk<S extends SpikeStreamChannel> =
  SpikeStreams[S]['chunk'];

export type StreamFrame<T> =
  | { t: 'chunk'; chunk: T }
  | { t: 'end' }
  | { t: 'error'; error: SerializedAppError };

export interface SmokeResult {
  schemaVersion: 1;
  command: boolean;
  typedError: boolean;
  broadcast: boolean;
  stream: boolean;
  streamError: boolean;
  cancellation: boolean;
  hardening: boolean;
  streamBytes: number;
  streamChecksum: number;
}

export const SPIKE_BRIDGE_COMMANDS = {
  invoke: 'spike_broker_invoke',
  eventSubscribe: 'spike_event_subscribe',
  eventUnsubscribe: 'spike_event_unsubscribe',
  streamStart: 'spike_stream_start',
  streamCancel: 'spike_stream_cancel',
} as const;
