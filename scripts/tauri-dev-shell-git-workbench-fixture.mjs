import { writeFile, readdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Bundle only the reader's attestation routine. Keep the baseline in launcher
// memory through child exit, independent of mutable control files.
export async function sealGitWorkbenchFixture({
  repositoryRoot,
  worktreeRoot,
  runtimeProfileRoot,
  controlRoot,
}) {
  if (
    (await readdir(controlRoot)).some((entry) => entry.startsWith('.fixture-'))
  )
    throw new Error('Conflicting fixture');
  const { build } = await import('esbuild');
  const { outputFiles } = await build({
    stdin: {
      contents:
        "export {diffDigest, sealedRead} from './src/main/tauri/devShellDiffGit.ts'",
      resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    },
    tsconfig: fileURLToPath(new URL('../tsconfig.main.json', import.meta.url)),
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    logLevel: 'silent',
  });
  const { diffDigest, sealedRead } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(outputFiles[0].contents).toString('base64')
  );
  const read = () =>
    diffDigest(repositoryRoot, worktreeRoot, runtimeProfileRoot);
  const digest = await read();
  if (!/^[0-9a-f]{64}$/u.test(digest))
    throw new Error('Invalid workbench baseline');
  const marker = join(controlRoot, '.fixture-git-workbench');
  await writeFile(marker, 'fixture-git-workbench-v1\n' + digest + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
  const pin = async () => {
    const stat = await lstat(marker, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      stat.uid !== BigInt(process.getuid()) ||
      (stat.mode & 0o777n) !== 0o600n ||
      !sealedRead(marker, 128).equals(
        Buffer.from('fixture-git-workbench-v1\n' + digest + '\n'),
      )
    )
      throw new Error('Invalid workbench marker');
    return [stat.dev, stat.ino, stat.ctimeNs].join('/');
  };
  const original = await pin();
  return {
    digest,
    unchanged: async () =>
      digest === (await read()) && original === (await pin()),
    // The child has exited. Accept only compact, single-valued JSON from
    // the two expected regular files, within the original private directory.
    readProof(name) {
      if (name !== 'smoke-result.json' && name !== 'pid-ledger.json')
        throw new Error('Invalid workbench proof');
      try {
        const bytes = sealedRead(join(controlRoot, name), 16384);
        const value = JSON.parse(bytes.toString('utf8'));
        if (bytes.equals(Buffer.from(JSON.stringify(value)))) return value;
      } catch {
        // Omit filenames, raw proof bytes and parse diagnostics.
      }
      throw new Error('Invalid workbench proof');
    },
  };
}
