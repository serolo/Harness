import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyProvenance } from './tauri-dev-shell-ordinary-fork-first-established-provenance.mjs';
import { forkPairSlot } from '../src/main/tauri/devShellOrdinaryForkPair';
import { mixedSlot } from '../src/main/tauri/devShellOrdinaryMixed';
import {
  samples,
  schedules,
} from '../spikes/tauri-dev-shell/ordinary-fork-pair-rs/fixtures.mjs';
import { compareIndependent } from '../spikes/tauri-dev-shell/ordinary-fork-pair-rs/independent.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-fork-pair-rs/replay';
import { traces } from '../spikes/tauri-dev-shell/ordinary-fork-pair-rs/traces.mjs';
import { project } from '../spikes/tauri-dev-shell/ordinary-fork-pair-rs/traces.ts';

const records = samples();
const encode = (patch: object) => JSON.stringify({ ...records[0], ...patch });
const result = (patch: object) => JSON.parse(replay(encode(patch)));
const own =
  'child49-009ae96b812b4f7d64168de74b782d2367129a41f1a55fe26d777342d9049e0a';

describe('established fork replay', () => {
  it('preserves historical denial and lifts it only for a peer with positive provenance', () => {
    const unknown = {
      contextId: 'left',
      ordinaryOwner: 'main',
      childOwner: 'main',
    };
    const established = {
      ...unknown,
      establishedFrom: 'turn-a',
      admittedId: 'turn-b',
    };
    expect(mixedSlot([established], 'right', 'main', true)).toBe(false);
    expect(forkPairSlot([established], 'right', 'main', true)).toBe(true);
    expect(forkPairSlot([unknown], 'right', 'main', true)).toBe(false);
    expect(result({ peer: 'unverified' }).slice(0, 3)).toEqual([
      'established',
      false,
      null,
    ]);
    // A stale predecessor can look eligible for a slot, but cannot authorize a session.
    expect(result({ peer: 'stale' }).slice(0, 3)).toEqual([
      'established',
      true,
      null,
    ]);
    for (const peer of ['ordinary', 'child', 'uncaptured']) {
      expect(result({ peer }).slice(0, 3)).toEqual(['established', true, own]);
      expect(
        result({ peer, intent: 'resume', lineage: 'interrupted' })[2],
      ).toBe(own);
      expect(result({ peer, intent: 'resume' })[2]).toBeNull();
    }
  });

  it('keeps committed child sessions after parent loss but rejects invalid lineage and hidden turns', () => {
    for (const lineage of ['sourceClosed', 'sourceCleared']) {
      const r = result({ lineage });
      expect(r.slice(0, 3)).toEqual(['established', true, own]);
      expect(r[7]).toEqual([1]);
    }
    for (const lineage of ['missing', 'older'])
      expect(result({ lineage }).slice(0, 3)).toEqual(['missing', false, null]);
    for (const lineage of [
      'pending',
      'spent',
      'detached',
      'cleared',
      'foreign',
      'duplicate',
      'projected',
      'parent',
      'exchanged',
    ]) {
      const r = result({ lineage });
      expect(r.slice(0, 3)).toEqual([null, false, null]);
      if (['pending', 'spent', 'detached', 'cleared'].includes(lineage))
        expect(r[7]).toEqual([]);
    }
  });

  it('separates slot ownership, fresh reads, interruption targeting and last-owner attention', () => {
    for (const peer of ['same', 'settling', 'exclusive', 'foreign', 'full'])
      expect(result({ peer }).slice(1, 3)).toEqual([false, null]);
    for (const binding of [
      { feed: 2 },
      { generation: 0 },
      { generation: 2 },
      { revision: 0 },
      { revision: 3 },
    ])
      expect(result(binding).slice(1, 4)).toEqual([true, null, false]);
    for (const mode of ['stop', 'force']) {
      expect(result({ mode })[4]).toBe(mode === 'stop' ? 'stopping' : 'forced');
      expect(result({ mode, crossed: true })[4]).toBe('running');
    }
    expect(result({ peer: 'none' })[5]).toBe('needs_attention');
    expect(result({ peer: 'uncaptured' })[5]).toBe('working');
  });

  it('reserves provisional handle bytes and the pending sibling before admission', () => {
    for (const pending of [false, true]) {
      const padding = pending ? 58398 : 60964;
      const retained = pending ? 18 : 19;
      expect(result({ padding, pending })[6]).toBe(true);
      expect(result({ padding: padding + 1, pending })[6]).toBe(false);
      expect(result({ retained, pending })[6]).toBe(true);
      expect(result({ retained: retained + 1, pending })[6]).toBe(false);
      // A second provisional row costs 266 bytes, a comma and five
      // remaining events at 320 bytes each. Both 72-byte handles count.
      const pair = { peer: 'uncaptured', pending };
      expect(result({ ...pair, padding: padding - 1867 })[6]).toBe(true);
      expect(result({ ...pair, padding: padding - 1866 })[6]).toBe(false);
      expect(result({ ...pair, retained: retained - 1 })[6]).toBe(true);
      expect(result({ ...pair, retained })[6]).toBe(false);
    }
  });

  it('ties the complete distinct recording to all ten real supervisor schedules', () => {
    const encoded = records.map((row: object) => JSON.stringify(row));
    expect(encoded).toHaveLength(52);
    expect(new Set(encoded).size).toBe(52);
    for (const row of encoded) expect(JSON.parse(replay(row))).toHaveLength(9);
    const seen = new Set();
    for (const { first, mode, expected } of schedules()) {
      const matches = records
        .slice(0, 10)
        .filter(
          (r: { first: string; mode: string; peer: string }) =>
            r.first === first && r.mode === mode && r.peer === 'child',
        );
      expect(matches).toHaveLength(1);
      const r = result(matches[0]);
      expect(r.slice(0, 3)).toEqual(['established', true, own]);
      expect(r[5]).toBe('working');
      expect(r[8]).toStrictEqual(expected);
      seen.add(JSON.stringify([first, mode]));
    }
    expect(seen.size).toBe(10);
  });

  it('rejects malformed or oversized records and untrusted metadata', () => {
    for (const raw of ['{', 'null', '[]', ' '.repeat(2049) + encode({})])
      expect(replay(raw)).toBe('');
    for (const patch of [
      { first: 'ordinary' },
      { mode: 'retry' },
      { generation: '1' },
      { feed: -1 },
      { padding: 65537 },
      { retained: 33 },
      { lineage: 'ownChild' },
      { peer: null },
      { sessionId: own },
      { model: 'synthetic' },
      { intent: undefined },
      { revision: undefined, sourceTurnId: null },
    ])
      expect(replay(encode(patch))).toBe('');
  });

  it('catches identical defects in both ports for each independent decision', () => {
    expect(compareIndependent(replay, replay)).toEqual({
      independent: 24,
      malformed: 32,
    });
    for (let field = 0; field < 9; field++) {
      const broken = (raw: string) => {
        const output = replay(raw);
        if (!output) return '';
        const row = JSON.parse(output);
        row[field] = null;
        return JSON.stringify(row);
      };
      expect(() => compareIndependent(broken, broken)).toThrow(
        /Independent decision/,
      );
    }
  });

  it.each([
    'drop',
    'deny',
    'projected',
    'exchanged',
    'stale',
    'shared',
    'receipt',
    'attention',
    'reserve',
    'malformed',
  ])('rejects %s on either side even if all other decisions match', (fault) => {
    const broken = (raw: string) => {
      const output = replay(raw);
      if (!output) return fault === 'malformed' ? '[]' : '';
      const row = JSON.parse(output);
      const v = JSON.parse(raw);
      if (fault === 'drop') return '';
      if (fault === 'deny') row[1] = false;
      if (fault === 'projected' && v.lineage === 'projected') row[2] = own;
      if (fault === 'exchanged' && v.lineage === 'exchanged') row[2] = own;
      if (fault === 'stale' && v.peer === 'stale') row[2] = own;
      if (fault === 'shared') row[8].rows[1][1] = row[8].rows[0][1];
      if (fault === 'receipt') row[8].stops = ['stop-right'];
      if (fault === 'attention') row[5] = 'needs_attention';
      if (fault === 'reserve') row[6] = true;
      return JSON.stringify(row);
    };
    expect(() => compareIndependent(broken, replay)).toThrow();
    expect(() => compareIndependent(replay, broken)).toThrow();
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

describe('live and historical fork-pair proofs', () => {
  const manifest =
    'spikes/tauri-dev-shell/ordinary-fork-pair-rs/provenance.json';
  const previous = 'spikes/tauri-dev-shell/ordinary-mixed-rs/provenance.json';
  const verifier = 'scripts/tauri-dev-shell-ordinary-mixed-provenance.mjs';
  const priorPin =
    'f6a1947473ff4c998c4051e08b15ddb1e6d0999bb4d01979c59065ea3f3625bb';
  const caller = 'src/main/tauri/devShellChatStream.ts';
  const mixedTest = 'scripts/tauri-dev-shell-ordinary-mixed-parity.test.ts';
  const archived = {
    [mixedTest]:
      '8ed24961b8cac3801ec7cd6e53b308e0acd00a153cb40b9faac3e91b0fe86db6',
    'scripts/tauri-dev-shell-ordinary-concurrency-parity.test.ts':
      'd24a1937129d3227bbc80f6569189c2ab534104d92a40a644043710d0d6cb71d',
    'scripts/tauri-dev-shell-ordinary-mixed-smoke.test.ts':
      'db58d468e97b8b7042938359498f7798df8db6169540a108c466d41344d98877',
    'scripts/tauri-workflow/ordinary-mixed.js':
      '2dd836b790ff2f176520d0eb0346b78b2abdde86dd1bb27cb71723f4e8562478',
    'scripts/tauri-workflow/ordinary-mixed.rs':
      'f5e9f183d3a9aa8fa34a6409a9a17c4160858e49444fbd547b43ea601e9b7c8d',
  };
  it('retains the exact T51 root, 82 checks, 54 dependencies and eight originals', () => {
    const old = readFileSync(previous);
    expect(createHash('sha256').update(old).digest('hex')).toBe(
      'f7719b41a4538b0a5d6868295048ecd16a6604706a7126c78a128ed9fdf32432',
    );
    expect(readFileSync(verifier, 'utf8').split(priorPin)).toHaveLength(2);
    const prior = JSON.parse(old.toString('utf8')).live;
    const { live, reverse, preimages } = JSON.parse(
      readFileSync(manifest, 'utf8'),
    );
    expect(Object.keys(prior)).toHaveLength(82);
    const changed = Object.keys(prior).filter(
      (path) => live[path] !== prior[path],
    );
    expect(Object.keys(reverse).sort()).toEqual(changed.sort());
    for (const file of changed)
      expect(reverse[file].original).toBe(prior[file]);
    for (const [file, digest] of Object.entries(archived)) {
      expect(live[file]).toBeDefined();
      expect(preimages[file].original).toBe(digest);
      expect(live[file]).not.toBe(digest);
    }
    const checked = new Set<string>();
    const historical = verifyProvenance((path: string) => {
      expect(path).not.toContain('/.smoke/');
      checked.add(path);
      return readFileSync(path);
    });
    const nested = JSON.parse(
      readFileSync(
        'spikes/tauri-dev-shell/ordinary-concurrency-rs/provenance.json',
        'utf8',
      ),
    ).live;
    expect(Object.keys(nested)).toHaveLength(54);
    for (const file of Object.keys({ ...nested, ...prior, ...live }))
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
    caller,
    verifier,
    previous,
    'scripts/tauri-dev-shell-ordinary-fork-pair-provenance.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-pair-parity.mjs',
    'scripts/tauri-dev-shell-ordinary-mixed-parity.mjs',
    'src/main/tauri/devShellOrdinaryMixed.ts',
    'src/main/tauri/devShellOrdinaryForkPair.ts',
    'src/main/harness/supervisor.forkPair.test.ts',
    'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_pair.rs',
    'spikes/tauri-dev-shell/src/transport.ts',
    'spikes/tauri-dev-shell/ordinary-fork-pair-rs/replay.ts',
    'spikes/tauri-dev-shell/ordinary-fork-pair-rs/fixtures.mjs',
    'spikes/tauri-dev-shell/ordinary-fork-pair-rs/independent.mjs',
    'spikes/tauri-dev-shell/ordinary-fork-pair-rs/traces.mjs',
    ...Object.keys(archived),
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
          data.preimages[mixedTest].original = data.live[mixedTest];
        if (fault === 'substitution') edits[0][2] = ['forged'];
        if (fault === 'overlap') edits.push(edits[0]);
        return Buffer.from(JSON.stringify(data));
      });
    }
  });
});
