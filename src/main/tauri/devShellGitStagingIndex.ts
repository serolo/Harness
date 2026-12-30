// Only this module may replace an inactive staging slot. Rust owns the
// committed pointer. A valid Git exit or a newer file is never publication.
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DiffGit,
  NO_LINKS,
  diffDigest,
  sealedRead,
  unavailable,
  validPath,
  type StagingSlot,
} from './devShellDiffGit';
import { exact, invalid, readWorkingState } from './devShellGitWorkbench';
import {
  changedPaths,
  completeRows,
  sameEntry,
  type Catalog,
  type IndexMap,
} from './devShellGitStagingProjection';

const MAX_INDEX = 256 * 1024;
const MAX_ENTRIES = 256;
const MARKER = '.fixture-git-staging';
const DELETE = '0 ' + '0'.repeat(40);

export type StagingPin = Readonly<{
  slot: StagingSlot;
  revision: number;
  sha256: string;
  dev: string;
  ino: string;
  ctimeNs: string;
  size: number;
}>;

function decimal(value: unknown): value is string {
  return typeof value === 'string' && /^(?:0|[1-9][0-9]{0,19})$/u.test(value);
}

export function parseStagingPin(value: unknown): StagingPin {
  const { slot, revision, sha256, dev, ino, ctimeNs, size } = exact(
    value,
    'slot',
    'revision',
    'sha256',
    'dev',
    'ino',
    'ctimeNs',
    'size',
  );
  if (
    (slot !== 'a' && slot !== 'b') ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    slot !== (revision % 2 === 0 ? 'a' : 'b') ||
    typeof sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(sha256) ||
    !decimal(dev) ||
    !decimal(ino) ||
    !decimal(ctimeNs) ||
    typeof size !== 'number' ||
    !Number.isInteger(size) ||
    size <= 0 ||
    size > MAX_INDEX
  )
    invalid();
  return Object.freeze({ slot, revision, sha256, dev, ino, ctimeNs, size });
}

export function samePin(a: StagingPin, b: StagingPin) {
  // parseStagingPin canonicalizes field order even for sorted Rust objects.
  return JSON.stringify(a) === JSON.stringify(b);
}

function owned(path: string, directory = false) {
  const stat = lstatSync(path, { bigint: true });
  if (
    stat.uid !== BigInt(process.getuid!()) ||
    (stat.mode & 0o7777n) !== (directory ? 0o700n : 0o600n) ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n) ||
    realpathSync(path) !== path
  )
    unavailable();
  return stat;
}

