import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyProvenance } from './tauri-dev-shell-ordinary-fork-first-established-provenance.mjs';
import {
  samples,
  schedules,
} from '../spikes/tauri-dev-shell/ordinary-mixed-rs/fixtures.mjs';
import { compareIndependent } from '../spikes/tauri-dev-shell/ordinary-mixed-rs/independent.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-mixed-rs/replay';
import { traces } from '../spikes/tauri-dev-shell/ordinary-mixed-rs/traces.mjs';
import { project } from '../spikes/tauri-dev-shell/ordinary-mixed-rs/traces.ts';

const records = samples();
const encode = (values: object) => JSON.stringify({ ...records[0], ...values });
const result = (patch: object) => JSON.parse(replay(encode(patch)));
// Independently fixed for the fixture child, distinct from the parent and ordinary tab.
const own =
  'child49-009ae96b812b4f7d64168de74b782d2367129a41f1a55fe26d777342d9049e0a';

describe('T51 mixed owner replay', () => {
  it('retains distinct cases and the exact ten Electron schedules including stop, force and Resume', () => {
    const rows = records.map((input: object) => JSON.stringify(input));
    expect(rows).toHaveLength(51);
    expect(new Set(rows).size).toBe(51);
    for (const row of rows) expect(JSON.parse(replay(row))).toHaveLength(9);
    const traces = schedules();
    expect(traces).toHaveLength(10);
    for (const { first, mode, expected } of traces) {
      const matches = records
        .slice(0, 10)
        .filter(
          (input: { first: string; mode: string; peer: string }) =>
            input.first === first &&
            input.mode === mode &&
            input.peer === first,
        );
      expect(matches).toHaveLength(1);
      const r = result(matches[0]);
      expect(r.slice(0, 2)).toEqual(['established', true]);
      expect(r[5]).toBe('working');
      expect(r[8]).toStrictEqual(expected);
    }
  });

  it('keeps only an intact latest child handle after source loss and validates explicit Resume', () => {
    for (const lineage of ['own', 'sourceClosed', 'sourceCleared']) {
      const r = result({ lineage });
      expect(r.slice(0, 4)).toEqual(['established', true, own, true]);
      expect(r[7]).toEqual([1]);
      expect(result({ lineage, intent: 'resume' })[2]).toBeNull();
    }
    expect(result({ lineage: 'interrupted', intent: 'resume' })[2]).toBe(own);
    for (const lineage of ['older', 'missing']) {
      expect(result({ lineage }).slice(0, 3)).toEqual(['missing', false, null]);
    }
    for (const lineage of [
      'pending',
      'spent',
      'detached',
      'cleared',
      'foreign',
      'duplicate',
      'projected',
      'parent',
    ]) {
      const r = result({ lineage });
      expect(r.slice(0, 3)).toEqual([null, false, null]);
      if (['pending', 'spent', 'detached', 'cleared'].includes(lineage))
        expect(r[7]).toEqual([]);
    }
  });

  it('separates physical slot availability, conflicting owners, read authority and interruption targeting', () => {
    for (const peer of [
      'child',
      'same',
      'settling',
      'exclusive',
      'foreign',
      'full',
    ]) {
      expect(result({ peer }).slice(1, 3)).toEqual([false, null]);
    }
    for (const binding of [
      { feed: 2 },
      { generation: 0 },
      { generation: 2 },
      { revision: 0 },
      { revision: 3 },
    ]) {
      expect(result(binding).slice(1, 4)).toEqual([true, null, false]);
    }
    for (const mode of ['stop', 'force']) {
      expect(result({ mode })[4]).toBe(mode === 'stop' ? 'stopping' : 'forced');
      expect(result({ mode, crossed: true })[4]).toBe('running');
    }
    expect(result({ peer: 'none' })[5]).toBe('needs_attention');
  });

  it('charges future handle growth and pending prompts before either commit', () => {
    // The provisional turn must reserve a 72-byte child handle plus its
    // remaining events. A pending peer costs 2560 bytes plus encoded "peer".
    for (const pending of [false, true]) {
      const padding = pending ? 58398 : 60964;
      expect(result({ padding, pending })[6]).toBe(true);
      expect(result({ padding: padding + 1, pending })[6]).toBe(false);
      const retained = pending ? 18 : 19;
      expect(result({ retained, pending })[6]).toBe(true);
      expect(result({ retained: retained + 1, pending })[6]).toBe(false);
    }
  });

  it('rejects malformed, unbounded and unknown fields before producing decisions', () => {
    for (const raw of ['null', '[]', '{', ' '.repeat(2049) + encode({})])
      expect(replay(raw)).toBe('');
    for (const patch of [
      { revision: null },
      { generation: '1' },
      { feed: -1 },
      { padding: 65537 },
      { retained: 33 },
      { pending: 1 },
      { first: 'example' },
      { intent: 'first' },
      { mode: 'unknown' },
      { peer: 'wrong' },
      { lineage: 'inferred' },
      { crossed: 0 },
      { sessionId: own },
    ]) {
      expect(replay(encode(patch))).toBe('');
    }
  });

  it('catches shared errors in each decision even if the two implementations agree', () => {
    expect(compareIndependent(replay, replay)).toEqual({
      independent: 16,
      malformed: 24,
    });
    for (let i = 0; i < 9; i++) {
      const mutate = (encoded: string) => {
        const output = replay(encoded);
        if (!output) return '';
        const row = JSON.parse(output);
        row[i] = null;
        return JSON.stringify(row);
      };
      expect(() => compareIndependent(mutate, mutate)).toThrow(
        /Independent decision/,
      );
    }
  });

  it('rejects discarded inputs, projected child authorizations and crossed transcripts on either side', () => {
    for (const defect of ['drop', 'projected', 'crossed', 'malformed']) {
      const faulty = (raw: string) => {
        if (defect === 'drop') return '';
        const output = replay(raw);
        if (!output) return defect === 'malformed' ? '[]' : '';
        const row = JSON.parse(output);
        if (defect === 'projected' && JSON.parse(raw).lineage === 'projected')
          row[2] = own;
        if (defect === 'crossed') row[8].rows[1][3] = row[8].rows[0][3];
        return JSON.stringify(row);
      };
      expect(() => compareIndependent(faulty, replay)).toThrow();
      expect(() => compareIndependent(replay, faulty)).toThrow();
    }
  });
});

