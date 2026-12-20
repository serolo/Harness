import { describe, it, expect } from 'vitest';
import { samples } from '../spikes/tauri-dev-shell/ordinary-clear-rs/fixtures.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-clear-rs/replay';

const base = samples()[0];
const [a, b] = base.tabs;
const [first, sibling, closed, previous] = base.turns;
const all = { scope: 'workspace', contextId: null };
const ids = [first.id, sibling.id, closed.id, previous.id];
const run = (change: object = {}) =>
  JSON.parse(replay(JSON.stringify({ ...base, ...change })));

describe('ordinary history clearing differential reference', () => {
  it('replays an ordered unique corpus with no dropped cases', () => {
    const recordings = samples().map((x) => JSON.stringify(x));
    expect(recordings.length).toBeGreaterThan(30);
    expect(new Set(recordings).size).toBe(recordings.length);
    for (const sample of recordings)
      expect(JSON.parse(replay(sample))).toHaveLength(9);
  });
  it('hides exactly the named context and preserves detached availability, sibling Resume, title eligibility and the high-water mark', () => {
    expect(run()).toStrictEqual([
      true,
      [first.id],
      ids,
      [47, null, null, 7],
      [sibling.id],
      true,
      [null, sibling.id],
      [true, false],
      4,
    ]);
    expect(run({ contextId: b.id })).toStrictEqual([
      true,
      [sibling.id],
      ids,
      [null, 47, null, 7],
      [first.id],
      true,
      [first.id, null],
      [false, false],
      4,
    ]);
    expect(
      run({ tabs: [a, { ...b, label: a.label }], stamp: 7 }),
    ).toStrictEqual([
      true,
      [first.id],
      ids,
      [7, null, null, 7],
      [sibling.id],
      true,
      [null, sibling.id],
      [true, false],
      4,
    ]);
  });
  it('marks detached turns only for the workspace scope and never restamps history', () => {
    expect(run(all)).toStrictEqual([
      true,
      ids.slice(0, 3),
      ids,
      [47, 47, 47, 7],
      [],
      false,
      [null, null],
      [true, false],
      4,
    ]);
    const turns = base.turns.map((t) => ({
      ...t,
      stamp: t.stamp ?? (t.contextId === null ? null : 42),
    }));
    expect(run({ turns })).toStrictEqual([
      false,
      [],
      ids,
      [42, 42, null, 7],
      [],
      true,
      [null, null],
      [true, false],
      4,
    ]);
    expect(run({ ...all, turns })).toStrictEqual([
      true,
      [closed.id],
      ids,
      [42, 42, 47, 7],
      [],
      false,
      [null, null],
      [true, false],
      4,
    ]);
    expect(run({ ...all, turns: [] })).toStrictEqual([
      false,
      [],
      [],
      [],
      [],
      false,
      [null, null],
      [true, false],
      0,
    ]);
    expect(
      run({
        ...all,
        turns: turns.map((t) => ({ ...t, stamp: t.stamp ?? 47 })),
        stamp: 49,
      }),
    ).toStrictEqual([
      false,
      [],
      ids,
      [42, 42, 47, 7],
      [],
      false,
      [null, null],
      [true, false],
      4,
    ]);
  });
  it('keeps sibling clear idle-only even with an interrupted source and identical names', () => {
    for (const change of [
      { status: 'working' },
      { status: 'needs_attention' },
      { turns: [first, { ...sibling, status: 'streaming' }] },
    ])
      for (const scope of [{}, all])
        expect(run({ ...change, ...scope }).slice(0, 2)).toStrictEqual([
          false,
          [],
        ]);
  });
  it('permits clearing at eight tabs without recovering any capacity', () => {
    const sample = samples().find(
      (x) => x.tabs.length === 8 && x.turns.length === 32,
    )!;
    const result = run({ ...sample, ...all });
    expect(result[1]).toEqual(
      sample.turns.filter((t) => t.stamp === null).map((t) => t.id),
    );
    expect(result[2]).toEqual(sample.turns.map((t) => t.id));
    expect(result[4]).toEqual([]);
    expect(result[6]).toEqual(Array(8).fill(null));
    expect(result[8]).toEqual(32);
  });
  it('rejects malformed targets, duplicate ownership, index gaps, metadata, missing stamps and over-budget input', () => {
    expect(replay('{')).toBe('');
    for (const change of [
      { scope: 'workspace' },
      { scope: 'context', contextId: null },
      { contextId: undefined },
      { scope: 'all' },
      { status: 'unknown' },
      { stamp: 0 },
      { stamp: 1.2 },
      { stamp: Number.MAX_SAFE_INTEGER + 1 },
      { extra: true },
      { tabs: [a, a] },
      { tabs: [] },
      { tabs: Array(9).fill(a) },
      { tabs: [a, { ...b, position: a.position }] },
      { turns: [first, { ...sibling, id: first.id }] },
      { turns: [sibling] },
      { turns: [null] },
      { turns: [first, { ...sibling, contextId: first.id }] },
      { turns: [first, { ...sibling, contextId: null, status: 'streaming' }] },
      ...[
        { stamp: undefined },
        { stamp: 0 },
        { stamp: -2 },
        { status: 'streaming', stamp: 9 },
        { model: 'other' },
        { harness: 'codex' },
        { sessionId: 'other' },
        { mode: 'plan' },
        { workspaceId: 'dev-empty' },
        { events: [] },
        {
          events: [{ event: { kind: 'user_message', text: 'x'.repeat(1025) } }],
        },
      ].map((extra) => ({ turns: [{ ...first, ...extra }] })),
    ])
      expect(replay(JSON.stringify({ ...base, ...change }))).toBe('');
  });
});
