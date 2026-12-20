import { expect, it } from 'vitest';
import { validResumeMarker } from './tauri-dev-shell-chat-resume-smoke.mjs';

it.each([
  'before',
  'started',
  'delta',
  'terminal',
  'workflow',
  'delivery-before',
  'delivery-started',
  'delivery-delta',
  'delivery-terminal',
] as const)(
  'admits only complete, content-free %s Resume evidence',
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
    expect(validResumeMarker(proof, phase)).toBe(true);
    expect(
      validResumeMarker(proof, phase === 'before' ? 'started' : 'before'),
    ).toBe(false);
    expect(validResumeMarker({ ...proof, phase: 'unknown' }, 'unknown')).toBe(
      false,
    );
    for (const key of Object.keys(proof)) {
      expect(validResumeMarker({ ...proof, [key]: false }, phase)).toBe(false);
      expect(
        validResumeMarker(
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
      expect(validResumeMarker(invalid, phase)).toBe(false);
  },
);
