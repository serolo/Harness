// Closed numeric selectors only. Duplicate keys are legal in a draft but
// never on the wire, and duplicate servers retain their order.
export function samples() {
  const inputs = [];
  const full = [
    [4, 1],
    [3, 2],
    [1, 3],
    [2, 2],
  ];
  const rows = [
    [],
    [
      [0, 1],
      [0, 3],
    ],
    [[1, 2]],
    [
      [4, 3],
      [0, 2],
      [1, 2],
      [4, 1],
    ],
    [
      [2, 1],
      [3, 1],
      [3, 3],
      [2, 3],
    ],
    full,
  ];
  const server = { server: 2, args: [1, 0, 2, 1], env: full };
  for (const env of rows) {
    inputs.push({ kind: 'draft', env, mcp: [] });
    for (const nested of rows) {
      for (const args of [[], [0], [3, 1, 1, 0]]) {
        inputs.push({
          kind: 'draft',
          env,
          mcp: [
            { server: 1, args, env: nested },
            { server: 1, args: [2], env: [[1, 3]] },
          ],
        });
      }
    }
  }
  // Stable row IDs span both top-level and nested rows.
  for (const current of [null, 1, 4, 5, 12])
    for (const target of [null, 1, 4, 5, 12])
      inputs.push({ kind: 'reveal', current, target });

  for (const state of [
    { revision: 0, env: [], mcp: [] },
    { revision: 43, env: full, mcp: [server, server] },
    { revision: 999999, env: [[3, 1]], mcp: [] },
    { revision: 1000000, env: [], mcp: [server] },
  ]) {
    const { revision } = state;
    const add = (request, pending = null) => {
      inputs.push({ kind: 'transition', state, pending, request });
    };
    const proposals = [
      { env: [] },
      { env: full },
      { mcp: [] },
      { mcp: [server, server] },
      { reset: true },
    ];
    for (const proposal of proposals) {
      add({ action: 'prepare', revision, ...proposal });
      add({ action: 'prepare', revision: revision + 1, ...proposal });
    }
    const candidates = [null];
    if (revision < 1000000) {
      for (const next of [
        { env: [[4, 3]] },
        { mcp: [server] },
        { mcp: [], env: [] },
        { mcp: [server], env: [[4, 3]] },
      ])
        candidates.push({ ...state, ...next, revision: revision + 1 });
    }
    for (const pending of candidates) {
      add({ action: 'read' }, pending);
      add({ action: 'prepare', revision, env: [[2, 1]] }, pending);
      for (const action of ['commit', 'cancel']) {
        add({ action, revision }, pending);
        add({ action, revision: revision + 1 }, pending);
      }
    }
  }
  const state = { revision: 1, env: [[1, 2]], mcp: [server] };
  for (const fault of [
    { env: [[0, 1]] },
    {
      env: [
        [1, 2],
        [1, 3],
      ],
    },
    { env: [[5, 1]] },
    { env: [[3, 4]] },
    { env: [[1, 0]] },
    { env: [[2, 1, 3]] },
    { env: [[1.5, 1]] },
    { env: [...full, [4, 2]] },
    { env: [['1', 2]] },
    { reset: false },
    { reset: true, env: [] },
    { env: [], mcp: [] },
    { mcp: [server, server, server] },
    ...[
      { server: 0 },
      { server: 3 },
      { args: [4] },
      { args: [-1] },
      { args: [0, 0, 0, 0, 0] },
      {
        env: [
          [1, 2],
          [1, 3],
        ],
      },
      { command: 1 },
    ].map((patch) => ({ mcp: [{ ...server, ...patch }] })),
  ])
    inputs.push({
      kind: 'transition',
      state,
      pending: null,
      request: { action: 'prepare', revision: 1, ...fault },
    });
  return inputs;
}
