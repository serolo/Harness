// Six graph configurations and eight index observations. Counts belong to
// the observed refs, so confusing the published branch with upstream fails.
const graphs = [
  ['## topic...main [ahead 3, behind 1]', 'main', ['topic', 'main']],
  [
    '## topic...origin/other [behind 2]',
    'origin/other',
    ['origin/main', 'origin/topic', 'main'],
  ],
  ['## topic', null, ['origin/main']],
  ['## HEAD (no branch)', null, []],
  ['## topic...other [ahead 4]', 'other', ['main', 'origin/topic']],
  ['## origin/topic...main [ahead 1]', 'main', ['origin/topic', 'origin/main']],
];
const counts = {
  main: { ahead: 3, behind: 1 },
  'origin/main': { ahead: 7, behind: 8 },
  'origin/topic': { ahead: 5, behind: 6 },
};
const modified = 'M\0shared\0';
const stat = '1\t1\tshared\0';
const partial = {
  stagedNames: modified,
  unstagedNames: modified,
  stagedStats: stat,
  unstagedStats: stat,
};
const rows = [
  {
    ...partial,
    area: 'staged',
    path: 'shared',
    oldContent: 'one\ntwo\n',
    newContent: 'index\ntwo\n',
    patch: '@@ -1 +1 @@\n-one\n+index',
  },
  {
    ...partial,
    path: 'shared',
    oldContent: 'index\ntwo\n',
    newContent: 'index\nthree',
    patch: '@@ -2 +2 @@\n-two\n+three\n\\ No newline at end of file',
  },
  {
    area: 'staged',
    path: 'to name',
    stagedNames: 'R087\0from name\0to name\0',
    stagedStats: '2\t1\t\0from name\0to name\0',
    oldContent: 'from\n',
    newContent: 'to\nmore\n',
    patch: '@@ -1 +1,2 @@\n-from\n+to\n+more',
  },
  { path: 'new', others: 'new\0empty\0', newContent: 'β\r\nline' },
  { path: 'empty', others: 'new\0empty\0' },
  {
    path: 'gone',
    unstagedNames: 'D\0gone\0T\0東京\0',
    unstagedStats: '-\t-\t東京\0' + '0\t1\tgone\0',
    oldContent: 'old\n',
    patch: '@@ -1 +0,0 @@\n-old',
  },
  {
    area: 'staged',
    path: 'added',
    stagedNames: 'A\0added\0',
    stagedStats: '0\t0\tadded\0',
  },
  {
    path: 'copy',
    unstagedNames: 'C099\0old\0copy\0',
    unstagedStats: '1\t1\t\0old\0copy\0',
    oldContent: 'a\n',
    newContent: 'b\n',
    patch: '@@ -1 +1 @@\n-a\n+b',
  },
];
export const examples = graphs.flatMap(([header, upstream, branches]) =>
  rows.map((row) => ({
    header,
    upstream,
    branches,
    counts,
    base: 'main',
    unstagedNames: '',
    unstagedStats: '',
    stagedNames: '',
    stagedStats: '',
    others: 'aux\0',
    path: '',
    area: 'unstaged',
    oldContent: '',
    newContent: '',
    patch: '',
    ...row,
  })),
);
