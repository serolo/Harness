import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyProvenance } from './tauri-dev-shell-ordinary-fork-first-established-provenance.mjs';
import { firstEstablishedSlot } from '../src/main/tauri/devShellOrdinaryForkFirstEstablished';
import { firstCompatible } from '../src/main/tauri/devShellOrdinaryForkFirst';
import {
  samples,
  schedules,
} from '../spikes/tauri-dev-shell/ordinary-fork-first-established-rs/fixtures.mjs';
import { schedules as reference } from '../spikes/tauri-dev-shell/ordinary-fork-pair-rs/fixtures.mjs';
import { compareIndependent } from '../spikes/tauri-dev-shell/ordinary-fork-first-established-rs/independent.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-fork-first-established-rs/replay';
import { traces } from '../spikes/tauri-dev-shell/ordinary-fork-first-established-rs/traces.mjs';
import { project } from '../spikes/tauri-dev-shell/ordinary-fork-first-established-rs/traces.ts';

const records = samples();
const encode = (patch: object) => JSON.stringify({ ...records[0], ...patch });
const result = (patch: object) => JSON.parse(replay(encode(patch)));
const own =
  'child49-009ae96b812b4f7d64168de74b782d2367129a41f1a55fe26d777342d9049e0a';
const success = [1, 'codex', 'offline-example-v1', own, 'established', false];

const sibling =
  'child49-2520a7e656e382319ad49d6491a7e454916b45267635cf265e30178c014e8610';
