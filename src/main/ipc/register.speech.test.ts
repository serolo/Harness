import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

const capturedHandlers = new Map<string, unknown>();
const sendActionToFirstResponder = vi.hoisted(() => vi.fn());

vi.mock('electron', () => {
  const noop = (): void => {};
  const app = new Proxy(
    {
      isPackaged: false,
      getName: () => 'test',
      getVersion: () => '0.0.0',
      getPath: () => '/tmp',
    } as Record<string, unknown>,
    { get: (target, key) => (key in target ? target[key as string] : noop) },
  );
  return {
    app,
    clipboard: {},
    dialog: {},
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    ipcMain: {
      handle: (channel: string, handler: unknown) =>
        capturedHandlers.set(channel, handler),
      on: noop,
      removeHandler: noop,
      removeAllListeners: noop,
    },
    Menu: { sendActionToFirstResponder },
    MessageChannelMain: class {},
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    shell: {},
  };
});

import { registerIpc } from './register';
import type { AppContext } from '../context';

type Handler = (event: IpcMainInvokeEvent, req: unknown) => Promise<unknown>;

const EVENT = { sender: {} } as unknown as IpcMainInvokeEvent;
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

beforeAll(() => {
  Object.defineProperty(process, 'platform', {
    configurable: true,
    value: 'darwin',
  });
});

afterAll(() => {
  if (originalPlatform)
    Object.defineProperty(process, 'platform', originalPlatform);
});

beforeEach(() => {
  capturedHandlers.clear();
  sendActionToFirstResponder.mockReset();
  registerIpc({} as AppContext);
});

describe('speech:control', () => {
  it.each([
    ['start', 'startSpeaking:'],
    ['stop', 'stopSpeaking:'],
  ])(
    'maps %s to the bounded native first-responder action',
    async (action, selector) => {
      const handler = capturedHandlers.get('speech:control') as
        Handler | undefined;
      expect(handler).toBeDefined();

      await handler?.(EVENT, { action });

      expect(sendActionToFirstResponder).toHaveBeenCalledWith(selector);
    },
  );

  it('rejects arbitrary selectors rather than forwarding renderer input', async () => {
    const handler = capturedHandlers.get('speech:control') as
      Handler | undefined;
    expect(handler).toBeDefined();

    await expect(
      handler?.(EVENT, { action: 'performDangerousSelector:' }),
    ).rejects.toThrow();
    expect(sendActionToFirstResponder).not.toHaveBeenCalled();
  });
});
