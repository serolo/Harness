import { expect, it } from 'vitest';
import { validActionsMarker } from './tauri-dev-shell-chat-actions-smoke.mjs';

it.each([
  'fork-before',
  'fork-after',
  'context-before',
  'context-after',
  'workspace-before',
  'workspace-after',
] as const)(
  'requires exact content-free proof of the %s commit crash window',
  (phase) => {
    const proof = {
      schemaVersion: 1,
      status: 'passed',
      phase,
      restartCount: 1,
      viewEvents: 1,
      writeCount: phase.startsWith('fork')
        ? 1
        : phase.startsWith('context')
          ? 2
          : 3,
      historyVerified: true,
      retainedHistory: true,
      staleFeedDenied: true,
      noReplay: true,
      deterministicShutdown: true,
    };
    expect(validActionsMarker(proof, phase)).toBe(true);
    expect(
      validActionsMarker(
        proof,
        phase === 'fork-before' ? 'fork-after' : 'fork-before',
      ),
    ).toBe(false);
    for (const field of Object.keys(proof)) {
      expect(validActionsMarker({ ...proof, [field]: false }, phase)).toBe(
        false,
      );
      expect(
        validActionsMarker(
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
      expect(validActionsMarker(invalid, phase)).toBe(false);
  },
);
