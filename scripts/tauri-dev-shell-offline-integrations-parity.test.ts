import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareIndependent } from '../spikes/tauri-dev-shell/offline-integrations-rs/independent.mjs';
import { loadReplay } from '../spikes/tauri-dev-shell/offline-integrations-rs/reference.mjs';
import { createIntegrationsParityScratch } from './tauri-dev-shell-offline-integrations-parity.mjs';

const replay = await loadReplay();
const result = (sample: unknown) => JSON.parse(replay(JSON.stringify(sample)));
const read = { action: 'read' };
const state = (status: number, revision = 83) => ({ revision, status });
const action = (action: string, revision = 83) => ({ action, revision });
const change = (status: number, request: object, pending = false) => ({
  kind: 'transition',
  state: state(status),
  request,
  pending,
});

describe('offline Integrations parity scratch', () => {
  it('cleans only the original tree, leaves linked targets alone and retires its handle', () => {
    const scratch = createIntegrationsParityScratch();
    const sibling = createIntegrationsParityScratch();
    try {
      mkdirSync(join(scratch.path, 'build'));
      writeFileSync(join(scratch.path, 'build', 'owned'), 'test');
      writeFileSync(join(sibling.path, 'saved'), 'keep');
      symlinkSync(sibling.path, join(scratch.path, 'link'), 'dir');
      scratch.assertOwned();
      scratch.cleanup();
      expect(existsSync(scratch.path)).toBe(false);
      expect(readFileSync(join(sibling.path, 'saved'), 'utf8')).toBe('keep');
      expect(() => scratch.assertOwned()).toThrow();
      expect(() => scratch.cleanup()).toThrow();
    } finally {
      sibling.cleanup();
    }
  });

  it.each(['symlink', 'replacement'])(
    'refuses a same-path %s before work and at cleanup, without deleting either directory',
    (fault) => {
      const scratch = createIntegrationsParityScratch();
      const holder = createIntegrationsParityScratch();
      const moved = join(holder.path, 'original');
      const replacement = createIntegrationsParityScratch();
      writeFileSync(join(scratch.path, 'saved'), 'original');
      writeFileSync(join(replacement.path, 'saved'), 'replacement');
      renameSync(scratch.path, moved);
      if (fault === 'symlink') symlinkSync(moved, scratch.path, 'dir');
      else renameSync(replacement.path, scratch.path);
      try {
        expect(() => scratch.assertOwned()).toThrow();
        expect(() => scratch.cleanup()).toThrow();
        expect(readFileSync(join(moved, 'saved'), 'utf8')).toBe('original');
        if (fault === 'symlink') expect(readlinkSync(scratch.path)).toBe(moved);
        else
          expect(readFileSync(join(scratch.path, 'saved'), 'utf8')).toBe(
            'replacement',
          );
      } finally {
        if (fault === 'symlink') {
          if (existsSync(scratch.path) && readlinkSync(scratch.path) === moved)
            unlinkSync(scratch.path);
        } else if (existsSync(scratch.path))
          renameSync(scratch.path, replacement.path);
        replacement.cleanup();
        holder.cleanup();
      }
    },
  );
});

