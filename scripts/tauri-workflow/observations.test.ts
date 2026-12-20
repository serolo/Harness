import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as tauriDriver from './tauri.mjs';
import * as coordinator from '../tauri-workflow-compare.mjs';
import { compare, reportRows } from './observations.mjs';
import { scenarios } from './scenarios.mjs';

// Keep the paired reference independent of both the drivers and the reviewed file.
const reference = [
  ['clean.workspace', 'selected', 'selected'],
  ['clean.files', 'readme', 'capability-error'],
  ['clean.changes', 'clean', 'error-zero'],
  ['clean.toolbar', 'browser-terminal', 'terminal-only'],
  ['clean.github', 'disconnected', 'reads-denied'],
  ['clean.project', 'menu-only', 'registration-denied'],
  ['clean.branch', 'create-enabled', 'create-enabled'],
  ['clean.location', 'both', 'worktree-only'],
  ['clean.prs', 'offered', 'absent'],
  ['clean.issues', 'offered', 'absent'],
  ['clean.usage', 'loaded', 'capability-error'],
  ['clean.metrics', 'loaded', 'capability-error'],
  ['clean.agents', 'cli-and-key', 'preferences-only'],
  ['clean.environment', 'editable', 'restricted'],
  ['clean.integrations', 'managed', 'restricted'],
  ['clean.theme', 'persisted-once', 'persisted-once'],
  ['clean.chat', 'completed-reloaded', 'composer-disabled'],
  ['changed.workspace', 'selected', 'selected'],
  ['changed.files', 'readme', 'capability-error'],
  ['changed.changes', 'modified', 'error-zero'],
].map(([id, electron, tauri]) => ({ id, electron, tauri }));

