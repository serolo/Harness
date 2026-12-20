// Only the launcher seeds blobs. Runtime Git has no write access to objects,
// refs, either original index, working files or the immutable grant.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const indexLimit = 256 * 1024;
const privateFile = { flag: 'wx', mode: 0o600 };
function invalid() {
  throw new Error('Invalid disposable staging fixture');
}

async function owner(path, directory = false) {
  const info = await lstat(path, { bigint: true });
  if (
    info.uid !== BigInt(process.getuid()) ||
    info.mode & 0o077n ||
    (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1n) ||
    (await realpath(path)) !== path
  )
    invalid();
  return info;
}

// Never recursively remove a replacement directory or an unknown Git lock.
// The first check is also needed when setup failed before a seal was created.
export async function assertStagingCleanup(root, identity, seal) {
  const current = await owner(root, true);
  if (identity.dev !== current.dev || identity.ino !== current.ino) invalid();
  if (seal) {
    if (!(await seal.unchanged())) invalid();
  } else {
    // An incomplete launch cannot have started any index writer.
    try {
      await lstat(join(root, 'control', 'git-staging'));
      invalid();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

export async function sealGitStagingFixture({
  repositoryRoot,
  worktreeRoot,
  runtimeProfileRoot,
  controlRoot,
}) {
  const root = dirname(repositoryRoot);
  if (controlRoot !== join(root, 'control')) invalid();
  const base = await owner(root, true);
  const control = await owner(controlRoot, true);
  if (
    (await readdir(controlRoot)).some(
      (n) => n.startsWith('.fixture-') || n === 'git-staging',
    )
  )
    invalid();
  const { build } = await import('esbuild');
  const { outputFiles } = await build({
    stdin: {
      contents:
        "export {diffDigest,sealedRead,validPath} from './src/main/tauri/devShellDiffGit.ts'",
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
  const { diffDigest, sealedRead, validPath } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(outputFiles[0].contents).toString('base64')
  );
  const read = () =>
    diffDigest(repositoryRoot, worktreeRoot, runtimeProfileRoot);
  read(); // Validate the launcher-owned checkout before any Git writer.
  const names = (await readdir(worktreeRoot))
    .filter((n) => n !== '.git')
    .sort();
  if (!names.length || names.length > 64 || !names.every(validPath)) invalid();
  const ids = names.map((n) => {
    const data = sealedRead(join(worktreeRoot, n), indexLimit);
    return createHash('sha1')
      .update('blob ' + data.length + '\0')
      .update(data)
      .digest('hex');
  });
  const { stdout } = await run(
    '/usr/bin/git',
    [
      '--no-replace-objects',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.fsmonitor=false',
      'hash-object',
      '-w',
      '--no-filters',
      '--',
      ...names,
    ],
    {
      cwd: worktreeRoot,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/var/empty',
        LC_ALL: 'C',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_ATTR_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: '',
        GIT_NO_LAZY_FETCH: '1',
      },
      timeout: 5000,
      maxBuffer: 8192,
    },
  );
  if (stdout !== ids.join('\n') + '\n') invalid();
  const digest = read();
  const slots = join(controlRoot, 'git-staging');
  await mkdir(slots, { mode: 0o700 });
  const dir = await owner(slots, true);
  const initialIndex = sealedRead(
    join(repositoryRoot, '.git/worktrees/development/index'),
    indexLimit,
  );
  const a = join(slots, 'a');
  await writeFile(a, initialIndex, privateFile);
  const pin = await owner(a);
  if (!sealedRead(a, indexLimit).equals(initialIndex)) invalid();
  const initial = Object.freeze({
    slot: 'a',
    revision: 0,
    sha256: createHash('sha256').update(initialIndex).digest('hex'),
    dev: String(pin.dev),
    ino: String(pin.ino),
    ctimeNs: String(pin.ctimeNs),
    size: initialIndex.length,
  });
  const marker = join(controlRoot, '.fixture-git-staging');
  const grant = Buffer.from(
    'fixture-git-staging-v1\n' + digest + '\n' + JSON.stringify(initial) + '\n',
  );
  await writeFile(marker, grant, privateFile);
  const original = await owner(marker);
  return {
    digest,
    initial,
    identity:
      [base, control, dir, original]
        .map((stat) => [stat.dev, stat.ino].join('/'))
        .join(':') +
      ':' +
      original.ctimeNs,
    async unchanged() {
      const m = await owner(marker);
      const current = await owner(slots, true);
      const parent = await owner(controlRoot, true);
      if (parent.ino !== control.ino || parent.dev !== control.dev)
        return false;
      if (
        current.ino !== dir.ino ||
        current.dev !== dir.dev ||
        m.dev !== original.dev ||
        m.ino !== original.ino ||
        m.ctimeNs !== original.ctimeNs ||
        !sealedRead(marker, 1024).equals(grant)
      )
        return false;
      const entries = await readdir(slots);
      if (
        !entries.includes('a') ||
        entries.some((name) => name !== 'a' && name !== 'b')
      )
        return false;
      for (const name of entries) {
        const file = join(slots, name);
        await owner(file);
        if (!sealedRead(file, indexLimit).length) return false;
      }
      return digest === read();
    },
    readProof(name) {
      if (name !== 'smoke-result.json' && name !== 'pid-ledger.json') invalid();
      try {
        const bytes = sealedRead(join(controlRoot, name), 16384);
        const value = JSON.parse(bytes.toString('utf8'));
        if (bytes.equals(Buffer.from(JSON.stringify(value)))) return value;
      } catch {
        /* Do not include a filename or parse diagnostic. */
      }
      return invalid();
    },
  };
}
