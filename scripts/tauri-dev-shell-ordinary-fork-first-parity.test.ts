import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyProvenance } from './tauri-dev-shell-ordinary-fork-first-established-provenance.mjs';
import { firstCompatible } from '../src/main/tauri/devShellOrdinaryForkFirst';
import {
  samples,
  schedules,
} from '../spikes/tauri-dev-shell/ordinary-fork-first-rs/fixtures.mjs';
import { schedules as reference } from '../spikes/tauri-dev-shell/ordinary-mixed-rs/fixtures.mjs';
import { compareIndependent } from '../spikes/tauri-dev-shell/ordinary-fork-first-rs/independent.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-fork-first-rs/replay';
import { traces } from '../spikes/tauri-dev-shell/ordinary-fork-first-rs/traces.mjs';
import { project } from '../spikes/tauri-dev-shell/ordinary-fork-first-rs/traces.ts';

const records = samples();
const encode = (patch: object) => JSON.stringify({ ...records[0], ...patch });
const result = (patch: object) => JSON.parse(replay(encode(patch)));
const own =
  'child49-009ae96b812b4f7d64168de74b782d2367129a41f1a55fe26d777342d9049e0a';
const success = [1, 'codex', 'offline-example-v1', own, 'established', false];

describe('one pending first Send and one ordinary conversation', () => {
  it('allows both orders, preserves earlier pairings and rejects a first role without child identity', () => {
    const roles = [
      [false, false],
      [true, false],
      [true, true],
      [false, true],
    ] as const;
    // ordinary, established child, pending first, malformed first
    const outcomes = [
      [true, true, true, false],
      [true, true, false, false],
      [true, false, false, false],
      [false, false, false, false],
    ];
    for (const [i, [leftChild, leftFirst]] of roles.entries()) {
      for (const [j, [rightChild, rightFirst]] of roles.entries()) {
        expect(
          firstCompatible(leftChild, leftFirst, rightChild, rightFirst),
        ).toBe(outcomes[i][j]);
      }
    }
    for (const first of ['child', 'ordinary']) {
      expect(result({ first }).slice(0, 8)).toEqual([
        true,
        true,
        success,
        true,
        'stopping',
        'working',
        true,
        [2],
      ]);
      for (const peer of ['child', 'first', 'same', 'foreign'])
        expect(result({ first, peer }).slice(0, 3)).toEqual([
          false,
          false,
          null,
        ]);
      for (const peer of ['settling', 'full'])
        expect(result({ first, peer }).slice(0, 3)).toEqual([
          true,
          false,
          null,
        ]);
    }
  });
  it('requires the original committed owner, session, model and visible source before a claim', () => {
    for (const lineage of [
      'sourceCleared',
      'sourceClosed',
      'spent',
      'duplicate',
      'foreign',
      'prior',
      'wrongModel',
      'wrongOwner',
      'tamper',
    ]) {
      const verdict = result({ lineage });
      expect(verdict[0], lineage).toBe(false);
      expect(verdict[2], lineage).toBeNull();
    }
    for (const input of [
      { lineage: 'beforeClaim' },
      { lineage: 'noWinner' },
      { intent: 'resume' },
      { peer: 'stale' },
    ])
      expect(result(input)[2]).toBeNull();
    for (const binding of [
      { revision: 3 },
      { revision: 0 },
      { generation: 0 },
      { generation: 2 },
      { feed: 2 },
      { lineage: 'revoked' },
    ]) {
      expect(result(binding).slice(2, 4)).toEqual([null, false]);
    }
  });
  it('never reclaims after cancellation, even when no child row or usable session remains', () => {
    const spent = result({ lineage: 'afterClaim' });
    expect(spent[2]).toEqual([
      1,
      'codex',
      'offline-example-v1',
      null,
      'spent',
      false,
    ]);
    expect(spent[7]).toEqual([]);
    for (const lineage of ['beforeCapture', 'alias']) {
      const inserted = result({ lineage });
      expect(inserted[2]).toEqual([
        1,
        'codex',
        'offline-example-v1',
        null,
        'missing',
        false,
      ]);
      expect(inserted[7]).toEqual([2]);
    }
    for (const mode of ['stop', 'force']) {
      expect(result({ mode })[4]).toBe(mode === 'stop' ? 'stopping' : 'forced');
      expect(result({ mode, crossed: true })[4]).toBe('running');
    }
    for (const peer of ['none', 'reserved', 'terminal']) {
      const r = result({ peer });
      expect(r[2]).toEqual(success);
      expect(r[5]).toBe('needs_attention');
    }
  });
  it('requires both pending budgets before spending a seed, including the projected handle', () => {
    for (const pending of [false, true]) {
      const retained = pending ? 18 : 19,
        padding = pending ? 58398 : 60964;
      for (const boundary of [{ padding }, { retained }]) {
        const r = result({ ...boundary, pending });
        expect(r[6]).toBe(true);
        expect(r[2]).toEqual(success);
      }
      for (const excess of [
        { padding: padding + 1 },
        { retained: retained + 1 },
      ]) {
        const r = result({ ...excess, pending });
        expect(r[6]).toBe(false);
        expect(r[2]).toBeNull();
        expect(r[7]).toEqual([]);
      }
    }
  });
  it('preserves 53 distinct records and all ten real Electron schedules', () => {
    const encoded = records.map((v: object) => JSON.stringify(v));
    expect(encoded).toHaveLength(53);
    expect(new Set(encoded).size).toBe(53);
    for (const row of encoded) expect(JSON.parse(replay(row))).toHaveLength(9);
    expect(schedules()).toStrictEqual(reference());
    expect(schedules()).toHaveLength(10);
    for (const [i, { first, mode, expected }] of schedules().entries()) {
      expect(records[i]).toMatchObject({
        first,
        mode,
        lineage: 'pending',
        intent: 'first',
        peer: 'ordinary',
      });
      const r = result(records[i]);
      expect(r[2]).toEqual(success);
      expect(r[8]).toStrictEqual(expected);
    }
  });
  it('rejects malformed and oversized inputs before any decision', () => {
    for (const text of ['null', '{', '[]', ' '.repeat(2049) + encode({})])
      expect(replay(text)).toBe('');
    for (const invalid of [
      { first: 'left' },
      { lineage: 'child' },
      { intent: 'retry' },
      { padding: 65537 },
      { retained: 33 },
      { revision: '1' },
      { feed: -1 },
      { generation: null },
      { crossed: 0 },
      { sessionId: own },
      { harness: 'codex' },
      { model: 'synthetic' },
      { forkSession: true },
      { sourceTurnId: 'other' },
      { peer: undefined },
    ]) {
      expect(replay(encode(invalid))).toBe('');
    }
  });
  it('compares both ports against independent outputs including every decision and malformed cases', () => {
    expect(compareIndependent(replay, replay)).toEqual({
      independent: 26,
      malformed: 32,
    });
    for (let i = 0; i < 9; i++) {
      const mutant = (raw: string) => {
        const value = replay(raw);
        if (!value) return '';
        const output = JSON.parse(value);
        output[i] = null;
        return JSON.stringify(output);
      };
      expect(() => compareIndependent(mutant, mutant)).toThrow();
    }
  });
  it.each([
    'retry',
    'repeat',
    'forged',
    'lostClaim',
    'merged',
    'attention',
    'malformed',
  ])('detects %s on either side of the adapter', (fault) => {
    const mutant = (raw: string) => {
      const value = replay(raw);
      if (!value) return fault === 'malformed' ? '[]' : '';
      const output = JSON.parse(value);
      if (fault === 'retry' && output[2]) output[2][5] = true;
      if (fault === 'repeat' && output[2]) output[2][0] = 2;
      if (fault === 'forged' && !output[2]) output[2] = success;
      if (fault === 'lostClaim') output[2] = null;
      if (fault === 'merged') output[8].rows[0][3] = 'a1b2';
      if (fault === 'attention') output[5] = 'needs_attention';
      return JSON.stringify(output);
    };
    expect(() => compareIndependent(mutant, replay)).toThrow();
    expect(() => compareIndependent(replay, mutant)).toThrow();
  });
});
describe('fork delivery and settlement', () => {
  it('preserves the ordered 94 frames, release groups and observed settlements', () => {
    let count = 0;
    const seen = new Set();
    for (const { frames, expected } of traces()) {
      const actual = project(frames);
      expect(actual).toStrictEqual(expected);
      seen.add(JSON.stringify(actual));
      count += frames.length;
    }
    expect(count).toBe(94);
    expect(seen.size).toBe(10);
  });

  it('detects merged, exchanged and reordered deltas despite identical owner counts', () => {
    const { frames, expected } = traces()[0];
    const merged = frames.slice();
    merged[2] = { ...frames[2], delta: 'a1' };
    merged.splice(4, 1);
    expect(project(merged).events).not.toEqual(expected.events);
    for (const i of [3, 4]) {
      const reordered = frames.slice();
      [reordered[2], reordered[i]] = [frames[i], frames[2]];
      if (i === 3) {
        reordered[2] = { ...frames[2], delta: frames[3].delta };
        reordered[3] = { ...frames[3], delta: frames[2].delta };
      }
      expect(project(reordered).events).not.toEqual(expected.events);
    }
    expect(() => project([...frames, frames[2]])).toThrow();
    expect(() => project(frames.slice(0, -1))).toThrow();
    expect(() => project([frames[0], ...frames])).toThrow();
  });

  it('distinguishes serial completion from joint settlement in either admission order', () => {
    for (const first of ['child', 'ordinary']) {
      const second = first === 'child' ? 'ordinary' : 'child';
      const observe = (mode: string) =>
        project(
          traces().find(
            (t: { first: string; mode: string }) =>
              t.first === first && t.mode === mode,
          ).frames,
        );
      expect(observe('first').settlements).toEqual([[first], [second]]);
      expect(observe('second').settlements).toEqual([[second], [first]]);
      expect(observe('together').releases).toEqual([[first, second]]);
      expect(observe('together').settlements).toEqual([['ordinary', 'child']]);
      for (const mode of ['stop', 'force']) {
        expect(observe(mode).stops).toEqual([mode + '-' + first]);
        expect(observe(mode).settlements).toEqual([[first], [first], [second]]);
      }
    }
  });
});

