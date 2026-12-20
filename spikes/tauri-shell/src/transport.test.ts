import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '@shared/errors';

import { SPIKE_BRIDGE_COMMANDS, type StreamFrame } from './protocol';

const mocks = vi.hoisted(() => {
  type EventHandler = (event: { payload: unknown }) => void;
  type ChannelHandler = (frame: unknown) => void;

  return {
    invoke: vi.fn(),
    listen: vi.fn(),
    eventHandler: undefined as EventHandler | undefined,
    channelHandler: undefined as ChannelHandler | undefined,
  };
});

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke,
  Channel: class FakeChannel<T> {
    constructor(handler: (frame: T) => void) {
      mocks.channelHandler = handler as (frame: unknown) => void;
    }
  },
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: mocks.listen,
}));

import { invoke, onEvent, subscribeStream } from './transport';

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function captureStreamStart(): {
  frames: (
    frame: StreamFrame<{ sequence: number; bytes: number; checksum: number }>,
  ) => void;
} {
  const startCall = mocks.invoke.mock.calls.find(
    ([command]) => command === SPIKE_BRIDGE_COMMANDS.streamStart,
  );
  expect(startCall).toBeDefined();
  expect(mocks.channelHandler).toBeTypeOf('function');
  return {
    frames: mocks.channelHandler as (
      frame: StreamFrame<{
        sequence: number;
        bytes: number;
        checksum: number;
      }>,
    ) => void,
  };
}

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.listen.mockReset();
  mocks.eventHandler = undefined;
  mocks.channelHandler = undefined;
  vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(
    '00000000-0000-4000-8000-000000000001',
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Tauri spike command transport', () => {
  it('sends the closed request envelope and returns the typed response', async () => {
    mocks.invoke.mockResolvedValue({ value: 'hello', runtime: 'tauri' });

    await expect(invoke('spike:ping', { value: 'hello' })).resolves.toEqual({
      value: 'hello',
      runtime: 'tauri',
    });
    expect(mocks.invoke).toHaveBeenCalledWith(SPIKE_BRIDGE_COMMANDS.invoke, {
      request: { channel: 'spike:ping', payload: { value: 'hello' } },
    });
  });

  it('revives structured errors without losing safe details', async () => {
    mocks.invoke.mockRejectedValue({
      __appError: true,
      code: 'invalid_input',
      message: 'request rejected',
      details: { field: 'value', reason: 'bounded' },
    });

    const pending = invoke('spike:fail', { code: 'invalid_input' });

    await expect(pending).rejects.toBeInstanceOf(AppError);
    await expect(pending).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'request rejected',
      details: { field: 'value', reason: 'bounded' },
    });
  });

  it('normalizes non-structured rejections to a bounded internal error', async () => {
    mocks.invoke.mockRejectedValue('raw privileged failure');

    await expect(
      invoke('spike:ping', { value: 'hello' }),
    ).rejects.toMatchObject({
      code: 'internal',
      message: 'IPC call failed',
      details: undefined,
    });
  });
});

describe('Tauri spike event transport', () => {
  it('registers the listener before an invoke can emit and tears it down', async () => {
    const registration = deferred<() => void>();
    const unlisten = vi.fn();
    mocks.listen.mockImplementation(
      (_name: string, handler: (event: { payload: unknown }) => void) => {
        mocks.eventHandler = handler;
        return registration.promise;
      },
    );
    mocks.invoke.mockResolvedValue(undefined);

    const callback = vi.fn();
    const unsubscribe = onEvent('spike:broadcast', callback);
    const command = invoke('spike:broadcast', { sequence: 7 });

    await flushAsync();
    expect(mocks.invoke).not.toHaveBeenCalled();

    registration.resolve(unlisten);
    await command;

    expect(mocks.invoke.mock.calls.map(([name]) => name)).toEqual([
      SPIKE_BRIDGE_COMMANDS.eventSubscribe,
      SPIKE_BRIDGE_COMMANDS.invoke,
    ]);
    mocks.eventHandler?.({ payload: { sequence: 7, source: 'rust' } });
    expect(callback).toHaveBeenCalledWith({ sequence: 7, source: 'rust' });

    unsubscribe();
    await flushAsync();
    expect(unlisten).toHaveBeenCalledOnce();
    expect(mocks.invoke).toHaveBeenCalledWith(
      SPIKE_BRIDGE_COMMANDS.eventUnsubscribe,
      {
        request: { id: '00000000-0000-4000-8000-000000000001' },
      },
    );
  });

  it('handles unsubscribe before asynchronous listener registration resolves', async () => {
    const registration = deferred<() => void>();
    const unlisten = vi.fn();
    mocks.listen.mockReturnValue(registration.promise);

    const unsubscribe = onEvent('spike:broadcast', vi.fn());
    unsubscribe();
    registration.resolve(unlisten);
    await flushAsync();

    expect(unlisten).toHaveBeenCalledOnce();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('contains consumer exceptions without corrupting later delivery or teardown', async () => {
    const unlisten = vi.fn();
    mocks.listen.mockImplementation(
      (_name: string, handler: (event: { payload: unknown }) => void) => {
        mocks.eventHandler = handler;
        return Promise.resolve(unlisten);
      },
    );
    mocks.invoke.mockResolvedValue(undefined);
    const callback = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('consumer failed');
      })
      .mockImplementationOnce(() => undefined);

    const unsubscribe = onEvent('spike:broadcast', callback);
    await flushAsync();
    mocks.eventHandler?.({ payload: { sequence: 1, source: 'rust' } });
    mocks.eventHandler?.({ payload: { sequence: 2, source: 'rust' } });
    unsubscribe();
    await flushAsync();

    expect(callback).toHaveBeenCalledTimes(2);
    expect(unlisten).toHaveBeenCalledOnce();
    expect(mocks.invoke).toHaveBeenCalledWith(
      SPIKE_BRIDGE_COMMANDS.eventUnsubscribe,
      expect.any(Object),
    );
  });
});

