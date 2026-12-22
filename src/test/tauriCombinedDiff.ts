// Independent test-only oracle checked against the registered Electron handlers.
// The initial tree always contains README.md. Apply head, index, then tree
// deltas in order. A null value removes that path from the current layer.
import type { DiffFileEntry, DiffHunk, FileDiff } from '@shared/review';

export const combinedDiffReadme = '# Disposable Tauri development workspace\n';
const alpha = 'alpha\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nlast\n';
const staged = alpha.replace('alpha', 'staged');
const unstaged = alpha.replace('last', 'unstaged');
const partial = staged.replace('last', 'unstaged');
const overlap = alpha.replace('alpha', 'overlap');
const added = 'new\ntext\n';
const first = (line: string): DiffHunk => ({
  oldStart: 1,
  oldLines: 4,
  newStart: 1,
  newLines: 4,
  lines: ['-alpha', '+' + line, ' two', ' three', ' four'],
});
const last: DiffHunk = {
  oldStart: 7,
  oldLines: 4,
  newStart: 7,
  newLines: 4,
  lines: [' seven', ' eight', ' nine', '-last', '+unstaged'],
};

export type SeedFiles = Record<string, string | Buffer | null>;
export interface CombinedDiffCase {
  name: string;
  // Each layer specifies only the changes from the preceding layer.
  head?: SeedFiles;
  index?: SeedFiles;
  tree?: SeedFiles;
  status: string;
  rows: { entry: DiffFileEntry; preview: FileDiff }[];
}

function row(
  path: string,
  change: DiffFileEntry['change'],
  oldContent: string,
  newContent: string,
  additions: number,
  deletions: number,
  hunks: DiffHunk[],
  oldPath: string | null = null,
) {
  return {
    entry: { path, oldPath, change, additions, deletions },
    preview: { path, oldContent, newContent, hunks },
  };
}
function addition(content: string, lines: string[]) {
  return row('new.txt', 'added', '', content, lines.length, 0, [
    {
      oldStart: 0,
      oldLines: 0,
      newStart: lines.length ? 1 : 0,
      newLines: lines.length,
      lines,
    },
  ]);
}

const base = { 'alpha.txt': alpha };
const stage = { 'alpha.txt': staged };
const stagedRow = row('alpha.txt', 'modified', alpha, staged, 1, 1, [
  first('staged'),
]);
const rename = { 'alpha.txt': null, 'renamed.txt': alpha };
export const combinedDiffCases: CombinedDiffCase[] = [
  { name: 'clean', status: '', rows: [] },
  {
    name: 'changed',
    tree: { 'README.md': combinedDiffReadme + '\nTracked comparison edit.\n' },
    status: ' M README.md',
    rows: [
      row(
        'README.md',
        'modified',
        combinedDiffReadme,
        combinedDiffReadme + '\nTracked comparison edit.\n',
        2,
        0,
        [
          {
            oldStart: 1,
            oldLines: 1,
            newStart: 1,
            newLines: 3,
            lines: [
              ' # Disposable Tauri development workspace',
              '+',
              '+Tracked comparison edit.',
            ],
          },
        ],
      ),
    ],
  },
  {
    name: 'staged',
    head: base,
    index: stage,
    status: 'M  alpha.txt',
    rows: [stagedRow],
  },
  {
    name: 'unstaged',
    head: base,
    tree: { 'alpha.txt': unstaged },
    status: ' M alpha.txt',
    rows: [row('alpha.txt', 'modified', alpha, unstaged, 1, 1, [last])],
  },
  {
    name: 'partial',
    head: base,
    index: stage,
    tree: { 'alpha.txt': partial },
    status: 'MM alpha.txt',
    rows: [
      row('alpha.txt', 'modified', alpha, partial, 2, 2, [
        first('staged'),
        last,
      ]),
    ],
  },
  {
    name: 'overlap',
    head: base,
    index: stage,
    tree: { 'alpha.txt': overlap },
    status: 'MM alpha.txt',
    rows: [
      row('alpha.txt', 'modified', alpha, overlap, 1, 1, [first('overlap')]),
    ],
  },
  {
    name: 'canceled',
    head: base,
    index: stage,
    tree: base,
    status: 'MM alpha.txt',
    rows: [],
  },
  {
    name: 'disjoint',
    head: { ...base, 'bravo.txt': 'bravo\n' },
    index: stage,
    tree: { 'bravo.txt': 'changed\n' },
    status: 'M  alpha.txt\n M bravo.txt',
    rows: [
      stagedRow,
      row('bravo.txt', 'modified', 'bravo\n', 'changed\n', 1, 1, [
        {
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 1,
          lines: ['-bravo', '+changed'],
        },
      ]),
    ],
  },
  {
    name: 'deleted',
    head: base,
    index: { 'alpha.txt': null },
    status: 'D  alpha.txt',
    rows: [
      row('alpha.txt', 'deleted', alpha, '', 0, 10, [
        {
          oldStart: 1,
          oldLines: 10,
          newStart: 0,
          newLines: 0,
          lines: alpha
            .trimEnd()
            .split('\n')
            .map((line) => '-' + line),
        },
      ]),
    ],
  },
  {
    name: 'renamed',
    head: base,
    index: rename,
    status: 'R  alpha.txt -> renamed.txt',
    rows: [row('renamed.txt', 'renamed', alpha, alpha, 0, 0, [], 'alpha.txt')],
  },
  {
    name: 'renamed-edit',
    head: base,
    index: rename,
    tree: { 'renamed.txt': unstaged },
    status: 'RM alpha.txt -> renamed.txt',
    rows: [
      row('renamed.txt', 'renamed', alpha, unstaged, 1, 1, [last], 'alpha.txt'),
    ],
  },
  {
    name: 'added',
    index: { 'new.txt': added },
    status: 'A  new.txt',
    rows: [addition(added, ['+new', '+text'])],
  },
  {
    name: 'untracked',
    tree: { 'new.txt': added },
    status: '?? new.txt',
    rows: [addition(added, ['+new', '+text'])],
  },
  {
    name: 'empty',
    tree: { 'new.txt': '' },
    status: '?? new.txt',
    rows: [addition('', [])],
  },
];

// The Electron reference permits these reads. Tauri imposes separate limits.
export const combinedDiffBoundaries = [
  {
    name: 'binary',
    path: 'binary.bin',
    bytes: Buffer.from([0, 1, 2]),
    additions: 0,
  },
  {
    name: 'invalid',
    path: 'binary.bin',
    bytes: Buffer.from([255]),
    additions: 1,
  },
  {
    name: 'limit',
    path: 'new.txt',
    bytes: Buffer.alloc(65536, 97),
    additions: 1,
  },
  {
    name: 'over-limit',
    path: 'new.txt',
    bytes: Buffer.alloc(65537, 97),
    additions: 1,
  },
];
