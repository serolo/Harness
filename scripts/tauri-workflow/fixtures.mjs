// The migration worker and every Git invocation run under seatbelt. Chromium
// installs its own renderer sandbox. Wrapping Chromium itself in sandbox-exec
// prevents its hardened renderer from starting on macOS.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const checkout = fileURLToPath(new URL('../../', import.meta.url));
export const bootstrap = join(
  checkout,
  'scripts/tauri-workflow/electron-bootstrap.cjs',
);
const branch = 'feature/tauri-dev-shell';
const readme = '# Disposable Tauri development workspace\n';
export const gitSandbox = `(version 1)
(allow default)
(deny network-outbound (remote ip "*:*"))
(deny network-bind (local ip "*:*"))
(deny file-read* (subpath "/opt/homebrew") (subpath "/usr/local/bin") (subpath "/usr/local/Cellar"))
(deny process-exec (subpath "/"))
(allow process-exec
  (literal "/usr/bin/git") (literal "/usr/bin/xcrun")
  (literal "/Library/Developer/CommandLineTools/usr/bin/git")
  (literal "/Applications/Xcode.app/Contents/Developer/usr/bin/git"))`;

// No ambient PATH, provider, proxy, credential, npm, DYLD or Git variables.
export function electronEnv(root) {
  return {
    HOME: join(root, 'home'),
    TMPDIR: join(root, 'tmp'),
    XDG_CONFIG_HOME: join(root, 'config'),
    PATH: join(root, 'bin') + ':/usr/bin:/bin',
    LANG: 'en_US.UTF-8',
    SHELL: '/bin/sh',
    AGENTAPP_E2E: '1',
    AGENTAPP_USER_DATA: join(root, 'profile'),
    ELECTRON_RENDERER_URL: '',
    HARNESS_TELEMETRY_DISABLED: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TEMPLATE_DIR: '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_ALLOW_PROTOCOL: '',
    GIT_CONFIG_COUNT: '5',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: '/dev/null',
    GIT_CONFIG_KEY_1: 'core.fsmonitor',
    GIT_CONFIG_VALUE_1: 'false',
    GIT_CONFIG_KEY_2: 'credential.helper',
    GIT_CONFIG_VALUE_2: '',
    GIT_CONFIG_KEY_3: 'commit.gpgSign',
    GIT_CONFIG_VALUE_3: 'false',
    GIT_CONFIG_KEY_4: 'tag.gpgSign',
    GIT_CONFIG_VALUE_4: 'false',
  };
}

function check(condition) {
  if (!condition) throw new Error('electron-fixture-integrity');
}

export async function identity(path, directory = false) {
  const stat = await lstat(path);
  check(
    (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) &&
      stat.uid === process.getuid() &&
      (await realpath(path)) === path,
  );
  return [stat.dev, stat.ino, stat.mode].join('/');
}

// The index's stat cache can legitimately change. Verify its staged entries
// separately and pin all other fixture bytes, including Git pointers and refs.
export async function sealTree(path) {
  const hash = createHash('sha256');
  async function visit(dir) {
    hash.update(await identity(dir, true));
    for (const name of (await readdir(dir)).sort()) {
      const child = join(dir, name);
      hash.update(child);
      if ((await lstat(child)).isDirectory()) await visit(child);
      else {
        const id = await identity(child);
        if (name !== 'index' || !child.includes('/.git/')) {
          hash.update(id).update(await readFile(child));
        }
      }
    }
  }
  await visit(path);
  return hash.digest('hex');
}

