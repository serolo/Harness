import { mkdtempSync, rmSync } from 'node:fs';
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

describe('local observability IPC boundary', () => {
  let root: string;
  let db: AppDatabase;
  let projectId: string;
  let summary: ReturnType<typeof vi.fn>;
  let traceDetail: ReturnType<typeof vi.fn>;
  let clear: ReturnType<typeof vi.fn>;
  let forceFlush: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    capturedHandlers.clear();
    root = mkdtempSync(join(tmpdir(), 'harness-observability-ipc-'));
    db = openDb(join(root, 'test.db'));
    projectId = (
      await new ProjectsRepo(db).create({
        name: 'Demo',
        originUrl: '',
        defaultBranch: 'main',
        repoPath: root,
      })
    ).id;
    summary = vi.fn(async (query) => ({ range: query }));
    traceDetail = vi.fn(async (traceId) => ({ traceId }));
    clear = vi.fn(async () => 7);
    forceFlush = vi.fn(async () => undefined);
    registerIpc({
      db,
      observability: {
        forceFlush,
        repo: { summary, traceDetail, clear },
      },
    } as unknown as AppContext);
  });

  afterEach(async () => {
    await db.destroy();
    rmSync(root, { recursive: true, force: true });
  });

  it('accepts only bounded ranges and existing project scope', async () => {
    const startAt = Date.UTC(2026, 0, 1);
    const endAt = Date.UTC(2026, 1, 1);
    await expect(
      call('observability:summary', { startAt, endAt, projectId }),
    ).resolves.toEqual({ range: { startAt, endAt, projectId } });

    for (const request of [
      { startAt: endAt, endAt: startAt },
      { startAt: Number.NaN, endAt },
      { startAt, endAt: startAt + 367 * 24 * 60 * 60 * 1_000 },
      { startAt, endAt, projectId: 'x'.repeat(129) },
    ]) {
      expect(await errorCode('observability:summary', request)).toBe(
        'invalid_input',
      );
    }
    expect(
      await errorCode('observability:summary', {
        startAt,
        endAt,
        projectId: 'missing-project',
      }),
    ).toBe('not_found');
    expect(summary).toHaveBeenCalledOnce();
  });

  it('accepts only bounded lowercase trace ids', async () => {
    const traceId = 'a'.repeat(32);
    await expect(call('observability:trace', { traceId })).resolves.toEqual({
      traceId,
    });
    for (const invalid of ['A'.repeat(32), 'a'.repeat(31), '../private']) {
      expect(await errorCode('observability:trace', { traceId: invalid })).toBe(
        'invalid_input',
      );
    }
    expect(traceDetail).toHaveBeenCalledOnce();
  });

  it('flushes queued completed spans before clearing only derived rows', async () => {
    await expect(
      call('observability:clearLocalData', undefined),
    ).resolves.toEqual({ deletedCount: 7 });
    expect(forceFlush).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledOnce();
    expect(forceFlush.mock.invocationCallOrder[0]).toBeLessThan(
      clear.mock.invocationCallOrder[0]!,
    );
  });
});
