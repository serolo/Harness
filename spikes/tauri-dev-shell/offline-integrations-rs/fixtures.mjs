const statuses = [0, 1, 2, 3, 4];
const booleans = [false, true];
function requests(revision) {
  return [
    ...['refresh', 'begin', 'complete', 'cancel', 'logout'].map((action) => ({
      action,
      revision,
    })),
    ...[0, 1, 2, 3].map((sample) => ({ action: 'sample', revision, sample })),
  ];
}

export function samples() {
  const cases = [];
  const read = { action: 'read' };
  for (const busy of booleans) {
    cases.push({ kind: 'policy', status: null, busy });
    for (const available of [undefined, ...booleans])
      for (const authenticated of [undefined, ...booleans])
        cases.push({
          kind: 'policy',
          status: { available, authenticated },
          busy,
        });
    for (const status of statuses)
      cases.push({ kind: 'offline', status, busy });
  }
  const begin = { action: 'begin', revision: 7 };
  // Deliberately include sibling domains. A valid Integrations action must
  // never admit an Agents or Environment selector, even on a valid lease.
  const invalid = [
    {},
    { action: 'prepare', revision: 7 },
    { action: 'sample', revision: 7 },
    ...[-1, 4, 1.5, null, '1'].map((sample) => ({
      action: 'sample',
      revision: 7,
      sample,
    })),
    ...[-1, 1000001, 1.5, null, '7'].map((revision) => ({
      ...begin,
      revision,
    })),
    { ...begin, env: [] },
    { ...begin, mcp: [] },
    { ...begin, agent: 0 },
    { ...begin, sample: 0 },
    { ...read, revision: 0 },
  ];
  for (const request of [read, ...requests(7), ...invalid])
    for (const lease of [0, 1, 2, 3, 4])
      cases.push({ kind: 'request', lease, request });

  for (const revision of [0, 7, 999999, 1000000])
    for (const status of statuses)
      for (const pending of booleans)
        for (const request of [
          read,
          ...requests(revision),
          ...requests(revision === 0 ? 1 : revision - 1),
        ])
          cases.push({
            kind: 'transition',
            state: { revision, status },
            pending,
            request,
          });
  for (const request of invalid)
    cases.push({
      kind: 'transition',
      state: { revision: 7, status: 0 },
      pending: false,
      request,
    });
  for (const state of [
    { revision: 1000001, status: 0 },
    { revision: 2, status: 5 },
    { revision: 2, status: 0, env: [] },
  ])
    cases.push({ kind: 'transition', state, pending: false, request: read });

  // Alternate claimed commitments independently from the predicted result.
  // Include both sides of the dispatch boundary even for non-writing actions.
  for (const status of statuses)
    for (const request of [read, ...requests(7)])
      for (const dispatched of booleans)
        for (const actual of [
          { revision: 7, status },
          ...statuses.map((status) => ({ revision: 8, status })),
        ])
          cases.push({
            kind: 'recovery',
            state: { revision: 7, status },
            pending: ['cancel', 'complete'].includes(request.action),
            request,
            dispatched,
            actual,
          });
  return cases;
}
