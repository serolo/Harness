import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';

const capturedHandlers = new Map<string, unknown>();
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
    dialog: {},
    nativeImage: {},
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    ipcMain: {
      handle: (channel: string, handler: unknown) =>
        capturedHandlers.set(channel, handler),
      on: noop,
      removeHandler: noop,
      removeAllListeners: noop,
    },
    MessageChannelMain: class {},
  };
});

import { decodeAppErrorMessage } from '@shared/errors';
import type { AppContext } from '../context';
import { openDb, type AppDatabase } from '../db';
import { ProjectsRepo } from '../db/repos/projects';
import { registerIpc } from './register';

type Handler = (event: IpcMainInvokeEvent, req: unknown) => Promise<unknown>;
const EVENT = { sender: {} } as unknown as IpcMainInvokeEvent;

async function call(channel: string, req: unknown): Promise<unknown> {
  const handler = capturedHandlers.get(channel) as Handler | undefined;
  if (!handler) throw new Error(`missing handler: ${channel}`);
  return handler(EVENT, req);
}

async function errorCode(channel: string, req: unknown): Promise<string> {
  try {
    await call(channel, req);
    return 'OK';
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return decodeAppErrorMessage(message)?.code ?? 'UNKNOWN';
  }
}

describe('worker delegation IPC boundary', () => {
  let root: string;
  let db: AppDatabase;
  let projectId: string;
  let providerStatuses: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    capturedHandlers.clear();
    root = mkdtempSync(join(tmpdir(), 'harness-delegation-ipc-'));
    db = openDb(join(root, 'test.db'));
    projectId = (
      await new ProjectsRepo(db).create({
        name: 'Demo',
        originUrl: '',
        defaultBranch: 'main',
        repoPath: root,
      })
    ).id;
    providerStatuses = vi.fn(async () => [
      {
        provider: 'gemini',
        installed: true,
        compatible: true,
        authenticated: false,
      },
    ]);
    registerIpc({
      db,
      workerDelegation: { providerStatuses },
    } as unknown as AppContext);
  });

  afterEach(async () => {
    await db.destroy();
    rmSync(root, { recursive: true, force: true });
  });

  it('exposes provider capability status without credentials', async () => {
    await expect(call('delegation:providers', undefined)).resolves.toEqual([
      {
        provider: 'gemini',
        installed: true,
        compatible: true,
        authenticated: false,
      },
    ]);
    expect(providerStatuses).toHaveBeenCalledOnce();
  });

  it('validates project/month scope and returns an empty content-free aggregate', async () => {
    const startAt = new Date(2026, 6, 1).getTime();
    const endAt = new Date(2026, 7, 1).getTime();

    await expect(
      call('delegation:monthly', {
        projectId,
        month: '2026-07',
        startAt,
        endAt,
      }),
    ).resolves.toMatchObject({
      projectId,
      month: '2026-07',
      calls: 0,
      bytesShunted: 0,
      estimatedCoordinatorTokensAvoided: 0,
      medianLatencyMs: null,
    });
    expect(
      await errorCode('delegation:monthly', {
        projectId,
        month: '../../etc',
        startAt,
        endAt,
      }),
    ).toBe('invalid_input');
    expect(
      await errorCode('delegation:monthly', {
        projectId: 'missing',
        month: '2026-07',
        startAt,
        endAt,
      }),
    ).toBe('not_found');
  });

  it('keeps the original project write shared and uses a distinct explicit local-layer channel', async () => {
    await expect(
      call('settings:setProject', {
        projectId,
        keyPath: 'delegation.bulkReader.enabled',
        value: true,
      }),
    ).resolves.toMatchObject({
      settings: { delegation: { bulkReader: { enabled: true } } },
      provenance: { 'delegation.bulkReader.enabled': 'project-shared' },
    });

    await expect(
      call('settings:setProjectLayer', {
        projectId,
        layer: 'project-local',
        keyPath: 'delegation.bulkReader.minLines',
        value: 777,
      }),
    ).resolves.toMatchObject({
      settings: { delegation: { bulkReader: { minLines: 777 } } },
      provenance: { 'delegation.bulkReader.minLines': 'project-local' },
    });
    expect(
      readFileSync(join(root, '.harness', 'settings.local.toml'), 'utf8'),
    ).toContain('minLines = 777');

    expect(
      await errorCode('settings:setProjectLayer', {
        projectId,
        layer: 'user',
        keyPath: 'delegation.bulkReader.enabled',
        value: true,
      }),
    ).toBe('invalid_input');
  });
});
