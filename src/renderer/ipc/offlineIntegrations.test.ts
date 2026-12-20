import { describe, it, expect, vi } from 'vitest';
import {
  offlineIntegrationsRequest,
  offlineIntegrationsReply,
  acceptsIntegrationAction,
  type OfflineIntegrationsState,
} from './offlineIntegrations';

const read = { action: 'read' } as const;
const lease = { revision: 7, token: 'a'.repeat(32) };
const sample = { ...lease, action: 'sample', sample: 3 } as const;
const state: OfflineIntegrationsState = {
  version: 1,
  ...lease,
  status: 2,
  pending: false,
};
const reply = { ...state, revision: 8, token: 'b'.repeat(32), status: 3 };

describe('private Integrations contract', () => {
  it('bounds the largest compact frames and separates valid encoding from exhaustion', () => {
    const maximal = { ...sample, revision: 1_000_000 };
    const last = { ...reply, revision: 1_000_000 };
    expect(JSON.stringify(maximal)).toHaveLength(92);
    expect(JSON.stringify(last)).toHaveLength(102);
    expect(offlineIntegrationsRequest(maximal)).toStrictEqual(maximal);
    expect(offlineIntegrationsReply(read, last)).toStrictEqual(last);
    const full = { ...state, revision: 1_000_000 };
    expect(acceptsIntegrationAction(full, maximal)).toBe(false);
    for (const action of ['begin', 'refresh', 'logout'] as const)
      expect(
        acceptsIntegrationAction(full, {
          action,
          revision: full.revision,
          token: full.token,
        }),
      ).toBe(action === 'refresh');
    expect(
      offlineIntegrationsReply({ ...sample, revision: 999999 }, last, {
        ...state,
        revision: 999999,
      }),
    ).toStrictEqual(last);
  });

  it('rejects extra, inherited, hidden, nested and executable fields without calling hooks', () => {
    const hook = vi.fn(() => 0);
    for (const frame of [sample, reply]) {
      for (const invalid of [
        null,
        undefined,
        [],
        [frame],
        JSON.stringify(frame),
        Object.assign(Object.create({ provider: 'inert' }), frame),
        { ...frame, site: 'inert' },
        { ...frame, email: 'inert' },
        { ...frame, token: { value: lease.token } },
        { ...frame, [Symbol()]: 0 },
        { ...frame, toJSON: hook },
        Object.defineProperty({ ...frame }, 'hidden', { value: true }),
        Object.defineProperty({ ...frame }, 'revision', { enumerable: false }),
        ...Object.keys(frame).map((key) =>
          Object.defineProperty({ ...frame }, key, { get: hook }),
        ),
        new Proxy(frame, {
          ownKeys() {
            throw Error('canary');
          },
        }),
        ...[
          -1,
          -0,
          1.5,
          NaN,
          Infinity,
          1000001,
          Number.MAX_SAFE_INTEGER + 1,
          '7',
          true,
        ].map((revision) => ({ ...frame, revision })),
        ...[
          'a'.repeat(31),
          'a'.repeat(33),
          'A'.repeat(32),
          'x'.repeat(32),
          'a'.repeat(513),
          'a'.repeat(31) + '\n',
        ].map((token) => ({ ...frame, token })),
      ]) {
        if (frame === sample)
          expect(offlineIntegrationsRequest(invalid)).toBeUndefined();
        else expect(offlineIntegrationsReply(read, invalid)).toBeUndefined();
      }
    }
    expect(hook).not.toHaveBeenCalled();
  });
  it('requires exact action-specific fields and rejects a direct connection sample', () => {
    expect(offlineIntegrationsRequest(read)).toStrictEqual(read);
    for (const action of ['refresh', 'begin', 'cancel', 'complete', 'logout']) {
      const req = { action, ...lease };
      expect(offlineIntegrationsRequest(req)).toStrictEqual(req);
      for (const invalid of [
        { action },
        { ...req, sample: undefined },
        { ...req, sample: 1 },
        { action, revision: 0 },
        { action, token: lease.token },
      ])
        expect(offlineIntegrationsRequest(invalid)).toBeUndefined();
    }
    for (const code of [0, 1, 2, 3])
      expect(
        offlineIntegrationsRequest({ ...sample, sample: code }),
      ).toStrictEqual({ ...sample, sample: code });
    for (const invalid of [
      { ...read, ...lease },
      { ...read, sample: 0 },
      { ...lease, action: 'login' },
      { ...lease, action: 'sample' },
      ...[-1, -0, 1.5, 4, NaN, '1', [1], null].map((code) => ({
        ...sample,
        sample: code,
      })),
    ])
      expect(offlineIntegrationsRequest(invalid)).toBeUndefined();
  });
  it('validates response shape, freshness, revision and action-specific state', () => {
    for (const change of [
      { version: 2 },
      { pending: true },
      { pending: 0 },
      { status: 5 },
      { status: '3' },
      { status: 1.5 },
      { revision: 0 },
      { status: -0 },
    ])
      expect(
        offlineIntegrationsReply(read, { ...reply, ...change }),
      ).toBeUndefined();
    for (const change of [
      { revision: 7 },
      { revision: 9 },
      { status: 2 },
      { status: 4 },
      { token: lease.token },
    ])
      expect(
        offlineIntegrationsReply(sample, { ...reply, ...change }, state),
      ).toBeUndefined();
    for (const change of [
      { revision: 6 },
      { revision: 7, status: 4 },
      { token: lease.token },
    ])
      expect(
        offlineIntegrationsReply(read, { ...reply, ...change }, state),
      ).toBeUndefined();
    expect(offlineIntegrationsReply(sample, reply, state)).toStrictEqual(reply);
  });
  it.each([
    [0, false, ['refresh', 'begin', 'sample']],
    [1, false, ['refresh', 'sample']],
    [2, false, ['refresh', 'begin', 'sample']],
    [3, false, ['refresh', 'begin', 'sample']],
    [4, false, ['refresh', 'begin', 'logout']],
    [0, true, ['cancel', 'complete']],
    [2, true, ['cancel', 'complete']],
    [3, true, ['cancel', 'complete']],
    [4, true, ['cancel', 'complete']],
  ] as const)(
    'limits status %i pending %s to the correct actions',
    (status, pending, allowed) => {
      const current = { ...state, status, pending };
      for (const action of [
        'refresh',
        'begin',
        'sample',
        'cancel',
        'complete',
        'logout',
      ] as const) {
        const request =
          action === 'sample'
            ? { ...sample, sample: status === 0 ? (1 as const) : (0 as const) }
            : { action, ...lease };
        expect(acceptsIntegrationAction(current, request)).toBe(
          allowed.some((a) => a === action),
        );
        expect(
          acceptsIntegrationAction(current, { ...request, revision: 6 }),
        ).toBe(false);
        expect(
          acceptsIntegrationAction(current, { ...request, token: reply.token }),
        ).toBe(false);
        expect(acceptsIntegrationAction(undefined, request)).toBe(false);
      }
      if (status !== 4)
        expect(
          acceptsIntegrationAction(current, { ...sample, sample: status }),
        ).toBe(false);
    },
  );
});