function hash(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

function inspect(dir: string, slot: StagingSlot, revision: number) {
  const path = join(dir, slot);
  const before = owned(path);
  const bytes = sealedRead(path, MAX_INDEX);
  const after = owned(path);
  if (
    before.dev !== after.dev ||
    before.ino !== after.ino ||
    before.ctimeNs !== after.ctimeNs
  )
    unavailable();
  const pin = parseStagingPin({
    slot,
    revision,
    sha256: hash(bytes),
    dev: String(after.dev),
    ino: String(after.ino),
    ctimeNs: String(after.ctimeNs),
    size: bytes.length,
  });
  return { pin, bytes };
}

function checked(dir: string, expected: StagingPin) {
  const { pin, bytes } = inspect(dir, expected.slot, expected.revision);
  if (!samePin(pin, expected)) unavailable();
  return bytes;
}

function entries(text: string, tree = false): IndexMap {
  const result: IndexMap = new Map();
  if (!text) return result;
  if (!text.endsWith('\0')) unavailable();
  const pattern = tree
    ? /^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/u
    : /^(100644|100755) ([a-f0-9]{40}) 0\t(.+)$/u;
  for (const row of text.slice(0, -1).split('\0')) {
    const match = pattern.exec(row);
    if (!match) unavailable();
    const [, mode, id, path] = match;
    if (
      (mode !== '100644' && mode !== '100755') ||
      /^0+$/u.test(id) ||
      !validPath(path) ||
      result.has(path) ||
      result.size >= MAX_ENTRIES
    )
      unavailable();
    result.set(path, { mode, id });
  }
  return result;
}

async function listIndex(git: DiffGit) {
  return entries(await git.text('ls-files', '--stage', '-z'));
}

function workingEntries(tree: string): IndexMap {
  const result: IndexMap = new Map();
  for (const name of readdirSync(tree)) {
    if (name === '.git') continue;
    if (!validPath(name)) unavailable();
    const path = join(tree, name);
    const data = sealedRead(path, MAX_INDEX);
    const mode = lstatSync(path).mode & 0o100 ? '100755' : '100644';
    const id = createHash('sha1')
      .update('blob ' + data.length + '\0')
      .update(data)
      .digest('hex');
    result.set(name, { mode, id });
  }
  return result;
}

export async function checkedListing(
  git: DiffGit,
  catalog: Catalog,
  index: IndexMap,
) {
  const state = await readWorkingState(git);
  if (!completeRows(state, catalog, index)) unavailable();
  return state;
}

export async function readCatalog(tree: string, git: DiffGit, seed: DiffGit) {
  const head = entries(await git.text('ls-tree', '-r', '-z', 'HEAD'), true);
  const worktree = workingEntries(tree);
  const initial = await listIndex(seed);
  const current = await listIndex(git);
  for (const [path, entry] of current) {
    if (
      ![head, worktree, initial].some((source) =>
        sameEntry(source.get(path), entry),
      )
    )
      unavailable();
  }
  // Check all eligible sources, including untracked files that Git diff has
  // never opened. The sealed digest also covers the loose object contents.
  const ids = [
    ...new Set(
      [head, worktree, initial].flatMap((source) =>
        [...source.values()].map((entry) => entry.id),
      ),
    ),
  ];
  const result = await git.run(
    ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
    undefined,
    false,
    false,
    Buffer.from(ids.join('\n') + '\n'),
  );
  if (
    !ids.length ||
    result.toString('utf8') !== ids.map((id) => id + ' blob\n').join('')
  )
    unavailable();
  return { catalog: { head, worktree }, current };
}

function indexInfo(current: IndexMap, expected: IndexMap) {
  const records = changedPaths(current, expected).map((path) => {
    const entry = expected.get(path);
    const update = entry ? entry.mode + ' ' + entry.id : DELETE;
    return update + '\t' + path + '\0';
  });
  return Buffer.from(records.join(''));
}

export class StagingIndex {
  private readonly control: string;
  private readonly dir: string;
  private readonly identity: string;
  private active: StagingPin;
  private inactive?: StagingPin;
  private prepared = false;

  constructor(
    private readonly repository: string,
    private readonly tree: string,
    private readonly profile: string,
    private readonly digest: string,
    active: unknown,
    inactive?: unknown,
  ) {
    this.active = parseStagingPin(active);
    if (inactive !== undefined) {
      this.inactive = parseStagingPin(inactive);
      if (Math.abs(this.active.revision - this.inactive.revision) !== 1)
        unavailable();
    }
    this.control = join(dirname(repository), 'control');
    this.dir = join(this.control, 'git-staging');
    if (diffDigest(repository, tree, profile) !== digest) unavailable();
    const marker = join(this.control, MARKER);
    const bytes = sealedRead(marker, 1024);
    const initial = parseStagingPin(
      JSON.parse(bytes.toString('utf8').split('\n')[2]),
    );
    const seed = sealedRead(
      join(repository, '.git/worktrees/development/index'),
      MAX_INDEX,
    );
    if (
      initial.revision !== 0 ||
      initial.sha256 !== hash(seed) ||
      initial.size !== seed.length ||
      (this.active.revision === 0 && !samePin(this.active, initial)) ||
      (this.inactive?.revision === 0 && !samePin(this.inactive, initial)) ||
      !bytes.equals(
        Buffer.from(
          'fixture-git-staging-v1\n' +
            digest +
            '\n' +
            JSON.stringify(initial) +
            '\n',
        ),
      )
    )
      unavailable();
    this.identity = this.envelope();
    this.verify();
  }

  private envelope() {
    const control = owned(this.control, true);
    const dir = owned(this.dir, true);
    const marker = join(this.control, MARKER);
    const stat = owned(marker);
    if (
      readdirSync(this.control).some(
        (name) => name.startsWith('.fixture-') && name !== MARKER,
      )
    )
      unavailable();
    return [
      control.dev,
      control.ino,
      dir.dev,
      dir.ino,
      stat.dev,
      stat.ino,
      stat.ctimeNs,
      hash(sealedRead(marker, 1024)),
    ].join('/');
  }

  verify(replacing = false) {
    if (
      this.envelope() !== this.identity ||
      diffDigest(this.repository, this.tree, this.profile) !== this.digest
    )
      unavailable();
    const names = readdirSync(this.dir);
    if (
      names.length !== (this.inactive ? 2 : 1) ||
      names.some(
        (name) => name !== this.active.slot && name !== this.inactive?.slot,
      )
    )
      unavailable();
    if (this.inactive && !replacing) checked(this.dir, this.inactive);
    return checked(this.dir, this.active);
  }

  // Only an authenticated subsequent list can confirm publication. A rejected
  // receipt retires its candidate even when both pins remain on disk.
  accept(pin: StagingPin, refresh: boolean) {
    if (!samePin(this.active, pin)) {
      if (
        !refresh ||
        !this.prepared ||
        !this.inactive ||
        !samePin(this.inactive, pin)
      )
        unavailable();
      [this.active, this.inactive] = [this.inactive, this.active];
    }
    if (refresh) this.prepared = false;
  }

  private copy() {
    const bytes = this.verify();
    const slot = this.active.slot === 'a' ? 'b' : 'a';
    const target = join(this.dir, slot);
    if (this.inactive) {
      checked(this.dir, this.inactive);
      unlinkSync(target);
    }
    const fd = openSync(
      target,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | NO_LINKS,
      0o600,
    );
    try {
      writeFileSync(fd, bytes);
      const own = fstatSync(fd, { bigint: true });
      const { pin } = inspect(this.dir, slot, this.active.revision + 1);
      if (
        pin.sha256 !== this.active.sha256 ||
        pin.dev !== String(own.dev) ||
        pin.ino !== String(own.ino) ||
        pin.ctimeNs !== String(own.ctimeNs)
      )
        unavailable();
      this.inactive = pin;
      return pin;
    } finally {
      closeSync(fd);
    }
  }

  async prepare(
    signal: AbortSignal,
    verify: () => void,
    catalog: Catalog,
    current: IndexMap,
    expected: IndexMap,
    hold: boolean,
    onScratch: (pin: StagingPin) => void,
  ) {
    verify();
    if (!Number.isSafeInteger(this.active.revision + 1)) unavailable();
    const copy = this.copy();
    verify();
    // Scratch pins let the supervisor recognize an interrupted preparation.
    // Only the later, separately verified final receipt can be published.
    onScratch(copy);
    const candidate = new DiffGit(this.tree, verify, signal, copy.slot);
    if (changedPaths(await listIndex(candidate), current).length) unavailable();
    if (hold) {
      // Exercise a live child with the copied index, without taking a lock.
      // If the supervisor misses the interruption, fail the smoke closed.
      await candidate.run(
        ['check-attr', '--cached', '--stdin', '-z', '--all'],
        0,
        true,
      );
      unavailable();
    }
    // Each update-index can replace its input by renaming a lock. Pin the
    // result of each child before allowing the next child to use the slot.
    const writer = new DiffGit(
      this.tree,
      () => this.verify(true),
      signal,
      copy.slot,
    );
    await writer.run(
      ['update-index', '-z', '--index-info'],
      0,
      false,
      false,
      indexInfo(current, expected),
    );
    this.inactive = inspect(this.dir, copy.slot, copy.revision).pin;
    verify();
    onScratch(this.inactive);
    // Without a matched stat cache, --name-status can report an unchanged
    // path which --numstat omits. Refresh only the candidate's stat fields
    // before sealing it. -q tolerates the fixture's remaining real edits.
    await writer.run(['update-index', '-q', '--refresh'], 0);
    this.inactive = inspect(this.dir, copy.slot, copy.revision).pin;
    verify();
    onScratch(this.inactive);
    const actual = await listIndex(candidate);
    if (changedPaths(actual, expected).length) unavailable();
    await checkedListing(candidate, catalog, actual);
    verify();
    this.prepared = true;
    return this.inactive;
  }
}
