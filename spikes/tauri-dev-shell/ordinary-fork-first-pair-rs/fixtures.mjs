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

// Admission and interleaving are separate questions. A stop trace exercises
// explicit Resume with combined permission already granted at reservation.
export function samples() {
  const base = {
    first: 'left',
    mode: 'first',
    lineage: 'pending',
    peer: 'captured',
    grant: 'combined',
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
      'exchanged',
    ].map((lineage) => ({ lineage })),
    ...[
      'full',
      'same',
      'foreign',
      'settling',
      'stale',
      'reserved',
      'claimed',
      'uncaptured',
      'unverified',
    ].map((peer) => ({ peer })),
    ...['narrow', 'legacy', 'unilateral', 'substituted'].map((grant) => ({
      grant,
    })),
    { generation: 2 },
    { feed: 2 },
    { revision: 3 },
    { mode: 'stop', crossed: true },
    { mode: 'force', crossed: true },
    { first: 'right', peer: 'claimed', lineage: 'afterClaim' },
    { first: 'right', peer: 'reserved', grant: 'narrow' },
    { first: 'right', peer: 'uncaptured', lineage: 'exchanged' },
    { first: 'right', peer: 'uncaptured', grant: 'narrow' },
    { retained: 32 },
    { retained: 20 },
    { retained: 18, pending: true },
    { retained: 19, pending: true },
    { padding: 60964 },
    { padding: 60965 },
    { padding: 59097, peer: 'uncaptured' },
    { padding: 59098, peer: 'uncaptured' },
  ].map((patch) => ({ ...base, ...patch }));
}
