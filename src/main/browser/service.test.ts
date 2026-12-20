import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { Workspace, ChatContextRecord } from '@shared/models';
import { BrowserService } from './service';

// Exercise real service, session and grant checks without starting Chromium.
vi.mock('electron', () => ({
  WebContentsView: class {
    setBounds = vi.fn();
    webContents = Object.assign(new EventEmitter(), {
      session: Object.assign(new EventEmitter(), {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
        setDisplayMediaRequestHandler: vi.fn(),
        clearStorageData: async () => {},
      }),
      setWindowOpenHandler: vi.fn(),
      ipc: new EventEmitter(),
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      navigationHistory: { getActiveIndex: () => 0, length: () => 1 },
      getURL: vi.fn(() => ''),
      loadURL: async () => {},
      close: vi.fn(),
    });
  },
}));

function fixture() {
  let guest!: EventEmitter & { getURL: ReturnType<typeof vi.fn> };
  const workspaceId = randomUUID();
  const contextId = randomUUID();
  const scope = { workspaceId, contextId, panelId: randomUUID() };
  const sender = Object.assign(new EventEmitter(), {
    mainFrame: {},
    getZoomFactor: () => 1,
    isDestroyed: () => false,
    send: vi.fn(),
  });
  const event = {
    sender,
    senderFrame: sender.mainFrame,
  } as unknown as IpcMainInvokeEvent;
  const service = new BrowserService(
    {
      get: async () =>
        ({
          id: workspaceId,
          projectId: 'project',
          status: 'idle',
        }) as Workspace,
    },
    { get: async () => ({ id: contextId, workspaceId }) as ChatContextRecord },
    { getConfig: vi.fn(), createProposal: vi.fn() },
    vi.fn(),
  );
  service.bind(
    Object.assign(new EventEmitter(), {
      webContents: sender,
      isDestroyed: () => false,
      getContentSize: () => [1000, 600],
      contentView: {
        addChildView: (view: { webContents: typeof guest }) => {
          guest = view.webContents;
        },
        removeChildView: vi.fn(),
      },
    }) as unknown as BrowserWindow,
  );
  const control = (command: object) =>
    service.control(event, { ...scope, ...command });
  const access = () => service.access(workspaceId, contextId);
  const commit = (url: string) => {
    guest.getURL.mockReturnValue(url);
    guest.emit('did-navigate', {}, url);
    guest.emit('did-stop-loading');
  };
  const stopLoading = () => guest.emit('did-stop-loading');
  return {
    scope,
    service,
    event,
    control,
    access,
    sender,
    commit,
    stopLoading,
  };
}

const show = {
  action: 'bounds',
  bounds: { x: 10, y: 10, width: 500, height: 300 },
};
const site = 'http://localhost:5173/';

