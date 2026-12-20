const base = {
  location: 'project',
  action: 'create',
  branch: 'main',
  occupied: false,
  liveNames: [],
  deleteOnArchive: true,
};
export function samples(cities) {
  const names = [
    undefined,
    '  Sample  ',
    'Café',
    'É',
    ' A\u200b ',
    ' \r ',
    '---',
    'Ω',
    'release 3',
    'Ｔ',
    '🔒',
  ];
  const create = [
    ...names.map((name) => ({ name })),
    { name: ' in use ', liveNames: ['in use'] },
    { liveNames: ['current'] },
    { liveNames: ['current', 'paris', 'tokyo'] },
    { liveNames: ['current', ...cities, 'paris-2'] },
    { occupied: true },
    { branch: 'feature/ready' },
    { branch: null },
    { branch: 'HEAD' },
  ];
  const archive = [true, false].flatMap((deleteOnArchive) =>
    ['project', 'worktree'].map((location) => ({
      action: 'archive',
      location,
      name: 'Sample',
      deleteOnArchive,
    })),
  );
  const restore = [
    {},
    { occupied: true },
    { branch: null },
    { branch: 'release/1.2' },
    { liveNames: ['Sample'] },
  ].map((input) => ({ action: 'restore', name: 'Sample', ...input }));
  return [...create, ...archive, ...restore].map((row) => ({
    ...base,
    ...row,
  }));
}
