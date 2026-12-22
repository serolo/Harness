// Only the launcher runs Git for ordinary review. After handoff even the
// synthetic workspace can be modified by a terminal outside the sidecar queue.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants,
  openSync,
  closeSync,
  lstatSync,
  fstatSync,
  readSync,
  realpathSync,
  opendirSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import {
  collectCombined,
  isolatedShape,
} from './tauri-dev-shell-combined-diff.mjs';
import { gitSandbox } from './tauri-workflow/fixtures.mjs';

export const WORKSPACE_REVIEW_ENV = 'HARNESS_TAURI_DEV_SHELL_WORKSPACE_REVIEW';
const branch = 'feature/tauri-dev-shell';
const tree = 'managed-worktrees/development';
const linked = 'repository/.git/worktrees/development';
const expected = '# Disposable Tauri development workspace\n';
const maxEntries = 128;
const maxSide = 64 * 1024;
const maxPatch = 128 * 1024;
const noFollowAny = 0x20000000; // Darwin O_NOFOLLOW_ANY
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const decode = (bytes) =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

export function workspaceGitEnvironment(controlRoot) {
  return {
    PATH: '/usr/bin:/bin',
    HOME: controlRoot,
    LANG: 'en_US.UTF-8',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TEMPLATE_DIR: '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
    GIT_OPTIONAL_LOCKS: '0',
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

function check(ok) {
  if (!ok) throw new Error('workspace-review-unavailable');
}

function verifyConfig(bytes) {
  const lines = decode(bytes)
    .trim()
    .split('\n')
    .map((line) => line.trim());
  check(
    lines[0] === '[core]' &&
      lines.slice(-3).join('\n') ===
        '[user]\nemail = tauri-dev-shell@example.invalid\nname = Harness Tauri Development' &&
      lines
        .slice(1, -3)
        .every((line) =>
          /^(?:repositoryformatversion = 0|(?:filemode|logallrefupdates|ignorecase|precomposeunicode) = (?:true|false)|bare = false)$/iu.test(
            line,
          ),
        ),
  );
}

// Accept only the directory layout of the fixed, template-free linked seed.
// Validate entries before descending or opening a file, even under .git.
function allowedEntry(path, directory, members) {
  if (members.has(path)) return !directory;
  if (path === tree || path === 'repository/.git') return directory;
  if (
    path === tree + '/.git' ||
    path === tree + '/README.md' ||
    path === 'repository/README.md'
  )
    return !directory;
  const prefix = 'repository/.git/';
  if (!path.startsWith(prefix)) return false;
  const name = path.slice(prefix.length);
  return directory
    ? /^(?:logs|(?:logs\/)?refs(?:\/heads(?:\/feature)?)?|refs\/tags|objects(?:\/(?:info|pack|[0-9a-f]{2}))?|worktrees(?:\/development(?:\/(?:logs|refs))?)?)$/u.test(
        name,
      )
    : /^(?:config|HEAD|index|COMMIT_EDITMSG|objects\/[0-9a-f]{2}\/[0-9a-f]{38}|logs\/HEAD|(?:logs\/)?refs\/heads\/(?:main|feature\/tauri-dev-shell)|worktrees\/development\/(?:HEAD|commondir|gitdir|index|logs\/HEAD|ORIG_HEAD))$/u.test(
        name,
      );
}

// Only the launcher enumerates paths, before handoff or after verified exit.
// Refuse oversized directories while iterating, before allocating a full list.
function children(path, relative, remaining, members, verify) {
  // Node opens a directory stream by name. Keep the no-follow descriptors
  // for the whole chain live and recheck them around each stream read.
  verify();
  const dir = opendirSync(path, { bufferSize: 4 });
  const names = [];
  try {
    verify();
    for (;;) {
      const entry = dir.readSync();
      verify();
      if (!entry) break;
      check(
        names.length < remaining &&
          (entry.isFile() || entry.isDirectory()) &&
          allowedEntry(
            relative + '/' + entry.name,
            entry.isDirectory(),
            members,
          ),
      );
      names.push(entry.name);
    }
  } finally {
    dir.closeSync();
  }
  return names.sort();
}

// A bounded preorder manifest binds children to their parents. The broker
// enumerates authenticated directory descriptors. Node verifies pinned stats
// and file contents without executing Git on the live checkout.
function capture(root, shape, original) {
  const members = new Map();
  if (shape) {
    for (const [prefix, files] of [
      ['repository', shape.head],
      [tree, shape.tree],
    ]) {
      for (const [name, bytes] of Object.entries(files)) {
        members.set(prefix + '/' + name, Buffer.from(bytes));
      }
    }
  }
  const manifest = [];
  const required = new Map([
    [tree + '/.git', 'gitdir: ' + join(root, linked) + '\n'],
    [linked + '/commondir', '../..\n'],
    [linked + '/gitdir', join(root, tree, '.git') + '\n'],
    [linked + '/HEAD', 'ref: refs/heads/' + branch + '\n'],
    ['repository/.git/HEAD', 'ref: refs/heads/main\n'],
    ['repository/README.md', expected],
  ]);
  const destinations = {};
  let readme;
  let config = false;
  let total = 0;
  function visit(relative, depth, verifyParent) {
    check(depth <= 12 && manifest.length < maxEntries);
    verifyParent?.();
    const path = join(root, relative);
    const info = lstatSync(path);
    const directory = info.isDirectory();
    const rootOnly = relative === '' || relative === 'control';
    const privateRoot =
      rootOnly || relative === 'repository' || relative === 'managed-worktrees';
    if (!privateRoot) check(allowedEntry(relative, directory, members));
    check(
      info.uid === process.getuid() &&
        !(info.mode & (privateRoot ? 0o077 : 0o022)),
    );
    check(
      directory
        ? realpathSync(path) === path
        : !privateRoot && info.isFile() && info.nlink === 1,
    );
    const identity = [info.dev, info.ino, info.mode];
    // Mutable session and control directories contribute only their
    // identities to the seal. Within a walk their full stats must hold.
    const stamp = rootOnly ? identity : [...identity, info.size, info.ctimeMs];
    const prior = original?.[manifest.length];
    if (original) {
      // Reject replacements before opening them, even when the path and
      // descriptor both refer to the same new object after Git returns.
      check(
        prior?.[0] === relative &&
          JSON.stringify(prior[1]) === JSON.stringify(stamp),
      );
    }
    const same = (s) =>
      check(
        s.dev === info.dev &&
          s.ino === info.ino &&
          s.uid === info.uid &&
          s.mode === info.mode &&
          s.size === info.size &&
          s.ctimeMs === info.ctimeMs &&
          s.nlink === info.nlink,
      );
    const fd = openSync(
      path,
      constants.O_RDONLY |
        constants.O_NONBLOCK |
        noFollowAny |
        (directory ? constants.O_DIRECTORY : 0),
    );
    try {
      const verify = () => {
        verifyParent?.();
        same(lstatSync(path));
        same(fstatSync(fd));
      };
      verify();
      if (rootOnly) {
        manifest.push([relative, stamp, null]);
        if (relative === '') {
          for (const child of ['control', 'repository', 'managed-worktrees'])
            visit(child, 0, verify);
        }
      } else if (directory) {
        const names = children(
          path,
          relative,
          maxEntries - manifest.length - 1,
          members,
          verify,
        );
        if (prior) check(JSON.stringify(prior[2]) === JSON.stringify(names));
        if (relative === 'managed-worktrees')
          check(names.length === 1 && names[0] === 'development');
        if (relative === tree || relative === 'repository') {
          const files = relative === tree ? shape?.tree : shape?.head;
          const expectedNames = files
            ? ['.git', ...Object.keys(files)].sort()
            : ['.git', 'README.md'];
          check(JSON.stringify(names) === JSON.stringify(expectedNames));
        }
        manifest.push([relative, stamp, names]);
        for (const name of names)
          visit(relative + '/' + name, depth + 1, verify);
      } else {
        total += info.size;
        check(total <= 1024 * 1024 && info.size <= maxSide);
        const data = Buffer.alloc(info.size + 1);
        check(readSync(fd, data, 0, data.length, 0) === info.size);
        verify();
        const bytes = data.subarray(0, info.size);
        if (members.has(relative)) {
          const expectedBytes = members.get(relative);
          check(!(info.mode & 0o111) && bytes.equals(expectedBytes));
          if (relative.startsWith(tree + '/')) {
            const name = relative.slice(tree.length + 1);
            destinations[name] = Buffer.isBuffer(shape.tree[name])
              ? bytes
              : decode(bytes);
          }
        }
        if (required.has(relative)) {
          check(decode(bytes) === required.get(relative));
          required.delete(relative);
        }
        if (relative === tree + '/README.md') readme = decode(bytes);
        if (relative === 'repository/.git/config') {
          verifyConfig(bytes);
          config = true;
        }
        const hash = digest(bytes);
        if (prior) check(prior[2] === hash);
        manifest.push([relative, stamp, hash]);
      }
      if (directory) verify();
    } finally {
      closeSync(fd);
    }
  }
  visit('', 0);
  check(
    !required.size &&
      config &&
      (readme === expected ||
        readme === expected + '\nTracked comparison edit.\n'),
  );
  return { manifest, readme, destinations };
}

export function workspaceReviewSeal(sessionRoot) {
  try {
    check(
      process.platform === 'darwin' &&
        process.arch === 'arm64' &&
        realpathSync(sessionRoot) === sessionRoot,
    );
    return digest(JSON.stringify(capture(sessionRoot).manifest));
  } catch {
    throw new Error('workspace-review-unavailable');
  }
}

export { observe as observeWorkspaceGit };

function observe(root, args, limit = maxSide) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      '/usr/bin/sandbox-exec',
      [
        '-D',
        'SESSION=' + root,
        '-p',
        gitSandbox + '\n(deny file-write* (subpath (param "SESSION")))',
        '/usr/bin/git',
        '--no-pager',
        '--no-replace-objects',
        '--literal-pathspecs',
        ...args,
      ],
      {
        cwd: join(root, tree),
        env: workspaceGitEnvironment(join(root, 'control')),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const chunks = [];
    let size = 0;
    let failed = false;
    const stop = () => {
      failed = true;
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    };
    const timer = setTimeout(stop, 5000);
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) stop();
      else chunks.push(chunk);
    });
    child.stderr.on('data', stop);
    child.on('error', stop);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || failed) reject(new Error('workspace-review-git'));
      else resolve(Buffer.concat(chunks));
    });
  }).then(decode);
}

