// Each sequence starts on a fresh seeded checkout. The optional area and
// destination choose the preview before moving one or more whole files.
const stage = (path, paths = [path]) => ({
  operation: 'git:stage',
  paths,
  area: 'unstaged',
  path,
});
const unstage = (path, paths = [path]) => ({
  operation: 'git:unstage',
  paths,
  area: 'staged',
  path,
});
const all = (operation, area, path) => ({ operation, area, path });
const partial = 'partial.txt';
export const examples = [
  [stage(partial), unstage(partial)],
  [unstage(partial), stage(partial)],
  [unstage('new.txt'), unstage('old.txt'), stage('new.txt'), stage('old.txt')],
  [stage('obsolete.txt'), unstage('obsolete.txt')],
  [stage('empty.txt'), unstage('empty.txt')],
  [stage('notes.txt'), unstage('notes.txt')],
  [stage('committed file.txt'), unstage('committed file.txt')],
  [stage('sections.txt'), unstage('sections.txt')],
  [unstage('東京.txt'), stage('東京.txt')],
  [unstage('staged.txt'), stage('staged.txt')],
  [
    unstage('new.txt', ['binary.dat', 'large.txt', '東京.txt']),
    stage(partial, ['large.txt', 'binary.dat', '東京.txt']),
  ],
  [
    stage(partial, ['notes.txt', 'obsolete.txt', 'notes.txt', 'empty.txt']),
    unstage('notes.txt', ['empty.txt', 'notes.txt', 'notes.txt']),
  ],
  [stage('story.txt', Array(64).fill('story.txt'))],
  [
    all('git:unstage', 'staged', 'new.txt'),
    all('git:unstage', 'unstaged', partial),
    stage('story.txt'),
    all('git:stage', 'staged', 'story.txt'),
    all('git:stage', 'staged', partial),
  ],
  [all('git:stage', 'staged', partial), all('git:unstage', 'staged', partial)],
  ...[[], null, [null], ['notes.txt', 2], ['../outside']].flatMap((paths) => [
    [stage(partial, paths)],
    [unstage(partial, paths)],
  ]),
];
