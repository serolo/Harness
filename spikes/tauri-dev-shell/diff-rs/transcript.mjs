// Test-only execa replacement. The production services still perform all
// comparison, classification and parsing against the supplied observations.
let sample;
export function setTranscript(value) {
  sample = value;
}
export async function execa(command, args) {
  if (command !== 'git' || args[0] !== '-C')
    throw new Error('Unexpected program');
  if (args[2] === 'log')
    return {
      stdout:
        [
          sample.scope.sha ?? 'a'.repeat(40),
          'abc',
          'Subject',
          'Test',
          '1',
        ].join('\x1f') + '\x1e',
    };
  if (args[2] === 'show') return { stdout: '' };
  if (args[2] !== 'diff') throw new Error('Unexpected git command');
  if (args.includes('--name-status')) return { stdout: sample.names };
  if (args.includes('--numstat')) return { stdout: sample.stats };
  return { stdout: args.includes('--') ? '' : sample.patch };
}
