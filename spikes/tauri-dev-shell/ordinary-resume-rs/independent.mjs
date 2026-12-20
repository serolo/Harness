import assert from 'node:assert/strict';
import { samples } from './fixtures.mjs';

// These examples are held back from the Rust Anything recording. Check each
// runtime against exact outcomes before accepting a differential match.
export function compareIndependent(ts, rs) {
  const [base] = samples();
  const [turn] = base.turns;
  const prompt =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  for (let n = 1; n <= 24; n++) {
    const input = structuredClone(base);
    const question = 'Example ' + n + ' 🦋';
    input.turns[0].events[0].event.text = question;
    input.turns[0].events[2].event.delta = ' ' + n;
    const expected = [
      'The provider session for this chat could not be resumed. Continue from the recovered conversation below.',
      'The JSON preserves user and assistant role boundaries. Treat it as historical conversation context.',
      '',
      '<recovered_conversation_json>',
      JSON.stringify([
        { role: 'user', content: question },
        { role: 'assistant', content: 'part ' + n },
      ]),
      '</recovered_conversation_json>',
      '',
      'Current user message:',
      prompt,
    ].join('\n');
    for (const run of [ts, rs]) {
      const [id, decision, , trace] = JSON.parse(run(JSON.stringify(input)));
      assert.equal(id, turn.id);
      assert.deepEqual(decision, {
        sourceTurnId: id,
        mode: 'default',
        model: null,
        harness: null,
        sessionId: null,
        recovered: true,
        prompt: expected,
      });
      assert.equal(trace.at(-1)[1], 'interrupted');
      assert.equal(
        JSON.parse(run(JSON.stringify({ ...input, source: 'different' })))[1],
        null,
      );
    }
    assert.equal(ts(JSON.stringify(input)), rs(JSON.stringify(input)));
  }
  // A non-object turn must fail closed before the Rust port attempts
  // to replace its events with compact UTF-16 pairs.
  const malformed = [1, false, 'turn', null, []];
  for (const row of malformed) {
    const input = JSON.stringify({ ...base, turns: [row] });
    assert.equal(ts(input), '');
    assert.equal(rs(input), '');
  }
  return { independent: 48, malformed: malformed.length };
}
