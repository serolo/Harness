import { expect, it } from 'vitest';
import { validChatMarker } from './tauri-dev-shell-chat-smoke.mjs';

it('requires every chat proof and rejects payload-bearing evidence', () => {
  const valid = {
    schemaVersion: 1,
    status: 'passed',
    restartCount: 1,
    viewEvents: 1,
    pendingFailedOnce: true,
    noReplay: true,
    recoveryVerified: true,
    tabIsolation: true,
    reloadVerified: true,
    foreignOwnerDenied: true,
    staleFeedDenied: true,
    deterministicShutdown: true,
  };
  expect(validChatMarker(valid)).toBe(true);
  for (const key of Object.keys(valid)) {
    expect(validChatMarker({ ...valid, [key]: false })).toBe(false);
    expect(
      validChatMarker(
        Object.fromEntries(Object.entries(valid).filter(([k]) => key !== k)),
      ),
    ).toBe(false);
  }
  for (const bad of [
    null,
    [],
    { ...valid, restartCount: 2 },
    { ...valid, viewEvents: 0 },
    { ...valid, transcript: 'forbidden' },
  ])
    expect(validChatMarker(bad)).toBe(false);
});