async function observations(root, readme, shape) {
  const git = (...args) => observe(root, args);
  const diff = ['diff', '--no-ext-diff', '--no-textconv'];
  const status = await git('status', '--porcelain=v1', '-b');
  const refs = await git(
    'for-each-ref',
    '--format=%(refname) %(objectname) %(upstream)',
  );
  const head = await git('rev-parse', 'HEAD');
  check(/^[0-9a-f]{40}\n$/u.test(head));
  const oid = head.trim();
  check(
    refs ===
      'refs/heads/' + branch + ' ' + oid + ' \nrefs/heads/main ' + oid + ' \n',
  );
  const counts = await git(
    'rev-list',
    '--left-right',
    '--count',
    'HEAD...main',
  );
  check(counts === '0\t0\n');
  const combined = await collectCombined(git, readme, shape);
  if (shape) {
    // Isolated launches carry only the combined evidence. Legacy dispatch
    // cannot consume or reconstruct area data from this marker.
    return { index: expected, patch: '', combined };
  }
  const stage = await git('ls-files', '--stage', '-z');
  check(
    /^100644 [0-9a-f]{40} 0\tREADME\.md\0$/u.test(stage) &&
      (await git('ls-tree', '-r', '-z', 'HEAD')) ===
        '100644 blob ' + stage.slice(7, 47) + '\tREADME.md\0',
  );
  const index = await git('show', ':README.md');
  const names = await git(...diff, '--name-status', '-z');
  const stats = await git(...diff, '--numstat', '-z');
  const stagedNames = await git(...diff, '--cached', '--name-status', '-z');
  const stagedStats = await git(...diff, '--cached', '--numstat', '-z');
  const others = await git('ls-files', '--others', '--exclude-standard', '-z');
  const patch = await observe(root, [...diff, '--', 'README.md'], maxPatch);
  const dirty = index !== readme;
  check(
    index === expected &&
      !stagedNames &&
      !stagedStats &&
      !others &&
      status === '## ' + branch + '\n' + (dirty ? ' M README.md\n' : '') &&
      names === (dirty ? 'M\0README.md\0' : '') &&
      stats === (dirty ? '2\t0\tREADME.md\0' : '') &&
      (dirty
        ? patch.endsWith(
            '@@ -1 +1,3 @@\n ' + expected + '+\n+Tracked comparison edit.\n',
          )
        : !patch),
  );
  return {
    combined,
    status,
    branches: refs
      .trimEnd()
      .split('\n')
      .map((ref) => ref.split(' ')[0].slice('refs/heads/'.length)),
    counts,
    index,
    names,
    stats,
    stagedNames,
    stagedStats,
    others,
    patch,
  };
}

