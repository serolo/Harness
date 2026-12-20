import { readFileSync } from 'node:fs';
import { verifyProvenance } from './tauri-dev-shell-ordinary-fork-first-established-provenance.mjs';
import { describe, expect, it } from 'vitest';
import { compareIndependent } from '../spikes/tauri-dev-shell/ordinary-concurrency-rs/independent.mjs';
import { samples } from '../spikes/tauri-dev-shell/ordinary-concurrency-rs/fixtures.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-concurrency-rs/replay';

const inputs = samples();
const wire = (patch: object = {}) => JSON.stringify({ ...inputs[0], ...patch });
const result = (patch: object = {}) => JSON.parse(replay(wire(patch)));

describe('ordinary two-slot replay reference', () => {
  it('measures all seven independent decisions for each distinct recorded case', () => {
    const rows = inputs.map((entry) => JSON.stringify(entry));
    expect(rows).toHaveLength(50);
    expect(new Set(rows).size).toBe(50);
    for (const row of rows) expect(JSON.parse(replay(row))).toHaveLength(7);
    expect(result()).toEqual([
      true,
      true,
      [true, 2, 'turn_end'],
      'stopping',
      'working',
      true,
      [0, 4],
    ]);
  });

  it('separates ownership, request binding and interruption targeting', () => {
    for (const owners of [
      ['A'],
      ['B', 'C'],
      ['foreign'],
      ['settling'],
      ['fork'],
    ]) {
      expect(result({ owners })[0]).toBe(false);
    }
    for (const owners of [[], ['B'], ['C']]) {
      expect(result({ owners })[0]).toBe(true);
    }
    for (const patch of [
      { generation: 2 },
      { feed: 2 },
      { revision: 3 },
      { revision: 0 },
    ]) {
      expect(result(patch).slice(0, 2)).toEqual([true, false]);
    }
    for (const action of ['stop', 'force', 'finish']) {
      expect(result({ crossed: true, action })[3]).toBe('running');
    }
    expect(result({ action: 'force' })[3]).toBe('forced');
    expect(result({ phase: 'forced', action: 'finish' })[3]).toBe(
      'interrupted',
    );
    expect(result({ phase: 'completed', action: 'force' })[3]).toBe(
      'completed',
    );
  });

  it('ignores stale deliveries while rejecting foreign starts, duplicates and out-of-order terminals', () => {
    for (const frames of [
      'S!',
      'SS',
      '!',
      'XS',
      'dS',
      'Sddddd',
      'SEd',
      'SXE',
      'SdEE',
    ])
      expect(result({ frames })[2]).toBeNull();
    expect(result({ frames: 'xSxdxEd' })[2]).toBeNull();
    expect(result({ frames: 'xSxdxEx' })[2]).toEqual([true, 1, 'turn_end']);
    expect(result({ frames: 'SdX' })[2]).toEqual([true, 1, 'error']);
    expect(result({ frames: 'Sdddd' })[2]).toEqual([true, 4, null]);
  });

  it('retains working until the last live owner settles, even with sparse hidden history and reversed completion order', () => {
    for (const [a, b] of [
      ['A*', 'B'],
      ['A', 'B*'],
      ['A*', 'B*'],
      ['A', 'B'],
    ]) {
      const turns = [
        [a, 2, 0],
        ['A-', 1, 0],
        ['-', 1, 0],
        [b, 1, 0],
      ];
      for (const [target, idx] of [
        ['A', 0],
        ['B', 3],
      ]) {
        const r = result({ turns, target });
        expect(r[4]).toBe(
          a === 'A' && b === 'B' ? 'needs_attention' : 'working',
        );
        expect(r[6]).toEqual([idx]);
      }
    }
  });

  it('charges pending prompts, streaming headroom and hidden records before admitting a second target', () => {
    const hidden = (n: number, events: number) =>
      Array.from({ length: n }, () => ['-', events, 0]);
    for (const turns of [hidden(31, 1), hidden(20, 6), [['A-', 1, 62000]]]) {
      expect(result({ turns })[5]).toBe(true);
      expect(result({ turns, pending: ['B'] })[5]).toBe(false);
    }
    expect(result({ turns: [...hidden(20, 6), ['B*', 1, 0]] })[5]).toBe(false);
    const turns = [['-', 1, 61000]];
    expect(result({ turns, prompt: 'a'.repeat(1024) })[5]).toBe(true);
    expect(result({ turns, prompt: '"'.repeat(1024) })[5]).toBe(false);
  });

  it('rejects malformed input rather than coercing it into a decision', () => {
    for (const s of ['null', '{}', '[', ' '.repeat(16385) + wire()])
      expect(replay(s)).toBe('');
    for (const patch of [
      { prompt: '🧪'.repeat(257) },
      { prompt: '\ud800' },
      { feed: -1 },
      { revision: 1.5 },
      { generation: '1' },
      { owners: ['A', 'B', 'C'] },
      { pending: ['one', 'two'] },
      { turns: [['A', 7, 0]] },
      { frames: 'unknown' },
      { target: 'fork' },
      { auth: true },
    ])
      expect(replay(wire(patch))).toBe('');
    expect(result({ prompt: '🧪'.repeat(256) })[5]).toBe(true);
  });

  it('detects common errors, drops and acceptance of malformed cases on either side', () => {
    expect(compareIndependent(replay, replay)).toEqual({
      independent: 16,
      malformed: 24,
    });
    for (let i = 0; i < 7; i++) {
      const wrong = (raw: string) => {
        const original = replay(raw);
        if (!original) return '';
        const row = JSON.parse(original);
        row[i] = null;
        return JSON.stringify(row);
      };
      expect(() => compareIndependent(wrong, wrong)).toThrow(
        /Independent decision/,
      );
    }
    for (const [left, right] of [
      [replay, () => ''],
      [() => '', replay],
    ]) {
      expect(() => compareIndependent(left, right)).toThrow(
        /Independent decision/,
      );
    }
    const permissive = (raw: string) => replay(raw) || '[]';
    expect(() => compareIndependent(replay, permissive)).toThrow(
      /Accepted malformed/,
    );
    expect(() => compareIndependent(permissive, replay)).toThrow(
      /Accepted malformed/,
    );
  });
});

