import ledger from '../../../plans/rust-sidecar-coverage.md?raw';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@shared/errors';
import baseline from '../../../scripts/runtime-parity/baseline.json';
import {
  createTauriRendererTransport,
  DEV_SHELL_BRIDGE_COMMANDS,
} from './transport';

// Keep the daily suite independent of native SQLite. The capture command separately
// checks the service and its persisted state against the same frozen observations.
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({
  invoke,
  Channel: class {
    constructor(readonly onmessage: (frame: unknown) => void) {}
  },
}));

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  invoke.mockReset();
});

it('accounts for the current transport and sidecar routes in the coverage ledger', () => {
  execFileSync(process.execPath, [
    'scripts/runtime-parity/ledger.mjs',
    '--check',
  ]);
});

type Observation = typeof baseline;
type Deliver = (frame: unknown) => void;
interface NativeArgs {
  request: { channel: string; arg?: unknown; payload?: unknown };
  onEvent?: { onmessage: Deliver };
}

async function replay(sample: Observation, allowUnlistedHistory = false) {
  let feed: Deliver | undefined;
  let listed = false;
  const writes: unknown[] = [];
  invoke.mockImplementation(
    async (command: string, { request, onEvent }: NativeArgs) => {
      if (command === DEV_SHELL_BRIDGE_COMMANDS.streamCancel) return true;
      if (command === DEV_SHELL_BRIDGE_COMMANDS.streamStart) {
        if (request.channel === '__harness:workspaceEvents') {
          feed = onEvent?.onmessage;
          return;
        }
        if (request.channel !== 'turn:start' || !onEvent || !feed) {
          throw new Error('Unexpected stream or missing event registration');
        }
        writes.push(request.arg);
        for (const { channel, payload } of sample.events) {
          feed({ t: 'event', event: channel, payload });
        }
        for (const chunk of sample.stream)
          onEvent.onmessage({ t: 'chunk', chunk });
        onEvent.onmessage({ t: 'end' });
        onEvent.onmessage({ t: 'chunk', chunk: sample.stream[0] });
        return;
      }
      if (command !== DEV_SHELL_BRIDGE_COMMANDS.invoke)
        throw new Error('Unexpected command');
      switch (request.channel) {
        case '__harness:runtimeMode':
          return 'synthetic';
        case '__harness:workspaceReviewEnabled':
          return true;
        case 'chat:contexts:list':
          listed = true;
          return sample.contexts;
        case 'chat:history':
          if (!listed && !allowUnlistedHistory)
            throw JSON.stringify(sample.error);
          return sample.response;
        default:
          if (request.channel.startsWith('__harness:')) return false;
          throw new Error('Unexpected operation');
      }
    },
  );
  const client = createTauriRendererTransport();
  await client.getRuntimeMode();
  const selector = { workspaceId: sample.request.workspaceId };
  const events: unknown[] = [];
  const stream: unknown[] = [];
  client.onEvent('workspace:status', (payload) =>
    events.push({ channel: 'workspace:status', payload }),
  );
  const error = await client.invoke('chat:history', selector).then(
    () => null,
    (cause: unknown) => {
      if (!(cause instanceof AppError)) throw cause;
      return { code: cause.code, message: cause.message };
    },
  );
  const contexts = await client.invoke('chat:contexts:list', selector);
  const response = await client.invoke('chat:history', selector);
  await client.subscribeStream('turn:start', sample.request, (chunk) =>
    stream.push(chunk),
  );
  // A completed stream spends this read. No second dispatch until list and history refresh.
  await expect(
    client.subscribeStream('turn:start', sample.request, vi.fn()),
  ).rejects.toMatchObject({ code: 'conflict' });
  return { contexts, response, stream, events, writes, error };
}

