import { expect, it } from 'vitest';
import { validEditMarker } from './tauri-dev-shell-chat-edit-smoke.mjs';

it.each(['before', 'after'] as const)(
  'requires exact content-free proof of the %s commit crash window',
  (phase) => {
    const proof = {
      schemaVersion: 1,
      status: 'passed',
      phase,
      restartCount: 1,
      viewEvents: 1,
      writeCount: 6,
      retainedHistory: true,
      staleFeedDenied: true,
      noReplay: true,
      deterministicShutdown: true,
    };
    expect(validEditMarker(proof, phase)).toBe(true);
    expect(
      validEditMarker(proof, phase === 'before' ? 'after' : 'before'),
    ).toBe(false);
    for (const field of Object.keys(proof)) {
      expect(validEditMarker({ ...proof, [field]: false }, phase)).toBe(false);
      expect(
        validEditMarker(
          Object.fromEntries(
            Object.entries(proof).filter(([k]) => k !== field),
          ),
          phase,
        ),
      ).toBe(false);
    }
    for (const invalid of [
      null,
      [],
      Object.create(proof),
      { ...proof, label: 'hidden' },
      { ...proof, writeCount: 7 },
      { ...proof, viewEvents: 0 },
      { ...proof, restartCount: 2 },
    ])
      expect(validEditMarker(invalid, phase)).toBe(false);
  },
);
