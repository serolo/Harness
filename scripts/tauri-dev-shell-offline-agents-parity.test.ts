import { describe, expect, it } from 'vitest';
import { loadReplay } from '../spikes/tauri-dev-shell/offline-agents-rs/reference.mjs';

const replay = await loadReplay();
const resolve = {
  kind: 'resolve',
  provider: 'claude_code',
  stdout: '{',
  configured: false,
  succeeded: true,
};
const policy = {
  kind: 'policy',
  provider: 'codex',
  previous: 'cli',
  selected: 'api_key',
  authenticated: true,
  authMethod: 'cli',
  installed: true,
  providerChanged: false,
};
const state = {
  installed: true,
  error: false,
  cli: false,
  configured: false,
  revision: 0,
};
const transition = {
  kind: 'transition',
  provider: 'codex',
  state,
  pending: false,
  action: 'begin',
  revision: 0,
};
const result = (sample: unknown) => JSON.parse(replay(JSON.stringify(sample)));

describe('offline Agents decision replay', () => {
  it('preserves provider-specific status fallback and explicit key precedence', () => {
    expect(result(resolve)).toEqual({
      authenticated: false,
      authMethod: 'none',
    });
    expect(
      result({
        ...resolve,
        stdout: '{"loggedIn":true,"apiProvider":"another"}',
      }),
    ).toEqual({ authenticated: true, authMethod: 'api_key' });
    const codex = { ...resolve, provider: 'codex', stdout: 'unknown' };
    expect(result(codex)).toEqual({ authenticated: true, authMethod: 'cli' });
    expect(result({ ...codex, succeeded: false, stdout: 'logged in' })).toEqual(
      { authenticated: false, authMethod: 'none' },
    );
    for (const sample of [resolve, codex])
      expect(result({ ...sample, configured: true, succeeded: false })).toEqual(
        { authenticated: true, authMethod: 'api_key' },
      );
  });

  it('distinguishes an unchanged manual selection, a provider change and unavailable controls', () => {
    expect(result(policy)).toMatchObject({
      synchronized: 'api_key',
      authMethod: 'cli',
      selectedMethodConnected: false,
      supportsApiKey: true,
    });
    expect(result({ ...policy, providerChanged: true })).toMatchObject({
      synchronized: 'cli',
    });
    expect(result({ ...policy, provider: 'cursor' })).toMatchObject({
      canLogin: false,
      supportsApiKey: false,
      isManagedApiKey: false,
    });
    expect(
      result({ ...policy, installed: false, authenticated: false }),
    ).toMatchObject({
      authMethod: 'none',
      supportsApiKey: true,
      canLogin: true,
    });
  });

  it.each(['claude_code', 'codex'])(
    'distinguishes a cancelled %s attempt, an invalid replay and a durable transition',
    (provider) => {
      const start = { ...transition, provider };
      expect(result(start)).toEqual({
        state,
        pending: true,
        authenticated: false,
        authMethod: 'none',
      });
      expect(result({ ...start, pending: true, action: 'cancel' })).toEqual({
        state,
        pending: false,
        authenticated: false,
        authMethod: 'none',
      });
      for (const change of [
        { action: 'complete' },
        { pending: true },
        { revision: 1 },
        { action: 'remove' },
        { action: 'disconnect' },
      ])
        expect(result({ ...start, ...change })).toBeNull();
      const cli = { ...state, revision: 1, cli: true };
      expect(result({ ...start, pending: true, action: 'complete' })).toEqual({
        state: cli,
        pending: false,
        authenticated: true,
        authMethod: 'cli',
      });
      for (const retained of [true, false]) {
        const sample = {
          ...state,
          revision: 2,
          cli: retained,
          configured: true,
        };
        const remove = {
          ...start,
          action: 'remove',
          revision: 2,
          state: sample,
        };
        expect(result(remove)).toEqual({
          state: { ...sample, configured: false, revision: 3 },
          pending: false,
          authenticated: retained,
          authMethod: retained ? 'cli' : 'none',
        });
        expect(result({ ...remove, action: 'begin' })).toBeNull();
        expect(result({ ...remove, action: 'configure' })).toBeNull();
      }
      expect(
        result({
          ...start,
          state: { ...state, revision: 1, installed: false },
          revision: 1,
        }),
      ).toBeNull();
      expect(
        result({
          ...start,
          state: { ...state, revision: 1_000_000 },
          revision: 1_000_000,
          action: 'configure',
        }),
      ).toBeNull();
    },
  );

  it('rejects unknown, malformed or inconsistent samples before generating a recording', () => {
    expect(replay('{')).toBe('');
    for (const sample of [
      null,
      [],
      { ...resolve, stdout: 'é'.repeat(513) },
      { ...resolve, stdout: '\ud800' },
      { ...resolve, configured: 0 },
      { ...policy, provider: 'claude' },
      { ...policy, selected: 'none' },
      { ...policy, providerChanged: 'false' },
      { ...transition, action: 'login' },
      { ...transition, provider: 'cursor' },
      { ...transition, extra: true },
      ...[-1, 1.2, 1_000_001, null].map((revision) => ({
        ...transition,
        revision,
      })),
      ...[
        { cli: true },
        { revision: 1, installed: false, configured: true },
        { revision: 1, cli: true, error: true },
        { extra: 1 },
      ].map((fault) => ({ ...transition, state: { ...state, ...fault } })),
    ])
      expect(replay(JSON.stringify(sample))).toBe('');
  });
});
