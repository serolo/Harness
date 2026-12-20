import { expect, it } from 'vitest';
import { validForkStreamMarker } from './tauri-dev-shell-chat-fork-stream-smoke.mjs';

it.each([
  'fork-before',
  'fork-after',
  'claim-before',
  'claim-after',
  'admitted',
  'captured',
  'delta',
  'terminal',
  'both',
  'workflow',
  'missing',
  'echo',
  'failure',
] as const)(
  'admits only complete, content-free %s fork stream evidence',
  (phase) => {
    const restart = !['workflow', 'missing', 'echo', 'failure'].includes(phase);
    const proof = {
      phase,
      schemaVersion: 1,
      status: 'passed',
      restartCount: restart ? 1 : 0,
      sendCount:
        phase === 'workflow'
          ? 7
          : phase === 'both'
            ? 3
            : phase.startsWith('fork-')
              ? 1
              : 2,
      historyVerified: true,
      noReplay: true,
      staleFeedDenied: true,
      deterministicShutdown: true,
    };
    expect(validForkStreamMarker(proof, phase)).toBe(true);
    expect(
      validForkStreamMarker(
        proof,
        phase === 'admitted' ? 'captured' : 'admitted',
      ),
    ).toBe(false);
    expect(
      validForkStreamMarker({ ...proof, phase: 'unknown' }, 'unknown'),
    ).toBe(false);
    for (const key of Object.keys(proof)) {
      expect(validForkStreamMarker({ ...proof, [key]: false }, phase)).toBe(
        false,
      );
      expect(
        validForkStreamMarker(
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
      expect(validForkStreamMarker(invalid, phase)).toBe(false);
  },
);
