// Different graph, status ordering, paths and line endings from the recording.
export const heldOut = Array.from({ length: 36 }, (_, i) => {
  const path = 'docs/Δ ' + i + '.md';
  const old = 'a/' + i;
  const scope =
    i % 2 === 0
      ? { kind: 'commit', sha: '9'.repeat(40) }
      : { kind: i % 3 === 0 ? 'all' : 'uncommitted' };
  return {
    branches: ['testing', 'topic', 'origin/topic'],
    upstream: i % 4 === 0 ? 'testing' : null,
    base: i % 3 === 0 ? 'testing' : 'topic',
    scope,
    merge: 'e'.repeat(40),
    names:
      (i % 2 ? 'R067' : 'C090') + '\0' + old + '\0' + path + '\0D\0a.txt\0',
    stats: '0\t1\ta.txt\0' + i + '\t1\t\0' + old + '\0' + path + '\0',
    pending: i % 3 === 0 ? [path, 'a.txt'] : [old],
    patch:
      '@@ -' +
      i +
      ',0 +' +
      (i + 1) +
      ' @@ section\n+' +
      path +
      '\ndiff --git a/q b/q\n@@ -2 +2 @@\n-x\n+y',
    text: '\n' + path + (i % 2 ? '\r\n' : '\n\n'),
  };
});
