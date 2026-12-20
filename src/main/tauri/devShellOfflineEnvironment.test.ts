import { readFile } from 'node:fs/promises';
import { describe, it, expect, onTestFinished, vi } from 'vitest';
import { offlineEnvironmentProfile } from '../../test/tauriOfflineEnvironment';
import { EffectiveSettingsSchema } from '../settings/schema';
import {
  DevShellOfflineEnvironment,
  parseOfflineEnvironment,
} from './devShellOfflineEnvironment';

const owner = 'main:1';
const read = { action: 'read' };
const empty = { version: 1, revision: 0, env: [], mcp: [], pending: false };
const conflict = { code: 'conflict' };
const env = [
  [4, 1],
  [3, 2],
  [2, 3],
  [1, 1],
];
const server = { server: 2, args: [3, 0, 2, 3], env };
const mcp = [server, structuredClone(server)];
type Lease = { revision: number; token: string };
function request(
  action: string,
  { revision, token }: Lease,
  proposal: object = {},
) {
  return { action, revision, token, ...proposal };
}
async function launch() {
  const profile = await offlineEnvironmentProfile();
  const open = () => {
    const session = new DevShellOfflineEnvironment(
      profile.root,
      profile.digest,
    );
    onTestFinished(() => session.close());
    return session;
  };
  const session = open();
  const send = (payload: unknown, source = owner) =>
    session.request(source, payload);
  const prepare = (state: Lease, patch: object = { env }) =>
    send(request('prepare', state, patch));
  const save = async (state: Lease, patch: object) =>
    send(request('commit', await prepare(state, patch)));
  return { ...profile, open, session, send, prepare, save };
}

describe('Environment catalog boundary', () => {
  it('separates Electron schema acceptance from authorization to submit commands or free text', () => {
    const reference = {
      env: { SAMPLE: 'inert' },
      mcp: [
        {
          name: 'demo',
          command: 'inert',
          args: ['one two', '', 'one two'],
          env: { SAMPLE: 'inert' },
        },
      ],
    };
    expect(EffectiveSettingsSchema.parse(reference)).toMatchObject(reference);
    const lease = { revision: 0, token: '1'.repeat(32) };
    for (const invalid of [
      { env: reference.env },
      { mcp: reference.mcp },
      { mcp: [{ ...server, command: 'inert' }] },
    ])
      expect(
        parseOfflineEnvironment(request('prepare', lease, invalid)),
      ).toBeUndefined();
  });
  it('refuses hostile nested objects without calling hooks or reading inherited fields', () => {
    const hook = vi.fn(() => 1);
    const prepare = request('prepare', { revision: 0, token: 'a'.repeat(32) });
    for (const invalid of [
      Object.create(prepare),
      Object.defineProperty({ ...prepare, env }, 'toJSON', { value: hook }),
      Object.defineProperty({ ...prepare }, 'env', {
        enumerable: true,
        get: hook,
      }),
      { ...prepare, env: [Object.defineProperty([1, 2], '1', { get: hook })] },
      { ...prepare, env: Object.assign([[1, 2]], { [Symbol.iterator]: hook }) },
      { ...prepare, env: Array(1) },
      { ...prepare, env: [[1, 2, 3]] },
      { ...prepare, mcp: [new Proxy(server, { get: hook })] },
      {
        ...prepare,
        mcp: [{ ...server, args: Object.assign([0], { extra: 0 }) }],
      },
      {
        ...prepare,
        mcp: [Object.defineProperty({ ...server }, 'server', { get: hook })],
      },
    ])
      expect(parseOfflineEnvironment(invalid)).toBeUndefined();
    expect(hook).not.toHaveBeenCalled();
  });
});