describe('mixed delivery and terminal order', () => {
  it('preserves all ten distinct delivery, interruption and settlement schedules', () => {
    const seen = new Set<string>();
    for (const { frames, expected } of traces()) {
      const observed = project(frames);
      expect(observed).toStrictEqual(expected);
      seen.add(JSON.stringify(observed));
    }
    expect(seen.size).toBe(10);
  });

  it('detects merged and reordered deltas and rejects delivery to a retired owner', () => {
    const { frames, expected } = traces()[0];
    const merged = frames.slice();
    merged[2] = { ...frames[2], delta: 'a1' };
    merged.splice(4, 1);
    expect(project(merged).events[0]).toStrictEqual([
      'ordinary',
      [['text', 'a1'], ['turn_end']],
    ]);
    expect(project(merged).events).not.toEqual(expected.events);
    const reordered = frames.slice();
    [reordered[2], reordered[4]] = [frames[4], frames[2]];
    expect(project(reordered).events).not.toEqual(expected.events);
    expect(() => project([...frames, frames[2]])).toThrow(/active mixed owner/);
  });

  it('distinguishes swapped terminal order from joint release with a later child settlement', () => {
    const child = traces().filter(
      (t: { first: string }) => t.first === 'child',
    );
    const observe = (mode: string) =>
      project(child.find((t: { mode: string }) => t.mode === mode).frames);
    const first = observe('first');
    const second = observe('second');
    const together = observe('together');
    expect(first.events).toEqual(second.events);
    expect(first.events).toEqual(together.events);
    expect(first.settlements).toEqual([['child'], ['ordinary']]);
    expect(second.settlements).toEqual([['ordinary'], ['child']]);
    expect(together.releases).toEqual([['child', 'ordinary']]);
    expect(together.settlements).toEqual([['ordinary', 'child']]);
  });
});