export const OFFLINE_AGENT_SLOTS = Object.freeze([
  '.tauri-agents-a',
  '.tauri-agents-b',
]);

export const OFFLINE_ENVIRONMENT_SLOTS = Object.freeze([
  '.tauri-environment-a',
  '.tauri-environment-b',
]);

export const OFFLINE_INTEGRATIONS_SLOTS = Object.freeze([
  '.tauri-integrations-a',
  '.tauri-integrations-b',
]);

export function offlineIntegrationsPins(sessionRoot) {
  return privateSettingsPins(sessionRoot, OFFLINE_INTEGRATIONS_SLOTS);
}

export function offlineAgentPins(sessionRoot) {
  return privateSettingsPins(sessionRoot, OFFLINE_AGENT_SLOTS);
}

export function offlineEnvironmentPins(sessionRoot) {
  return privateSettingsPins(sessionRoot, OFFLINE_ENVIRONMENT_SLOTS);
}

// Launch authority covers the empty slots' identities. Mutable contents never
// participate in the Git snapshot or the original profile digest.
function privateSettingsPins(sessionRoot, slots) {
  const profile = join(sessionRoot, 'runtime-profile');
  function pin(path, directory) {
    const fd = openSync(
      path,
      constants.O_RDONLY |
        constants.O_NONBLOCK |
        noFollowAny |
        (directory ? constants.O_DIRECTORY : 0),
    );
    try {
      const stat = fstatSync(fd);
      check(
        stat.uid === process.getuid() &&
          Number.isSafeInteger(stat.dev) &&
          Number.isSafeInteger(stat.ino) &&
          (directory
            ? stat.isDirectory() && (stat.mode & 0o7777) === 0o700
            : stat.isFile() &&
              stat.size === 0 &&
              stat.nlink === 1 &&
              (stat.mode & 0o7777) === 0o600),
      );
      return [stat.dev, stat.ino];
    } finally {
      closeSync(fd);
    }
  }
  const owner = pin(profile, true);
  const [a, b] = slots.map((name) => pin(join(profile, name), false));
  check(
    String(owner) === String(pin(profile, true)) && String(a) !== String(b),
  );
  return { version: 1, profile: owner, a, b };
}

