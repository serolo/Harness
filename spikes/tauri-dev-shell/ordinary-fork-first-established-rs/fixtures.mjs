// Shared with the real HarnessSupervisor + disposable SQLite tests. Explicit
// expectations preserve the distinction between the two owners after Resume.
export function schedules() {
  return ['left', 'right'].flatMap((first) =>
    ['first', 'second', 'together', 'stop', 'force'].map((mode) => {
      const second = first === 'left' ? 'right' : 'left';
      const stopped = mode === 'stop' || mode === 'force';
      const session = (role) => role + '-session';
      return {
        first,
        mode,
        expected: {
          rows: [
            [
              first,
              session(first),
              stopped ? 'interrupted' : 'completed',
              'a1',
            ],
            [second, session(second), 'completed', 'b2'],
            ...(stopped
              ? [[first, session(first), 'completed', 'resumed']]
              : []),
          ],
          stops: stopped ? [mode + '-' + first] : [],
          edges: ['working', 'needs_attention'],
        },
      };
    }),
  );
}

export function samples() {
  const base = {
    first: 'left',
    mode: 'first',
    lineage: 'pending',
    peer: 'child',
    intent: 'send',
    generation: 1,
    feed: 1,
    revision: 2,
    crossed: false,
    retained: 0,
    padding: 0,
    pending: false,
  };
  return [
    ...schedules().map(({ first, mode }) => ({ first, mode })),
    ...[
      'sourceCleared',
      'sourceClosed',
      'spent',
      'duplicate',
      'foreign',
      'wrongModel',
      'wrongOwner',
      'tamper',
      'noWinner',
      'beforeClaim',
      'afterClaim',
      'beforeCapture',
      'revoked',
      'alias',
      'missing',
      'exchanged',
      'interrupted',
    ].map((lineage) => ({ lineage })),
    ...[
      'first',
      'full',
      'same',
      'foreign',
      'settling',
      'stale',
      'reserved',
      'terminal',
      'uncaptured',
      'unverified',
    ].map((peer) => ({ peer })),
    { intent: 'resume' },
    { intent: 'resume', lineage: 'interrupted', first: 'right' },
    { revision: 3 },
    { feed: 2 },
    { crossed: true, mode: 'stop' },
    { crossed: true, mode: 'force' },
    { retained: 32 },
    { retained: 20 },
    { retained: 18, pending: true },
    { retained: 19, pending: true },
    { padding: 60964 },
    { padding: 60965 },
    { padding: 59097, peer: 'uncaptured' },
    { padding: 59098, peer: 'uncaptured' },
    { first: 'right', peer: 'uncaptured' },
    { first: 'right', lineage: 'afterClaim' },
    { first: 'right', peer: 'first' },
  ].map((patch) => ({ ...base, ...patch }));
}