describe('mixed runtime and historical evidence', () => {
  const manifest = 'spikes/tauri-dev-shell/ordinary-mixed-rs/provenance.json';
  const predecessor =
    'spikes/tauri-dev-shell/ordinary-concurrency-rs/provenance.json';
  const startSite = 'src/main/tauri/devShellChatStream.ts';
  const t50Runner = 'scripts/tauri-dev-shell-ordinary-concurrency-parity.mjs';
  const t49Runner =
    'scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs';

  it('pins all previous live inputs and reconstructs exactly those that changed', () => {
    const previous = JSON.parse(readFileSync(predecessor, 'utf8')).live;
    const { live, reverse } = JSON.parse(readFileSync(manifest, 'utf8'));
    expect(Object.keys(previous)).toHaveLength(54);
    const changed = Object.keys(previous).filter(
      (path) => previous[path] !== live[path],
    );
    expect(Object.keys(reverse).sort()).toEqual(changed.sort());
    for (const path of changed)
      expect(reverse[path].original).toBe(previous[path]);
    expect(reverse[t50Runner].original).toBe(
      'c6ab17b5e85c2cb65bedb0eb1840cfc0355592bbff69ae1c7f314eaf8fa3472f',
    );
    expect(reverse[t49Runner].original).toBe(
      '3dff9f82453cd43376934a983b481e8903473a3fc967fd4d721316e2c92b266f',
    );
    const checked = new Set<string>();
    const historical = verifyProvenance((path: string) => {
      expect(path).not.toContain('/.smoke/');
      checked.add(path);
      return readFileSync(path);
    });
    for (const file of Object.keys(previous))
      expect([...checked].some((path) => path.endsWith('/' + file))).toBe(true);
    expect(historical.size).toBe(8);
    expect(historical.get(t49Runner)).toBe(
      'bb96910a115f7c058f745a58c7d5bd6be9ea9780dce62dffc00ca0e93fa8c8cb',
    );
  });

  it.each([
    'src/main/tauri/devShellOrdinaryMixed.ts',
    'src/main/tauri/devShellOrdinaryMixedStore.ts',
    'src/main/harness/supervisor.mixed.test.ts',
    'src/renderer/ipc/ordinaryChatConcurrency.ts',
    'spikes/tauri-dev-shell/src-tauri/src/ordinary_mixed.rs',
    'spikes/tauri-dev-shell/ordinary-mixed-rs/fixtures.mjs',
    'spikes/tauri-dev-shell/ordinary-mixed-rs/independent.mjs',
    'scripts/tauri-dev-shell-ordinary-mixed-parity.mjs',
    'scripts/tauri-dev-shell-ordinary-mixed-provenance.mjs',
    t50Runner,
    t49Runner,
    startSite,
  ])('detects live drift before accepting a historical match in %s', (file) => {
    let touched = false;
    expect(() =>
      verifyProvenance((path: string) => {
        const bytes = readFileSync(path);
        if (!path.endsWith('/' + file)) return bytes;
        touched = true;
        return Buffer.concat([bytes, Buffer.from(' ')]);
      }),
    ).toThrow(/provenance mismatch/);
    expect(touched).toBe(true);
  });
  it.each([manifest, predecessor])(
    'rejects omitted live inputs and forged reverse edits in %s',
    (file) => {
      for (const fault of ['missing', 'replaced', 'overlap']) {
        let touched = false;
        expect(() =>
          verifyProvenance((path: string) => {
            const bytes = readFileSync(path);
            if (!path.endsWith('/' + file)) return bytes;
            const data = JSON.parse(bytes.toString('utf8'));
            const edits = data.reverse[startSite].edits;
            if (fault === 'missing') delete data.live[startSite];
            if (fault === 'replaced') edits[0][2] = ['substituted'];
            if (fault === 'overlap') edits.push(edits[0]);
            touched = true;
            return Buffer.from(JSON.stringify(data));
          }),
        ).toThrow(/provenance mismatch/);
        expect(touched).toBe(true);
      }
    },
  );
});
