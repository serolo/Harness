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
    lineage: 'own',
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
    ...schedules().map(({ first, mode }) => ({ first, mode, peer: 'child' })),
    ...[
      'missing',
      'older',
      'foreign',
      'projected',
      'duplicate',
      'pending',
      'cleared',
      'detached',
      'parent',
      'spent',
      'interrupted',
      'exchanged',
      'sourceClosed',
      'sourceCleared',
    ].map((lineage) => ({ lineage })),
    ...['same', 'settling', 'exclusive', 'foreign', 'full', 'none'].map(
      (peer) => ({ peer }),
    ),
    { peer: 'unverified' },
    { peer: 'uncaptured' },
    { peer: 'stale' },
    { peer: 'ordinary' },
    { intent: 'resume' },
    { intent: 'resume', lineage: 'interrupted' },
    { intent: 'resume', lineage: 'missing' },
    { intent: 'resume', lineage: 'interrupted', peer: 'none' },
    { revision: 3 },
    { feed: 2 },
    { generation: 2 },
    { generation: 0 },
    { crossed: true, mode: 'stop' },
    { crossed: true, mode: 'force' },
    { retained: 31 },
    { retained: 30 },
    { padding: 59097, peer: 'uncaptured' },
    { retained: 20, pending: true },
    { retained: 18, pending: true },
    { padding: 60964 },
    { padding: 60965 },
    { padding: 59098, peer: 'uncaptured' },
  ].map((patch) => ({ ...base, ...patch }));
}
