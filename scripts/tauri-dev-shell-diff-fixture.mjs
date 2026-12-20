// Only used during launcher setup. Never import this writer into the sidecar.
import { execFile as run } from 'node:child_process';
import {
  lstat,
  readdir,
  realpath,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(run);

export async function seedDiffFixture(repo, tree, branch) {
  const root = dirname(repo);
  if (
    repo !== join(root, 'repository') ||
    tree !== join(root, 'managed-worktrees', 'development') ||
    branch !== 'feature/tauri-dev-shell' ||
    (await readdir(repo)).length ||
    (await readdir(dirname(tree))).length
  )
    throw new Error('Invalid disposable checkout');
  for (const path of [root, repo, dirname(tree)]) {
    const info = await lstat(path);
    if (
      !info.isDirectory() ||
      info.uid !== process.getuid() ||
      info.mode & 0o077 ||
      (await realpath(path)) !== path
    )
      throw new Error('Invalid disposable owner');
  }
  const env = {
    PATH: '/usr/bin:/bin',
    HOME: root,
    LC_ALL: 'C',
    GIT_AUTHOR_NAME: 'Harness',
    GIT_COMMITTER_NAME: 'Harness',
    GIT_AUTHOR_EMAIL: 'dev@example.invalid',
    GIT_COMMITTER_EMAIL: 'dev@example.invalid',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TEMPLATE_DIR: '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
    GIT_ATTR_NOSYSTEM: '1',
  };
  const git = (cwd, ...args) =>
    execFile('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd,
      env,
      timeout: 5000,
      maxBuffer: 65536,
    });
  const commit = async (cwd, index, subject) => {
    env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE =
      '2025-01-0' + index + 'T12:00:00Z';
    await git(cwd, 'add', '-A');
    await git(cwd, 'commit', '--allow-empty', '-m', subject);
  };
  const put = (cwd, name, text) =>
    writeFile(join(cwd, name), text, { mode: 0o600 });
  const sections = Array.from(
    { length: 10 },
    (_, i) => 'Section ' + (i + 1) + '\n',
  ).join('');
  await git(repo, 'init', '-b', 'main', '.');
  await git(repo, 'config', 'core.quotePath', 'false');
  await put(repo, 'story.txt', 'Before\n');
  await put(repo, 'old.txt', 'Original line\n' + sections);
  await put(repo, 'partial.txt', 'One\nTwo\n');
  await put(repo, 'pause.txt', 'Start\n');
  await put(repo, 'obsolete.txt', 'Obsolete\n');
  await put(repo, 'sections.txt', sections);
  await commit(repo, 1, 'Start review');
  await git(repo, 'worktree', 'add', '-b', branch, tree);
  await put(repo, 'upstream.txt', 'Only on target\n');
  await commit(repo, 2, 'Diverge target');
  await git(tree, 'branch', '--set-upstream-to=main');
  await put(tree, 'story.txt', 'First\n');
  await put(tree, 'committed file.txt', 'Saved\n');
  await commit(tree, 3, 'First revision');
  await git(tree, 'branch', 'milestone');
  await put(tree, 'story.txt', 'Second\n');
  await commit(tree, 4, 'Second revision');
  await commit(tree, 5, 'Empty revision');
  await rename(join(tree, 'old.txt'), join(tree, 'new.txt'));
  await put(tree, 'new.txt', 'Renamed line\n' + sections);
  await put(tree, 'partial.txt', 'Staged\nTwo\n');
  await put(tree, 'staged.txt', 'Staged only\n');
  await put(tree, '東京.txt', 'Unicode path\n');
  await put(tree, 'binary.dat', Buffer.from([0, 1, 2, 3]));
  await put(tree, 'large.txt', 'x'.repeat(65537));
  await git(tree, 'add', '-A');
  await put(tree, 'story.txt', 'After\n');
  await put(tree, 'partial.txt', 'Staged\nUnstaged');
  await put(tree, 'pause.txt', 'Finish\n');
  await put(
    tree,
    'sections.txt',
    sections
      .replace('Section 1\n', 'Opening\n')
      .replace('Section 10\n', 'Closing\n'),
  );
  await unlink(join(tree, 'obsolete.txt'));
  await put(tree, 'notes.txt', 'Untracked note\n');
  await put(tree, 'empty.txt', '');
}

// Bundle only the reader's attestation routine. Keep the baseline in launcher
// memory through child exit, independent of mutable control files.
export async function sealDiffFixture({
  repositoryRoot,
  worktreeRoot,
  runtimeProfileRoot,
  controlRoot,
}) {
  const { build } = await import('esbuild');
  const { outputFiles } = await build({
    stdin: {
      contents:
        "export {diffDigest} from './src/main/tauri/devShellDiffGit.ts'",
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
  const { diffDigest } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(outputFiles[0].contents).toString('base64')
  );
  const read = () =>
    diffDigest(repositoryRoot, worktreeRoot, runtimeProfileRoot);
  const digest = await read();
  if (!/^[0-9a-f]{64}$/u.test(digest)) throw new Error('Invalid diff baseline');
  const marker = join(controlRoot, '.fixture-diff');
  await writeFile(marker, 'fixture-diff-v1\n' + digest + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
  return { digest, unchanged: async () => digest === (await read()) };
}
