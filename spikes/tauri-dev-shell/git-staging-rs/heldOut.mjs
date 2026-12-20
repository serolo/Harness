// Kept out of Rust Anything record. A moving destination can remain selected
// in the opposite area, with new bytes despite unchanged selection identity.
export const heldOut = [
  [
    {
      operation: 'git:stage',
      paths: ['partial.txt'],
      area: 'staged',
      path: 'partial.txt',
    },
  ],
  [
    {
      operation: 'git:unstage',
      paths: ['partial.txt'],
      area: 'unstaged',
      path: 'partial.txt',
    },
  ],
  [
    {
      operation: 'git:stage',
      paths: ['pause.txt', 'sections.txt', 'pause.txt'],
      area: 'unstaged',
      path: 'story.txt',
    },
    {
      operation: 'git:unstage',
      paths: ['sections.txt', 'new.txt'],
      area: 'staged',
      path: 'new.txt',
    },
  ],
  [
    {
      operation: 'git:unstage',
      paths: ['東京.txt', 'staged.txt', '東京.txt'],
      area: 'staged',
      path: 'staged.txt',
    },
    { operation: 'git:stage', area: 'staged', path: 'partial.txt' },
  ],
  [
    {
      operation: 'git:stage',
      paths: ['empty.txt', 'committed file.txt'],
      area: 'unstaged',
      path: 'empty.txt',
    },
  ],
  [
    {
      operation: 'git:unstage',
      paths: [false],
      area: 'staged',
      path: 'new.txt',
    },
  ],
];