// Captured directly from the frozen T49 source tree before integration.
// These values are independent of the replay runner and its reverse edits.
const accepted = {
  'scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs':
    'bb96910a115f7c058f745a58c7d5bd6be9ea9780dce62dffc00ca0e93fa8c8cb',
  'src/main/tauri/devShellChatStream.ts':
    'dbced9cadc28a31aed4a06b9da9be6acb13c74afdd5b38db9608af15494a1417',
  'src/main/tauri/devShellChatStreamStore.ts':
    'b5707c11845272c972df46a730977e9bffb7b5b3bdf3e1675088129c47c56b99',
  'src/main/tauri/devShellOrdinaryChat.ts':
    '16276ea4d9e0ecd8e136083f9e7152ca2d78105c6fd1fb068dc184657ca03d89',
  'src/main/tauri/devShellSidecar.ts':
    '3ba402ba70dcb86da604855abb0fa1635eb56993f0f40a65b9bc39ebefcd5f80',
  'spikes/tauri-dev-shell/src-tauri/src/broker.rs':
    'f40af56f01706266f685db3a6d66d0457481fbf7d7d1637455827802a9a3c3e8',
  'spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs':
    'd988d57fe0622618a9a25cd962bba22667a83fbb93b3b524c1f56eeba28e0b2d',
  'spikes/tauri-dev-shell/src-tauri/src/supervisor.rs':
    'e5df325f256bfddc077c70ae0ab8fc26b9d40c567a4c3c736c16528c04e5f41e',
};

describe('conjunctive T49 reconstruction and current source provenance', () => {
  it('reconstructs exactly the approved originals without a local preimage archive', () => {
    const historical = verifyProvenance((path: string) => {
      expect(path).not.toContain('/.smoke/');
      return readFileSync(path);
    });
    expect(Object.fromEntries(historical)).toEqual(accepted);
  });

  it.each([
    ...Object.keys(accepted),
    'src/main/tauri/devShellOrdinaryConcurrency.ts',
    'spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs',
    'spikes/tauri-dev-shell/src/transport.ts',
    'scripts/tauri-dev-shell-ordinary-concurrency-provenance.mjs',
    'spikes/tauri-dev-shell/ordinary-concurrency-rs/provenance.json',
  ])('rejects drift in %s without overwriting any file', (file) => {
    let tampered = false;
    const read = (path: string) => {
      const current = readFileSync(path);
      if (!path.endsWith('/' + file)) return current;
      tampered = true;
      if (file.endsWith('.json')) {
        // Well-formed manifest, but a substituted historical digest.
        const prior = accepted['src/main/tauri/devShellChatStream.ts'];
        const forged = current.toString().replace(prior, '0'.repeat(64));
        expect(forged).not.toEqual(current.toString());
        return Buffer.from(forged);
      }
      return Buffer.concat([current, Buffer.from(' ')]);
    };
    expect(() => verifyProvenance(read)).toThrow(/provenance mismatch/);
    expect(tampered).toBe(true);
  });
});
