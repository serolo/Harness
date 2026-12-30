import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffQuery, DiffSet, FileDiff } from '@shared/review';
import { createTauriRendererTransport } from './transport';

const wire = vi.hoisted(() => ({
  request: vi.fn(),
  mode: 'synthetic' as unknown,
  review: true as unknown,
  events: [] as Array<(frame: unknown) => void>,
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (
    command: string,
    args: { request: { channel: string; payload?: unknown } },
  ) => {
    if (command !== 'dev_shell_invoke') return;
    const { channel } = args.request;
    if (channel === '__harness:runtimeMode') return wire.mode;
    if (channel === '__harness:workspaceReviewEnabled') return wire.review;
    if (channel.startsWith('__harness:')) return false;
    return wire.request(args.request);
  },
  Channel: class {
    constructor(handler: (frame: unknown) => void) {
      wire.events.push(handler);
    }
  },
}));

const workspaceId = 'dev-workspace';
const path = 'README.md';
const query: DiffQuery = {
  workspaceId,
  targetRef: 'main',
  scope: { kind: 'uncommitted' },
};
const file = { ...query, path };
const row = {
  path,
  oldPath: null,
  change: 'modified',
  additions: 2,
  deletions: 0,
} as const;
const value: DiffSet = { baseRef: 'HEAD', headRef: 'HEAD', files: [row] };
const original = '# Disposable Tauri development workspace';
const patch: FileDiff = {
  path,
  oldContent: original + '\n',
  newContent: original + '\n\nTracked comparison edit.\n',
  hunks: [
    {
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 3,
      lines: [' ' + original, '+', '+Tracked comparison edit.'],
    },
  ],
};
const listing = { list: 41, value };
const selection = { list: 41, value: patch };
const denied = { code: 'conflict' };

function pendingReply() {
  let resolve!: (v: unknown) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { resolve, reject, promise };
}
function connect() {
  const transport = createTauriRendererTransport();
  const invoke = transport.invoke.bind(transport) as (
    channel: string,
    arg: unknown,
  ) => Promise<unknown>;
  return { transport, invoke };
}
beforeEach(() => {
  wire.request.mockReset();
  wire.events.length = 0;
  wire.mode = 'synthetic';
  wire.review = true;
  vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(
    '00000000-0000-4000-8000-000000000056',
  );
});
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.restoreAllMocks();
});

