import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyProvenance } from './tauri-dev-shell-combined-diff-provenance.mjs';
import {
  samples,
  schedules,
} from '../spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/fixtures.mjs';
import { compareIndependent } from '../spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/independent.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/replay';
import { traces } from '../spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/traces.mjs';
import { project } from '../spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/traces.ts';

const records = samples();
const encode = (patch: object) => JSON.stringify({ ...records[0], ...patch });
const result = (patch: object) => JSON.parse(replay(encode(patch)));
const left =
  'child49-009ae96b812b4f7d64168de74b782d2367129a41f1a55fe26d777342d9049e0a';
const right =
  'child49-2520a7e656e382319ad49d6491a7e454916b45267635cf265e30178c014e8610';
const claim = (id: string | null, state = 'established') => [
  1,
  'codex',
  'offline-example-v1',
  id,
  state,
  false,
];

describe('two distinct first Sends from one retained example', () => {
  it.each(['left', 'right'])(
    'keeps both preimages pinned with %s first',
    (first) => {
      const [peer, child] = first === 'left' ? [left, right] : [right, left];
      for (const grant of ['narrow', 'combined']) {
        for (const phase of ['reserved', 'claimed', 'uncaptured', 'captured']) {
          const idle = phase === 'reserved' || phase === 'claimed';
          const r = result({ first, grant, peer: phase });
          expect(r.slice(0, 8)).toEqual([
            true,
            true,
            claim(child),
            true,
            'stopping',
            idle ? 'needs_attention' : 'working',
            true,
            [idle ? 1 : 2],
          ]);
          expect(r[9]).toBe(phase === 'captured' ? peer : null);
          for (const lineage of ['noWinner', 'exchanged', 'beforeClaim']) {
            const denied = result({ first, grant, peer: phase, lineage });
            expect(denied.slice(0, 3)).toEqual([true, true, null]);
            expect(denied[7]).toEqual([]);
            expect(denied[5]).toBe(idle ? 'idle' : 'working');
          }
          const spent = result({
            first,
            grant,
            peer: phase,
            lineage: 'afterClaim',
          });
          expect(spent[2]).toEqual(claim(null, 'spent'));
          expect(spent[7]).toEqual([]);
          expect(spent[5]).toBe(idle ? 'idle' : 'working');
          for (const lineage of ['alias', 'beforeCapture']) {
            const missing = result({ first, grant, peer: phase, lineage });
            expect(missing[2]).toEqual(claim(null, 'missing'));
            expect(missing[7]).toEqual([idle ? 1 : 2]);
            expect(missing[5]).toBe(idle ? 'needs_attention' : 'working');
            expect(missing[9]).toBe(phase === 'captured' ? peer : null);
          }
        }
      }
    },
  );
  it('refuses legacy, unilateral and substituted actions even with a free slot', () => {
    for (const grant of ['legacy', 'unilateral', 'substituted'])
      for (const first of ['left', 'right'])
        for (const peer of ['reserved', 'claimed', 'captured']) {
          const denied = result({ first, grant, peer });
          expect(denied.slice(0, 3)).toEqual([false, false, null]);
          expect(denied[7]).toEqual([]);
        }
  });
  it('never consumes the other seed under stale authority or an invalid peer', () => {
    for (const patch of [
      ...[
        'sourceCleared',
        'sourceClosed',
        'spent',
        'duplicate',
        'foreign',
        'wrongModel',
        'wrongOwner',
        'tamper',
        'revoked',
      ].map((lineage) => ({ lineage })),
      ...['same', 'full', 'foreign', 'unverified', 'settling', 'stale'].map(
        (peer) => ({ peer }),
      ),
      { feed: 2 },
      { generation: 2 },
      { revision: 0 },
      { revision: 3 },
    ]) {
      for (const first of ['left', 'right']) {
        const r = result({ ...patch, first });
        expect(r[2], JSON.stringify(patch)).toBeNull();
        expect(r[7]).toEqual([]);
        expect(r[9]).toBeNull();
      }
    }
  });
  it('accounts for each retained row, provisional handle and pending prompt', () => {
    for (const [peer, pending, padding, retained] of [
      ['captured', false, 60964, 19],
      ['captured', true, 58398, 18],
      ['uncaptured', false, 59097, 18],
      ['uncaptured', true, 56531, 17],
    ] as const) {
      for (const [key, n] of [
        ['padding', padding],
        ['retained', retained],
      ] as const) {
        const last = result({ peer, pending, [key]: n });
        expect(last[6]).toBe(true);
        expect(last[2]).toEqual(claim(right));
        const excess = result({ peer, pending, [key]: n + 1 });
        expect(excess[6]).toBe(false);
        expect(excess[2]).toBeNull();
        expect(excess[7]).toEqual([]);
      }
    }
  });
  it('requires 55 distinct inputs and every ordered completion and interruption', () => {
    const encoded = records.map((v: object) => JSON.stringify(v));
    expect(encoded).toHaveLength(55);
    expect(new Set(encoded).size).toBe(55);
    for (const raw of encoded) expect(JSON.parse(replay(raw))).toHaveLength(10);
    const seen = new Set<string>();
    for (const [i, { first, mode, expected }] of schedules().entries()) {
      seen.add(first + '/' + mode);
      expect(records[i]).toMatchObject({
        first,
        mode,
        lineage: 'pending',
        grant: 'combined',
        peer: 'captured',
      });
      const row = result(records[i]);
      expect(row[2]).toEqual(claim(first === 'left' ? right : left));
      expect(row[8]).toStrictEqual(expected);
    }
    expect(seen.size).toBe(10);
    for (const mode of ['force', 'stop']) {
      expect(result({ mode })[4]).toBe(
        mode === 'force' ? 'forced' : 'stopping',
      );
      expect(result({ mode, crossed: true })[4]).toBe('running');
    }
  });
  it('fails closed on missing fields, unknown fields and oversize inputs', () => {
    for (const raw of ['null', '{}', '[]', '{', ' '.repeat(2049) + encode({})])
      expect(replay(raw)).toBe('');
    for (const field of Object.keys(records[0]))
      expect(replay(encode({ [field]: undefined }))).toBe('');
    for (const field of [
      'firstWithFirst',
      'firstWithFirstAndEstablished',
      'paired',
      'firstWithEstablished',
      'ordinaryOnly',
      'ordinaryChildToken',
      'claimed',
      'sourceTurnId',
    ])
      expect(replay(encode({ [field]: true }))).toBe('');
  });
  it('requires all ten decision components from both implementations', () => {
    expect(compareIndependent(replay, replay)).toEqual({
      independent: 46,
      malformed: 46,
    });
    for (let i = 0; i < 10; i++) {
      const corrupt = (raw: string) => {
        const r = JSON.parse(replay(raw));
        r[i] = null;
        return JSON.stringify(r);
      };
      expect(() => compareIndependent(corrupt, corrupt)).toThrow(
        /Independent decision/,
      );
    }
  });
  it.each([
    'replay',
    'swapped',
    'claim-only',
    'claim-only attention',
    'crossed',
    'alias',
    'overflow',
    'stale',
    'revocation',
    'unilateral',
    'substituted',
    'attention',
    'malformed',
  ])('rejects %s mutations on either replay path', (fault) => {
    if (fault === 'claim-only attention') {
      const both = result({ peer: 'claimed', lineage: 'afterClaim' });
      expect(both[5]).toBe('idle');
      expect(both[7]).toEqual([]);
    }
    const mutate = (raw: string) => {
      const encoded = replay(raw);
      if (!encoded) return fault === 'malformed' ? '[]' : '';
      const row = JSON.parse(encoded);
      const sample = JSON.parse(raw);
      if (fault === 'replay' && row[2]) row[2][5] = true;
      if (fault === 'swapped' && sample.lineage === 'exchanged')
        row[2] = claim(left);
      if (fault === 'claim-only' && sample.lineage === 'afterClaim')
        row[7] = [1];
      if (
        fault === 'claim-only attention' &&
        sample.peer === 'claimed' &&
        sample.lineage === 'afterClaim'
      )
        row[5] = 'needs_attention';
      if (fault === 'crossed' && sample.crossed) row[4] = 'stopping';
      if (fault === 'alias' && sample.lineage === 'alias') row[2][3] = left;
      if (fault === 'overflow' && !row[6]) row[2] = claim(left);
      if (fault === 'stale' && sample.peer === 'stale') row[2] = claim(right);
      if (fault === 'revocation' && sample.lineage === 'revoked') row[3] = true;
      if (
        (fault === 'unilateral' || fault === 'substituted') &&
        sample.grant === fault
      )
        row[1] = true;
      if (fault === 'attention') row[8].edges.push('needs_attention');
      return JSON.stringify(row);
    };
    for (const [ts, rs] of [
      [mutate, replay],
      [replay, mutate],
    ])
      expect(() => compareIndependent(ts, rs)).toThrow(/decision/);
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

describe('offline first pair provenance', () => {
  const source = 'spikes/tauri-dev-shell/ordinary-fork-first-pair-rs/';
  const manifest = source + 'provenance.json';
  const previous =
    'spikes/tauri-dev-shell/ordinary-fork-first-established-rs/provenance.json';
  const caller = 'src/main/tauri/devShellChatStream.ts';
  const oldDenial =
    'src/main/tauri/devShellOrdinaryForkFirstEstablishedSqlite.test.ts';
  const hash = (data: Buffer) =>
    createHash('sha256').update(data).digest('hex');

  it('uses the four exact live Rust functions in the standalone bridge', () => {
    // Independently locate complete items in the shell source. Comparing the
    // whole file also rules out a wrapper, fallback or extra implementation.
    const item = (module: string, signature: string) => {
      const lines = readFileSync(
        'spikes/tauri-dev-shell/src-tauri/src/' + module + '.rs',
        'utf8',
      ).split('\n');
      const starts = lines.flatMap((line, i) =>
        line.startsWith(signature + '(') ? [i] : [],
      );
      expect(starts, signature).toHaveLength(1);
      const start = starts[0];
      const end = lines.indexOf('}', start);
      expect(end, signature).toBeGreaterThan(start);
      return lines.slice(start, end + 1).join('\n');
    };
    const expected =
      [
        item('ordinary_concurrency', 'pub(super) fn ordinary_slot'),
        item('ordinary_fork_first_pair', 'pub(super) fn first_pair_slot'),
        item('ordinary_chat', 'fn child_marker'),
        item('ordinary_concurrency', 'fn ordinary_terminal_status'),
      ].join('\n\n') + '\n';
    expect(readFileSync(source + 'src/native.rs')).toEqual(
      Buffer.from(expected),
    );
    expect(readFileSync(source + 'src/port.rs', 'utf8').split('\n')).toContain(
      'include!("native.rs");',
    );
  });

  it('retains the reviewed T54 inputs and reconstructs every modified byte before verifying older proofs', () => {
    const bytes = readFileSync(previous);
    expect(hash(bytes)).toBe(
      'eaaa2e0eeb84b3bd8a40f41871ccfdb4578b30b931839b0ca4a841076d147e84',
    );
    const old = JSON.parse(bytes.toString('utf8'));
    expect(Object.keys(old.live)).toHaveLength(185);
    expect(Object.keys(old.reverse)).toHaveLength(24);
    const { live, reverse, preimages } = JSON.parse(
      readFileSync(manifest, 'utf8'),
    );
    const changed = Object.keys(old.live).filter(
      (p) => old.live[p] !== live[p],
    );
    expect(Object.keys(reverse).sort()).toEqual(changed.sort());
    for (const path of Object.keys(preimages))
      expect(Object.hasOwn(old.live, path)).toBe(false);
    expect(reverse[oldDenial].original).toBe(
      'dc6f44881e4dca04523bbb36a22b1f6b3e772afbc2fb557dd7dddc0c153629e1',
    );
    const successor = JSON.parse(
      readFileSync(
        'spikes/tauri-dev-shell/combined-diff-provenance.json',
        'utf8',
      ),
    );
    for (const path of changed) {
      const restored = readFileSync(path, 'utf8').split('\n');
      // Independently recover the T55 input before testing its T54 delta.
      expect(hash(Buffer.from(restored.join('\n')))).toBe(successor.live[path]);
      if (Object.hasOwn(successor.reverse, path)) {
        expect(successor.reverse[path].original).toBe(live[path]);
        for (const [line, remove, add] of successor.reverse[path].edits)
          restored.splice(line, remove, ...add);
      }
      expect(hash(Buffer.from(restored.join('\n')))).toBe(live[path]);
      const { edits, original } = reverse[path];
      expect(original).toBe(old.live[path]);
      for (const [line, remove, add] of edits)
        restored.splice(line, remove, ...add);
      expect(hash(Buffer.from(restored.join('\n')))).toBe(old.live[path]);
      if (path === oldDenial)
        expect(restored.join('\n')).toContain(
          "await conflict(start(fresh, another, 'first'));",
        );
    }
    const checked = new Set<string>();
    const receipts = verifyProvenance((path: string) => {
      expect(path).not.toContain('/.smoke/');
      checked.add(path);
      return readFileSync(path);
    });
    for (const p of Object.keys(live))
      expect(
        [...checked].some((n) => n.endsWith('/' + p)),
        p,
      ).toBe(true);
    expect(receipts.size).toBe(8);
    expect(
      receipts.get(
        'scripts/tauri-dev-shell-ordinary-fork-execution-parity.mjs',
      ),
    ).toBe('bb96910a115f7c058f745a58c7d5bd6be9ea9780dce62dffc00ca0e93fa8c8cb');
  });

  function rejects(path: string, change: (data: Buffer) => Buffer) {
    let changed = 0;
    expect(() =>
      verifyProvenance((p: string) => {
        const bytes = readFileSync(p);
        if (!p.endsWith('/' + path)) return bytes;
        changed++;
        return change(bytes);
      }),
    ).toThrow(/provenance mismatch/);
    expect(changed, path).toBe(1);
  }
  it.each([
    previous,
    manifest,
    caller,
    oldDenial,
    'scripts/tauri-dev-shell-ordinary-fork-first-established-provenance.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-first-pair-provenance.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-first-pair-parity.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-first-established-parity.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-first-pair-smoke.mjs',
    'scripts/tauri-dev-shell-ordinary-fork-first-pair-probe.cjs',
    'scripts/tauri-workflow/ordinary-fork-first-pair.rs',
    'scripts/tauri-workflow/ordinary-fork-first-pair.js',
    'src/main/tauri/devShellOrdinaryForkFirstPair.ts',
    'src/main/tauri/devShellOrdinaryForkFirstPairStore.ts',
    'src/main/harness/supervisor.forkFirstPair.test.ts',
    'src/renderer/features/chat/useFixtureChatStream.ts',
    'spikes/tauri-dev-shell/src-tauri/src/ordinary_chat.rs',
    'spikes/tauri-dev-shell/src-tauri/src/ordinary_concurrency.rs',
    'spikes/tauri-dev-shell/src-tauri/src/ordinary_fork_first_pair.rs',
    'spikes/tauri-dev-shell/src/transport.ts',
    ...[
      'independent.mjs',
      'fixtures.mjs',
      'traces.mjs',
      'replay.ts',
      'race.ts',
      'race.rs',
      'traces.ts',
      'traces.rs',
      'src/lib.rs',
      'src/native.rs',
      'src/port.rs',
      'src/tests.rs',
      'Cargo.lock',
      'build.rs',
    ].map((f) => source + f),
  ])('fails closed on changed bytes at %s', (file) => {
    rejects(file, (bytes) => Buffer.concat([bytes, Buffer.from(' ')]));
  });

  it.each(['missing', 'original', 'overlap', 'replacement', 'swapped'])(
    'rejects %s evidence in the candidate manifest',
    (fault) => {
      rejects(manifest, (bytes) => {
        const data = JSON.parse(bytes.toString('utf8'));
        const entry = data.reverse[caller];
        if (fault === 'missing') delete data.live[caller];
        if (fault === 'original') entry.original = data.live[caller];
        if (fault === 'overlap') entry.edits.push(entry.edits.at(-1));
        if (fault === 'replacement') entry.edits[0][2] = ['substituted'];
        if (fault === 'swapped') data.reverse[caller] = data.reverse[oldDenial];
        return Buffer.from(JSON.stringify(data, null, 2) + '\n');
      });
    },
  );
});