// Check cross-layer invariants independently of the snapshot comparator.
async function checkReference(
  sample: Observation,
  allowUnlistedHistory = false,
) {
  const result = await replay(sample, allowUnlistedHistory);
  if (result.error === null) throw new Error('history grant widened');
  if (result.error.code !== 'conflict') throw new Error('wrong denial code');
  expect(result.error.message).toBe('Offline history is unavailable.');
  expect(result.contexts).toStrictEqual(baseline.contexts);
  expect(result.response).toStrictEqual({ turns: [] });
  expect(result.writes).toStrictEqual([baseline.request]);
  expect(result.stream).toStrictEqual(baseline.stream);
  if (result.events.length !== 2)
    throw new Error('missing or extra status event');
  expect(result.events).toStrictEqual(
    ['working', 'needs_attention'].map((status) => ({
      channel: 'workspace:status',
      payload: { workspaceId: sample.request.workspaceId, status },
    })),
  );
  expect(sample.workspace).toStrictEqual({
    id: sample.request.workspaceId,
    status: 'needs_attention',
  });
  if (sample.database.length !== result.writes.length)
    throw new Error('wrong persisted write count');
  expect(sample.database[0]).toMatchObject({
    id: sample.stream[0].turnId,
    context_id: sample.request.contextId,
    status: 'completed',
  });
  expect(
    sample.persisted.map((row) => ({
      turnId: row.turn_id,
      event: JSON.parse(row.payload_json),
    })),
  ).toStrictEqual(
    [
      { kind: 'user_message', text: sample.request.prompt },
      ...sample.stream.slice(1, -1).map((chunk) => chunk.event),
    ].map((event) => ({ turnId: sample.database[0].id, event })),
  );
}

describe('ordinary offline chat reference', () => {
  it('replays the ordered reads, typed denial, status events and one-shot Send through the renderer', async () => {
    await checkReference(baseline);
  });
  it('detects a missing status event', async () => {
    await expect(
      checkReference({ ...baseline, events: baseline.events.slice(1) }),
    ).rejects.toThrow('missing or extra status event');
  });
  it('detects a broadened history grant', async () => {
    await expect(checkReference(baseline, true)).rejects.toThrow(
      'history grant widened',
    );
  });
  it('detects a changed error code across the bridge', async () => {
    await expect(
      checkReference({
        ...baseline,
        error: { ...baseline.error, code: 'internal' },
      }),
    ).rejects.toThrow('wrong denial code');
  });
  it('detects a duplicated persisted write for a single dispatch', async () => {
    await expect(
      checkReference({
        ...baseline,
        database: [...baseline.database, { ...baseline.database[0], idx: 1 }],
      }),
    ).rejects.toThrow('wrong persisted write count');
  });
});

