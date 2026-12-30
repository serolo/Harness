// This module observes a launcher-owned checkout before terminal handoff.
// The private verifier prepares the richer inputs elsewhere. No command-line
// switch, path or diff request can select a recipe.
const readme = '# Disposable Tauri development workspace\n';
const alpha = 'alpha\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nlast\n';
const staged = alpha.replace('alpha', 'staged');
const edit = (text) => text.replace('last', 'unstaged');
const addition = 'new\ntext\n';

function check(ok) {
  if (!ok) throw new Error('combined-review-unavailable');
}

// State is specified before observing Git. Neither a live path nor a Git
// status label can promote an unexpected worktree to a supported seed.
export function isolatedShape(recipe) {
  check(typeof recipe === 'string');
  const head = { 'README.md': readme };
  const index = { ...head };
  const tree = { ...head };
  const file = 'alpha.txt';
  const tracked = (modified) => {
    head[file] = alpha;
    index[file] = modified;
    tree[file] = modified;
  };
  let status;
  switch (recipe) {
    case 'staged':
    case 'disjoint':
      tracked(staged);
      status = 'M  alpha.txt\0';
      if (recipe === 'disjoint') {
        head['bravo.txt'] = 'bravo\n';
        index['bravo.txt'] = 'bravo\n';
        tree['bravo.txt'] = 'changed\n';
        status += ' M bravo.txt\0';
      }
      break;
    case 'unstaged':
      tracked(alpha);
      tree[file] = edit(alpha);
      status = ' M alpha.txt\0';
      break;
    case 'partial':
    case 'overlap':
    case 'canceled':
      tracked(staged);
      tree[file] =
        recipe === 'partial'
          ? edit(staged)
          : recipe === 'overlap'
            ? alpha.replace('alpha', 'overlap')
            : alpha;
      status = 'MM alpha.txt\0';
      break;
    case 'deleted':
      head[file] = alpha;
      status = 'D  alpha.txt\0';
      break;
    case 'renamed':
    case 'renamed-edit':
      head[file] = alpha;
      index['renamed.txt'] = alpha;
      tree['renamed.txt'] = recipe === 'renamed' ? alpha : edit(alpha);
      status =
        (recipe === 'renamed' ? 'R ' : 'RM') + ' renamed.txt\0alpha.txt\0';
      break;
    case 'added':
      index['new.txt'] = addition;
      tree['new.txt'] = addition;
      status = 'A  new.txt\0';
      break;
    case 'untracked':
    case 'empty':
      tree['new.txt'] = recipe === 'empty' ? '' : addition;
      status = '?? new.txt\0';
      break;
    case 'binary':
    case 'invalid':
      tree['binary.bin'] = Buffer.from(recipe === 'binary' ? [0, 1, 2] : [255]);
      status = '?? binary.bin\0';
      break;
    default:
      throw new Error('combined-review-unavailable');
  }
  return { recipe, head, index, tree, status };
}

function records(bytes) {
  if (!bytes) return [];
  check(bytes.endsWith('\0'));
  return bytes.slice(0, -1).split('\0');
}

async function checkedBlobs(git, source, files) {
  const entries = records(
    source === 'HEAD'
      ? await git('ls-tree', '-r', '-z', 'HEAD')
      : await git('ls-files', '--stage', '-z'),
  );
  const names = Object.keys(files).sort();
  check(entries.length === names.length);
  const blobs = {};
  for (const [i, path] of names.entries()) {
    const match =
      source === 'HEAD'
        ? /^100644 blob [a-f0-9]{40}\t(.+)$/u.exec(entries[i])
        : /^100644 [a-f0-9]{40} 0\t(.+)$/u.exec(entries[i]);
    check(match && match[1] === path);
    const value = await git('show', source + ':' + path);
    check(value === files[path]);
    blobs[path] = value;
  }
  return { entries, blobs };
}

