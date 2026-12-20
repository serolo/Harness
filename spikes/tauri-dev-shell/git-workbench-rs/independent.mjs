// Held out from both ports. A staged rename can have later, unstaged
// edits to the destination. The publication branch differs from upstream.
const rename = {
  header: '## topic...main [ahead 1, behind 2]',
  upstream: 'main',
  base: 'main',
  branches: ['topic', 'main', 'origin/main', 'origin/topic'],
  counts: {
    main: { ahead: 1, behind: 2 },
    'origin/main': { ahead: 3, behind: 4 },
    'origin/topic': { ahead: 5, behind: 6 },
  },
  unstagedNames: 'M\0new name.txt\0D\0obsolete\0',
  unstagedStats: '0\t3\tobsolete\0' + '1\t1\tnew name.txt\0',
  stagedNames: 'R082\0old name.txt\0new name.txt\0M\0binary.dat\0',
  stagedStats: '-\t-\tbinary.dat\0' + '1\t1\t\0old name.txt\0new name.txt\0',
  others: '資料.txt\0empty.txt\0',
  area: 'staged',
  path: 'new name.txt',
  oldContent: 'first\nend\n',
  newContent: 'second\nend\n',
  patch: '@@ -1,2 +1,2 @@\n-first\n+second\n end',
};
export const independent = [
  rename,
  {
    ...rename,
    area: 'unstaged',
    oldContent: rename.newContent,
    newContent: 'second\nthird',
    patch:
      '@@ -1,2 +1,2 @@\n second\n-end\n+third\n\\ No newline at end of file',
  },
  {
    ...rename,
    header: '## topic',
    upstream: null,
    branches: ['main', 'topic'],
    counts: { main: { ahead: 4, behind: 9 } },
    area: 'unstaged',
    path: '資料.txt',
    oldContent: '',
    newContent: '雪\r\n\r\n',
    patch: '',
  },
  {
    ...rename,
    header: '## HEAD (no branch)',
    upstream: null,
    branches: [],
    counts: {},
    area: 'unstaged',
    path: 'empty.txt',
    oldContent: '',
    newContent: '',
    patch: '',
  },
];