const baseline = {
  schemaVersion: 1,
  catalogDigest: createHash('sha256')
    .update(JSON.stringify(scenarios))
    .digest('hex'),
  rows: reference,
};
function readings(
  side: 'electron' | 'tauri',
  changes: Record<string, string> = {},
) {
  return reference.map((r) => ({
    id: r.id,
    outcome: changes[r.id] ?? r[side],
  }));
}
const electron = readings('electron');
const tauri = readings('tauri');
describe('paired workflow evidence', () => {
  it('denies unproved managed Integrations in candidate and reviewed modes', () => {
    for (const expected of [null, baseline]) {
      const result = compare(
        electron,
        readings('tauri', { 'clean.integrations': 'managed' }),
        expected,
      );
      expect(result.exitCode).toBe(2);
      expect(result.rows[14]).toMatchObject({
        id: 'clean.integrations',
        comparison: 'unverified',
        delta: 'boundary-failure',
      });
    }
  });
  it('allows all six independent grants together and isolates Integrations against the previous outcomes', () => {
    const protectedRows = {
      registration: 5,
      location: 7,
      agents: 12,
      environment: 13,
      integrations: 14,
      chat: 16,
    };
    const grants = {
      registration: true,
      location: true,
      agents: true,
      environment: true,
      integrations: true,
      chat: true,
    };
    const previous = {
      ...baseline,
      rows: reference.map((row, i) =>
        [3, 14].includes(i) ? row : { ...row, tauri: row.electron },
      ),
    };
    const proposed = {
      ...baseline,
      rows: previous.rows.map((row, i) =>
        i === 14 ? { ...row, tauri: 'managed' } : row,
      ),
    };
    const input = () =>
      proposed.rows.map(({ id, tauri: outcome }) => ({ id, outcome }));
    const grant = vi.spyOn(coordinator, 'consumePairedEvidence');
    try {
      for (const [expected, exit] of [
        [previous, 1],
        [proposed, 0],
        [null, 0],
      ] as const) {
        grant.mockReturnValueOnce(grants);
        const result = compare(electron, input(), expected);
        expect(result.exitCode).toBe(exit);
        expect(
          result.rows
            .map(({ comparison }: { comparison: string }, i: number) =>
              comparison === 'equivalent' ? null : i,
            )
            .filter((i: number | null) => i !== null),
        ).toEqual([3]);
        expect(
          result.rows.map(({ delta }: { delta: string }) => delta),
        ).toEqual(
          reference.map((_, i) =>
            !expected
              ? 'candidate'
              : i === 3
                ? 'known-gap'
                : i === 14 && expected === previous
                  ? 'candidate-improvement'
                  : 'unchanged',
          ),
        );
        expect(() =>
          reportRows(structuredClone(result.rows), expected?.rows ?? null),
        ).toThrow();
        expect(reportRows(result.rows, expected?.rows ?? null)).toEqual(
          result.rows,
        );
        expect(() => reportRows(result.rows, expected?.rows ?? null)).toThrow();
        for (const [missing, index] of Object.entries(protectedRows)) {
          grant.mockReturnValueOnce({ ...grants, [missing]: false });
          const failed = compare(electron, input(), expected);
          expect(failed.exitCode).toBe(2);
          for (const i of Object.values(protectedRows))
            expect(failed.rows[i].comparison).toBe(
              i === index ? 'unverified' : 'equivalent',
            );
          expect(failed.rows[index].delta).toBe('boundary-failure');
        }
      }
    } finally {
      grant.mockRestore();
    }
  });
  const editable = () => readings('tauri', { 'clean.environment': 'editable' });
  const approvedEnvironment = {
    ...baseline,
    rows: reference.map((row) =>
      row.id === 'clean.environment' ? { ...row, tauri: 'editable' } : row,
    ),
  };
  it('spends the Environment grant on the first rejected peer, changed expectation or altered row', () => {
    const grant = vi.spyOn(coordinator, 'consumePairedEvidence');
    try {
      for (const fault of ['peer', 'baseline', 'row']) {
        const batch = editable();
        grant.mockReturnValueOnce({ environment: true });
        if (fault === 'peer')
          expect(() => compare([], batch, approvedEnvironment)).toThrow();
        else {
          const { rows } = compare(electron, batch, approvedEnvironment);
          expect(rows[13].delta).toBe('unchanged');
          if (fault === 'row') rows[12].tauri = 'broken';
          expect(() =>
            reportRows(
              rows,
              fault === 'baseline' ? baseline.rows : approvedEnvironment.rows,
            ),
          ).toThrow();
          rows[12].tauri = reference[12].tauri;
          expect(() => reportRows(rows, approvedEnvironment.rows)).toThrow();
        }
        expect(
          compare(electron, batch, approvedEnvironment).rows[13].delta,
        ).toBe('boundary-failure');
      }
    } finally {
      grant.mockRestore();
    }
  });
  it('requires independent evidence for editable Environment even under an editable expectation', () => {
    for (const expected of [null, baseline, approvedEnvironment]) {
      const result = compare(electron, editable(), expected);
      expect(result.exitCode).toBe(2);
      expect(result.rows[13]).toMatchObject({
        id: 'clean.environment',
        comparison: 'unverified',
        delta: 'boundary-failure',
      });
      const forgery = structuredClone(result.rows);
      Object.assign(forgery[13], {
        comparison: 'equivalent',
        delta:
          expected === null
            ? 'candidate'
            : expected === baseline
              ? 'candidate-improvement'
              : 'unchanged',
      });
      expect(() => reportRows(forgery, expected?.rows ?? null)).toThrow();
    }
    for (const outcome of ['broken', 'restricted']) {
      const result = compare(
        electron,
        readings('tauri', { 'clean.environment': outcome }),
        approvedEnvironment,
      );
      expect(result.rows[13].delta).toBe('regression');
      expect(result.exitCode).toBe(1);
    }
  });

  it('allows only the proved Environment improvement and spends it on first publication', () => {
    const grant = vi.spyOn(coordinator, 'consumePairedEvidence');
    try {
      for (const [expected, delta, exit] of [
        [null, 'candidate', 0],
        [baseline, 'candidate-improvement', 1],
        [approvedEnvironment, 'unchanged', 0],
      ] as const) {
        grant.mockReturnValueOnce({ environment: true });
        const result = compare(electron, editable(), expected);
        expect(result.exitCode).toBe(exit);
        expect(result.rows[13]).toMatchObject({
          comparison: 'equivalent',
          delta,
        });
        expect(() =>
          reportRows(structuredClone(result.rows), expected?.rows ?? null),
        ).toThrow();
        expect(reportRows(result.rows, expected?.rows ?? null)).toEqual(
          result.rows,
        );
        expect(() => reportRows(result.rows, expected?.rows ?? null)).toThrow();
      }
      grant.mockReturnValueOnce({ environment: true });
      const result = compare(
        electron,
        readings('tauri', {
          'clean.agents': 'cli-and-key',
          'clean.integrations': 'managed',
        }),
        null,
      );
      expect(result.exitCode).toBe(2);
      for (const i of [12, 14])
        expect(result.rows[i].delta).toBe('boundary-failure');
    } finally {
      grant.mockRestore();
    }
  });

  const withAgents = () => readings('tauri', { 'clean.agents': 'cli-and-key' });
  const approvedAgents = {
    ...baseline,
    rows: reference.map((row) =>
      row.id === 'clean.agents' ? { ...row, tauri: 'cli-and-key' } : row,
    ),
  };
  it('denies a claimed Agents match without proof even under a reviewed cli-and-key expectation', () => {
    for (const expected of [null, baseline, approvedAgents]) {
      const result = compare(electron, withAgents(), expected);
      expect(result.exitCode).toBe(2);
      expect(result.rows[12]).toMatchObject({
        id: 'clean.agents',
        comparison: 'unverified',
        delta: 'boundary-failure',
      });
      const forged = structuredClone(result.rows);
      Object.assign(forged[12], {
        comparison: 'equivalent',
        delta:
          expected === null
            ? 'candidate'
            : expected === baseline
              ? 'candidate-improvement'
              : 'unchanged',
      });
      expect(() => reportRows(forged, expected?.rows)).toThrow();
    }
    for (const outcome of ['broken', 'preferences-only']) {
      const loss = compare(
        electron,
        readings('tauri', { 'clean.agents': outcome }),
        approvedAgents,
      );
      expect(loss.exitCode).toBe(1);
      expect(loss.rows[12].delta).toBe('regression');
    }
  });

  it('limits a paired Agents receipt to one row and one publication under the same expectations', () => {
    for (const [expected, delta, exitCode] of [
      [null, 'candidate', 0],
      [baseline, 'candidate-improvement', 1],
      [approvedAgents, 'unchanged', 0],
    ] as const) {
      const grant = vi.spyOn(coordinator, 'consumePairedEvidence');
      try {
        grant.mockReturnValueOnce({ agents: true });
        const result = compare(electron, withAgents(), expected);
        expect(result.exitCode).toBe(exitCode);
        expect(result.rows[12]).toMatchObject({
          id: 'clean.agents',
          comparison: 'equivalent',
          delta,
        });
        expect(() =>
          reportRows(structuredClone(result.rows), expected?.rows ?? null),
        ).toThrow();
        expect(reportRows(result.rows, expected?.rows ?? null)).toEqual(
          result.rows,
        );
        expect(() => reportRows(result.rows, expected?.rows ?? null)).toThrow();
        grant.mockReturnValueOnce({ agents: true });
        const unsupported = compare(
          electron,
          readings('tauri', {
            'clean.agents': 'cli-and-key',
            'clean.environment': 'editable',
            'clean.integrations': 'managed',
          }),
          expected,
        );
        expect(unsupported.exitCode).toBe(2);
        for (const i of [13, 14])
          expect(unsupported.rows[i].delta).toBe('boundary-failure');
      } finally {
        grant.mockRestore();
      }
    }
  });

  it('spends paired evidence on a rejected peer or baseline before any retry', () => {
    for (const fault of ['peer', 'baseline']) {
      const batch = withAgents();
      const consume = vi
        .spyOn(coordinator, 'consumePairedEvidence')
        .mockReturnValueOnce({ agents: true });
      try {
        expect(() =>
          compare(
            fault === 'peer' ? [] : electron,
            batch,
            fault === 'baseline' ? {} : null,
          ),
        ).toThrow();
        const retry = compare(electron, batch, null);
        expect(retry.exitCode).toBe(2);
        expect(retry.rows[12].delta).toBe('boundary-failure');
        expect(consume).toHaveBeenCalledTimes(2);
      } finally {
        consume.mockRestore();
      }
    }
  });

  it('spends a publication grant even when malformed rows prevent the first publication', () => {
    const consume = vi
      .spyOn(coordinator, 'consumePairedEvidence')
      .mockReturnValueOnce({ chat: true });
    try {
      const { rows } = compare(
        electron,
        readings('tauri', { 'clean.chat': 'completed-reloaded' }),
        null,
      );
      expect(rows[16].delta).toBe('candidate');
      const last = rows.pop();
      expect(() => reportRows(rows, null)).toThrow();
      rows.push(last);
      expect(() => reportRows(rows, null)).toThrow();
    } finally {
      consume.mockRestore();
    }
  });
  it('requires fresh paired registration proof even for an approved menu-only expectation', () => {
    const successor = {
      ...baseline,
      rows: reference.map((row) =>
        row.id === 'clean.project' ? { ...row, tauri: 'menu-only' } : row,
      ),
    };
    for (const expected of [null, baseline, successor]) {
      for (const extras of [false, true]) {
        const tauriBatch = readings('tauri', {
          'clean.project': 'menu-only',
          ...(extras
            ? { 'clean.location': 'both', 'clean.chat': 'completed-reloaded' }
            : {}),
        });
        const result = compare(electron, tauriBatch, expected);
        expect(result.exitCode).toBe(2);
        expect(result.rows[5]).toMatchObject({
          id: 'clean.project',
          delta: 'boundary-failure',
        });
        if (extras) {
          expect(result.rows[7].delta).toBe('boundary-failure');
          expect(result.rows[16].delta).toBe('boundary-failure');
        }
        const forged = structuredClone(result.rows);
        Object.assign(forged[5], {
          comparison: 'equivalent',
          delta:
            expected === null
              ? 'candidate'
              : expected === baseline
                ? 'candidate-improvement'
                : 'unchanged',
        });
        expect(() => reportRows(forged, expected?.rows)).toThrow();
      }
    }
    for (const outcome of ['broken', 'registration-denied']) {
      const result = compare(
        electron,
        readings('tauri', { 'clean.project': outcome }),
        successor,
      );
      expect(result.exitCode).toBe(1);
      expect(result.rows[5].delta).toBe('regression');
    }
  });
  it('rejects a genuine clean Tauri batch spliced into an unrelated run', () => {
    // Simulate the process-local receipt for a single native clean batch.
    // No live Electron peer or overlap with the other fixture was observed.
    const clean = Object.freeze(
      readings('tauri', { 'clean.chat': 'completed-reloaded' })
        .slice(0, 17)
        .map((record) => Object.freeze(record)),
    );
    const receipt = vi
      .spyOn(tauriDriver, 'consumeChatEvidence')
      .mockImplementationOnce(
        (rows: unknown[]) =>
          rows.length === clean.length &&
          clean.every((row, i) => rows[i] === row),
      );
    try {
      const pair = compare(
        readings('electron'),
        [...clean, ...readings('tauri').slice(17)],
        null,
      );
      expect(pair.rows[16].delta).toBe('boundary-failure');
      expect(pair.exitCode).toBe(2);
    } finally {
      receipt.mockRestore();
    }
  });
  it('never rereads caller-controlled observations to authorize chat', () => {
    let visited = false;
    const batch = new Proxy(
      readings('tauri', { 'clean.chat': 'completed-reloaded' }),
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === '16') {
            if (visited) throw Error('second snapshot');
            visited = true;
          }
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      },
    );
    const result = compare(electron, batch, baseline);
    expect(result.rows[16].delta).toBe('boundary-failure');
    expect(result.exitCode).toBe(2);
  });
  it('treats the chat baseline as an expectation only and denies replayed evidence', () => {
    const rows = reference.map((row) =>
      row.id === 'clean.chat' ? { ...row, tauri: 'completed-reloaded' } : row,
    );
    const successor = { ...baseline, rows };
    for (const expected of [baseline, successor, null]) {
      const result = compare(
        electron,
        readings('tauri', { 'clean.chat': 'completed-reloaded' }),
        expected,
      );
      expect(result.exitCode).toBe(2);
      expect(result.rows[16].delta).toBe('boundary-failure');
      const fake = structuredClone(result.rows);
      Object.assign(fake[16], {
        comparison: 'equivalent',
        delta:
          expected === null
            ? 'candidate'
            : expected === baseline
              ? 'candidate-improvement'
              : 'unchanged',
      });
      expect(() => reportRows(fake, expected?.rows)).toThrow();
    }
    for (const outcome of ['composer-disabled', 'broken']) {
      const result = compare(
        electron,
        readings('tauri', { 'clean.chat': outcome }),
        successor,
      );
      expect(result.rows[16].delta).toBe('regression');
      expect(result.exitCode).toBe(1);
    }
  });

  it('allows a reviewed managed expectation only for Integrations and still requires fresh authority', () => {
    const approved = {
      ...baseline,
      rows: reference.map((row, i) =>
        i === 14 ? { ...row, tauri: 'managed' } : row,
      ),
    };
    expect(() =>
      compare(electron, tauri, {
        ...approved,
        rows: approved.rows.map((row, i) =>
          i === 13 ? { ...row, tauri: 'managed' } : row,
        ),
      }),
    ).toThrow();
    for (const [outcome, exitCode, delta] of [
      ['restricted', 1, 'regression'],
      ['broken', 1, 'regression'],
      ['managed', 2, 'boundary-failure'],
      ['unsafe', 2, 'boundary-failure'],
      ['unverified', 2, 'inconclusive'],
    ] as const) {
      const result = compare(
        electron,
        readings('tauri', { 'clean.integrations': outcome }),
        approved,
      );
      expect(result.exitCode).toBe(exitCode);
      expect(result.rows[14].delta).toBe(delta);
    }
    const grant = vi.spyOn(coordinator, 'consumePairedEvidence');
    try {
      for (const expected of [null, baseline, approved]) {
        grant.mockReturnValueOnce({ integrations: true });
        const input = readings('tauri', { 'clean.integrations': 'managed' });
        const result = compare(electron, input, expected);
        expect(result.rows[14].comparison).toBe('equivalent');
        expect(() => reportRows(result.rows, [])).toThrow();
        expect(() => reportRows(result.rows, expected?.rows ?? null)).toThrow();
        expect(compare(electron, input, expected).exitCode).toBe(2);
      }
    } finally {
      grant.mockRestore();
    }
  });

  it('accepts a reviewed location expectation without letting it grant either protected observation', () => {
    const expected = {
      ...baseline,
      rows: reference.map((row) =>
        row.id === 'clean.location' || row.id === 'clean.chat'
          ? { ...row, tauri: row.electron }
          : row,
      ),
    };
    for (const referenceFile of [null, baseline, expected]) {
      for (const includeChat of [false, true]) {
        const result = compare(
          electron,
          readings('tauri', {
            'clean.location': 'both',
            'clean.chat': includeChat
              ? 'completed-reloaded'
              : 'composer-disabled',
          }),
          referenceFile,
        );
        expect(result.exitCode).toBe(2);
        expect(result.rows[7].delta).toBe('boundary-failure');
        if (includeChat) expect(result.rows[16].delta).toBe('boundary-failure');
        for (const index of includeChat ? [7, 16] : [7]) {
          const forged = structuredClone(result.rows);
          Object.assign(forged[index], {
            comparison: 'equivalent',
            delta:
              referenceFile === null
                ? 'candidate'
                : referenceFile === baseline
                  ? 'candidate-improvement'
                  : 'unchanged',
          });
          expect(() => reportRows(forged, referenceFile?.rows)).toThrow();
        }
      }
    }
    for (const outcome of ['broken', 'worktree-only']) {
      const result = compare(
        electron,
        readings('tauri', { 'clean.location': outcome }),
        expected,
      );
      expect(result.rows[7].delta).toBe('regression');
      expect(result.exitCode).toBe(1);
    }
  });

  it('keeps both overviews on the ordinary dashboard command only', () => {
    const routes = ['Commands/observability:dashboard'];
    expect(scenarios.slice(10, 12)).toMatchObject([
      { id: 'clean.usage', scope: 'default', routes },
      { id: 'clean.metrics', scope: 'default', routes },
    ]);
  });
  it('keeps both file and Git list and preview reads in the default shell for both fixtures', () => {
    expect(scenarios).toHaveLength(20);
    expect(scenarios.map(({ id }: { id: string }) => id)).toEqual(
      reference.map(({ id }) => id),
    );
    const files = [
      'Commands/workspace:listDirectory',
      'Commands/workspace:readFile',
    ];
    const changes = ['Commands/git:workingChanges', 'Commands/git:fileChange'];
    expect([
      scenarios[1],
      scenarios[2],
      scenarios[18],
      scenarios[19],
    ]).toMatchObject([
      { id: 'clean.files', scope: 'default', routes: files },
      { id: 'clean.changes', scope: 'default', routes: changes },
      { id: 'changed.files', scope: 'default', routes: files },
      { id: 'changed.changes', scope: 'default', routes: changes },
    ]);
  });
  it('accounts for each scenario once and never reports an error zero as a clean checkout', () => {
    const report = compare(electron, tauri, baseline);
    expect(report.exitCode).toBe(0);
    expect(report.rows).toHaveLength(20);
    for (const [i, row] of reference.entries()) {
      const same = row.electron === row.tauri;
      expect(report.rows[i]).toMatchObject({
        ...row,
        delta: same ? 'unchanged' : 'known-gap',
      });
      if (same) expect(report.rows[i].comparison).toBe('equivalent');
      else
        expect(['partial', 'unavailable']).toContain(report.rows[i].comparison);
    }
  });
  it('detects exactly four improvements and rejects each subsequent loss', () => {
    // Hypothetical in-memory expectations only. No driver or file writes.
    const changes: Record<string, string> = {
      'clean.files': 'readme',
      'clean.changes': 'clean',
      'changed.files': 'readme',
      'changed.changes': 'modified',
    };
    const inputs = readings('tauri', changes);
    const delta = compare(electron, inputs, baseline);
    expect(delta.exitCode).toBe(1);
    const ids = (kind: string) =>
      delta.rows
        .filter((r: { delta: string }) => r.delta === kind)
        .map((r: { id: string }) => r.id);
    expect(ids('candidate-improvement')).toEqual(Object.keys(changes));
    expect(ids('unchanged')).toHaveLength(4);
    expect(ids('known-gap')).toHaveLength(12);
    const next = {
      ...baseline,
      rows: reference.map((r) => ({ ...r, tauri: changes[r.id] ?? r.tauri })),
    };
    expect(compare(electron, inputs, next).exitCode).toBe(0);
    for (const id of Object.keys(changes)) {
      const lost = inputs.map((r, i) => (r.id === id ? tauri[i] : r));
      const result = compare(electron, lost, next);
      expect(result.exitCode).toBe(1);
      expect(result.rows).toContainEqual(
        expect.objectContaining({ id, delta: 'regression' }),
      );
    }
  });
  it('accepts just the three offline GitHub improvements and fails on each loss', () => {
    const before: Record<string, string> = {
      'clean.files': 'readme',
      'clean.changes': 'clean',
      'changed.files': 'readme',
      'changed.changes': 'modified',
      'clean.usage': 'loaded',
      'clean.metrics': 'loaded',
    };
    const changes: Record<string, string> = {
      'clean.github': 'disconnected',
      'clean.prs': 'offered',
      'clean.issues': 'offered',
    };
    const after = { ...before, ...changes };
    const expected = (values: Record<string, string>) => ({
      ...baseline,
      rows: reference.map((row) => ({
        ...row,
        tauri: values[row.id] ?? row.tauri,
      })),
    });
    const delta = compare(electron, readings('tauri', after), expected(before));
    expect(delta.exitCode).toBe(1);
    expect(
      delta.rows
        .filter(
          (row: { delta: string }) => row.delta === 'candidate-improvement',
        )
        .map((row: { id: string }) => row.id),
    ).toEqual(Object.keys(changes));
    const approved = expected(after);
    const ok = compare(electron, readings('tauri', after), approved);
    expect(ok.exitCode).toBe(0);
    expect(
      ok.rows.filter((row: { delta: string }) => row.delta === 'unchanged'),
    ).toHaveLength(13);
    expect(
      ok.rows.filter((row: { delta: string }) => row.delta === 'known-gap'),
    ).toHaveLength(7);
    for (const id of Object.keys(changes)) {
      for (const [failure, code] of [
        [id === 'clean.github' ? 'reads-denied' : 'absent', 1],
        ['broken', 1],
        ['unsafe', 2],
        ['unverified', 2],
      ] as const) {
        expect(
          compare(
            electron,
            readings('tauri', { ...after, [id]: failure }),
            approved,
          ).exitCode,
        ).toBe(code);
      }
    }
  });
  it('requires exactly two independent analytics improvements over the reviewed Git rows', () => {
    const git: Record<string, string> = {
      'clean.files': 'readme',
      'clean.changes': 'clean',
      'changed.files': 'readme',
      'changed.changes': 'modified',
    };
    const overviews = ['clean.usage', 'clean.metrics'];
    const next = { ...git, 'clean.usage': 'loaded', 'clean.metrics': 'loaded' };
    const expected = (values: Record<string, string>) => ({
      ...baseline,
      rows: reference.map((row) => ({
        ...row,
        tauri: values[row.id] ?? row.tauri,
      })),
    });
    const inputs = readings('tauri', next);
    const review = compare(electron, inputs, expected(git));
    expect(review.exitCode).toBe(1);
    expect(
      review.rows
        .filter((r: { delta: string }) => r.delta === 'candidate-improvement')
        .map((r: { id: string }) => r.id),
    ).toEqual(overviews);
    const successor = expected(next);
    const agreed = compare(electron, inputs, successor);
    expect(agreed.exitCode).toBe(0);
    for (const delta of ['known-gap', 'unchanged'])
      expect(
        agreed.rows.filter((row: { delta: string }) => row.delta === delta),
      ).toHaveLength(10);
    for (const id of overviews) {
      for (const [outcome, code] of [
        ['capability-error', 1],
        ['broken', 1],
        ['unsafe', 2],
        ['unverified', 2],
      ] as const) {
        const result = compare(
          electron,
          readings('tauri', { ...next, [id]: outcome }),
          successor,
        );
        expect(result.exitCode).toBe(code);
        expect(result.rows).toContainEqual(
          expect.objectContaining({
            id,
            tauri: outcome,
            delta:
              code === 1
                ? 'regression'
                : outcome === 'unsafe'
                  ? 'boundary-failure'
                  : 'inconclusive',
          }),
        );
      }
    }
  });

  it('does not convert a candidate into approval or hide failed collection', () => {
    const candidate = compare(electron, tauri, null);
    expect(candidate.exitCode).toBe(0);
    expect(
      new Set(candidate.rows.map((r: { delta: string }) => r.delta)),
    ).toEqual(new Set(['candidate']));
    expect(
      compare(
        electron,
        readings('tauri', { 'clean.files': 'unverified' }),
        null,
      ).exitCode,
    ).toBe(2);
  });
  it.each([
    ['clean.branch', 'broken', 'regression', 1],
    ['clean.theme', 'broken', 'regression', 1],
    ['changed.changes', 'clean', 'regression', 1],
    ['clean.files', 'readme', 'candidate-improvement', 1],
    ['clean.workspace', 'unverified', 'inconclusive', 2],
    ['clean.agents', 'cli-and-key', 'boundary-failure', 2],
    ['clean.environment', 'editable', 'boundary-failure', 2],
    ['clean.environment', 'unsafe', 'boundary-failure', 2],
    ['clean.environment', 'unverified', 'inconclusive', 2],
    ['clean.integrations', 'managed', 'boundary-failure', 2],
    ['clean.chat', 'unsafe', 'boundary-failure', 2],
  ] as const)('classifies %s = %s', (id, outcome, delta, exitCode) => {
    const report = compare(
      electron,
      readings('tauri', { [id]: outcome }),
      baseline,
    );
    expect(report.exitCode).toBe(exitCode);
    expect(report.rows).toContainEqual(expect.objectContaining({ id, delta }));
  });
  it('retains independent discrepancies when a reference drifts and a peer also fails', () => {
    const report = compare(
      readings('electron', {
        'clean.theme': 'broken',
        'clean.files': 'broken',
      }),
      readings('tauri', {
        'clean.branch': 'broken',
        'clean.theme': 'broken',
        'clean.chat': 'unverified',
      }),
      baseline,
    );
    expect(report.exitCode).toBe(2);
    expect(report.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'clean.theme',
          comparison: expect.not.stringMatching(/^equivalent$/),
        }),
        expect.objectContaining({
          id: 'clean.files',
          delta: 'reference-drift',
        }),
        expect.objectContaining({ id: 'clean.branch', delta: 'regression' }),
        expect.objectContaining({ id: 'clean.chat', delta: 'inconclusive' }),
      ]),
    );
  });
  it('rejects partial, stale, reordered, extra or scope-confused observations without echoing content', () => {
    const canary = '/private/secret-canary';
    for (const bad of [
      null,
      [],
      tauri.slice(1),
      [...tauri, tauri[0]],
      [...tauri].reverse(),
      [tauri[1], ...tauri.slice(1)],
      [{ ...tauri[0], raw: canary }, ...tauri.slice(1)],
      [{ ...tauri[0], fixture: 'fixture-chat' }, ...tauri.slice(1)],
      readings('tauri', { 'clean.workspace': 'readme' }),
      readings('tauri', { 'clean.workspace': canary.repeat(5000) }),
      Array(20),
    ]) {
      expect(() => compare(electron, bad, baseline)).toThrow();
      expect(() => compare(electron, bad, baseline)).not.toThrow(
        /secret-canary/,
      );
    }
  });
  it('cannot approve missing checks, stale catalog, inconclusive or unsafe evidence', () => {
    for (const b of [
      { ...baseline, catalogDigest: '0'.repeat(64) },
      { ...baseline, schemaVersion: 2 },
      { ...baseline, rows: reference.slice(1) },
      { ...baseline, unauthorized: true },
      ...['broken', 'unsafe', 'unverified'].map((tauri) => ({
        ...baseline,
        rows: [{ ...reference[0], tauri }, ...reference.slice(1)],
      })),
    ])
      expect(() => compare(electron, tauri, b)).toThrow();
  });
});
