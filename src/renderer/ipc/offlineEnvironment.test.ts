import { describe, it, expect, vi } from 'vitest';
import {
  offlineEnvironmentRequest,
  offlineEnvironmentReply,
} from './offlineEnvironment';

const lease = { revision: 999999, token: 'a'.repeat(32) };
const env = [
  [4, 3],
  [3, 2],
  [2, 1],
  [1, 3],
];
const server = { server: 2, args: [0, 3, 3, 1], env };
const mcp = [server, structuredClone(server)];
const prepare = { action: 'prepare', ...lease, mcp };
const reply = {
  version: 1,
  token: 'b'.repeat(32),
  revision: 1000000,
  pending: false,
  env,
  mcp,
};
describe('private Environment contract', () => {
  it('accepts maximal arrays and identical server names, retaining repeated and empty arguments', () => {
    expect(offlineEnvironmentRequest(prepare)).toStrictEqual(prepare);
    expect(
      offlineEnvironmentReply({ action: 'commit', ...lease }, reply),
    ).toStrictEqual(reply);
    expect(offlineEnvironmentReply({ action: 'read' }, reply)).toStrictEqual(
      reply,
    );
    expect(
      offlineEnvironmentRequest({ ...lease, action: 'prepare', reset: true }),
    ).toBeDefined();
  });
  it('does not execute serialization hooks, accessors or admit malformed nested arrays on either path', () => {
    const hook = vi.fn(() => 1);
    for (const invalid of [
      { ...server, args: Array(1) },
      { ...server, args: [1, 2, 3, 0, 0] },
      { ...server, args: [-1] },
      { ...server, args: [0.5] },
      { ...server, args: [4] },
      { ...server, args: Object.assign([1], { extra: true }) },
      { ...server, args: Object.defineProperty([1], '0', { get: hook }) },
      {
        ...server,
        env: [
          [1, 2],
          [1, 1],
        ],
      },
      { ...server, env: [[0, 2]] },
      { ...server, env: [[1, 0]] },
      { ...server, env: [[1, 2, 3]] },
      { ...server, env: [Object.assign([1, 2], { [Symbol()]: true })] },
      {
        ...server,
        env: Object.defineProperty([[1, 2]], 'toJSON', { value: hook }),
      },
      { ...server, server: 3 },
      { ...server, server: '1' },
      { ...server, command: 'inert' },
      Object.defineProperty({ ...server }, 'server', { get: hook }),
      ...[
        'PATH',
        '__proto__',
        '/tmp/sample',
        '$(fixture)',
        'https://invalid.test',
        'token-canary',
      ].map((key) => ({ ...server, env: [[key, 1]] })),
    ]) {
      expect(
        offlineEnvironmentRequest({ ...prepare, mcp: [invalid] }),
      ).toBeUndefined();
      expect(
        offlineEnvironmentReply(
          { action: 'read' },
          { ...reply, mcp: [invalid] },
        ),
      ).toBeUndefined();
    }
    expect(hook).not.toHaveBeenCalled();
  });
  it('accepts exactly one change and ties each acknowledgement to the lease and action', () => {
    for (const invalid of [
      null,
      {},
      { ...prepare, env: [] },
      { ...prepare, reset: true },
      { ...prepare, mcp: [...mcp, server] },
      { ...prepare, revision: NaN },
      { ...prepare, revision: 1000001 },
      { ...prepare, token: 'X'.repeat(32) },
      { ...prepare, action: 'commit' },
      { action: 'prepare', ...lease, reset: false },
      { action: 'read', token: lease.token },
    ])
      expect(offlineEnvironmentRequest(invalid)).toBeUndefined();
    for (const change of [
      { pending: true },
      { version: 2 },
      { token: lease.token },
      { revision: lease.revision },
      { revision: 1000001 },
      { extra: true },
    ])
      expect(
        offlineEnvironmentReply(
          { ...lease, action: 'commit' },
          { ...reply, ...change },
        ),
      ).toBeUndefined();
    expect(
      offlineEnvironmentReply({ action: 'read' }, { ...reply, revision: 0 }),
    ).toBeUndefined();
  });
});
