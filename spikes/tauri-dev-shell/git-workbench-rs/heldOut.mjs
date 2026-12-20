// Distinct graph, source/destination pairs and header forms from the recording.
export const heldOut = Array.from({ length: 36 }, (_, i) => {
  const path = 'change ' + i + ' Δ.txt',
    old = 'older/' + i;
  const area = i % 2 ? 'staged' : 'unstaged';
  return {
    header: '## feature...origin/main [ahead ' + i + ', behind 2]',
    upstream: 'origin/main',
    branches: ['origin/main', 'feature'],
    base: 'origin/main',
    counts: i === 0 ? {} : { 'origin/main': { ahead: i, behind: 2 } },
    area,
    path,
    unstagedNames: 'M\0' + path + '\0',
    unstagedStats: '2\t2\t' + path + '\0',
    stagedNames: 'R090\0' + old + '\0' + path + '\0',
    stagedStats: '1\t1\t\0' + old + '\0' + path + '\0',
    others: 'untracked\0',
    oldContent: 'a\r\nother\n',
    newContent: 'b\r\nlast\n',
    patch: '@@ -1 +1 @@\r\n-a\r\n+b\r\n@@ -9,0 +9,1 @@\n+last\n',
  };
});
