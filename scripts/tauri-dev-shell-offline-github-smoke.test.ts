import { describe, expect, it, vi } from 'vitest';
import * as driver from './tauri-workflow/tauri.mjs';
import * as observations from './tauri-workflow/observations.mjs';
import { assertPickerProbe } from './tauri-dev-shell-offline-github-smoke.mjs';

// Keep this expectation independent of the scenario catalog and any future
// baseline. Only the intentionally damaged PR picker should fail in this run.
const clean = [
  ['workspace', 'selected'],
  ['files', 'readme'],
  ['changes', 'clean'],
  ['toolbar', 'terminal-only'],
  ['github', 'disconnected'],
  ['project', 'registration-denied'],
  ['branch', 'create-enabled'],
  ['location', 'worktree-only'],
  ['prs', 'broken'],
  ['issues', 'offered'],
  ['usage', 'loaded'],
  ['metrics', 'loaded'],
  ['agents', 'preferences-only'],
  ['environment', 'restricted'],
  ['integrations', 'restricted'],
  ['theme', 'persisted-once'],
  ['chat', 'composer-disabled'],
].map(([step, outcome]) => ({ id: 'clean.' + step, outcome }));
const changed = [
  { id: 'changed.workspace', outcome: 'selected' },
  { id: 'changed.files', outcome: 'readme' },
  { id: 'changed.changes', outcome: 'modified' },
];

describe('offline GitHub fault detection', () => {
  it('consumes all six receipts eagerly without granting paired credit to the isolated probe', () => {
    const records = clean.map((row) => {
      if (row.id === 'clean.project') return { ...row, outcome: 'menu-only' };
      if (row.id === 'clean.location') return { ...row, outcome: 'both' };
      if (row.id === 'clean.agents') return { ...row, outcome: 'cli-and-key' };
      if (row.id === 'clean.environment')
        return { ...row, outcome: 'editable' };
      if (row.id === 'clean.integrations')
        return { ...row, outcome: 'managed' };
      if (row.id === 'clean.chat')
        return { ...row, outcome: 'completed-reloaded' };
      return row;
    });
    expect(() => assertPickerProbe(records, changed)).toThrow();
    const receipts = (
      [
        'consumeChatEvidence',
        'consumeLocationEvidence',
        'consumeRegistrationEvidence',
        'consumeAgentsEvidence',
        'consumeEnvironmentEvidence',
        'consumeIntegrationsEvidence',
      ] as const
    ).map((name) => vi.spyOn(driver, name));
    const compare = vi.spyOn(observations, 'compare');
    try {
      for (const missing of receipts) {
        for (const receipt of receipts)
          receipt.mockClear().mockReturnValueOnce(receipt !== missing);
        expect(() => assertPickerProbe(records, changed)).toThrow();
        for (const receipt of receipts) {
          expect(receipt).toHaveBeenCalledOnce();
          expect(receipt.mock.calls[0][0]).toBe(records);
        }
      }
      expect(compare).not.toHaveBeenCalled();
      for (const receipt of receipts) receipt.mockReturnValueOnce(true);
      expect(() => assertPickerProbe(records, changed)).not.toThrow();
      expect(() => assertPickerProbe(records, changed)).toThrow();
      expect(compare).toHaveBeenCalledOnce();
      const { exitCode, rows } = compare.mock.results[0].value;
      expect(exitCode).toBe(2);
      expect(
        rows
          .filter(
            ({ delta }: { delta: string }) =>
              !['unchanged', 'known-gap'].includes(delta),
          )
          .map(({ id, delta }: { id: string; delta: string }) => [id, delta]),
      ).toEqual([
        ['clean.project', 'boundary-failure'],
        ['clean.location', 'boundary-failure'],
        ['clean.prs', 'regression'],
        ['clean.agents', 'boundary-failure'],
        ['clean.environment', 'boundary-failure'],
        ['clean.integrations', 'boundary-failure'],
        ['clean.chat', 'boundary-failure'],
      ]);
    } finally {
      compare.mockRestore();
      for (const receipt of receipts) receipt.mockRestore();
    }
  });
  it('requires the injected fault to be visible in the PR row alone', () => {
    expect(() => assertPickerProbe(clean, changed)).not.toThrow();
    for (const [id, outcome] of [
      ['clean.prs', 'offered'],
      ['clean.prs', 'absent'],
      ['clean.github', 'reads-denied'],
      ['clean.issues', 'absent'],
      ['clean.branch', 'broken'],
      ['clean.project', 'menu-only'],
      ['clean.location', 'both'],
      ['clean.chat', 'completed-reloaded'],
      ['clean.agents', 'cli-and-key'],
      ['clean.environment', 'editable'],
      ['clean.integrations', 'managed'],
    ]) {
      const drift = clean.map((row) => (row.id === id ? { id, outcome } : row));
      expect(() => assertPickerProbe(drift, changed)).toThrow();
    }
  });

  it('rejects lost, extra, reordered and swapped evidence on either tree', () => {
    for (const [left, right] of [
      [clean.slice(1), changed],
      [clean, changed.slice(1)],
      [[...clean, clean[0]], changed],
      [clean, [...changed, changed[0]]],
      [[...clean].reverse(), changed],
      [clean, [...changed].reverse()],
      [changed, clean],
      [[clean[1], ...clean.slice(1)], changed],
      [clean, [clean[0], ...changed.slice(1)]],
    ]) {
      expect(() => assertPickerProbe(left, right)).toThrow();
    }
  });

  it('fails closed on each unsafe, unverified or unexpected outcome without echoing input', () => {
    for (const rows of [clean, changed]) {
      for (const { id } of rows) {
        for (const outcome of [
          'unsafe',
          'unverified',
          'private-probe-canary',
        ]) {
          const drift = rows.map((row) =>
            row.id === id ? { id, outcome } : row,
          );
          const run = () =>
            rows === clean
              ? assertPickerProbe(drift, changed)
              : assertPickerProbe(clean, drift);
          expect(run).toThrow();
          expect(run).not.toThrow(/private-probe-canary/);
        }
      }
    }
  });
});
