// Only substitute the process layer and capture actual blob sources and
// patch flags. DiffService itself chooses which version to request.
let sample;
export const reads = [];
export function setTranscript(value) {
  sample = value;
  reads.length = 0;
}
export async function execa(command, args) {
  if (command !== 'git' || args[0] !== '-C') throw Error();
  const cached = args.includes('--cached');
  if (args[2] === 'status') return { stdout: sample.header };
  if (args[2] === 'ls-files' && args.includes('--others'))
    return { stdout: sample.others };
  if (args[2] === 'show') {
    const [ref, ...path] = args[3].split(':');
    reads.push([ref || 'index', path.join(':')]);
    return {
      stdout: reads.length === 1 ? sample.oldContent : sample.newContent,
    };
  }
  if (args[2] !== 'diff') throw Error();
  if (args.includes('--name-status'))
    return { stdout: cached ? sample.stagedNames : sample.unstagedNames };
  if (args.includes('--numstat'))
    return { stdout: cached ? sample.stagedStats : sample.unstagedStats };
  if (!args.includes('--')) throw Error();
  reads.push([cached, args.slice(args.indexOf('--') + 1)]);
  return { stdout: sample.patch };
}
