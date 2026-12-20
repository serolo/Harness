// Independent traces for the verification step only. The third owner retries
// admission after the first frees a slot, then receives a stale Force request.
export const heldOut = Array.from({ length: 40 }, (_, i) => {
  const a = 'active_' + i,
    b = 'sibling-' + i,
    c = 'replacement-' + i;
  const tick = (owner, op, data = '', target = owner) => [
    owner,
    target,
    op,
    data,
  ];
  const variant = i % 8;
  const first = ['🦉'.repeat(64), 'a\n', 'e\u0301', '𝄞', 'مرحبا'][
    Math.floor(i / 8)
  ];
  const unusual = [
    tick(a, 'text', ''),
    tick(a, 'started', 'duplicate'),
    tick(a, 'turn_end', '', b),
    tick(a, 'text', 'foreign', c),
    tick(a, 'force', '', b),
    tick(a, 'stop', '', c),
    tick(a, 'error', '', b),
    tick(a, 'expire', '', b),
  ][variant];
  return [
    tick(a, 'reserve'),
    tick(b, 'reserve'),
    tick(c, 'reserve'),
    tick(a, 'begin'),
    tick(b, 'begin'),
    tick(a, 'started', 'one'),
    tick(b, 'started', 'two'),
    tick(a, 'text', first),
    tick(b, 'text', 'sibling'),
    unusual,
    tick(a, 'text', '🍵'),
    tick(a, variant % 2 ? 'expire' : 'stop'),
    tick(a, variant % 2 ? 'stop' : 'force'),
    tick(a, variant % 2 ? 'error' : 'turn_end'),
    tick(a, 'finish'),
    tick(c, 'reserve'),
    tick(c, 'force', '', a),
    tick(c, 'begin'),
    tick(c, 'started', 'three'),
    tick(c, 'text', '✓'),
    tick(b, 'text', ' completion'),
    tick(b, 'turn_end'),
    tick(b, 'finish'),
    tick(a, 'text', 'late'),
    tick(b, 'stop'),
    tick(c, 'turn_end'),
    tick(c, 'turn_end'),
    tick(c, 'finish'),
  ];
});
