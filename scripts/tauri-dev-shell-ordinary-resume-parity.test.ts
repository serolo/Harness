import { describe, expect, it } from 'vitest';
import { samples } from '../spikes/tauri-dev-shell/ordinary-resume-rs/fixtures.mjs';
import { replay } from '../spikes/tauri-dev-shell/ordinary-resume-rs/replay';

const followUp =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
const nextId = '01954321-1234-7abc-8123-000000000045';
const user = (text: string) => ({ event: { kind: 'user_message', text } });
const delta = (text: string) => ({ event: { kind: 'text', delta: text } });
const run = (sample: unknown) => JSON.parse(replay(JSON.stringify(sample)));

describe('ordinary Resume differential reference', () => {
  const base = samples()[0];
  const original = base.turns[0];
  const successor = {
    ...original,
    id: nextId,
    idx: 1,
    events: [user(followUp)],
  };

  it('keeps every recording distinct and checks each lifecycle step', () => {
    const recordings = samples();
    const inputs = new Set<string>();
    for (const sample of recordings) {
      const encoded = JSON.stringify(sample);
      expect(inputs.has(encoded)).toBe(false);
      inputs.add(encoded);
      expect(run(sample)[3]).toHaveLength(sample.trace.length);
    }
  });

  it('joins split text for recovery and projects the saved event order', () => {
    const [offer, prepared, selected] = run(base);
    expect(offer).toBe(original.id);
    expect(prepared).toStrictEqual({
      sourceTurnId: original.id,
      mode: 'default',
      sessionId: null,
      harness: null,
      model: null,
      recovered: true,
      prompt: [
        'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
        'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
        '',
        '<recovered_conversation_json>',
        '[{"role":"user","content":"task"},{"role":"assistant","content":"partial"}]',
        '</recovered_conversation_json>',
        '',
        'Current user message:',
        followUp,
      ].join('\n'),
    });
    expect(selected).toStrictEqual([
      [
        ['user_message', [116, 97, 115, 107]],
        ['text', [112, 97, 114, 116, 105, 97, 108]],
      ],
    ]);
  });

  it('requires an explicit null wire session even when the latest turn qualifies', () => {
    for (const session of [undefined, '', 'fixture-only-codex']) {
      expect(run({ ...base, session }).slice(0, 2)).toEqual([
        original.id,
        null,
      ]);
    }
  });

  it('rejects the prior click after another interruption and hides Resume on completion', () => {
    const history = { ...base, turns: [original, successor] };
    expect(run(history).slice(0, 2)).toEqual([nextId, null]);
    const [, prepared] = run({ ...history, source: nextId });
    expect(prepared.sourceTurnId).toBe(nextId);
    expect(prepared.prompt).toContain(
      '[{"role":"user","content":"task"},{"role":"assistant","content":"partial"},{"role":"user","content":"' +
        followUp +
        '"}]',
    );
    for (const status of ['completed', 'error', 'streaming']) {
      expect(
        run({ ...base, turns: [original, { ...successor, status }] }).slice(
          0,
          2,
        ),
      ).toEqual([null, null]);
    }
  });

  it('denies task tabs, fork seeds, blank prompts, foreign rows and saved provider tuples', () => {
    for (const change of [
      { turns: [] },
      { pendingFork: true },
      {
        contextId: 'task:timer',
        turns: [{ ...original, contextId: 'task:timer' }],
      },
      {
        turns: [{ ...original, events: [user('\ufeff \n'), delta('partial')] }],
      },
      { turns: [{ ...original, workspaceId: 'dev-empty' }] },
      { turns: [{ ...original, sessionId: undefined }] },
      {
        turns: [{ ...original, status: 'streaming' }, successor],
        source: nextId,
      },
      { turns: [{ ...original, model: 'fixture-model' }] },
      {
        turns: [
          {
            ...original,
            mode: 'plan',
            harness: 'codex',
            sessionId: 'fixture-only-codex',
            model: 'fixture-model',
          },
        ],
      },
    ])
      expect(run({ ...base, ...change }).slice(0, 2)).toEqual([null, null]);
  });

  it('does not leak sibling text into the selected projection or prepare mixed history', () => {
    const sibling = {
      ...original,
      id: nextId,
      contextId: nextId,
      events: [user('sibling')],
    };
    const [offer, prepared, selected] = run({
      ...base,
      turns: [sibling, original],
    });
    expect([offer, prepared]).toEqual([null, null]);
    expect(selected).toEqual(run(base)[2]);
  });

  it('omits tool payloads while preserving boundaries between coalesced roles', () => {
    const events = [
      user('first'),
      user('second'),
      delta('left'),
      { event: { kind: 'tool_result', output: 'unrelated' } },
      delta('right'),
    ];
    const [, prepared, projection] = run({
      ...base,
      turns: [{ ...original, events }],
    });
    expect(prepared.prompt).toContain(
      JSON.stringify([
        { role: 'user', content: 'first\nsecond' },
        { role: 'assistant', content: 'left\nright' },
      ]),
    );
    expect(projection[0][3]).toEqual(['tool_result', []]);
  });

  it.each([23999, 24000, 24001])(
    'budgets the latest request before the escaped partial reply at %i UTF-16 units',
    (size) => {
      const request = { role: 'user', content: '🦉 "latest"\nrequest' };
      const tail = 'end\n🌊';
      const pair = (content: string) =>
        JSON.stringify([request, { role: 'assistant', content }]);
      const partial = 'x'.repeat(size - pair(tail).length) + tail;
      const latest = {
        ...successor,
        events: [user(request.content), delta(partial)],
      };
      const [, prepared] = run({
        ...base,
        source: nextId,
        turns: [original, latest],
      });
      const transcript = prepared.prompt
        .split('<recovered_conversation_json>\n')[1]
        .split('\n</recovered_conversation_json>')[0];
      const marker = '…[older content truncated]…';
      expect(transcript).toBe(
        pair(
          size > 24000 ? marker + partial.slice(marker.length + 1) : partial,
        ),
      );
      expect(transcript.length).toBe(Math.min(size, 24000));
    },
  );

  it('ignores stale Stop, freezes a forced interruption and rejects duplicate terminal delivery', () => {
    const trace = [
      ['now', 'now', 'reserve', ''],
      ['now', 'now', 'begin', ''],
      ['now', 'now', 'started', 'new-turn'],
      ['now', 'now', 'text', 'saved'],
      ['now', 'prior', 'stop', ''],
      ['now', 'now', 'stop', ''],
      ['now', 'now', 'force', ''],
      ['now', 'now', 'finish', ''],
      ['now', 'now', 'turn_end', ''],
      ['now', 'now', 'turn_end', ''],
    ];
    const states = run({ ...base, trace })[3];
    expect(states[4]).toEqual(states[3]);
    expect(states[5][1]).toBe('stopping');
    expect(states[6][1]).toBe('forced');
    expect(states[9]).toEqual([
      'now',
      'interrupted',
      'new-turn',
      'saved',
      1,
      'turn_end',
      true,
      0,
      1,
    ]);
  });

  it('returns no comparison for malformed or oversized inputs', () => {
    expect(replay('{')).toBe('');
    expect(replay(JSON.stringify({ ...base, trace: [] }))).toBe('');
    expect(
      replay(JSON.stringify({ ...base, turns: Array(33).fill(original) })),
    ).toBe('');
    const turns = [{ ...original, events: Array(129).fill(user('test')) }];
    expect(replay(JSON.stringify({ ...base, turns }))).toBe('');
  });
});
