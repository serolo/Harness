// Synthetic reference corpus. Each group starts with rows in non-display order.
const workspaceId = 'dev-workspace';
function samples(provider) {
  const source = {
    id: 'response',
    workspaceId,
    idx: 3,
    contextId: 'delivery',
    status: 'completed',
    revertedAt: null,
    harness: provider,
    sessionId:
      provider === 'codex' ? 'fixture-only-codex' : 'fixture-only-claude',
    model: provider === 'codex' ? 'fixture-model' : null,
    mode: null,
    text: 'Answer.',
  };
  const sibling = {
    ...source,
    id: 'parallel',
    idx: 9,
    contextId: 'research',
    status: 'interrupted',
    sessionId: null,
  };
  const previous = { ...source, id: 'prior', idx: 1 };
  const detached = { ...source, id: 'closed', idx: 6, contextId: null };
  const tabs = [
    { id: 'delivery', workspaceId, position: 8 },
    { id: 'research', workspaceId, position: 3 },
  ];
  const turns = [sibling, source, previous, detached];
  const fork = { kind: 'fork', workspaceId, turnId: 'response' };
  const context = { kind: 'context', workspaceId, contextId: 'delivery' };
  const workspace = { kind: 'workspace', workspaceId };
  const row = (action, rows = turns, contexts = tabs) => ({
    provider,
    action,
    turns: rows,
    tabs: contexts,
  });
  return [
    row(fork),
    row({ ...fork, turnId: 'prior' }),
    row({ ...fork, turnId: 'closed' }),
    row({ ...fork, workspaceId: 'dev-empty' }),
    ...[
      { text: '\ufeff  ' },
      { text: '🌱' },
      { mode: 'plan' },
      { revertedAt: 100 },
      { sessionId: null },
      { harness: null },
      { model: 'foreign' },
      { status: 'interrupted' },
    ].map((patch) => row(fork, [{ ...source, ...patch }])),
    row(fork, turns, [
      ...tabs,
      ...Array.from({ length: 6 }, (_, position) => ({
        id: 'extra' + position,
        workspaceId,
        position: 10 + position,
      })),
    ]),
    row(context),
    row({ ...context, contextId: 'missing' }),
    row({ ...context, contextId: 'research' }),
    row(context, [source, { ...previous, revertedAt: 1 }]),
    row(context, [{ ...previous, status: 'streaming' }]),
    row(workspace),
    row(workspace, []),
    row(workspace, [detached]),
    row(workspace, [{ ...source, status: 'streaming' }]),
    row({ ...workspace, workspaceId: 'dev-empty' }),
    row({ ...workspace, workspaceId: 'foreign' }),
  ];
}
export const examples = [...samples('codex'), ...samples('claude_code')];