describe('ordinary combined read permissions', () => {
  it('captures even the nested scope before discovery, sends private list evidence and strips it on both replies', async () => {
    const mode = pendingReply();
    wire.mode = mode.promise;
    const { invoke, transport } = connect();
    const mutable = { ...query, scope: { kind: 'uncommitted' } };
    wire.request
      .mockResolvedValueOnce(listing)
      .mockResolvedValueOnce(selection);
    const first = invoke('diff:query', mutable);
    mutable.targetRef = 'foreign';
    mutable.scope.kind = 'all';
    mode.resolve('synthetic');
    await expect(first).resolves.toStrictEqual(value);
    expect(transport.disposableWorkspaceReview).toBe(true);
    expect(transport.disposableFixtureDiff).toBeUndefined();
    const arg = { ...file, scope: { ...file.scope } };
    const preview = invoke('diff:fileQuery', arg);
    arg.path = 'other';
    await expect(preview).resolves.toStrictEqual(patch);
    expect(wire.request.mock.calls).toStrictEqual([
      [{ channel: 'diff:query', payload: query }],
      [{ channel: 'diff:fileQuery', payload: { arg: file, list: 41 } }],
    ]);
  });
  it.each([
    ['synthetic', false],
    ['synthetic', 'true'],
    ['imported-read-only', true],
    ['imported-repository-read-only', true],
  ])(
    'cannot acquire a combined listing in %s with grant %j',
    async (mode, review) => {
      wire.mode = mode;
      wire.review = review;
      const { invoke } = connect();
      await expect(invoke('diff:query', query)).rejects.toMatchObject(denied);
      await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(
        denied,
      );
      expect(wire.request).not.toHaveBeenCalled();
    },
  );
  it('requires own enumerable data fields and refuses scope, revision, owner and route substitutions', async () => {
    const { invoke } = connect();
    const getter = vi.fn(() => 'uncommitted');
    for (const arg of [
      null,
      { ...query, workspaceId: 'another' },
      { ...query, targetRef: 'HEAD' },
      { ...query, scope: { kind: 'commit', sha: 'a'.repeat(40) } },
      { ...query, scope: { kind: 'all' } },
      { ...query, scope: { ...query.scope, sha: '' } },
      { ...query, scope: Object.create(query.scope) },
      {
        ...query,
        scope: Object.defineProperty({}, 'kind', {
          enumerable: true,
          get: getter,
        }),
      },
      {
        ...query,
        scope: Object.defineProperty({}, 'kind', { value: 'uncommitted' }),
      },
      { ...query, [Symbol('ignored')]: true },
      { ...query, list: 41 },
      file,
    ])
      await expect(invoke('diff:query', arg)).rejects.toMatchObject(denied);
    for (const channel of [
      'diff:menu',
      'diff:get',
      'diff:file',
      'diff:commits',
      'git:stage',
      'git:unstage',
    ]) {
      await expect(invoke(channel, { workspaceId })).rejects.toMatchObject(
        denied,
      );
    }
    expect(getter).not.toHaveBeenCalled();
    expect(wire.request).not.toHaveBeenCalled();
  });
  it('requires a current nonempty list, even when Files has already listed README.md', async () => {
    const { invoke } = connect();
    const entry = { path, name: path, kind: 'file' };
    wire.request
      .mockResolvedValueOnce([entry])
      .mockResolvedValueOnce({ list: 1, value: { ...value, files: [] } });
    await invoke('workspace:listDirectory', { workspaceId, path: '' });
    await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(denied);
    await expect(invoke('diff:query', query)).resolves.toEqual({
      ...value,
      files: [],
    });
    await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(denied);
    expect(wire.request).toHaveBeenCalledTimes(2);
  });
  it('never forwards a nonmember path, alias, forged ticket or changed selector', async () => {
    const { invoke } = connect();
    let list = 0;
    wire.request.mockImplementation(async () => ({ list: ++list, value }));
    for (const request of [
      ...[
        'alpha.txt',
        'readme.md',
        '../README.md',
        '/README.md',
        '.git',
        'sub\\README.md',
        'README.md\0',
      ].map((path) => ({ ...file, path })),
      { ...file, scope: { kind: 'all' } },
      { ...file, targetRef: 'other' },
      { ...file, workspaceId: 'other' },
      { ...file, list: 41 },
      { arg: file, list: 41 },
    ]) {
      await expect(invoke('diff:query', query)).resolves.toEqual(value);
      await expect(invoke('diff:fileQuery', request)).rejects.toMatchObject(
        denied,
      );
    }
    expect(
      wire.request.mock.calls.every(
        ([request]) => request.channel === 'diff:query',
      ),
    ).toBe(true);
  });

  it('denies malformed private list replies without granting preview authority', async () => {
    const { invoke } = connect();
    let attempt = 0;
    for (const bad of [
      null,
      value,
      { list: 0, value },
      { list: 1.5, value },
      { list: Number.MAX_SAFE_INTEGER + 1, value },
      { ...listing, private: true },
      ...[
        { ...value, headRef: 'main' },
        { ...value, baseRef: 'main' },
        { ...value, files: [row, row] },
        { ...value, files: [{ ...row, path: '../outside' }] },
        { ...value, files: [{ ...row, additions: -1 }] },
        { ...value, files: [{ ...row, change: 'unknown' }] },
        { ...value, files: [{ ...row, private: true }] },
      ].map((value) => ({ list: 41, value })),
    ]) {
      wire.request.mockResolvedValueOnce(bad);
      await expect(invoke('diff:query', query)).rejects.toMatchObject(denied);
      expect(wire.request).toHaveBeenCalledTimes(++attempt);
      await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(
        denied,
      );
    }
    expect(
      wire.request.mock.calls.every(
        ([request]) => request.channel === 'diff:query',
      ),
    ).toBe(true);
  });
  it('denies wrong-list, wrong-path, malformed or unbounded private preview replies', async () => {
    const { invoke } = connect();
    let list = 1;
    for (const bad of [
      { list: 100, value: patch },
      ...[
        { ...patch, path: 'alpha.txt' },
        { ...patch, private: true },
        { ...patch, oldContent: 'x\0' },
        { ...patch, newContent: 'é'.repeat(32769) },
        { ...patch, hunks: [{ ...patch.hunks[0], newLines: -1 }] },
        { ...patch, hunks: Array(257).fill(patch.hunks[0]) },
      ].map((value, i) => ({ list: i + 2, value })),
    ]) {
      wire.request
        .mockResolvedValueOnce({ list: list++, value })
        .mockResolvedValueOnce(bad);
      await invoke('diff:query', query);
      await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(
        denied,
      );
    }
  });
  it('retires an existing list immediately on Refresh even if Refresh fails, preserving Files', async () => {
    const { invoke } = connect();
    const refresh = pendingReply();
    wire.request
      .mockResolvedValueOnce([{ path, name: path, kind: 'file' }])
      .mockResolvedValueOnce(listing)
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce({ path, content: patch.newContent });
    await invoke('workspace:listDirectory', { workspaceId, path: '' });
    await invoke('diff:query', query);
    const pending = invoke('diff:query', query);
    await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(denied);
    refresh.reject(new Error('sensitive-canary'));
    await expect(pending).rejects.toMatchObject(denied);
    await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(denied);
    await expect(
      invoke('workspace:readFile', { workspaceId, path }),
    ).resolves.toEqual({ path, content: patch.newContent });
    expect(wire.request).toHaveBeenCalledTimes(4);
  });
  it('does not let a late success from an older list overwrite the new same-path grant', async () => {
    const { invoke } = connect();
    const old = pendingReply();
    wire.request
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ list: 42, value })
      .mockResolvedValueOnce({ list: 42, value: patch });
    const pending = expect(invoke('diff:query', query)).rejects.toMatchObject(
      denied,
    );
    await vi.waitFor(() => expect(wire.request).toHaveBeenCalledOnce());
    await invoke('diff:query', query);
    old.resolve(listing);
    await pending;
    await expect(invoke('diff:fileQuery', file)).resolves.toEqual(patch);
    expect(wire.request).toHaveBeenLastCalledWith({
      channel: 'diff:fileQuery',
      payload: { arg: file, list: 42 },
    });
  });
  it('drops a superseded same-path preview and keeps the latest accepted selection', async () => {
    const { invoke } = connect();
    const old = pendingReply();
    wire.request
      .mockResolvedValueOnce(listing)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue(selection);
    await invoke('diff:query', query);
    const pending = invoke('diff:fileQuery', file);
    await vi.waitFor(() => expect(wire.request).toHaveBeenCalledTimes(2));
    await expect(invoke('diff:fileQuery', file)).resolves.toEqual(patch);
    old.resolve(selection);
    await expect(pending).rejects.toMatchObject(denied);
    await expect(invoke('diff:fileQuery', file)).resolves.toEqual(patch);
  });
  it.each(['pagehide', 'workspace:archived', 'workspace:updated'])(
    'revokes in-flight and future previews on %s',
    async (event) => {
      const { invoke } = connect();
      const old = pendingReply();
      wire.request
        .mockResolvedValueOnce(listing)
        .mockReturnValueOnce(old.promise);
      await invoke('diff:query', query);
      const pending = invoke('diff:fileQuery', file);
      await vi.waitFor(() => expect(wire.request).toHaveBeenCalledTimes(2));
      if (event === 'pagehide') window.dispatchEvent(new Event('pagehide'));
      else wire.events[0]!({ t: 'event', event, payload: { workspaceId } });
      old.resolve(selection);
      await expect(pending).rejects.toMatchObject(denied);
      await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(
        denied,
      );
      expect(wire.request).toHaveBeenCalledTimes(2);
    },
  );
});