// One shared name can belong to both the command and stream maps.
const deniedSection = ledger.split('## Denied shared channels (')[1];
const denied = [...deniedSection.matchAll(/^`([^`]+)` \| ([^ ]+) \|/gm)];
it('covers every denial listed in the ledger', () => {
  expect(denied.length).toBeGreaterThan(0);
  expect(denied.length).toBe(parseInt(deniedSection, 10));
});

it.each(
  denied.flatMap(([, name, kinds]) =>
    kinds.split('/').map((kind) => ({ name, kind })),
  ),
)(
  'denies $kind $name before crossing the native boundary',
  async ({ name, kind }) => {
    let feed: Deliver | undefined;
    invoke.mockImplementation(
      async (_command: string, { request, onEvent }: NativeArgs) => {
        if (request.channel === '__harness:runtimeMode') return 'synthetic';
        if (request.channel === '__harness:workspaceEvents')
          feed = onEvent?.onmessage;
        if (request.channel === '__harness:workspaceReviewEnabled') return true;
        if (onEvent) onEvent.onmessage({ t: 'end' });
        return false;
      },
    );
    const client = createTauriRendererTransport();
    await client.getRuntimeMode();
    expect(feed).toBeTypeOf('function');
    invoke.mockClear();
    const input = { workspaceId: 'dev-workspace' };
    const listener = vi.fn();
    if (kind === 'Events') {
      client.onEvent(name as never, listener);
      feed?.({ t: 'event', event: name, payload: input });
    } else {
      const pending =
        kind === 'Commands'
          ? client.invoke(name as never, input as never)
          : client.subscribeStream(name as never, input as never, listener);
      await expect(pending).rejects.toMatchObject({ code: 'conflict' });
    }
    expect(listener).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  },
);

it('keeps backend selection and session authority out of ping and stream cancellation', async () => {
  const controller = new AbortController();
  const chunks = vi.fn();
  let deliver: Deliver | undefined;
  invoke.mockImplementation(
    async (method: string, { request, onEvent }: NativeArgs) => {
      if (method === DEV_SHELL_BRIDGE_COMMANDS.streamCancel) return;
      if (request.channel === '__harness:runtimeMode') return 'synthetic';
      if (request.channel.startsWith('__harness:')) return false;
      if (request.channel === 'app:ping') return 'ok';
      if (request.channel === 'pty:open') {
        deliver = onEvent?.onmessage;
        return;
      }
      throw new Error('Unexpected operation');
    },
  );
  const client = createTauriRendererTransport();
  await client.getRuntimeMode();
  invoke.mockClear();
  await expect(client.invoke('app:ping', undefined)).resolves.toBe('ok');
  const arg = { workspaceId: 'dev-workspace' };
  const pending = client.subscribeStream('pty:open', arg, chunks, {
    signal: controller.signal,
  });
  await vi.waitFor(() => expect(deliver).toBeTypeOf('function'));
  const id = invoke.mock.calls[1][1].request.id;
  expect(id).toEqual(expect.any(String));
  controller.abort();
  deliver?.({ t: 'chunk', chunk: { kind: 'data', data: 'late' } });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(chunks).not.toHaveBeenCalled();
  expect(invoke.mock.calls).toEqual([
    [
      DEV_SHELL_BRIDGE_COMMANDS.invoke,
      { request: { channel: 'app:ping', payload: null } },
    ],
    [
      DEV_SHELL_BRIDGE_COMMANDS.streamStart,
      { request: { id, channel: 'pty:open', arg }, onEvent: expect.anything() },
    ],
    [DEV_SHELL_BRIDGE_COMMANDS.streamCancel, { request: { id } }],
  ]);
});

it('preserves synthetic read sentinels, missing rows and typed errors across the renderer bridge', async () => {
  const project = {
    id: 'dev-project',
    name: 'Tauri Development',
    originUrl: 'https://invalid.example/dev-shell.git',
    defaultBranch: 'main',
    repoPath: 'synthetic://dev-shell/project/dev-project',
    createdAt: 100,
  };
  invoke.mockImplementation(
    async (command: string, { request }: NativeArgs) => {
      if (
        command === DEV_SHELL_BRIDGE_COMMANDS.streamStart &&
        request.channel === '__harness:workspaceEvents'
      )
        return;
      if (command !== DEV_SHELL_BRIDGE_COMMANDS.invoke)
        throw new Error('Unexpected command');
      switch (request.channel) {
        case '__harness:runtimeMode':
          return 'synthetic';
        case 'project:list':
          expect(request.payload).toBeNull();
          return [project];
        case 'workspace:get':
          if ((request.payload as { id: string }).id === 'missing') return null;
          throw JSON.stringify({
            __appError: true,
            code: 'invalid_input',
            message: 'invalid read-model request',
          });
        default:
          if (request.channel.startsWith('__harness:')) return false;
          throw new Error('Unexpected request');
      }
    },
  );
  const client = createTauriRendererTransport();
  await client.getRuntimeMode();
  await expect(client.invoke('project:list', undefined)).resolves.toStrictEqual(
    [project],
  );
  await expect(
    client.invoke('workspace:get', { id: 'missing' }),
  ).resolves.toBeNull();
  await expect(
    client.invoke('workspace:get', { id: ' dev-workspace' }),
  ).rejects.toMatchObject({
    code: 'invalid_input',
    message: 'invalid read-model request',
  });
});
