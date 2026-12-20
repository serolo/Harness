// Independent observations, not precomputed answers. Include reordered stats,
// copy vs rename, binary counts, abbreviated hunk headers and EOF markers.
const rows = [
  ['', '', []],
  [
    'M\0main.rs\0A\0new.txt\0',
    '2\t0\tnew.txt\0' + '3\t1\tmain.rs\0',
    ['new.txt'],
  ],
  ['R098\0old name\0new name\0', '2\t3\t\0old name\0new name\0', ['new name']],
  ['C100\0src\0dest\0', '0\t0\t\0src\0dest\0', ['src']],
  ['D\0gone\0T\0東京\0', '0\t3\tgone\0' + '1\t1\t東京\0', ['東京']],
  ['M\0logo.bin\0', '-\t-\tlogo.bin\0', ['logo.bin']],
];
const patches = [
  '',
  '@@ -1 +1 @@\n-Old\n+New\n\\ No newline at end of file',
  '@@ -0,0 +1,2 @@ file\n+a\n+b\n',
  '@@ -5,2 +4,0 @@\n-x\n-y',
  'diff --git a/t b/t\n@@ -3 +4 @@\r\n-日本\r\n+文\r\n@@ -7 +8,2 @@\n a\n+b',
  '@@ -2 +2 @@\n one\nindex 1..2\n--- a/x\n+++ b/x\n@@ -1,0 +1 @@\n+two',
];
const text = [
  '',
  'one',
  'one\n',
  '\n\n',
  '\0bytes',
  'quote " \\ here\n',
  '🦀\r\nβ',
  'a\nb\n',
];
const branches = ['feature', 'origin/main', 'main', 'other'];
const sha = 'd'.repeat(40);
export const examples = Array.from({ length: 48 }, (_, i) => {
  const [names, stats, pending] = rows[i % rows.length];
  return {
    branches,
    upstream: ['other', null, 'missing', null, null][i % 5],
    base: ['main', 'main', 'origin/main', 'other', 'absent'][i % 5],
    scope: [{ kind: 'all' }, { kind: 'commit', sha }, { kind: 'uncommitted' }][
      (i + Math.floor(i / 6)) % 3
    ],
    merge: 'a'.repeat(40),
    names,
    stats,
    pending,
    patch: patches[(i + Math.floor(i / 6)) % patches.length],
    text: text[Math.floor(i / 6)],
  };
});