describe('pending first Send and established fork replay', () => {
  it('extends the old six-pair policy only for complementary, provable roles', () => {
    const owner = { contextId: 'a', ordinaryOwner: 'doc', childOwner: 'doc' };
    const first = {
      ...owner,
      firstSource: 'src',
      claimed: true,
      admittedId: 'captured',
    };
    const previous = { ...owner, establishedFrom: 'turn' };
    for (const [peer, incomingFirst] of [
      [first, false],
      [previous, true],
    ] as const) {
      expect(firstCompatible(true, !incomingFirst, true, incomingFirst)).toBe(
        false,
      );
      expect(
        firstEstablishedSlot([peer], 'b', 'doc', incomingFirst, !incomingFirst),
      ).toBe(true);
      for (const other of [
        [],
        [owner],
        [{ ...peer, settling: true }],
        [{ ...peer, childOwner: 'old' }],
        [{ ...peer, ordinaryOwner: 'old' }],
        [{ ...previous, ...first }],
        [first, previous],
      ])
        expect(
          firstEstablishedSlot(
            other,
            'b',
            'doc',
            incomingFirst,
            !incomingFirst,
          ),
        ).toBe(false);
      for (const bad of [
        [true, true],
        [false, false],
        [!incomingFirst, incomingFirst],
      ]) {
        expect(firstEstablishedSlot([peer], 'b', 'doc', bad[0], bad[1])).toBe(
          false,
        );
      }
      expect(
        firstEstablishedSlot([peer], 'a', 'doc', incomingFirst, !incomingFirst),
      ).toBe(false);
      expect(
        firstEstablishedSlot(
          [peer],
          'b',
          undefined,
          incomingFirst,
          !incomingFirst,
        ),
      ).toBe(false);
    }
  });
  it.each(['left', 'right'])(
    'binds the first claim and established session with %s starting first',
    (first) => {
      for (const peer of ['child', 'uncaptured', 'reserved', 'terminal']) {
        for (const request of [
          {},
          { intent: 'resume', lineage: 'interrupted' },
        ]) {
          const r = result({ first, peer, ...request });
          expect(r.slice(0, 8)).toEqual([
            true,
            true,
            success,
            true,
            'stopping',
            ['reserved', 'terminal'].includes(peer)
              ? 'needs_attention'
              : 'working',
            true,
            [first === 'right' || peer === 'reserved' ? 2 : 3],
          ]);
          expect(r[9]).toBe(sibling);
          expect(r[2][3]).not.toBe(r[9]);
        }
      }
      for (const peer of [
        'first',
        'same',
        'foreign',
        'stale',
        'unverified',
        'full',
        'settling',
      ]) {
        const r = result({ first, peer });
        expect(r[2], peer).toBeNull();
        expect(r[7], peer).toEqual([]);
        expect(r[9], peer).toBeNull();
      }
    },
  );
  it('requires the original committed owner, session, model and visible source before a claim', () => {
    for (const lineage of [
      'sourceCleared',
      'sourceClosed',
      'spent',
      'duplicate',
      'foreign',
      'missing',
      'exchanged',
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
      expect(inserted[7]).toEqual([3]);
    }
    for (const mode of ['stop', 'force']) {
      expect(result({ mode })[4]).toBe(mode === 'stop' ? 'stopping' : 'forced');
      expect(result({ mode, crossed: true })[4]).toBe('running');
    }
    for (const peer of ['reserved', 'terminal']) {
      const r = result({ peer });
      expect(r[2]).toEqual(success);
      expect(r[5]).toBe('needs_attention');
    }
  });
  it('requires both pending budgets before spending a seed, including the projected handle', () => {
    for (const pending of [false, true]) {
      const peer = 'uncaptured';
      const padding = pending ? 56531 : 59097;
      const retained = pending ? 17 : 18;
      expect(result({ pending, peer, padding })[6]).toBe(true);
      expect(result({ pending, peer, retained })[6]).toBe(true);
      for (const excess of [
        { padding: padding + 1 },
        { retained: retained + 1 },
      ]) {
        const r = result({ pending, peer, ...excess });
        expect(r[6]).toBe(false);
        expect(r[2]).toBeNull();
        expect(r[9]).toBeNull();
      }
    }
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
  it('preserves 54 distinct records and all ten real Electron schedules', () => {
    const encoded = records.map((v: object) => JSON.stringify(v));
    expect(encoded).toHaveLength(54);
    expect(new Set(encoded).size).toBe(54);
    for (const row of encoded) expect(JSON.parse(replay(row))).toHaveLength(10);
    expect(schedules()).toStrictEqual(reference());
    expect(schedules()).toHaveLength(10);
    for (const [i, { first, mode, expected }] of schedules().entries()) {
      expect(records[i]).toMatchObject({
        first,
        mode,
        lineage: 'pending',
        intent: 'send',
        peer: 'child',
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
      { first: 'ordinary' },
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
      independent: 32,
      malformed: 36,
    });
    for (let i = 0; i < 10; i++) {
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
    'exchanged',
    'malformed',
  ])('detects %s on either side of the adapter', (fault) => {
    const mutant = (raw: string) => {
      const value = replay(raw);
      if (!value) return fault === 'malformed' ? '[]' : '';
      const output = JSON.parse(value);
      if (fault === 'exchanged' && output[2]) {
        [output[2][3], output[9]] = [output[9], output[2][3]];
      }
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
    for (const first of ['left', 'right']) {
      const second = first === 'left' ? 'right' : 'left';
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
      expect(observe('together').settlements).toEqual([[first, second]]);
      for (const mode of ['stop', 'force']) {
        expect(observe(mode).stops).toEqual([mode + '-' + first]);
        expect(observe(mode).settlements).toEqual([[first], [first], [second]]);
      }
    }
  });
});

describe('historical first-Send denial provenance', () => {
  const manifest =
    'spikes/tauri-dev-shell/ordinary-fork-first-established-rs/provenance.json';
  const previous =
    'spikes/tauri-dev-shell/ordinary-fork-first-rs/provenance.json';
  const verifier = 'scripts/tauri-dev-shell-ordinary-fork-first-provenance.mjs';
  const caller = 'src/main/tauri/devShellChatStream.ts';
  const oldDenial = 'src/main/tauri/devShellOrdinaryMixedSqlite.test.ts';
  it('preserves the 152 T53 inputs and the previous E/F refusals', () => {
    const bytes = readFileSync(previous);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      'cc10299d31a1b828f7d750e7e91d0ba8d137a8585aa3230c9fb50d31acc0682d',
    );
    expect(
      readFileSync(verifier, 'utf8').split(
        '2d8f1dc903f33fcf42a6662776cf09c2211c8c911b915d4baac2dbd75c5951e1',
      ),
    ).toHaveLength(2);
    const prior = JSON.parse(bytes.toString('utf8'));
    expect(Object.keys(prior.live)).toHaveLength(152);
    expect(Object.keys(prior.reverse)).toHaveLength(24);
    expect(Object.keys(prior.preimages)).toHaveLength(1);
    const { live, reverse } = JSON.parse(readFileSync(manifest, 'utf8'));
    const changed = Object.keys(prior.live).filter(
      (file) => live[file] !== prior.live[file],
    );
    expect(Object.keys(reverse).sort()).toEqual(changed.sort());
    for (const file of changed)
      expect(reverse[file].original).toBe(prior.live[file]);
    expect(reverse[oldDenial].original).toBe(
      '0b6fe5cebedb5c70974fdcdad5a4fbaf4b4990c81f44bd813183eba6b99062a4',
    );
    expect(
      reverse[
        'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_tests.rs'
      ].original,
    ).toBe('de9139ede3bb4c698439af8da51d83d5da340900ae971f0aaac2c6289ee84ca6');
    expect(
      reverse[oldDenial].edits
        .flatMap((e: [number, number, string[]]) => e[2])
        .join(' '),
    ).toContain('pending seed');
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
    'scripts/tauri-dev-shell-ordinary-fork-first-established-provenance.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-first-established-parity.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-first-parity.mjs',
    'scripts/tauri-workflow/ordinary-fork-first.js',
    'scripts/tauri-workflow/ordinary-fork-first.rs',
    'scripts/tauri-dev-shell-ordinary-fork-first-smoke.test.ts',
    'src/main/tauri/devShellOrdinaryForkFirstEstablished.ts',
    'src/main/tauri/devShellOrdinaryForkFirstEstablishedStore.ts',
    'src/main/harness/supervisor.forkFirstEstablished.test.ts',
    'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_established.rs',
    'spikes/tauri-dev-shell/src/transport.ts',
    'spikes/tauri-dev-shell/ordinary-fork-first-established-rs/replay.ts',
    'spikes/tauri-dev-shell/ordinary-fork-first-established-rs/fixtures.mjs',
    'spikes/tauri-dev-shell/ordinary-fork-first-established-rs/independent.mjs',
    'spikes/tauri-dev-shell/ordinary-fork-first-established-rs/traces.mjs',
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
          data.reverse[oldDenial].original = data.live[oldDenial];
        if (fault === 'substitution') edits[0][2] = ['forged'];
        if (fault === 'overlap') edits.push(edits[0]);
        return Buffer.from(JSON.stringify(data));
      });
    }
  });
});
