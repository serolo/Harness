// Only generated data enters the recording. Names here exercise Electron's
// directory allocator, separate from the fixed Tauri display label.
export function samples() {
  const id = '018f0000-0000-7000-8000-000000000001';
  const fresh = '018f0000-0000-7000-9000-000000000002';
  const row = {
    id,
    name: 'Onboarding Repository',
    repoPath: 'fixture',
    defaultBranch: 'main',
    originUrl: '',
    createdAt: 101,
    archived: false,
  };
  const seed = {
    ...row,
    id: 'dev-project',
    name: 'Development',
    repoPath: 'seed',
    createdAt: 100,
  };
  const old = { ...row, archived: true };
  const base = {
    name: 'My Repo',
    existing: [],
    rows: [seed, row],
    statuses: [],
    target: id,
  };
  const patches = [
    {},
    { rows: [] },
    { rows: [seed] },
    { rows: [seed, old] },
    { rows: [row] },
    { rows: [row, { ...seed, createdAt: 101 }] },
    { rows: [old, { ...row, id: fresh }], target: fresh },
    { rows: [old, { ...row, id: fresh }] },
    { rows: [row, row] },
    { rows: [row, { ...row, id: fresh }] },
    { target: 'dev-project' },
    { target: fresh },
    ...[
      'idle',
      'working',
      'needs_attention',
      'running',
      'archived',
      'invalid',
    ].map((status) => ({ statuses: ['archived', status] })),
    ...[
      { id: 'dev-project' },
      { id: id.replace('7000', '4000') },
      { id: id.replace('8000', 'c000') },
      { id: id.toUpperCase() },
      { repoPath: 'different' },
      { name: 'Other' },
      { defaultBranch: 'feature' },
      { originUrl: 'invalid' },
      { createdAt: 0 },
    ].map((patch) => ({ rows: [seed, { ...row, ...patch }] })),
    { name: '' },
    { name: '--東京--', existing: ['project'] },
    { name: 'Café Ｃode', existing: ['CAFE-CODE', 'cafe-code-2'] },
    { name: 'A  b', existing: ['ａ-b'] },
    { name: 'a'.repeat(63), existing: ['a'.repeat(63)] },
    { name: 'a'.repeat(60) + ' bcd', existing: ['a'.repeat(60) + '-bc'] },
    {
      name: 't',
      existing: ['t', ...Array.from({ length: 8 }, (_, i) => 't-' + (i + 2))],
    },
  ];
  return patches.map((patch) => ({ ...base, ...patch }));
}
