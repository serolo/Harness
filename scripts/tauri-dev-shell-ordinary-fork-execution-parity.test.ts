import { describe, expect, it, vi } from 'vitest';
import * as execution from '../src/main/tauri/devShellOrdinaryForkExecution';
import {
  selectForkInput,
  captureChildSession,
} from '../src/main/tauri/devShellChatForkStream';
import { samples } from '../spikes/tauri-dev-shell/ordinary-fork-execution-rs/fixtures.mjs';
import { compareIndependent } from '../spikes/tauri-dev-shell/ordinary-fork-execution-rs/independent.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-fork-execution-rs/replay';

const corpus = samples();
const [base] = corpus;
const [parent, other, child, sibling] = base.tabs;
const [source, spare] = base.turns;
const run = (patch: object = {}) =>
  JSON.parse(replay(JSON.stringify({ ...base, ...patch })));

describe('offline fork execution differential reference', () => {
  it('records 49 distinct input cases and checks separately authored decisions and malformed records', () => {
    const inputs = corpus.map((row) => JSON.stringify(row));
    expect(inputs).toHaveLength(49);
    expect(new Set(inputs).size).toBe(49);
    for (const wire of inputs)
      expect(JSON.parse(replay(wire))).toHaveLength(10);
    expect(compareIndependent(replay, replay)).toEqual({
      independent: 27,
      malformed: 32,
    });
  });

  it('rejects a partially spent claim even when the fork flag already prevents a second winner', () => {
    const real = execution.spentChild;
    const spend = vi.spyOn(execution, 'spentChild');
    try {
      for (const key of [
        'initialSessionId',
        'initialModel',
        'initialHarness',
      ] as const) {
        spend.mockImplementationOnce((tab) => ({
          ...real(tab),
          [key]: tab[key],
        }));
        expect(replay(JSON.stringify(base)) === '').toBe(true);
      }
    } finally {
      spend.mockRestore();
    }
  });

  it('matches standalone winner-only and echoed-handle decisions without conferring standalone authority', () => {
    const fixture = {
      ...child,
      position: 2,
      label: 'Forked chat',
      initialSessionId: 'fixture-only-codex',
      initialModel: 'fixture-model',
      initialHarness: 'codex',
    };
    for (const [claim, winner] of [
      [fixture, child],
      [{ ...fixture, id: other.id }, other],
      [null, null],
    ] as const) {
      const prior = selectForkInput({
        tab: fixture,
        turns: [],
        provider: 'codex',
        expectedLatestTurnId: null,
        intent: 'first',
        sessionId: null,
        claim,
        prompt: base.prompt,
      });
      const [
        eligible,
        won,
        pending,
        repeat,
        selection,
        ,
        ,
        selected,
        admitted,
      ] = run({ winner });
      expect([eligible, won, repeat, admitted]).toEqual([
        true,
        !!prior,
        false,
        !!prior,
      ]);
      expect(pending).toEqual(prior ? [sibling.id] : [child.id, sibling.id]);
      expect(selected).toEqual([]);
      expect(selection).toEqual(
        prior
          ? [
              base.prompt,
              false,
              source.sessionId,
              'codex',
              'offline-example-v1',
              true,
            ]
          : null,
      );
    }
    expect(run({ winner: fixture })[1]).toBe(false);
    expect(run({ reported: source.sessionId })[5]).toBe(
      captureChildSession(
        child.id,
        fixture.initialSessionId,
        fixture.initialSessionId,
      ),
    );
    expect(run({ reported: 'fixture-child-' + child.id })[5]).toBe(false);
  });

  it('requires the original owner and live source even if all saved session values and labels match', () => {
    const relocated = { ...source, contextId: other.id };
    for (const patch of [
      { turns: [relocated, { ...spare, contextId: parent.id }] },
      {
        turns: [{ ...source, contextId: null }, spare],
        tabs: [other, child, sibling],
      },
      {
        turns: [
          { ...source, stamp: 1 },
          { ...spare, contextId: parent.id },
        ],
      },
      { sourceTurnId: spare.id },
      { contextId: sibling.id, winner: child },
      { winner: { ...child, label: 'Renamed' } },
      { authorized: false },
    ]) {
      const result = run(patch);
      expect(result.slice(1, 5)).toEqual([
        false,
        [child.id, sibling.id],
        false,
        null,
      ]);
      expect(result[8]).toBe(false);
    }
  });

  it('retains sparse history and bounds the recovery JSON by UTF-16 units, without inheriting sibling context', () => {
    const long = corpus.find((row) => row.turns.length > 24)!;
    const result = run(long);
    const [prompt, recovered, handle] = result[4];
    expect([recovered, handle]).toEqual([true, null]);
    const json = prompt
      .split('<recovered_conversation_json>\n')[1]
      .split('\n</recovered_conversation_json>')[0];
    expect(json.length).toBeLessThanOrEqual(24000);
    const [{ content, role }] = JSON.parse(json);
    expect(role).toBe('user');
    expect(content.startsWith('…[older content truncated]…')).toBe(true);
    expect(content).toContain('界🌱25');
    expect(content).not.toContain('界🌱0a');
    expect(content).not.toContain(source.events[0].event.text);
    expect(result[7]).toEqual(long.turns.slice(2).map((t) => t.id));
    expect(result[9]).toEqual(long.turns.map((t) => t.id));
  });

  it('fails closed at wire and byte boundaries', () => {
    for (const raw of [
      '{',
      'null',
      '[]',
      ' '.repeat(65537) + JSON.stringify(base),
    ])
      expect(replay(raw)).toBe('');
    for (const prompt of ['', '\n', '🪴'.repeat(257), '\ttext', '\ud800'])
      expect(replay(JSON.stringify({ ...base, prompt }))).toBe('');
    expect(run({ prompt: '🪴'.repeat(256) })[8]).toBe(true);
  });

  it('detects common-mode field errors, drops and malformed acceptances even if both implementations agree', () => {
    for (let field = 0; field < 10; field++) {
      const corrupted = (wire: string) => {
        const actual = replay(wire);
        if (!actual) return '';
        const row = JSON.parse(actual);
        row[field] = null;
        return JSON.stringify(row);
      };
      expect(() => compareIndependent(corrupted, corrupted)).toThrow(
        /independent case/,
      );
    }
    expect(() => compareIndependent(replay, () => '')).toThrow(
      /rs independent case/,
    );
    expect(() =>
      compareIndependent(replay, (wire: string) => replay(wire) || '[]'),
    ).toThrow(/rs malformed case/);
  });
});