export function prepareWorkspaceReview(sessionRoot) {
  return prepare(sessionRoot);
}

// Used only by private launchers before handoff, with a closed recipe.
// Ordinary capture and exit never accept a recipe parameter.
export async function prepareCombinedReview(sessionRoot, recipe) {
  return prepare(sessionRoot, isolatedShape(recipe));
}

export function combinedReviewSeal(sessionRoot, recipe) {
  try {
    check(
      process.platform === 'darwin' &&
        process.arch === 'arm64' &&
        realpathSync(sessionRoot) === sessionRoot,
    );
    return digest(
      JSON.stringify(capture(sessionRoot, isolatedShape(recipe)).manifest),
    );
  } catch {
    throw new Error('workspace-review-unavailable');
  }
}

async function prepare(sessionRoot, shape) {
  try {
    check(
      process.platform === 'darwin' &&
        process.arch === 'arm64' &&
        realpathSync(sessionRoot) === sessionRoot,
    );
    const { manifest, readme, destinations } = capture(sessionRoot, shape);
    const data = await observations(
      sessionRoot,
      readme,
      shape && { ...shape, tree: destinations },
    );
    check(
      digest(JSON.stringify(capture(sessionRoot, shape, manifest).manifest)) ===
        digest(JSON.stringify(manifest)),
    );
    const marker = await open(
      join(sessionRoot, 'control', 'workspace-review.json'),
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollowAny,
      0o600,
    );
    try {
      const { dev, ino } = await marker.stat();
      const offlineAgents = offlineAgentPins(sessionRoot);
      const offlineEnvironment = offlineEnvironmentPins(sessionRoot);
      const offlineIntegrations = offlineIntegrationsPins(sessionRoot);
      const stores = [offlineAgents, offlineEnvironment, offlineIntegrations];
      check(
        stores.every(
          ({ profile }) => String(profile) === String(offlineAgents.profile),
        ) &&
          new Set(stores.flatMap(({ a, b }) => [String(a), String(b)])).size ===
            6,
      );
      const bytes = Buffer.from(
        JSON.stringify({
          dev,
          ino,
          manifest,
          offlineAgents,
          offlineEnvironment,
          offlineIntegrations,
          readmeSha256: digest(readme),
          ...data,
        }),
      );
      check(bytes.length <= 16 * 1024);
      await marker.writeFile(bytes);
      return digest(bytes);
    } finally {
      await marker.close();
    }
  } catch {
    throw new Error('workspace-review-unavailable');
  }
}