describe('private sidecar exit while Combined is open', () => {
  function mounted() {
    const { transport, invoke } = connect();
    const interrupted = vi.fn();
    transport.bindCombinedReview(interrupted);
    const retire = (n: number) => wire.events[0]!({ retiredCombinedList: n });
    return { invoke, interrupted, retire };
  }

  it.each(['list', 'preview'])(
    'clears the displayed %s and rejects further previews until explicit Refresh',
    async (view) => {
      const { invoke, interrupted, retire } = mounted();
      wire.request.mockResolvedValueOnce(listing).mockResolvedValue(selection);
      await invoke('diff:query', query);
      if (view === 'preview') await invoke('diff:fileQuery', file);
      const count = wire.request.mock.calls.length;
      retire(41);
      retire(41);
      expect(interrupted).toHaveBeenCalledOnce();
      expect(interrupted).toHaveBeenCalledWith();
      await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(
        denied,
      );
      expect(wire.request).toHaveBeenCalledTimes(count);
      wire.request
        .mockResolvedValueOnce({ list: 42, value })
        .mockResolvedValueOnce({ list: 42, value: patch });
      await expect(invoke('diff:query', query)).resolves.toEqual(value);
      await expect(invoke('diff:fileQuery', file)).resolves.toEqual(patch);
    },
  );

  it.each(['diff:query', 'diff:fileQuery'])(
    'cannot resurrect a retired %s when the exit frame overtakes its reply',
    async (channel) => {
      const { invoke, retire } = mounted();
      const late = pendingReply();
      const preview = channel === 'diff:fileQuery';
      if (preview) {
        wire.request.mockResolvedValueOnce(listing);
        await invoke('diff:query', query);
      }
      wire.request.mockReturnValueOnce(late.promise);
      const pending = invoke(channel, preview ? file : query);
      await vi.waitFor(() =>
        expect(wire.request).toHaveBeenCalledTimes(preview ? 2 : 1),
      );
      retire(43);
      retire(40);
      late.resolve(preview ? selection : listing);
      await expect(pending).rejects.toMatchObject(denied);
      await expect(invoke('diff:fileQuery', file)).rejects.toMatchObject(
        denied,
      );
      expect(wire.request).toHaveBeenCalledTimes(preview ? 2 : 1);
      wire.request.mockResolvedValueOnce({ list: 43, value });
      await expect(invoke('diff:query', query)).rejects.toMatchObject(denied);
    },
  );

  it('does not retire a newer pending or accepted refresh on a delayed exit frame', async () => {
    const { invoke, interrupted, retire } = mounted();
    const newer = pendingReply();
    wire.request
      .mockResolvedValueOnce(listing)
      .mockReturnValueOnce(newer.promise)
      .mockResolvedValue({ list: 44, value: patch });
    await invoke('diff:query', query);
    const pending = invoke('diff:query', query);
    await vi.waitFor(() => expect(wire.request).toHaveBeenCalledTimes(2));
    retire(41);
    newer.resolve({ list: 44, value });
    await expect(pending).resolves.toEqual(value);
    retire(43);
    await expect(invoke('diff:fileQuery', file)).resolves.toEqual(patch);
    expect(interrupted).not.toHaveBeenCalled();
    retire(44);
    expect(interrupted).toHaveBeenCalledOnce();
  });

  it('ignores forged, non-data and unsafe retirement frames without invoking accessors', async () => {
    const { invoke, interrupted } = mounted();
    wire.request.mockResolvedValueOnce(listing).mockResolvedValue(selection);
    await invoke('diff:query', query);
    const getter = vi.fn(() => 41);
    for (const frame of [
      ...[0, -1, 41.5, '41', Number.MAX_SAFE_INTEGER + 1, Infinity, null].map(
        (retiredCombinedList) => ({ retiredCombinedList }),
      ),
      { retiredCombinedList: 41, workspaceId },
      Object.create({ retiredCombinedList: 41 }),
      Object.defineProperty({}, 'retiredCombinedList', {
        enumerable: true,
        get: getter,
      }),
      Object.defineProperty({}, 'retiredCombinedList', { value: 41 }),
    ])
      wire.events[0]!(frame);
    expect(getter).not.toHaveBeenCalled();
    expect(interrupted).not.toHaveBeenCalled();
    await expect(invoke('diff:fileQuery', file)).resolves.toEqual(patch);
  });
});
