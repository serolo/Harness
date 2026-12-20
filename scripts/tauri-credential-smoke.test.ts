import { describe, expect, it } from 'vitest';

import {
  parseCredentialArgs,
  parseCredentialFrame,
} from './tauri-credential-smoke.mjs';

describe('Tauri credential rehearsal arguments', () => {
  it('selects only the fixed proof matrix or its provider preflight', () => {
    expect(parseCredentialArgs([])).toBe('matrix');
    expect(parseCredentialArgs(['--provider-preflight'])).toBe(
      'provider-preflight',
    );
  });

  it('rejects arguments that could supply credentials, profile paths, or eligibility', () => {
    const privateValue = '/private/disposable-proof-sentinel';
    for (const input of [
      ['--profile', privateValue],
      ['--keychain', privateValue],
      ['--password', privateValue],
      ['--credential', privateValue],
      ['--app', privateValue],
      ['--eligible', privateValue],
      ['--case=0'],
      ['--provider-preflight', '--provider-preflight'],
      ['--provider-preflight', privateValue],
      [privateValue],
    ]) {
      expect(() => parseCredentialArgs(input)).toThrow();
      expect(() => parseCredentialArgs(input)).not.toThrow(privateValue);
    }
  });
});

describe('Tauri credential proof actor frames', () => {
  it('accepts the closed result and crash-checkpoint statuses', () => {
    for (const status of [
      'initialized',
      'reauthentication_required',
      'connected',
      'verified',
      'absent',
      'cancelled',
      'rejected',
      'denied',
      'default_clean',
      'decoy_seeded',
      'decoy_deleted',
      'finished',
      'legacy_seeded',
      'legacy_verified',
      'write_intent',
      'item_written',
      'connected_published',
      'rollback_intent',
      'item_deleted',
      'ineligible',
      'invalid_fixture',
      'invalid_state',
      'invalid_credential',
      'unavailable',
      'conflict',
      'busy',
      'io',
      'interrupted',
    ]) {
      const frame = { status };
      expect(parseCredentialFrame(JSON.stringify(frame))).toEqual(frame);
    }
  });

  it('rejects credentials, provider identifiers, paths, and other extra fields even after success', () => {
    const privateValue = 'disposable-proof-sensitive-sentinel';
    for (const extra of [
      'credential',
      'password',
      'secret',
      'unlockToken',
      'tokenRef',
      'itemRef',
      'profile',
      'providerOutput',
      'keychainPath',
      'fingerprint',
      'exception',
    ]) {
      const input = JSON.stringify({
        status: 'verified',
        [extra]: privateValue,
      });
      expect(() => parseCredentialFrame(input)).toThrow();
      expect(() => parseCredentialFrame(input)).not.toThrow(privateValue);
    }
    expect(() =>
      parseCredentialFrame(JSON.stringify({ status: privateValue })),
    ).not.toThrow(privateValue);
    expect(() =>
      parseCredentialFrame(JSON.stringify({ status: privateValue })),
    ).toThrow();
  });

  it('rejects oversized, ambiguous, and malformed frames with redacted failures', () => {
    const privateValue = 'disposable-proof-sensitive-sentinel';
    for (const input of [
      '',
      'null',
      'true',
      '[]',
      '{}',
      '"verified"',
      '{"status":null}',
      '{"status":["verified"]}',
      '{"status":true}',
      '{"status":"verified"}{"status":"verified"}',
      `{"status":"${privateValue}","status":"verified"}`,
      `{"status":"verified${privateValue}`,
      `${' '.repeat(1024)}{"status":"verified"}`,
    ]) {
      expect(() => parseCredentialFrame(input)).toThrow();
      expect(() => parseCredentialFrame(input)).not.toThrow(privateValue);
    }
  });
});
