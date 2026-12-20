// These traces are never handed to the recorder. Each replacement uses a
// fresh stream ID even when the prompt and conversation stay the same.
const fragments = ['Development ', 'offline ', 'reply ', 'ready.'];
export function ordinaryTraces() {
  const traces = [];
  for (const stop of [
    'before',
    'stop',
    'force',
    'expire',
    'lost',
    'complete',
  ]) {
    for (let prefix = 0; prefix < fragments.length; prefix++) {
      const first = 'original-' + prefix;
      const replacement = 'next-' + prefix;
      const steps = [];
      const tick = (id, op, data = '', target = id) => {
        steps.push([id, target, op, data]);
      };
      tick(first, 'reserve');
      if (stop === 'before') tick(first, 'stop');
      tick(first, 'begin');
      tick(first, 'started', 'original-turn');
      const n = stop === 'complete' ? fragments.length : prefix;
      for (const delta of fragments.slice(0, n)) tick(first, 'text', delta);
      if (stop === 'stop' || stop === 'force') tick(first, 'stop');
      if (stop === 'force' || stop === 'expire') tick(first, stop);
      if (stop !== 'lost')
        tick(first, stop === 'expire' ? 'error' : 'turn_end');
      tick(first, 'finish');
      if (stop !== 'lost') tick(first, 'turn_end');
      tick(replacement, 'reserve');
      tick(replacement, 'begin');
      tick(replacement, 'started', 'next-turn');
      tick(replacement, 'stop', '', first);
      tick(replacement, 'text', 'retired', first);
      for (const delta of fragments) tick(replacement, 'text', delta);
      tick(replacement, 'turn_end');
      tick(replacement, 'finish');
      traces.push(steps);
    }
  }
  return traces;
}

export const titlePrompts = [
  '  First\n topic  ',
  '🙂'.repeat(20),
  'a'.repeat(38) + '🙂 and more',
  'a'.repeat(23) + ' ' + 'b'.repeat(20),
  'a'.repeat(24) + ' ' + 'b'.repeat(20),
  '\ufeff 雲\u00a0  ☕  \n  e\u0301 ',
  'x'.repeat(1024),
];