export async function createElectronFixture(fixture) {
  check(fixture === 'clean' || fixture === 'changed');
  // Keep the path short enough for Chromium's Unix domain sockets.
  const root = await mkdtemp('/private/tmp/h34-e-');
  const rootId = await identity(root, true);
  const env = electronEnv(root);
  const profile = env.AGENTAPP_USER_DATA;
  const bin = join(root, 'bin');
  const repo = join(root, 'repo');
  const worktree = join(root, 'tree');
  const launcher = join(bin, 'launch');
  const directories = [
    profile,
    env.HOME,
    env.TMPDIR,
    env.XDG_CONFIG_HOME,
    bin,
    repo,
  ];
  const dispose = async () => {
    check((await identity(root, true)) === rootId);
    await rm(root, { recursive: true });
    await lstat(root).then(
      () => check(false),
      (error) => check(error.code === 'ENOENT'),
    );
  };
  const options = { env, cwd: repo, timeout: 8000, maxBuffer: 65536 };
  const git = async (...args) =>
    (await exec('/usr/bin/git', args, options)).stdout;
  try {
    for (const dir of directories) await mkdir(dir, { mode: 0o700 });
    for (const name of [
      'gh',
      'acli',
      'claude',
      'codex',
      'cursor-agent',
      'agent',
      'ssh',
      'ssh-add',
      'qmd',
    ]) {
      await writeFile(join(bin, name), '#!/bin/sh\nexit 127\n', {
        mode: 0o700,
        flag: 'wx',
      });
    }
    // The executablePath override bypasses Playwright's automatic loader.
    // Restore the exact pinned loader before passing its fixed debug flags.
    await writeFile(
      launcher,
      `#!/bin/sh
set -eu
app="$PWD/node_modules/electron/dist/Electron.app"
exec "$app/Contents/MacOS/Electron" -r "$PWD/node_modules/playwright-core/lib/server/electron/loader.js" "$@"
`,
      { mode: 0o700, flag: 'wx' },
    );
    await git('init', '-b', 'main');
    await git('config', 'user.name', 'Harness Tauri Development');
    await git('config', 'user.email', 'tauri-dev-shell@example.invalid');
    await writeFile(join(repo, 'README.md'), readme, {
      mode: 0o600,
      flag: 'wx',
    });
    await git('add', 'README.md');
    await git('commit', '-m', 'Seed disposable Tauri workspace');
    await git('worktree', 'add', '-b', branch, worktree);
    if (fixture === 'changed')
      await writeFile(
        join(worktree, 'README.md'),
        readme + '\nTracked comparison edit.\n',
      );
    const onboarding = join(profile, 'onboarding.json');
    await writeFile(onboarding, '{"version":3,"acknowledged":true}', {
      mode: 0o600,
      flag: 'wx',
    });
    const app = join(checkout, 'node_modules/electron/dist/Electron.app');
    const seedPolicy =
      gitSandbox +
      '\n(allow process-exec (subpath (param "ELECTRON")) (literal (param "ESBUILD")))';
    await exec(
      '/usr/bin/sandbox-exec',
      [
        '-p',
        seedPolicy,
        '-D',
        'ELECTRON=' + app,
        '-D',
        'ESBUILD=' +
          join(checkout, 'node_modules/@esbuild/darwin-arm64/bin/esbuild'),
        join(app, 'Contents/MacOS/Electron'),
        bootstrap,
      ],
      {
        ...options,
        cwd: checkout,
        env: {
          ...env,
          ELECTRON_RUN_AS_NODE: '1',
          TSX_TSCONFIG_PATH: join(checkout, 'tsconfig.main.json'),
        },
      },
    );
    const snapshot = async () => {
      check((await identity(root, true)) === rootId);
      const sealed = [
        await identity(profile, true),
        await identity(join(profile, 'app.db')),
        await identity(onboarding),
        await readFile(onboarding, 'utf8'),
        await sealTree(repo),
        await sealTree(worktree),
        await sealTree(bin),
      ];
      const list = await git('worktree', 'list', '--porcelain');
      check(
        list.split('\n').filter((line) => line.startsWith('worktree '))
          .length === 2,
      );
      check(
        (await git('remote')) === '' &&
          (await git('status', '--porcelain')) === '',
      );
      check(
        (await git('-C', worktree, 'status', '--porcelain')) ===
          (fixture === 'clean' ? '' : ' M README.md\n'),
      );
      return JSON.stringify([
        ...sealed,
        list,
        await git('show-ref'),
        await git('ls-files', '--stage'),
        await git('-C', worktree, 'ls-files', '--stage'),
      ]);
    };
    const original = await snapshot();
    return {
      root,
      profile,
      worktree,
      env,
      launcher,
      verify: async () => check((await snapshot()) === original),
      dispose,
    };
  } catch {
    await dispose();
    throw new Error('electron-fixture-setup');
  }
}