describe('Tauri spike stream transport', () => {
  it('delivers an ordered multi-megabyte stream and ignores late frames', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const chunks: Array<{ sequence: number; bytes: number; checksum: number }> =
      [];
    let settlements = 0;
    const pending = subscribeStream(
      'spike:bytes',
      { totalBytes: 4 * 1024 * 1024, chunkBytes: 64 * 1024 },
      (chunk) => chunks.push(chunk),
    ).then(() => {
      settlements += 1;
    });
    const { frames } = captureStreamStart();

    for (let sequence = 0; sequence < 64; sequence += 1) {
      frames({
        t: 'chunk',
        chunk: { sequence, bytes: 64 * 1024, checksum: sequence },
      });
    }
    frames({ t: 'end' });
    frames({
      t: 'chunk',
      chunk: { sequence: 64, bytes: 64 * 1024, checksum: 64 },
    });
    frames({ t: 'end' });
    await pending;

    expect(chunks).toHaveLength(64);
    expect(chunks.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: 64 }, (_, index) => index),
    );
    expect(chunks.reduce((sum, chunk) => sum + chunk.bytes, 0)).toBe(
      4 * 1024 * 1024,
    );
    expect(chunks.reduce((sum, chunk) => sum + chunk.checksum, 0)).toBe(2016);
    expect(settlements).toBe(1);
  });

  it('revives a structured stream failure and ignores a later completion', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const pending = subscribeStream(
      'spike:bytes',
      { totalBytes: 1024, chunkBytes: 256, failAfterChunks: 1 },
      vi.fn(),
    );
    const { frames } = captureStreamStart();

    frames({
      t: 'error',
      error: {
        __appError: true,
        code: 'internal',
        message: 'synthetic stream failure',
        details: { stage: 'stream' },
      },
    });
    frames({ t: 'end' });

    await expect(pending).rejects.toMatchObject({
      code: 'internal',
      message: 'synthetic stream failure',
      details: { stage: 'stream' },
    });
  });

  it('does not start or cancel when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      subscribeStream(
        'spike:bytes',
        { totalBytes: 1, chunkBytes: 1 },
        vi.fn(),
        {
          signal: controller.signal,
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('cancels exactly once mid-stream and suppresses late frames', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const controller = new AbortController();
    const onChunk = vi.fn();
    let rejections = 0;
    const pending = subscribeStream(
      'spike:bytes',
      { totalBytes: 4096, chunkBytes: 1024 },
      onChunk,
      { signal: controller.signal },
    ).catch((reason: unknown) => {
      rejections += 1;
      throw reason;
    });
    const { frames } = captureStreamStart();

    frames({
      t: 'chunk',
      chunk: { sequence: 0, bytes: 1024, checksum: 0 },
    });
    controller.abort();
    controller.abort();
    frames({
      t: 'chunk',
      chunk: { sequence: 1, bytes: 1024, checksum: 1 },
    });
    frames({ t: 'end' });

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(onChunk).toHaveBeenCalledOnce();
    expect(rejections).toBe(1);
    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === SPIKE_BRIDGE_COMMANDS.streamCancel,
      ),
    ).toHaveLength(1);
  });

  it('does not cancel after completion wins the cancel-vs-complete race', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const controller = new AbortController();
    const pending = subscribeStream(
      'spike:bytes',
      { totalBytes: 1, chunkBytes: 1 },
      vi.fn(),
      { signal: controller.signal },
    );
    const { frames } = captureStreamStart();

    frames({ t: 'end' });
    controller.abort();
    await pending;

    expect(
      mocks.invoke.mock.calls.filter(
        ([command]) => command === SPIKE_BRIDGE_COMMANDS.streamCancel,
      ),
    ).toHaveLength(0);
  });

  it('cancels the producer and fails safely when the consumer throws', async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const pending = subscribeStream(
      'spike:bytes',
      { totalBytes: 1024, chunkBytes: 1024 },
      () => {
        throw new Error('consumer leaked implementation detail');
      },
    );
    const { frames } = captureStreamStart();
    frames({
      t: 'chunk',
      chunk: { sequence: 0, bytes: 1024, checksum: 0 },
    });

    await expect(pending).rejects.toMatchObject({
      code: 'internal',
      message: 'stream consumer failed',
    });
    expect(mocks.invoke).toHaveBeenCalledWith(
      SPIKE_BRIDGE_COMMANDS.streamCancel,
      expect.any(Object),
    );
  });
});
