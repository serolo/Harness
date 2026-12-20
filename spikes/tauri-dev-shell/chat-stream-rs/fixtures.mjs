// Each tuple is a logical clock tick. A lagging callback carries its original target.
const patterns = [
  ['reserve', 'begin', 'started', 'turn_end', 'finish'],
  [
    'reserve',
    'begin',
    'started',
    'text',
    'text',
    'text',
    'text',
    'turn_end',
    'finish',
  ],
  [
    'reserve',
    'begin',
    'started',
    'text',
    'stop',
    'stop',
    'turn_end',
    'finish',
    'force',
  ],
  ['reserve', 'stop', 'begin', 'force', 'started', 'turn_end', 'finish'],
  [
    'reserve',
    'begin',
    'started',
    'text',
    'expire',
    'error',
    'finish',
    'turn_end',
  ],
  [
    'reserve',
    'begin',
    'started',
    'stop',
    'expire',
    'turn_end',
    'finish',
    'text',
  ],
  ['reserve', 'begin', 'text', 'started', 'started', 'error', 'finish'],
  ['started', 'text', 'text', 'text', 'text', 'text', 'turn_end', 'turn_end'],
  [
    'reserve',
    'begin',
    'started',
    'text',
    'late-stop',
    'text',
    'turn_end',
    'finish',
  ],
  [
    'reserve',
    'begin',
    'started',
    'late-text',
    'stop',
    'force',
    'turn_end',
    'finish',
  ],
  ['reserve', 'begin', 'started', 'turn_end', 'finish', 'stop', 'expire'],
  ['reserve', 'force', 'begin', 'started', 'turn_end', 'finish'],
  ['reserve', 'begin', 'started', 'text', 'text', 'stop', 'turn_end', 'finish'],
  [
    'reserve',
    'begin',
    'started',
    'text',
    'late-force',
    'expire',
    'error',
    'finish',
  ],
  [
    'reserve',
    'begin',
    'started',
    'text',
    'late-stop',
    'stop',
    'turn_end',
    'finish',
  ],
  ['turn_end', 'started', 'text', 'error', 'error'],
];
function trace(ops, id, alphabet) {
  let i = 0;
  return ops.map((op) => [
    id,
    op.startsWith('late-') ? 'prior' : id,
    op.replace('late-', ''),
    op === 'started' ? 'turn-' + id : op.endsWith('text') ? alphabet[i++] : '',
  ]);
}
const ascii = ['alpha ', 'beta ', 'gamma ', 'delta', 'extra'];
const unicode = ['東', '🦀', 'e\u0301', '\n', '!'];
export const examples = patterns.flatMap((ops, i) => {
  const a = trace(ops, 'A' + i, ascii),
    b = trace(ops, 'B' + i, unicode);
  return [
    a,
    b,
    [
      ...a.slice(0, 1),
      ...b.slice(0, 1),
      ['C', 'C', 'reserve', ''],
      ...a.slice(1),
      ...b.slice(1),
    ],
  ];
});