describe('offline Integrations decision replay', () => {
  it('preserves Electron loading, partial flags and contradictory availability independently of busy state', () => {
    for (const busy of [true, false]) {
      for (const [status, connected, signIn] of [
        [null, false, null],
        [{}, false, null],
        [{ available: true }, false, 'Sign in'],
        [{ authenticated: true }, true, null],
        [{ available: false, authenticated: true }, true, null],
        [{ available: true, authenticated: true }, true, 'Sign in again'],
      ] as const)
        expect(result({ kind: 'policy', status, busy })).toStrictEqual({
          connected,
          signIn,
          logout: connected,
          disabled: busy,
        });
    }
  });

  it('keeps unsupported and failed inspections available, and missing distinct from signed out', () => {
    for (const busy of [false, true]) {
      for (const [status, available, authenticated, signIn] of [
        [0, true, false, 'Sign in'],
        [1, false, false, null],
        [2, true, false, 'Sign in'],
        [3, true, false, 'Sign in'],
        [4, true, true, 'Sign in again'],
      ] as const)
        expect(result({ kind: 'offline', status, busy })).toStrictEqual({
          flags: { available, authenticated },
          policy: {
            connected: authenticated,
            signIn,
            logout: authenticated,
            disabled: busy,
          },
        });
    }
  });

  it('distinguishes unleased reads from mutations and rejects sibling fields and open selectors', () => {
    const sample = { ...action('sample'), sample: 0 };
    const allowed = (request: object, lease = 1) =>
      result({ kind: 'request', request, lease });
    for (const lease of [0, 1, 2, 3, 4]) {
      expect(allowed(read, lease)).toBe(lease === 0 || lease === 1);
      for (const request of [
        sample,
        action('begin'),
        action('complete'),
        action('refresh'),
        action('cancel'),
        action('logout'),
      ])
        expect(allowed(request, lease)).toBe(lease === 1);
    }
    for (const request of [
      { ...read, revision: 0 },
      { ...read, provider: 'codex' },
      { ...sample, env: [] },
      { ...sample, mcp: [] },
      { ...sample, site: 1 },
      { ...sample, pending: true },
      action('prepare'),
      action('sample'),
      ...[4, -1, 1.2, false, [1], null, '2'].map((value) => ({
        ...sample,
        sample: value,
      })),
      ...[-1, 1_000_001, 0.1, null, '83'].map((revision) => ({
        ...sample,
        revision,
      })),
    ])
      expect(allowed(request)).toBe(false);
  });

  it('requires a pending attempt, preserves reauthentication on cancel, and forbids bypassing logout', () => {
    const sample = (sample: number) => ({ ...action('sample'), sample });
    for (const status of [0, 2, 3, 4]) {
      const prior = { state: state(status), pending: false };
      expect(result(change(status, action('begin')))).toStrictEqual({
        ...prior,
        pending: true,
      });
      expect(result(change(status, action('refresh')))).toStrictEqual(prior);
      expect(result(change(status, action('cancel'), true))).toStrictEqual(
        prior,
      );
      expect(result(change(status, read, true))).toStrictEqual(prior);
      expect(result(change(status, action('complete'), true))).toStrictEqual({
        state: state(4, 84),
        pending: false,
      });
    }
    expect(result(change(4, action('logout')))).toStrictEqual({
      state: state(0, 84),
      pending: false,
    });
    expect(result(change(1, sample(2)))).toStrictEqual({
      state: state(2, 84),
      pending: false,
    });
    for (const bad of [
      change(1, action('begin')),
      change(1, read, true),
      change(1, action('complete'), true),
      change(4, sample(0)),
      change(2, sample(2)),
      change(3, sample(4)),
      change(3, action('complete')),
      change(0, action('cancel')),
      change(0, action('logout')),
      change(4, action('logout'), true),
      change(2, action('refresh'), true),
      change(0, action('begin', 82)),
      change(0, action('complete', 84), true),
      { ...change(0, read), state: state(4, 0) },
      { ...change(0, read), state: state(5) },
      { ...change(0, read), state: { ...state(0), provider: 'codex' } },
    ])
      expect(result(bad)).toBeNull();
  });

  it('allows the last publication and reads but rejects a wrapped revision or exhausted pending state', () => {
    const final = { state: state(4, 1_000_000), pending: false };
    expect(
      result({
        ...change(4, action('complete', 999999), true),
        state: state(4, 999999),
      }),
    ).toStrictEqual(final);
    for (const request of [read, action('refresh', 1_000_000)])
      expect(result({ kind: 'transition', ...final, request })).toStrictEqual(
        final,
      );
    for (const request of [
      action('begin', 1_000_000),
      action('logout', 1_000_000),
      action('refresh', 0),
    ])
      expect(result({ kind: 'transition', ...final, request })).toBeNull();
    expect(
      result({ kind: 'transition', ...final, request: read, pending: true }),
    ).toBeNull();
  });

  it('accepts only the prior state or the exact successor of a dispatched write after loss', () => {
    for (const [input, successor] of [
      [change(2, action('complete'), true), state(4, 84)],
      [change(4, action('complete'), true), state(4, 84)],
      [change(4, action('logout')), state(0, 84)],
      [change(0, { ...action('sample'), sample: 3 }), state(3, 84)],
      [change(4, action('cancel'), true), null],
      [change(2, action('refresh')), null],
      [change(3, action('begin')), null],
    ] as const) {
      for (const dispatched of [false, true]) {
        const accepts = (actual: unknown) =>
          result({ ...input, kind: 'recovery', actual, dispatched });
        expect(accepts(input.state)).toBe(true);
        for (const status of [0, 1, 2, 3, 4])
          expect(accepts(state(status, 84))).toBe(
            dispatched && successor?.status === status,
          );
        for (const bad of [
          null,
          state(0, 82),
          state(4, 85),
          { ...input.state, pending: true },
        ])
          expect(accepts(bad)).toBe(false);
      }
    }
  });

  it('excludes malformed envelopes and caller-supplied tokens from recordings', () => {
    const request = { kind: 'request', request: action('begin'), lease: 1 };
    const transition = change(0, read);
    const policy = { kind: 'policy', status: null, busy: false };
    expect(replay('{')).toBe('');
    expect(replay(JSON.stringify(request).padEnd(1024))).toBe('true');
    expect(replay(JSON.stringify(request).padEnd(1025))).toBe('');
    for (const invalid of [
      null,
      [],
      {},
      { ...transition, pending: 1 },
      { ...transition, extra: 0 },
      { ...transition, kind: 'recovery', actual: state(0), dispatched: 1 },
      { ...request, lease: 5 },
      { ...request, lease: '1' },
      { ...request, request: [] },
      { ...request, request: { ...read, token: null } },
      { ...policy, busy: 0 },
      ...[[], { available: 1 }, { authenticated: 'yes' }, { site: 1 }].map(
        (status) => ({ ...policy, status }),
      ),
      ...[null, '4', 5, -1, 1.5, false].map((status) => ({
        ...policy,
        kind: 'offline',
        status,
      })),
    ])
      expect(replay(JSON.stringify(invalid))).toBe('');
  });

  // Challenge the independent checker itself. The perturbed function is a
  // test double only. Running the locked Rust port is a separate proof.
  it.each(['policy', 'offline', 'request', 'transition', 'recovery'])(
    'detects a deliberate mismatch in the %s family',
    (kind) => {
      let reached = false;
      const perturbed = (encoded: string) => {
        if (JSON.parse(encoded).kind !== kind) return replay(encoded);
        const value = JSON.parse(replay(encoded));
        reached = true;
        if (kind === 'policy') value.disabled = !value.disabled;
        else if (kind === 'offline')
          value.flags.available = !value.flags.available;
        else if (kind === 'transition') value.pending = !value.pending;
        else return JSON.stringify(!value);
        return JSON.stringify(value);
      };
      expect(() => compareIndependent(replay, perturbed)).toThrow(
        expect.objectContaining({ code: 'ERR_ASSERTION' }),
      );
      expect(reached).toBe(true);
    },
  );
});
