import { expect, it } from 'vitest';
import { validStreamMarker } from './tauri-dev-shell-chat-stream-smoke.mjs';

it.each(['before', 'started', 'delta', 'terminal', 'workflow'] as const)(
  'admits only complete, content-free %s streaming evidence',
  (phase) => {
    const workflow = phase === 'workflow';
    const proof = {
      phase,
      schemaVersion: 1,
      status: 'passed',
      restartCount: workflow ? 0 : 1,
      sendCount: workflow ? 6 : 1,
      historyVerified: true,
      noReplay: true,
      staleFeedDenied: true,
      deterministicShutdown: true,
    };
    expect(validStreamMarker(proof, phase)).toBe(true);
    expect(
      validStreamMarker(proof, phase === 'before' ? 'started' : 'before'),
    ).toBe(false);
    expect(validStreamMarker({ ...proof, phase: 'unknown' }, 'unknown')).toBe(
      false,
    );
    for (const key of Object.keys(proof)) {
      expect(validStreamMarker({ ...proof, [key]: false }, phase)).toBe(false);
      expect(
        validStreamMarker(
          Object.fromEntries(Object.entries(proof).filter(([k]) => k !== key)),
          phase,
        ),
      ).toBe(false);
    }
    for (const invalid of [
      null,
      [],
      Object.create(proof),
      { ...proof, prompt: 'private' },
      { ...proof, turnId: 'private' },
      { ...proof, sendCount: proof.sendCount + 1 },
      { ...proof, restartCount: proof.restartCount + 1 },
      { ...proof, noReplay: 1 },
      { ...proof, status: 'pending' },
    ])
      expect(validStreamMarker(invalid, phase)).toBe(false);
  },
);