describe('historical first-Send denial provenance', () => {
  const manifest =
    'spikes/tauri-dev-shell/ordinary-fork-first-rs/provenance.json';
  const previous =
    'spikes/tauri-dev-shell/ordinary-fork-pair-rs/provenance.json';
  const verifier = 'scripts/tauri-dev-shell-ordinary-fork-pair-provenance.mjs';
  const caller = 'src/main/tauri/devShellChatStream.ts';
  const oldDenial = 'src/main/tauri/devShellOrdinaryConcurrencyStore.test.ts';
  it('preserves the 118 T52 inputs, 16 reverse edits, seven originals and T50 SQLite denial', () => {
    const bytes = readFileSync(previous);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      '0a2829955bca2934d88c31f14fba68af7a171064df9c89377c176a0ea5af6dd7',
    );
    expect(
      readFileSync(verifier, 'utf8').split(
        'a3e649fa4dce2ef141d0f7fa4190fff988abf731c89a5c4ba1736a256b8adf1d',
      ),
    ).toHaveLength(2);
    const prior = JSON.parse(bytes.toString('utf8'));
    expect(Object.keys(prior.live)).toHaveLength(118);
    expect(Object.keys(prior.reverse)).toHaveLength(16);
    expect(Object.keys(prior.preimages)).toHaveLength(7);
    const { live, reverse, preimages } = JSON.parse(
      readFileSync(manifest, 'utf8'),
    );
    const changed = Object.keys(prior.live).filter(
      (file) => live[file] !== prior.live[file],
    );
    expect(Object.keys(reverse).sort()).toEqual(changed.sort());
    for (const file of changed)
      expect(reverse[file].original).toBe(prior.live[file]);
    expect(preimages[oldDenial].original).toBe(
      'd765e16eacf94b594df023fb1d3b5dbfed09c5efe52e1dd20612f462344ef4ca',
    );
    expect(
      preimages[oldDenial].edits
        .flatMap((e: [number, number, string[]]) => e[2])
        .join(' '),
    ).toContain('excludes first child execution in both admission orders');
    const checked = new Set<string>();
    const historical = verifyProvenance((path: string) => {
      expect(path).not.toContain('/.smoke/');
      checked.add(path);
      return readFileSync(path);
    });
    for (const file of new Set([
      ...Object.keys(prior.live),
      ...Object.keys(live),
    ]))
      expect(
        [...checked].some((path) => path.endsWith('/' + file)),
        file,
      ).toBe(true);
    expect(historical.size).toBe(8);
    expect(
      historical.get(
        'scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs',
      ),
    ).toBe('bb96910a115f7c058f745a58c7d5bd6be9ea9780dce62dffc00ca0e93fa8c8cb');
  });
  function rejectsChange(file: string, mutate: (input: Buffer) => Buffer) {
    let touched = false;
    expect(() =>
      verifyProvenance((path: string) => {
        const bytes = readFileSync(path);
        if (!path.endsWith('/' + file)) return bytes;
        touched = true;
        return mutate(bytes);
      }),
    ).toThrow(/provenance mismatch/);
    expect(touched, file).toBe(true);
  }
  it.each([
    previous,
    verifier,
    caller,
    oldDenial,
    'scripts/tauri-dev-shell-ordinary-fork-first-provenance.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs',
    'scripts/tauri-workflow/ordinary-mixed.js',
    'scripts/tauri-workflow/ordinary-mixed.rs',
    'scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts',
    'src/main/tauri/devShellOrdinaryForkFirst.ts',
    'src/main/tauri/devShellOrdinaryForkFirstStore.ts',
    'src/main/harness/supervisor.forkFirst.test.ts',
    'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first.rs',
    'spikes/tauri-dev-shell/src/transport.ts',
    'spikes/tauri-dev-shell/ordinary-fork-first-rs/replay.ts',
    'spikes/tauri-dev-shell/ordinary-fork-first-rs/fixtures.mjs',
    'spikes/tauri-dev-shell/ordinary-fork-first-rs/independent.mjs',
    'spikes/tauri-dev-shell/ordinary-fork-first-rs/traces.mjs',
  ])('refuses unreviewed live drift at %s', (file) => {
    rejectsChange(file, (bytes) => Buffer.concat([bytes, Buffer.from(' ')]));
  });

  it('rejects missing inputs, substituted pins, forged preimages and overlapping reverse edits', () => {
    for (const fault of [
      'missing',
      'pin',
      'preimage',
      'substitution',
      'overlap',
    ]) {
      rejectsChange(manifest, (bytes) => {
        const data = JSON.parse(bytes.toString('utf8'));
        const edits = data.reverse[caller].edits;
        if (fault === 'missing') delete data.live[caller];
        if (fault === 'pin') data.live[caller] = data.reverse[caller].original;
        if (fault === 'preimage')
          data.preimages[oldDenial].original = data.live[oldDenial];
        if (fault === 'substitution') edits[0][2] = ['forged'];
        if (fault === 'overlap') edits.push(edits[0]);
        return Buffer.from(JSON.stringify(data));
      });
    }
  });
});
