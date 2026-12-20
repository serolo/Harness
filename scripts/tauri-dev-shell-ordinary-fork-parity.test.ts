import { describe, expect, it } from 'vitest';
import { examples } from '../spikes/tauri-dev-shell/chat-actions-rs/fixtures.mjs';
import { replay as fixture } from '../spikes/tauri-dev-shell/chat-actions-rs/replay';
import { samples } from '../spikes/tauri-dev-shell/ordinary-fork-rs/fixtures.mjs';
import { compareIndependent } from '../spikes/tauri-dev-shell/ordinary-fork-rs/independent.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-fork-rs/replay';

const base = samples()[0];
const [parent, other] = base.tabs;
const [source, later] = base.turns;
const { child } = base;
const run = (patch: object = {}) =>
  JSON.parse(replay(JSON.stringify({ ...base, ...patch })));

describe('ordinary offline fork differential reference', () => {
  it('records a nonempty unique corpus and all independent outcomes without dropped cases', () => {
    const corpus = samples().map((sample) => JSON.stringify(sample));
    expect(corpus.length).toBeGreaterThanOrEqual(40);
    expect(new Set(corpus).size).toBe(corpus.length);
    for (const sample of corpus)
      expect(JSON.parse(replay(sample))).toHaveLength(9);
    expect(compareIndependent(replay, replay)).toEqual({
      independent: 20,
      malformed: 24,
    });
  });
  it('matches Tauri 27 latest-in-tab and detached, cleared, sessionless and capacity decisions', () => {
    const eight = samples().find(
      (s) => s.tabs.length === 8 && s.turns.length === 2,
    )!;
    const patches: [number, object, boolean][] = [
      [0, {}, true],
      [
        2,
        { tabs: [other], turns: [{ ...source, contextId: null }, later] },
        false,
      ],
      [7, { turns: [{ ...source, stamp: 100 }, later] }, false],
      [
        8,
        {
          turns: [
            { ...source, sessionId: null, model: null, harness: null },
            later,
          ],
        },
        false,
      ],
      [12, eight, false],
    ];
    for (const [i, patch, expected] of patches) {
      const prior = JSON.parse(fixture(JSON.stringify(examples[i])));
      expect(Boolean(prior?.fork)).toBe(expected);
      expect(run(patch)[1]).toBe(expected);
    }
    // The standalone tuple alone never authorizes an ordinary example.
    const prior = JSON.parse(fixture(JSON.stringify(examples[0]))).fork;
    expect(
      replay(
        JSON.stringify({
          ...base,
          turns: [
            {
              ...source,
              sessionId: prior.initialSessionId,
              model: prior.initialModel,
            },
          ],
        }),
      ),
    ).toBe('');
  });
  it('inherits only the exact seed and appends no turns to a fresh child or pending sibling', () => {
    const ids = [source.id, later.id];
    const tuple = [source.sessionId, source.harness, source.model, true];
    expect(run()).toEqual([
      false,
      true,
      tuple,
      true,
      ids,
      ids,
      [[source.id], [later.id], []],
      [false, true, false],
      [child.id],
    ]);
    const sibling = {
      ...child,
      id: '01911111-1111-7111-8111-111111111111',
      position: child.position + 1,
    };
    expect(
      run({
        tabs: [parent, other, { ...child, label: 'Renamed' }],
        child: sibling,
      }),
    ).toEqual([
      false,
      true,
      tuple,
      true,
      ids,
      ids,
      [[source.id], [later.id], [], []],
      [false, true, false, false],
      [child.id, sibling.id],
    ]);
    for (const wrong of [
      { id: parent.id },
      { position: child.position + 1 },
      { initialModel: null },
      { forkSession: false },
    ]) {
      const result = run({ child: { ...child, ...wrong } });
      expect(result.slice(1, 4)).toEqual([true, tuple, false]);
      expect(result[8]).toEqual([]);
    }
  });
  it('keeps a cleared seed inert even if a new normal turn reuses the source tab', () => {
    const changed = { ...source, stamp: 100 };
    expect(
      run({
        tabs: [parent, other, child],
        turns: [changed, { ...later, contextId: parent.id }],
      }),
    ).toEqual([
      false,
      false,
      null,
      false,
      [source.id, later.id],
      [later.id],
      [[later.id], [], []],
      [true, true, false],
      [child.id],
    ]);
    const detached = { ...changed, contextId: null };
    expect(run({ tabs: [other, child], turns: [detached, later] })).toEqual([
      false,
      false,
      null,
      false,
      [source.id, later.id],
      [later.id],
      [[later.id], []],
      [true, false],
      [child.id],
    ]);
  });
  it('requires two slots and retained capacity for the example but just one slot for a child', () => {
    for (const n of [6, 7, 8]) {
      const sample = samples().find(
        (s) => s.tabs.length === n && s.turns.length === 2,
      )!;
      expect(run({ ...sample, turns: [] })[0]).toBe(n === 6);
      expect(run({ ...sample, turns: [], capacity: false })[0]).toBe(false);
      const fork = run({ ...sample, capacity: false });
      expect(fork[1]).toBe(n < 8);
      expect(fork[3]).toBe(n < 8);
    }
    expect(
      run({
        turns: [source, { ...later, status: 'streaming', endedAt: null }],
      }).slice(0, 4),
    ).toEqual([false, false, null, false]);
  });
  it('rejects source substitution, damaged event sequences and malformed ledger rows', () => {
    expect(replay('{')).toBe('');
    for (const patch of [
      { tabs: [parent, parent] },
      {
        tabs: [parent, other, child],
        turns: [source, { ...later, contextId: child.id }],
      },
      {
        turns: [
          source,
          { ...source, id: later.id, idx: 1, contextId: other.id },
        ],
      },
      ...[
        { id: child.id },
        { harness: 'claude_code' },
        { mode: 'plan' },
        { status: 'interrupted' },
        { sessionId: null },
        { model: null },
        { stamp: -1 },
        { contextId: child.id },
        { events: [...source.events].reverse() },
        { events: [source.events[0], ...source.events.slice(1).reverse()] },
      ].map((change) => ({ turns: [{ ...source, ...change }, later] })),
    ])
      expect(replay(JSON.stringify({ ...base, ...patch }))).toBe('');
  });
  it('detects faulty decision, transcript and execution projections independently of differential equality', () => {
    for (const field of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const faulty = (encoded: string) => {
        const raw = replay(encoded);
        if (!raw) return raw;
        const output = JSON.parse(raw);
        output[field] = null;
        return JSON.stringify(output);
      };
      expect(() => compareIndependent(faulty, faulty)).toThrow(
        /independent case/,
      );
    }
  });
});
