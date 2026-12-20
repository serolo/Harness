// Fresh checkouts. Alternate keeping a preview in the other area and
// removing its destination so the renderer must select a new comparison.
export const independent = [
  {
    operation: 'git:stage',
    paths: ['notes.txt', 'partial.txt', 'empty.txt', 'notes.txt'],
    area: 'staged',
    path: 'partial.txt',
  },
  {
    operation: 'git:unstage',
    paths: ['東京.txt', 'new.txt', 'staged.txt', '東京.txt'],
    area: 'staged',
    path: 'new.txt',
  },
  {
    operation: 'git:stage',
    paths: ['obsolete.txt', 'committed file.txt', 'sections.txt'],
    area: 'unstaged',
    path: 'committed file.txt',
  },
  {
    operation: 'git:unstage',
    paths: ['binary.dat', 'large.txt', 'partial.txt'],
    area: 'unstaged',
    path: 'partial.txt',
  },
  {
    operation: 'git:stage',
    paths: ['story.txt', 'pause.txt', 'empty.txt'],
    area: 'staged',
    path: 'new.txt',
  },
  {
    operation: 'git:unstage',
    paths: ['new.txt', 'partial.txt', 'new.txt'],
    area: 'unstaged',
    path: 'obsolete.txt',
  },
];
