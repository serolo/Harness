// Shared with the real HarnessSupervisor + disposable SQLite tests. Explicit
// expectations preserve the distinction between the two owners after Resume.
export function schedules() {
  return ['ordinary', 'child'].flatMap((first) =>
    ['first', 'second', 'together', 'stop', 'force'].map((mode) => {
      const second = first === 'ordinary' ? 'child' : 'ordinary';
      const stopped = mode === 'stop' || mode === 'force';
      const session = (role) => (role === 'child' ? 'child-session' : null);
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
    first: 'ordinary',
    mode: 'first',
    lineage: 'pending',
    peer: 'ordinary',
    intent: 'first',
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
      'prior',
      'wrongModel',
      'wrongOwner',
      'tamper',
      'noWinner',
      'beforeClaim',
      'afterClaim',
      'beforeCapture',
      'revoked',
      'alias',
    ].map((lineage) => ({ lineage })),
    ...[
      'child',
      'first',
      'none',
      'full',
      'same',
      'foreign',
      'settling',
      'stale',
      'reserved',
      'terminal',
    ].map((peer) => ({ peer })),
    { intent: 'resume' },
    { revision: 3 },
    { feed: 2 },
    { generation: 2 },
    { generation: 0 },
    { crossed: true, mode: 'stop' },
    { crossed: true, mode: 'force' },
    { retained: 32 },
    { retained: 20 },
    { retained: 18, pending: true },
    { retained: 19, pending: true },
    { padding: 60964 },
    { padding: 60965 },
    { padding: 58398, pending: true },
    { padding: 58399, pending: true },
    { first: 'child', peer: 'first' },
    { first: 'child', peer: 'child' },
    { first: 'child', lineage: 'afterClaim' },
  ].map((patch) => ({ ...base, ...patch }));
}
