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
import type * as ChildProcessModule from 'node:child_process';
import type * as FsPromisesModule from 'node:fs/promises';

const capturedHandlers = new Map<string, unknown>();
const {
  makeTempDirectory,
  readIconFile,
  removeTempDirectory,
  spawnChild,
  statPath,
} = vi.hoisted(() => ({
  makeTempDirectory: vi.fn(),
  readIconFile: vi.fn(),
  removeTempDirectory: vi.fn(),
  spawnChild: vi.fn(),
  statPath: vi.fn(),
}));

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
    MessageChannelMain: class {},
    nativeImage: {
      createFromPath: () => ({ isEmpty: () => true }),
    },
    shell: {},
  };
});

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcessModule>();
  return {
    ...actual,
    spawn: spawnChild,
  };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromisesModule>();
  return {
    ...actual,
    mkdtemp: makeTempDirectory,
    readFile: readIconFile,
    rm: removeTempDirectory,
    stat: statPath,
  };
});

import { registerIpc } from './register';
import type { AppContext } from '../context';
import type { WorkspaceOpenApp } from '@shared/ipc';

type Handler = (
  event: IpcMainInvokeEvent,
  req: undefined,
) => Promise<WorkspaceOpenApp[]>;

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
  makeTempDirectory.mockReset();
  makeTempDirectory.mockResolvedValue('/tmp/harness-app-icon-test');
  readIconFile.mockReset();
  readIconFile.mockResolvedValue(Buffer.from('native-icon'));
  removeTempDirectory.mockReset();
  removeTempDirectory.mockResolvedValue(undefined);
  statPath.mockReset();
  statPath.mockResolvedValue({ isDirectory: () => true });
  spawnChild.mockReset();
  spawnChild.mockImplementation((command: string) => {
    const output = command === '/usr/bin/plutil' ? 'Finder' : undefined;
    return {
      stdout:
        output === undefined
          ? undefined
          : {
              setEncoding: vi.fn(),
              on: (event: string, listener: (chunk: string) => void) => {
                if (event === 'data') queueMicrotask(() => listener(output));
              },
            },
      once: (event: string, listener: (code: number) => void) => {
        if (event === 'close') queueMicrotask(() => listener(0));
      },
    };
  });
});

describe('workspace:listOpenApps', () => {
  it('returns the native macOS application icon for installed app bundles', async () => {
    registerIpc({} as AppContext);
    const handler = capturedHandlers.get('workspace:listOpenApps') as
      Handler | undefined;

    expect(handler).toBeDefined();
    const applications = await handler?.(EVENT, undefined);

    expect(spawnChild).toHaveBeenCalledWith(
      '/usr/bin/sips',
      [
        '-s',
        'format',
        'png',
        '-z',
        '64',
        '64',
        '/System/Library/CoreServices/Finder.app/Contents/Resources/Finder.icns',
        '--out',
        '/tmp/harness-app-icon-test/icon.png',
      ],
      { stdio: 'ignore' },
    );
    expect(applications?.[0]).toMatchObject({
      id: 'finder',
      icon: 'data:image/png;base64,bmF0aXZlLWljb24=',
    });
    expect(removeTempDirectory).toHaveBeenCalledWith(
      '/tmp/harness-app-icon-test',
      { recursive: true, force: true },
    );
  });
});