// Independently derive the native witnesses from Git output. Node uses the
// T31 parser on the original NUL records and verifies live bytes separately.
function trackedRows(names, stats) {
  const status = records(names);
  const counts = records(stats);
  const rows = [];
  while (status.length) {
    const code = status.shift();
    check(/^(?:[AMD]|R[0-9]{1,3})$/u.test(code));
    const oldPath = code.startsWith('R') ? status.shift() : null;
    const path = status.shift();
    const [added, deleted, name] = counts.shift().split('\t');
    check(/^\d+$/u.test(added) && /^\d+$/u.test(deleted));
    if (oldPath !== null)
      check(
        name === '' && counts.shift() === oldPath && counts.shift() === path,
      );
    else check(name === path);
    rows.push({
      path,
      oldPath,
      change: { A: 'added', D: 'deleted', M: 'modified', R: 'renamed' }[
        code[0]
      ],
      additions: Number(added),
      deletions: Number(deleted),
    });
  }
  check(!counts.length);
  return rows;
}

function patchHunks(patch) {
  const hunks = [];
  for (const line of patch.split('\n')) {
    const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(line);
    if (range) {
      check(hunks.length < 256);
      hunks.push({
        oldStart: Number(range[1]),
        oldLines: Number(range[2] ?? 1),
        newStart: Number(range[3]),
        newLines: Number(range[4] ?? 1),
        lines: [],
      });
    } else if (hunks.length) {
      check(/^[ +-]/u.test(line));
      hunks.at(-1).lines.push(line);
    }
  }
  return hunks;
}

export async function collectCombined(git, readmeBytes, shape) {
  const changed = readmeBytes !== readme;
  const { recipe, head, index, tree, status } = shape ?? {
    recipe: changed ? 'changed' : 'clean',
    head: { 'README.md': readme },
    index: { 'README.md': readme },
    tree: { 'README.md': readmeBytes },
    status: changed ? ' M README.md\0' : '',
  };
  const { blobs: heads, entries } = await checkedBlobs(git, 'HEAD', head);
  await checkedBlobs(git, '', index);
  check(
    (await git('-C', '../../repository', 'ls-files', '--stage', '-z')) ===
      entries
        .map((entry) =>
          entry.replace('100644 blob ', '100644 ').replace('\t', ' 0\t'),
        )
        .join('\0') +
        '\0',
  );
  const observed = await git('status', '--porcelain=v1', '-z');
  check(observed === status);
  const diff = (...args) =>
    git('diff', '--no-ext-diff', '--no-textconv', ...args);
  const names = await diff('--name-status', '-z', 'HEAD');
  const stats = await diff('--numstat', '-z', 'HEAD');
  const rows = trackedRows(names, stats);
  const patches = {};
  const previews = [];
  for (const row of rows) {
    const { path, oldPath, change } = row;
    const source = oldPath ?? path;
    check(
      (Object.hasOwn(head, source) || change === 'added') &&
        (Object.hasOwn(tree, path) || change === 'deleted') &&
        !Object.hasOwn(patches, path),
    );
    const patch = (
      await diff('HEAD', '--', ...(oldPath ? [oldPath, path] : [path]))
    ).replace(/\r?\n$/u, '');
    patches[path] = patch;
    previews.push({
      path,
      oldContent: heads[source] ?? '',
      newContent: tree[path] ?? '',
      hunks: patchHunks(patch),
    });
  }
  if (observed.startsWith('?? ')) {
    const path = observed.slice(3, -1);
    check(Object.hasOwn(tree, path) && !rows.length);
    const bytes = tree[path];
    const text = bytes.toString('utf8');
    const lines =
      text === ''
        ? []
        : text.split('\n').slice(0, text.endsWith('\n') ? -1 : undefined);
    rows.push({
      path,
      oldPath: null,
      change: 'added',
      additions: text.includes('\0') ? 0 : lines.length,
      deletions: 0,
    });
    if (typeof bytes === 'string') {
      previews.push({
        path,
        oldContent: '',
        newContent: text,
        hunks: [
          {
            oldStart: 0,
            oldLines: 0,
            newStart: lines.length ? 1 : 0,
            newLines: lines.length,
            lines: lines.map((line) => '+' + line),
          },
        ],
      });
    }
  }
  check(rows.length <= 64);
  return {
    kind: shape ? 'isolated' : 'ordinary',
    recipe,
    expected: {
      list: { baseRef: 'HEAD', headRef: 'HEAD', files: rows },
      previews,
    },
    observations: { status: observed, names, stats, heads, patches },
  };
}