describe('browser grants', () => {
  it('disabling closes the active page, rejects opens and permanently revokes the old grant', async () => {
    const { service, scope, control, access, commit } = fixture();
    await control({ action: 'open' });
    await control(show);
    await control({ action: 'navigate', url: site });
    commit(site);
    const grant = access()!;
    service.setEnabled(false);
    expect(service.hasPanel(scope.workspaceId, scope.contextId)).toBe(false);
    expect(access()).toBeUndefined();
    expect(
      service.onDemand(scope.workspaceId, scope.contextId),
    ).toBeUndefined();
    await expect(control({ action: 'open' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await control({ action: 'close' });
    service.setEnabled(true);
    await control({ action: 'open', panelId: randomUUID() });
    await expect(grant({ action: 'inspect' })).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('cancels pending reveals and invalidates unstarted launches even after re-enabling', async () => {
    const { service, scope, sender } = fixture();
    const capture = () => service.onDemand(scope.workspaceId, scope.contextId);
    const stale = capture()!;
    const signal = new AbortController().signal;
    const navigate = { action: 'navigate', url: site } as const;
    const opening = capture()!(navigate, signal);
    expect(sender.send).toHaveBeenCalledOnce();
    service.setEnabled(false);
    await expect(opening).rejects.toMatchObject({ code: 'conflict' });
    service.setEnabled(true);
    await expect(stale(navigate, signal)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(sender.send).toHaveBeenCalledOnce();
    expect(capture()).toBeDefined();
  });

  it('reveals only the requesting chat on first navigation and binds that turn to one grant', async () => {
    const { service, scope, sender, control, commit } = fixture();
    const launch = service.onDemand(scope.workspaceId, scope.contextId)!;
    const signal = new AbortController().signal;
    expect(sender.send).not.toHaveBeenCalled();
    await expect(
      launch({ action: 'navigate', url: 'file:///tmp/x' }, signal),
    ).rejects.toThrow();
    expect(sender.send).not.toHaveBeenCalled();
    const opening = launch({ action: 'navigate', url: site }, signal);
    const [channel, request] = sender.send.mock.calls[0];
    expect(channel).toBe('browser:reveal');
    expect(request).toMatchObject({
      workspaceId: scope.workspaceId,
      contextId: scope.contextId,
    });
    expect(request).not.toHaveProperty('url');
    await control({ action: 'open' });
    await control({ action: 'ready', requestId: request.requestId });
    await control(show);
    commit(site);
    await expect(opening).resolves.toContain('Navigated');
    await expect(
      launch({ action: 'navigate', url: '/checkout' }, signal),
    ).resolves.toContain('Navigated');
    await control({ action: 'share', enabled: false, expectedUrl: site });
    expect(
      service.onDemand(scope.workspaceId, scope.contextId),
    ).toBeUndefined();
    await control({ action: 'close' });
    await expect(
      launch({ action: 'navigate', url: site }, signal),
    ).rejects.toThrow();
    expect(
      sender.send.mock.calls.filter(([name]) => name === 'browser:reveal'),
    ).toHaveLength(1);
  });

  it('cancels delayed reveals and never adopts a later manual panel', async () => {
    const { service, scope, control } = fixture();
    const launch = service.onDemand(scope.workspaceId, scope.contextId)!;
    const controller = new AbortController();
    const opening = launch(
      { action: 'navigate', url: site },
      controller.signal,
    );
    controller.abort();
    await expect(opening).rejects.toThrow();
    const stale = service.onDemand(scope.workspaceId, scope.contextId)!;
    await control({ action: 'open' });
    await control({ action: 'close' });
    await expect(
      stale({ action: 'navigate', url: site }, new AbortController().signal),
    ).rejects.toThrow();
  });

  it('invalidates a pending reveal when its first panel closes before ready', async () => {
    const { service, scope, sender, control, commit } = fixture();
    const launch = service.onDemand(scope.workspaceId, scope.contextId)!;
    const opening = launch(
      { action: 'navigate', url: site },
      new AbortController().signal,
    );
    const rejected = expect(opening).rejects.toThrow();
    const { requestId } = sender.send.mock.calls[0][1];
    await control({ action: 'open' });
    await control({ action: 'close' });
    const panelId = randomUUID();
    await control({ action: 'open', panelId });
    await control({ action: 'ready', requestId, panelId });
    await control({ ...show, panelId });
    commit(site);
    await rejected;
    expect(service.access(scope.workspaceId, scope.contextId)).toBeUndefined();
  });

  it('automatically shares a committed site and preserves a manual pause across navigation and hiding', async () => {
    const { control, access, commit } = fixture();
    await control({ action: 'open' });
    await control(show);
    await control({ action: 'navigate', url: site });
    expect(access()).toBeUndefined();
    commit(site);
    const first = access()!;
    expect(first).toBeDefined();
    await control({ action: 'bounds', bounds: null });
    expect(access()).toBeUndefined();
    await control(show);
    expect(access()).toBeDefined();
    await expect(first({ action: 'inspect' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await control({ action: 'share', enabled: false, expectedUrl: site });
    expect(access()).toBeUndefined();
    commit(site);
    await control({ action: 'navigate', url: site + 'orders' });
    commit(site + 'orders');
    await control({ action: 'bounds', bounds: null });
    await control(show);
    expect(access()).toBeUndefined();
    await control({
      action: 'share',
      enabled: true,
      expectedUrl: site + 'orders',
    });
    expect(access()).toBeDefined();
  });

  it('offers resume on the original page if a cross-site load is canceled', async () => {
    const { control, access, sender, commit, stopLoading } = fixture();
    await control({ action: 'open' });
    await control(show);
    await control({ action: 'navigate', url: site });
    commit(site);
    await control({ action: 'navigate', url: 'https://example.org/' });
    stopLoading();
    expect(access()).toBeUndefined();
    expect(sender.send.mock.calls.at(-1)?.[1]).toMatchObject({
      url: site,
      shared: false,
      sharingPaused: true,
    });
    await control({ action: 'share', enabled: true, expectedUrl: site });
    expect(access()).toBeDefined();
  });

  it('never transfers automatic access to a redirect destination', async () => {
    const { control, access, commit } = fixture();
    await control({ action: 'open' });
    await control(show);
    await control({ action: 'navigate', url: site });
    commit(site);
    const initial = access()!;
    await control({ action: 'navigate', url: 'https://example.org/' });
    await control(show);
    expect(access()).toBeUndefined();
    commit('https://other.example.org/');
    expect(access()).toBeUndefined();
    await expect(initial({ action: 'inspect' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await control({
      action: 'share',
      enabled: true,
      expectedUrl: 'https://other.example.org/',
    });
    expect(access()).toBeDefined();
  });

  it('checks owner frame, scope, visible panel and exact site origin on every call', async () => {
    const { scope, service, event, control, access, commit } = fixture();
    await expect(
      service.control(
        { ...event, senderFrame: null },
        { ...scope, action: 'open' },
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      control({ action: 'open', workspaceId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await control({ action: 'open' });
    const share = {
      action: 'share',
      enabled: true,
      expectedUrl: 'http://localhost:5173/',
    };
    await expect(control(share)).rejects.toMatchObject({ code: 'conflict' });
    await control(show);
    await control({ action: 'share', enabled: false, expectedUrl: '' });
    await control({ action: 'navigate', url: site });
    commit(site);
    expect(access()).toBeUndefined();
    await expect(
      control({ ...share, panelId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      control({ ...share, expectedUrl: 'http://localhost:8888/' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await control(share);
    expect(service.access(scope.workspaceId, randomUUID())).toBeUndefined();
    expect(service.access(randomUUID(), scope.contextId)).toBeUndefined();

    const run = access()!;
    await expect(
      run({ action: 'navigate', url: '/checkout' }),
    ).resolves.toBeTruthy();
    await expect(
      run({ action: 'navigate', url: 'http://localhost:5174/' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await control({ action: 'bounds', bounds: null });
    expect(access()).toBeUndefined();
    await control(show);
    await control(share);
    await expect(run({ action: 'inspect' })).rejects.toMatchObject({
      code: 'conflict',
    });
    const next = access()!;
    await control({ action: 'close' });
    await expect(next({ action: 'inspect' })).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('discards an unfinished open if its panel closes before authorization resolves', async () => {
    const { control, sender } = fixture();
    const opening = control({ action: 'open' });
    await control({ action: 'close' });
    await opening;
    expect(sender.send).not.toHaveBeenCalled();
    await expect(control({ action: 'clear' })).rejects.toMatchObject({
      code: 'conflict',
    });
  });
});
