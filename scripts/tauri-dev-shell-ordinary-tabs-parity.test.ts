import { describe, expect, it } from 'vitest';
import { samples } from '../spikes/tauri-dev-shell/ordinary-tabs-rs/fixtures.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-tabs-rs/replay';

const base = samples()[0];
const [a, b, c] = base.tabs;
const [original, sibling, orphan] = base.turns;

function run(change: object = {}) {
  return JSON.parse(replay(JSON.stringify({ ...base, ...change })));
}

describe('ordinary tab differential reference', () => {
  it('retains unique recordings and a complete result for each input', () => {
    const inputs = samples().map((value) => JSON.stringify(value));
    expect(inputs.length).toBeGreaterThan(30);
    expect(new Set(inputs).size).toBe(inputs.length);
    for (const encoded of inputs)
      expect(JSON.parse(replay(encoded))).toHaveLength(11);
  });

  it('chooses a successor, then a predecessor, and never shifts focus on inactive close', () => {
    expect(run()).toStrictEqual([
      b.id,
      c.id,
      [a.id, c.id],
      'Name',
      true,
      true,
      'Custom',
      [0, 1],
      [1],
      null,
      null,
    ]);
    expect(run({ activeId: c.id, closedId: c.id }).slice(0, 3)).toEqual([
      c.id,
      b.id,
      [a.id, b.id],
    ]);
    expect(run({ activeId: a.id }).slice(0, 3)).toEqual([
      a.id,
      a.id,
      [a.id, c.id],
    ]);
    const stale = run({ activeId: base.createdId, closedId: base.createdId });
    expect(stale.slice(0, 3)).toEqual([a.id, a.id, [a.id, b.id, c.id]]);
    expect(stale[5]).toBe(false);
  });

  it('requires a fresh replacement on final close and denies New with eight tabs', () => {
    expect(
      run({ tabs: [a], closedId: a.id, turns: [], draft: '  ' }).slice(0, 6),
    ).toEqual([a.id, base.createdId, [base.createdId], 'Untitled', true, true]);
    const full = samples().find((input) => input.tabs.length === 8)!;
    expect(run(full).slice(4, 6)).toEqual([false, true]);
  });

  it('uses only first messages of Untitled tabs and avoids splitting a UTF-16 pair', () => {
    const first = { activeId: a.id, turns: [sibling, orphan] };
    expect(run({ ...first, prompt: '  hello \n world  ' })[6]).toBe(
      'hello world',
    );
    expect(run({ ...first, prompt: 'x'.repeat(38) + '🪄 plus' })[6]).toBe(
      'x'.repeat(38) + '…',
    );
    expect(run({ ...first, prompt: 'x'.repeat(38) + '🪄' })[6]).toBe(
      'x'.repeat(38) + '🪄',
    );
    expect(run({ activeId: a.id })[6]).toBe('Untitled');
    expect(run({ turns: [] })[6]).toBe('Custom');
    expect(run({ draft: '🐙'.repeat(64) })[3]).toBe('🐙'.repeat(64));
  });

  it('binds Resume to the latest interruption of the selected tab even with newer sibling and orphan turns', () => {
    const latest = {
      ...original,
      id: '01954321-1234-7abc-8123-000000000046',
      idx: 7,
    };
    const newer = { ...sibling, status: 'interrupted', idx: 12 };
    const turns = [original, latest, newer, { ...orphan, idx: 23 }];
    const selected = { activeId: a.id, turns, source: latest.id };
    expect(run(selected).slice(7)).toEqual([
      [0, 7, 12],
      [0, 7],
      latest.id,
      latest.id,
    ]);
    for (const change of [
      { source: original.id },
      { source: newer.id },
      { source: orphan.id },
      { session: undefined },
      { session: 'stored' },
    ])
      expect(run({ ...selected, ...change }).slice(9)).toEqual([
        latest.id,
        null,
      ]);
    expect(run({ ...selected, activeId: b.id }).slice(8)).toEqual([
      [12],
      newer.id,
      null,
    ]);
    for (const change of [
      { status: 'completed' },
      { status: 'streaming' },
      { mode: 'plan' },
      { workspaceId: 'dev-empty' },
      { sessionId: 'foreign' },
      { harness: 'codex' },
      { model: 'fixture' },
    ])
      expect(
        run({ ...selected, turns: [original, { ...latest, ...change }] }).slice(
          9,
        ),
      ).toEqual([null, null]);
  });

  it('fails closed on malformed input, invalid ownership, nonascending positions and out-of-budget values', () => {
    expect(replay('{')).toBe('');
    for (const change of [
      { tabs: [] },
      { tabs: Array(9).fill(a) },
      { tabs: [a, a] },
      { tabs: [a, { ...b, position: 0 }] },
      { tabs: [{ ...a, workspaceId: 'dev-empty' }, b, c] },
      { tabs: [{ ...a, initialSessionId: 'foreign' }, b, c] },
      { tabs: [{ ...a, forkSession: true }, b, c] },
      { tabs: [{ ...a, label: ' padded ' }, b, c] },
      { createdId: a.id },
      { activeId: 'task:timer' },
      { closedId: 42 },
      { source: null },
      { turns: [sibling, original] },
      { turns: [{ ...original, idx: 32 }] },
      { turns: [{ ...original, contextId: base.createdId }] },
      { turns: [{ ...original, events: [] }] },
      { turns: [null] },
      { draft: '🐙'.repeat(64) + ' ' },
      { draft: 'bad\u2028label' },
      { draft: '\ud800' },
      { prompt: '   ' },
      { prompt: 'a'.repeat(1025) },
      { oversize: '🐙'.repeat(16384) },
    ])
      expect(replay(JSON.stringify({ ...base, ...change }))).toBe('');
  });
});
