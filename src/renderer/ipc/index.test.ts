import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RendererTransport } from './transport';

interface ApiStub {
  invoke: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  stream: ReturnType<typeof vi.fn>;
  cancelStream: ReturnType<typeof vi.fn>;
  getPathForFile: ReturnType<typeof vi.fn>;
}

function installApi(overrides: Partial<ApiStub> = {}): ApiStub {
  const api: ApiStub = {
    invoke: vi.fn(),
    on: vi.fn(),
    stream: vi.fn(() => Promise.resolve()),
    cancelStream: vi.fn(),
    getPathForFile: vi.fn(),
    ...overrides,
  };
  (window as unknown as { api: ApiStub }).api = api;
  return api;
}

function transportDouble(
  overrides: Partial<RendererTransport> = {},
): RendererTransport {
  return {
    invoke: vi.fn(() => Promise.resolve('ok')),
    onEvent: vi.fn(() => vi.fn()),
    subscribeStream: vi.fn(() => Promise.resolve()),
    getPathForFile: vi.fn(() => '/transport/file.txt'),
    ...overrides,
  } as RendererTransport;
}

beforeEach(() => {
  vi.resetModules();
  delete (window as unknown as { api?: unknown }).api;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { api?: unknown }).api;
});

describe('runtime-neutral renderer IPC facade', () => {
  it('never routes a fork stream through the Electron bridge', async () => {
    const api = installApi();
    const ipc = await import('./index');
    await expect(
      ipc.startFixtureForkStream(
        {
          workspaceId: 'dev-workspace',
          contextId: 'research',
          prompt: 'Continue',
          attachments: [],
          sessionId: null,
        },
        { intent: 'first', expectedLatestTurnId: null },
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(api.stream).not.toHaveBeenCalled();
    expect(api.invoke).not.toHaveBeenCalled();
  });
  it('never routes a fixture Resume through the Electron bridge', async () => {
    const api = installApi();
    const ipc = await import('./index');
    await expect(
      ipc.resumeFixtureChat(
        {
          workspaceId: 'dev-workspace',
          contextId: 'research',
          prompt: 'Continue',
          attachments: [],
          sessionId: null,
        },
        'source',
        vi.fn(),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(api.stream).not.toHaveBeenCalled();
    expect(api.invoke).not.toHaveBeenCalled();
  });
  it('resolves the Electron bridge lazily after the module was imported', async () => {
    const ipc = await import('./index');
    const api = installApi({ invoke: vi.fn(() => Promise.resolve('ok')) });

    await expect(ipc.invoke('app:ping', undefined)).resolves.toBe('ok');
    expect(api.invoke).toHaveBeenCalledWith('app:ping', undefined);
  });

  it('installs a custom transport before first use and delegates every facade method', async () => {
    const ipc = await import('./index');
    const unsubscribe = vi.fn();
    const onEvent = vi.fn(() => unsubscribe);
    const subscribeStream = vi.fn(() => Promise.resolve());
    const transport = transportDouble({ onEvent, subscribeStream });
    ipc.installRendererTransport(transport);
    const callback = vi.fn();
    const onChunk = vi.fn();
    const file = new File(['drop'], 'drop.txt');

    await expect(ipc.invoke('app:ping', undefined)).resolves.toBe('ok');
    expect(ipc.onEvent('settings:changed', callback)).toBe(unsubscribe);
    await expect(
      ipc.subscribeStream('pty:open', { workspaceId: 'workspace-1' }, onChunk),
    ).resolves.toBeUndefined();
    expect(ipc.getPathForFile(file)).toBe('/transport/file.txt');

    expect(transport.invoke).toHaveBeenCalledWith('app:ping', undefined);
    expect(onEvent).toHaveBeenCalledWith('settings:changed', callback);
    expect(subscribeStream).toHaveBeenCalledWith(
      'pty:open',
      { workspaceId: 'workspace-1' },
      onChunk,
      undefined,
    );
    expect(transport.getPathForFile).toHaveBeenCalledWith(file);
  });

  it('rejects both replacement and installation after first use', async () => {
    const firstModule = await import('./index');
    firstModule.installRendererTransport(transportDouble());
    expect(() =>
      firstModule.installRendererTransport(transportDouble()),
    ).toThrow('Renderer transport must be installed before first use');

    vi.resetModules();
    installApi({ invoke: vi.fn(() => Promise.resolve('ok')) });
    const usedModule = await import('./index');
    await usedModule.invoke('app:ping', undefined);
    expect(() =>
      usedModule.installRendererTransport(transportDouble()),
    ).toThrow('Renderer transport must be installed before first use');
  });

  it('revives serialized command errors and preserves safe details', async () => {
    const ipc = await import('./index');
    installApi({
      invoke: vi.fn(() =>
        Promise.reject({
          __appError: true,
          code: 'invalid_input',
          message: 'request rejected',
          details: { field: 'workspaceId' },
        }),
      ),
    });

    const pending = ipc.invoke('app:ping', undefined);
    await expect(pending).rejects.toMatchObject({
      name: 'AppError',
      code: 'invalid_input',
      message: 'request rejected',
      details: { field: 'workspaceId' },
    });
  });

  it('delegates Electron event ownership and native file resolution', async () => {
    const ipc = await import('./index');
    const unsubscribe = vi.fn();
    const api = installApi({
      on: vi.fn(() => unsubscribe),
      getPathForFile: vi.fn(() => '/native/drop.txt'),
    });
    const callback = vi.fn();
    const file = new File(['drop'], 'drop.txt');

    expect(ipc.onEvent('settings:changed', callback)).toBe(unsubscribe);
    expect(ipc.getPathForFile(file)).toBe('/native/drop.txt');
    expect(api.on).toHaveBeenCalledWith('settings:changed', callback);
    expect(api.getPathForFile).toHaveBeenCalledWith(file);
  });
});

describe('Electron stream cancellation', () => {
  it('keeps AbortSignal in the renderer and cancels preload with a serializable id', async () => {
    const ipc = await import('./index');
    let rejectStream: ((reason: unknown) => void) | undefined;
    const stream = vi.fn(
      (
        _channel: 'app:echoStream',
        _arg: { text: string },
        _onChunk: (chunk: string) => void,
        _options: { id: string },
      ) =>
        new Promise<void>((_resolve, reject) => {
          rejectStream = reject;
        }),
    );
    const cancelStream = vi.fn(() => {
      rejectStream?.({
        __appError: true,
        code: 'internal',
        message: 'stream aborted',
      });
    });
    installApi({ stream, cancelStream });

    const controller = new AbortController();
    const pending = ipc.subscribeStream(
      'app:echoStream',
      { text: 'hello' },
      vi.fn(),
      { signal: controller.signal },
    );
    const streamOptions = stream.mock.calls[0]?.[3] as
      { id?: unknown; signal?: unknown } | undefined;

    expect(streamOptions).toEqual({ id: expect.any(String) });
    expect(streamOptions).not.toHaveProperty('signal');
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelStream).toHaveBeenCalledTimes(1);
    expect(cancelStream).toHaveBeenCalledWith(streamOptions?.id);
  });

  it('does not start or cancel when the signal is already aborted', async () => {
    const ipc = await import('./index');
    const api = installApi();
    const controller = new AbortController();
    controller.abort();

    await expect(
      ipc.subscribeStream('app:echoStream', { text: 'hello' }, vi.fn(), {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(api.stream).not.toHaveBeenCalled();
    expect(api.cancelStream).not.toHaveBeenCalled();
  });

  it('settles as aborted even when preload cancellation is delayed', async () => {
    const ipc = await import('./index');
    installApi({ stream: vi.fn(() => new Promise<void>(() => undefined)) });
    const controller = new AbortController();
    const pending = ipc.subscribeStream(
      'app:echoStream',
      { text: 'hello' },
      vi.fn(),
      { signal: controller.signal },
    );

    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