describe.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
  'private Environment lifecycle',
  () => {
    it('saves maximal ordered collections independently, snapshots requests and replies and resets both', async () => {
      const { send, prepare, save, open, session, a, b } = await launch();
      const start = await send(read);
      expect(start).toStrictEqual({
        ...empty,
        token: expect.stringMatching(/^[a-f0-9]{32}$/),
      });
      const draft = structuredClone(env);
      const inflight = prepare(start, { env: draft });
      draft[0][1] = 2;
      const pending = await inflight;
      expect(pending).toMatchObject({ ...empty, pending: true });
      for (const path of [a, b]) expect(await readFile(path, 'utf8')).toBe('');
      const first = await send(request('commit', pending));
      expect(first).toMatchObject({ ...empty, revision: 1, env });
      first.env.length = 0;
      const proposal = await prepare(first, { mcp });
      expect(proposal.env).toEqual(env);
      proposal.env[0][1] = 3;
      const second = await send(request('commit', proposal));
      expect(second).toMatchObject({ ...empty, revision: 2, env, mcp });
      expect(
        new Set(
          [start, pending, first, proposal, second].map((row) => row.token),
        ).size,
      ).toBe(5);
      expect(Buffer.byteLength(JSON.stringify(second))).toBeLessThanOrEqual(
        512,
      );
      const third = await save(second, { env: [[1, 2]] });
      expect(third).toMatchObject({
        ...empty,
        revision: 3,
        env: [[1, 2]],
        mcp,
      });
      const fourth = await save(third, { reset: true });
      expect(fourth).toMatchObject({ ...empty, revision: 4 });
      session.close();
      expect(await open().request(owner, read)).toMatchObject({
        ...empty,
        revision: 4,
      });
    });

    it('returns only a fixed typed error for invalid selectors and never touches the slots', async () => {
      const { send, a, b } = await launch();
      const start = await send(read);
      const prepare = request('prepare', start);
      const badServers = [
        { ...server, args: [0, 1, 2, 3, 0] },
        { ...server, args: [4] },
        { ...server, args: [-0] },
        { ...server, args: [-1] },
        { ...server, server: 0 },
        { ...server, server: 3 },
        { ...server, server: '1' },
        {
          ...server,
          env: [
            [1, 2],
            [1, 3],
          ],
        },
        { ...server, env: [[1, 4]] },
        { ...server, command: 'invalid-canary' },
        { ...server, path: '/tmp/invalid-canary' },
      ];
      for (const payload of [
        null,
        {},
        [],
        { ...read, owner },
        { ...read, projectId: 'dev-project' },
        prepare,
        { ...prepare, env, mcp },
        { ...prepare, reset: false },
        { ...prepare, env, reset: true },
        { ...prepare, mcp: [...mcp, server] },
        ...badServers.map((entry) => ({ ...prepare, mcp: [entry] })),
        ...[
          0,
          5,
          NaN,
          1.5,
          '1',
          'PATH',
          '__proto__',
          '$(invalid-canary)',
          'https://invalid.test',
          'x'.repeat(513),
        ].map((key) => ({ ...prepare, env: [[key, 1]] })),
        ...[-1, -0, 0.5, 1000000, Number.MAX_SAFE_INTEGER + 1].map(
          (revision) => ({ ...prepare, revision, env }),
        ),
        { ...prepare, env, token: 'A'.repeat(32) },
        { ...prepare, env, token: '1'.repeat(33) },
        {
          ...prepare,
          env: [
            [1, 1],
            [1, 2],
          ],
        },
        { ...prepare, env: [[1, 0]] },
      ])
        await expect(send(payload)).rejects.toMatchObject({
          code: 'invalid_input',
          message: 'Invalid offline configuration request.',
        });
      for (const path of [a, b]) expect(await readFile(path, 'utf8')).toBe('');
    });

    it('rejects no-op, stale, unprepared and simultaneous replacements without reviving consumed tokens', async () => {
      const { send, prepare } = await launch();
      for (const patch of [{ env: [] }, { mcp: [] }, { reset: true }])
        await expect(prepare(await send(read), patch)).rejects.toMatchObject(
          conflict,
        );
      const old = await send(read);
      const fresh = await send(read);
      await expect(prepare(old)).rejects.toMatchObject(conflict);
      await expect(send(request('commit', fresh))).rejects.toMatchObject(
        conflict,
      );
      const [pending] = await Promise.all([
        prepare(fresh),
        expect(prepare(fresh, { mcp })).rejects.toMatchObject(conflict),
      ]);
      await expect(prepare(pending, { mcp })).rejects.toMatchObject(conflict);
      const commit = request('commit', pending);
      const results = await Promise.allSettled([send(commit), send(commit)]);
      expect(results.map((item) => item.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      await expect(send(request('cancel', pending))).rejects.toMatchObject(
        conflict,
      );
      const current = await send(read);
      expect(current).toMatchObject({ ...empty, revision: 1, env });
      await expect(
        prepare({ ...current, revision: 0 }, { mcp }),
      ).rejects.toMatchObject(conflict);
      await expect(prepare(current)).rejects.toMatchObject(conflict);
      expect(await send(read)).toMatchObject({ ...empty, revision: 1, env });
    });

    it.each(['cancel', 'refresh', 'retire', 'close'])(
      'supersedes an in-flight commit with %s and never replays after restart',
      async (action) => {
        const { send, prepare, session, open, a, b } = await launch();
        const pending = await prepare(await send(read));
        const commit = request('commit', pending);
        const late = expect(send(commit)).rejects.toMatchObject(conflict);
        if (action === 'cancel') {
          const cancel = request('cancel', pending);
          const result = send(cancel);
          await expect(send(cancel)).rejects.toMatchObject(conflict);
          expect(await result).toMatchObject(empty);
        }
        if (action === 'refresh') expect(await send(read)).toMatchObject(empty);
        if (action === 'retire') session.retire(owner);
        if (action === 'close') session.close();
        await late;
        await expect(send(commit)).rejects.toMatchObject(conflict);
        if (action === 'retire' || action === 'close')
          await expect(send(read)).rejects.toMatchObject(conflict);
        session.close();
        const restarted = open();
        await expect(restarted.request(owner, commit)).rejects.toMatchObject(
          conflict,
        );
        expect(await restarted.request(owner, read)).toMatchObject(empty);
        for (const path of [a, b])
          expect(await readFile(path, 'utf8')).toBe('');
      },
    );

    it('recovers the committed successor exactly once when acknowledgement is lost', async () => {
      const { send, prepare, session, open } = await launch();
      const pending = await prepare(await send(read));
      const commit = request('commit', pending);
      await expect(
        session.request(owner, commit, () => {
          throw Error('lost');
        }),
      ).rejects.toMatchObject(conflict);
      await expect(send(commit)).rejects.toMatchObject(conflict);
      expect(await send(read)).toMatchObject({ ...empty, revision: 1, env });
      session.close();
      expect(await open().request(owner, read)).toMatchObject({
        ...empty,
        revision: 1,
        env,
      });
    });

    it('expires pending and blocked actions without sleeping or retaining a timer after close', async () => {
      const { send, prepare, session } = await launch();
      vi.useFakeTimers({
        toFake: ['performance', 'setTimeout', 'clearTimeout'],
      });
      try {
        const pending = await prepare(await send(read));
        vi.advanceTimersByTime(120000);
        await expect(send(request('commit', pending))).rejects.toMatchObject(
          conflict,
        );
        const next = await prepare(await send(read));
        const commit = send(request('commit', next));
        vi.advanceTimersByTime(4000);
        await expect(commit).rejects.toMatchObject(conflict);
        expect(await send(read)).toMatchObject(empty);
        await prepare(await send(read));
        session.close();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('refuses cross-launch and foreign-feed leases even with two valid outstanding proposals', async () => {
      const [left, right] = await Promise.all([launch(), launch()]);
      for (const source of [
        'main',
        'main:0',
        'main:01',
        'foreign:1',
        'main:9007199254740992',
      ])
        await expect(left.send(read, source)).rejects.toMatchObject(conflict);
      const [one, two] = await Promise.all([
        left.prepare(await left.send(read)),
        right.prepare(await right.send(read), { mcp }),
      ]);
      await expect(left.send(request('commit', two))).rejects.toMatchObject(
        conflict,
      );
      await expect(right.send(request('cancel', one))).rejects.toMatchObject(
        conflict,
      );
      await expect(
        left.send(request('commit', one), 'main:2'),
      ).rejects.toMatchObject(conflict);
      await left.send(read, 'main:2');
      await expect(left.send(request('commit', one))).rejects.toMatchObject(
        conflict,
      );
      expect(await right.send(request('commit', two))).toMatchObject({
        ...empty,
        revision: 1,
        mcp,
      });
      expect(await left.send(read, 'main:2')).toMatchObject(empty);
    });
  },
);
