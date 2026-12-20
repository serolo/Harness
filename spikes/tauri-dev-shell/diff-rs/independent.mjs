// Written independently of both implementations. These observations exercise
// destination membership, mixed counters and upstream/base precedence.
const merge = '1234567890abcdef'.repeat(2) + '12345678';
const base = {
  branches: [
    'sandbox',
    'origin/qa/topic',
    'origin/origin/qa/topic',
    'qa/topic',
  ],
  upstream: null,
  base: 'origin/qa/topic',
  scope: { kind: 'all' },
  merge,
  names: 'R095\0one.txt\0two.txt\0M\0one.txt\0',
  stats: '7\t3\tone.txt\0' + '5\t2\t\0one.txt\0two.txt\0',
  pending: ['one.txt'],
  patch: '@@ -15 +15,0 @@ fragment\n-end\n\\ No newline at end of file',
  text: 'alpha\r\n\n',
};
export const independent = [
  base,
  {
    ...base,
    scope: { kind: 'commit', sha: '01fe'.repeat(10) },
    upstream: 'qa/topic',
    names: 'T\0a b\0C100\0a b\0c d\0',
    stats: '-\t-\t\0a b\0c d\0' + '0\t0\ta b\0',
    pending: ['c d', 'c d'],
    patch: '@@ -0,0 +1 @@\n+line\n@@ -20,2 +21,3 @@\n a\n+β\n b',
    text: '\n𠜎',
  },
  {
    ...base,
    scope: { kind: 'uncommitted' },
    upstream: 'unknown',
    base: 'missing',
    names: 'A\0a/“quote”.md\0D\0b/أ\0',
    stats: '0\t9\tb/أ\0' + '42\t0\ta/“quote”.md\0',
    pending: ['a/“quote”.md', 'unrelated'],
    patch: '@@ -27,0 +28 @@ title\n+last\n\\ No newline at end of file',
    text: 'a\0b\nc',
  },
];
