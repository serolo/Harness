// Ordinary sessions have a terminal. Git data comes exclusively from the
// authenticated pre-terminal snapshot. Every response proves it still applies.
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  type Stats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { GitWorkingState } from '@shared/git';
import {
  MAX_PATCH,
  MAX_SIDE,
  NO_LINKS,
  preview,
  unavailable,
} from './devShellDiffGit';
import {
  exact,
  invalid,
  MAX_RESPONSE,
  positive,
  REQUEST_TIMEOUT,
} from './devShellGitWorkbench';
import {
  comparisonCounts,
  comparisonRefs,
  fileSources,
  statusHeader,
  workingFiles,
  workingHunks,
} from './devShellGitWorkbenchProjection';
import {
  checkCombinedShape,
  combinedRoutes,
  CombinedSelection,
  projectCombined,
  type CombinedCapture,
} from './devShellCombinedDiff';
import type { AppDatabase } from '../db/openAtPath';
import type { DevShellWorkspaceSession } from './devShellWorkspace';

const tree = 'managed-worktrees/development';
const filename = 'README.md';
const markerLimit = 16 * 1024;
export const workspaceReviewRoutes: ReadonlySet<string> = new Set([
  'workspace:listDirectory',
  'workspace:readFile',
  'git:workingChanges',
  'git:fileChange',
  ...combinedRoutes,
]);

// Authenticated by the launcher digest before use. Manifest entries hold the
// relative path, pinned stat, and file digest or exact child names. The two
// mutable ancestor directories only contribute their own identities.
interface Snapshot {
  combined?: CombinedCapture;
  dev: number;
  ino: number;
  offlineAgents?: unknown;
  offlineEnvironment?: unknown;
  offlineIntegrations?: unknown;
  manifest: [string, number[], string | string[] | null][];
  readmeSha256: string;
  status: string;
  branches: string[];
  counts: string;
  index: string;
  names: string;
  stats: string;
  stagedNames: string;
  stagedStats: string;
  others: string;
  patch: string;
}

function sha(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

function checkStat(info: Stats, stamp: number[], directory: boolean) {
  if (
    info.uid !== process.getuid?.() ||
    info.mode & 0o022 ||
    (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
    info.dev !== stamp[0] ||
    info.ino !== stamp[1] ||
    info.mode !== stamp[2] ||
    (stamp.length !== 3 &&
      (info.size !== stamp[3] || info.ctimeMs !== stamp[4]))
  )
    unavailable();
}

// The broker enumerates names with fdopendir before and after every read.
// Node has no fdopendir. Never reopen a checked directory by path to list it.
function checkDirectory(path: string, stamp: number[]) {
  const fd = openSync(
    path,
    constants.O_RDONLY |
      constants.O_DIRECTORY |
      constants.O_NONBLOCK |
      NO_LINKS,
  );
  try {
    checkStat(fstatSync(fd), stamp, true);
  } finally {
    closeSync(fd);
  }
}

// Keep the launch stamp through open. A second path lookup cannot choose
// the identity that authorizes a descriptor, even for identical bytes.
function readPinned(
  path: string,
  stamp: number[],
  parent: number[],
  limit: number,
) {
  const size = stamp[3];
  if (!Number.isSafeInteger(size) || size < 0 || size > limit) unavailable();
  checkStat(lstatSync(path), stamp, false);
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | NO_LINKS,
  );
  try {
    const verify = () => {
      checkDirectory(dirname(path), parent);
      checkStat(lstatSync(path), stamp, false);
      checkStat(fstatSync(fd), stamp, false);
    };
    verify();
    const buffer = Buffer.alloc(size + 1);
    let read = 0;
    while (read < buffer.length) {
      const count = readSync(fd, buffer, read, buffer.length - read, null);
      if (!count) break;
      read += count;
    }
    verify();
    if (read !== size) unavailable();
    return buffer.subarray(0, size);
  } finally {
    closeSync(fd);
  }
}

interface MarkerPin {
  file: number[];
  control: number[];
}

function loadMarker(root: string, digest: string, pinned?: MarkerPin) {
  const marker = join(root, 'control', 'workspace-review.json');
  // The first read authenticates the embedded identities with the original
  // launcher digest. Subsequent session reads require them before reading.
  const info = lstatSync(marker);
  const control = lstatSync(dirname(marker));
  const pin = pinned ?? {
    file: [info.dev, info.ino, info.mode, info.size, info.ctimeMs],
    control: [control.dev, control.ino, control.mode],
  };
  if ((info.mode & 0o777) !== 0o600) unavailable();
  const raw = readPinned(marker, pin.file, pin.control, markerLimit);
  if (sha(raw) !== digest) unavailable();
  const data = JSON.parse(preview(raw)) as Snapshot;
  if (
    pin.file[0] !== data.dev ||
    pin.file[1] !== data.ino ||
    !Array.isArray(data.manifest) ||
    data.manifest.length > 128 ||
    data.manifest[1][0] !== 'control' ||
    !pin.control.every((value, i) => value === data.manifest[1][1][i]) ||
    Buffer.byteLength(data.index) > MAX_SIDE ||
    Buffer.byteLength(data.patch) > MAX_PATCH
  )
    unavailable();
  return { data, pin };
}

export function readWorkspaceReview(root: string, digest: string) {
  return loadMarker(root, digest).data;
}

// Decide legacy permissions from authenticated membership, independent of
// the live checkout. An ordinary checkout can change after terminal handoff
// without taking away settings. Richer fixtures can never inherit them.
function ordinaryMarker({ combined, manifest }: Snapshot) {
  if (
    combined !== undefined &&
    (combined?.kind !== 'ordinary' ||
      (combined.recipe !== 'clean' && combined.recipe !== 'changed'))
  )
    return false;
  return ['repository', tree].every((dir) => {
    const entries = manifest.filter(([path]) => path === dir);
    const names = entries[0]?.[2];
    const children = manifest.filter(([path]) => dirname(path) === dir);
    return (
      entries.length === 1 &&
      Array.isArray(names) &&
      names.length === 2 &&
      names[0] === '.git' &&
      names[1] === filename &&
      children.length === names.length &&
      children.every(([path], i) => path === dir + '/' + names[i])
    );
  });
}

function identity(value: unknown): [number, number] {
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !value.every((n) => Number.isSafeInteger(n) && n >= 0) ||
    value[1] === 0
  )
    unavailable();
  return [value[0], value[1]];
}

// User Settings require the authenticated launch directories, even after a
// restart. They grant no access to the mutable checkout or its contents.
function checkSettingsMarker(root: string, marker: Snapshot) {
  if (realpathSync(root) !== root) unavailable();
  const { manifest } = marker;
  if (manifest.length === 2) {
    // Legacy standalone Settings has exactly two launch directories and
    // no checkout fields. Never treat a partial checkout as Settings.
    const stores = ['offlineAgents'];
    if (marker.offlineEnvironment !== undefined) {
      stores.push('offlineEnvironment');
      if (marker.offlineIntegrations !== undefined)
        stores.push('offlineIntegrations');
    }
    exact(marker, 'dev', 'ino', 'manifest', 'index', 'patch', ...stores);
    if (marker.index !== '' || marker.patch !== '') unavailable();
  } else if (!ordinaryMarker(marker)) unavailable();
  for (const [index, name] of ['', 'control'].entries()) {
    const [relative, stamp, proof] = manifest[index];
    if (
      relative !== name ||
      proof !== null ||
      stamp.length !== 3 ||
      (stamp[2] & 0o7777) !== 0o700
    )
      unavailable();
    checkDirectory(join(root, name), stamp);
  }
}

function readSettingsMarker(root: string, digest: string) {
  const marker = readWorkspaceReview(root, digest);
  checkSettingsMarker(root, marker);
  return marker;
}

function settingsPins(value: unknown) {
  const pins = exact(value, 'version', 'profile', 'a', 'b');
  if (pins.version !== 1) unavailable();
  return {
    profile: identity(pins.profile),
    a: identity(pins.a),
    b: identity(pins.b),
  };
}

// Compare identities from a single authenticated document. An alias must
// fail even if the original file has since been moved away.
function independentPins(value: unknown, ...siblings: unknown[]) {
  const pins = settingsPins(value);
  const slots = new Set<string>();
  for (const { profile, a, b } of [pins, ...siblings.map(settingsPins)]) {
    if (profile[0] !== pins.profile[0] || profile[1] !== pins.profile[1])
      unavailable();
    for (const [dev, ino] of [a, b]) {
      const key = `${dev}:${ino}`;
      if (slots.has(key) || (dev === profile[0] && ino === profile[1]))
        unavailable();
      slots.add(key);
    }
  }
  return pins;
}

export function readOfflineAgentPins(root: string, digest: string) {
  const { offlineAgents } = readSettingsMarker(root, digest);
  return independentPins(offlineAgents);
}

export function readOfflineEnvironmentPins(root: string, digest: string) {
  const { offlineAgents, offlineEnvironment } = readSettingsMarker(
    root,
    digest,
  );
  return independentPins(offlineEnvironment, offlineAgents);
}

export function readOfflineIntegrationsPins(root: string, digest: string) {
  const { offlineAgents, offlineEnvironment, offlineIntegrations } =
    readSettingsMarker(root, digest);
  return independentPins(
    offlineIntegrations,
    offlineAgents,
    offlineEnvironment,
  );
}

function validPathInManifest(relative: string) {
  const parts = relative.split('/');
  return (
    (relative === 'control' ||
      parts[0] === 'repository' ||
      parts[0] === 'managed-worktrees') &&
    parts.length <= 13 &&
    parts.every(
      (part) =>
        /^[a-zA-Z0-9_.-]{1,255}$/u.test(part) && part !== '.' && part !== '..',
    )
  );
}

function inspect(root: string, digest: string, pin: MarkerPin | undefined) {
  if (!pin) unavailable();
  const { data } = loadMarker(root, digest, pin);
  let content: string | undefined;
  const working = new Map<string, Buffer>();
  const primary = new Map<string, Buffer>();
  const members = new Map<string, string[]>();
  const directories = new Map<string, number[]>();
  let total = 0;
  for (const [relative, stamp, proof] of data.manifest) {
    if (relative !== '' && !validPathInManifest(relative)) unavailable();
    const path = join(root, relative);
    const ancestor = relative === '' || relative === 'control';
    if (stamp.length !== (ancestor ? 3 : 5) || (proof === null) !== ancestor)
      unavailable();
    if (typeof proof === 'string') {
      const parent = dirname(relative);
      const parentStamp = directories.get(parent);
      if (!parentStamp) unavailable();
      total += stamp[3];
      if (total > 1024 * 1024) unavailable();
      const bytes = readPinned(path, stamp, parentStamp, MAX_SIDE);
      if (sha(bytes) !== proof) unavailable();
      const name = relative.slice(parent.length + 1);
      if ((parent === tree || parent === 'repository') && name !== '.git') {
        const files = parent === tree ? working : primary;
        if (files.has(name) || stamp[2] & 0o111) unavailable();
        files.set(name, bytes);
      }
      if (relative === tree + '/' + filename) {
        if (proof !== data.readmeSha256) unavailable();
        content = preview(bytes);
      }
    } else {
      if (directories.has(relative)) unavailable();
      checkDirectory(path, stamp);
      directories.set(relative, stamp);
      if (relative === tree || relative === 'repository') {
        if (!proof || members.has(relative)) unavailable();
        members.set(relative, proof);
      }
    }
  }
  if (content === undefined) unavailable();
  for (const [dir, files] of [
    [tree, working],
    ['repository', primary],
  ] as const) {
    const names = members.get(dir);
    if (
      !names ||
      names[0] !== '.git' ||
      names.length !== files.size + 1 ||
      ![...files.keys()].every((name, i) => names[i + 1] === name)
    )
      unavailable();
  }
  checkCombinedShape(data.combined, primary, working);
  return { data, content, entries: [filename], working };
}

function workingState(data: Snapshot): GitWorkingState {
  const status = statusHeader(data.status.split('\n', 1)[0]);
  const files = workingFiles(
    data.names,
    data.stats,
    data.stagedNames,
    data.stagedStats,
    data.others,
  );
  const refs = comparisonRefs(status.branch, 'main', data.branches);
  const [ahead, behind] = data.counts.trim().split('\t').map(Number);
  return {
    ...status,
    upstream: null,
    ...files,
    ...comparisonCounts(refs, { ahead, behind }, null),
  };
}

function project(
  route: string,
  { data, content, entries }: ReturnType<typeof inspect>,
) {
  switch (route) {
    case 'workspace:listDirectory':
      return entries.map((name) => ({ name, path: name, kind: 'file' }));
    case 'workspace:readFile':
      return { path: filename, content };
    case 'git:workingChanges':
      return workingState(data);
    case 'git:fileChange': {
      const entry = workingState(data).unstaged.find(
        (row) => row.path === filename,
      );
      if (!entry) unavailable();
      const { path, oldPath, oldSource, newSource } = fileSources(
        'unstaged',
        entry,
      );
      if (
        oldPath !== filename ||
        oldSource !== 'index' ||
        newSource !== 'worktree'
      )
        unavailable();
      const hunks = workingHunks(
        entry,
        data.index,
        content,
        data.patch.replace(/\r?\n$/u, ''),
      );
      return { path, oldContent: data.index, newContent: content, hunks };
    }
    default:
      invalid();
  }
}

export class DevShellWorkspaceReview {
  private feed = 0;
  private closed = false;
  private readonly combined = new CombinedSelection();
  // A missing or replaced marker cannot turn an isolated grant into an
  // ordinary one on restart. Only an authenticated marker selects that mode.
  private readonly isolated: boolean = true;
  private readonly marker?: MarkerPin;
  private readonly files = { ticket: 0, listed: false };
  private readonly git = { ticket: 0, listed: false };

  constructor(
    private readonly root: string,
    private readonly digest: string,
    private readonly workspace: Pick<
      DevShellWorkspaceSession,
      'withReviewWorkspace'
    >,
  ) {
    // A restart on a modified checkout must not learn a new baseline or
    // prevent ordinary non-review capabilities from starting.
    try {
      const { data, pin } = loadMarker(root, digest);
      if (data.manifest.length === 2) {
        checkSettingsMarker(root, data);
        independentPins(
          data.offlineAgents,
          ...[data.offlineEnvironment, data.offlineIntegrations].filter(
            (store) => store !== undefined,
          ),
        );
        this.isolated = false;
        this.close();
        return;
      }
      this.marker = pin;
      this.isolated = !ordinaryMarker(data);
      inspect(root, digest, pin);
    } catch {
      this.close();
    }
  }

  get revoked() {
    return this.closed || this.isolated;
  }

  get combinedOnly() {
    return this.isolated;
  }

  retireCombined(owner?: string) {
    if (owner !== undefined) {
      const last = Number(owner.split(':')[1]);
      if (!/^main:[1-9][0-9]*$/u.test(owner) || !Number.isSafeInteger(last))
        invalid();
      if (last < this.feed) return;
      this.feed = last + 1;
      this.files.listed = this.git.listed = false;
    }
    this.combined.retire();
  }

  close() {
    this.closed = true;
    this.combined.retire();
    this.files.listed = this.git.listed = false;
  }

  // Share the same serialized grant as ordinary reads. Check the manifest
  // and registered identity *inside* each transaction, before its commit.
  withFixtureWorkspace<T>(
    workspaceId: string,
    use: (
      cwd: string,
      verify: (tx?: AppDatabase) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T> {
    if (this.revoked || workspaceId !== 'dev-workspace') unavailable();
    return this.workspace.withReviewWorkspace(
      workspaceId,
      async (cwd, verify) => {
        if (this.closed || cwd !== join(this.root, tree)) unavailable();
        return use(cwd, async (tx) => {
          await verify(tx);
          if (this.closed) unavailable();
          inspect(this.root, this.digest, this.marker);
        });
      },
      'chat',
    );
  }

  // Analytics shares the checkout grant without seeing the snapshot contents
  // or consuming either listing. Keep both checks inside the mutation queue.
  withVerifiedWorkspace<T>(use: () => Promise<T>): Promise<T> {
    return this.withSnapshot('analytics', () => use());
  }

  private async withSnapshot<T>(
    purpose: 'review' | 'analytics',
    use: (snapshot: ReturnType<typeof inspect>) => Promise<T>,
  ): Promise<T> {
    if (this.revoked) unavailable();
    return this.workspace.withReviewWorkspace(
      'dev-workspace',
      async (cwd, verify) => {
        if (this.closed || cwd !== join(this.root, tree)) unavailable();
        const result = await use(inspect(this.root, this.digest, this.marker));
        await verify();
        if (this.closed) unavailable();
        inspect(this.root, this.digest, this.marker);
        return result;
      },
      purpose,
    );
  }

  // Commit the private reply inside the serialized owner, without yielding
  // between the final checkout check and writing the authenticated frame.
  private async requestCombined(
    route: string,
    payload: unknown,
    deliver?: (result: unknown) => void,
    observe?: (owner: string) => void,
  ) {
    const refresh = route === 'diff:query';
    const envelope = exact(
      payload,
      'feed',
      'ticket',
      'arg',
      ...(refresh ? [] : ['list']),
    );
    const feed = positive(envelope.feed);
    const ticket = positive(envelope.ticket);
    if (this.closed || feed < this.feed) unavailable();
    if (feed !== this.feed) {
      this.feed = feed;
      this.files.listed = this.git.listed = false;
      this.combined.retire();
    }
    const selection = this.combined.reserve(
      ticket,
      refresh,
      envelope.arg,
      envelope.list,
    );
    const deadline = performance.now() + REQUEST_TIMEOUT;
    const current = () => {
      if (
        this.closed ||
        this.feed !== feed ||
        !selection.current() ||
        performance.now() > deadline
      )
        unavailable();
      observe?.('main:' + feed);
    };
    try {
      current();
      return await this.workspace.withReviewWorkspace(
        'dev-workspace',
        async (cwd, verify) => {
          current();
          if (cwd !== join(this.root, tree)) unavailable();
          const { data, working } = inspect(
            this.root,
            this.digest,
            this.marker,
          );
          const result = projectCombined(
            data.combined,
            working,
            selection.path,
          );
          if (Buffer.byteLength(JSON.stringify(result)) > MAX_RESPONSE)
            unavailable();
          await verify();
          inspect(this.root, this.digest, this.marker);
          current();
          selection.accept(result);
          deliver?.(result);
          return result;
        },
        'combined',
      );
    } catch {
      if (selection.current()) this.combined.retire();
      unavailable();
    }
  }

  async request(
    route: string,
    payload: unknown,
    deliver?: (result: unknown) => void,
    observe?: (owner: string) => void,
  ) {
    if (!workspaceReviewRoutes.has(route)) invalid();
    if (combinedRoutes.has(route))
      return this.requestCombined(route, payload, deliver, observe);
    if (this.isolated) unavailable();
    const envelope = exact(payload, 'feed', 'ticket', 'arg');
    const feed = positive(envelope.feed);
    const ticket = positive(envelope.ticket);
    const files = route.startsWith('workspace:');
    const domain = files ? this.files : this.git;
    const refresh =
      route === 'workspace:listDirectory' || route === 'git:workingChanges';
    if (this.closed || feed < this.feed || ticket <= domain.ticket)
      unavailable();
    domain.ticket = ticket;
    if (feed !== this.feed) {
      this.feed = feed;
      this.combined.retire();
      this.files.listed = this.git.listed = false;
    }
    if (refresh) domain.listed = false;
    else if (!domain.listed) unavailable();
    const arg = exact(
      envelope.arg,
      'workspaceId',
      ...(files ? ['path'] : refresh ? [] : ['area', 'path']),
    );
    if (
      arg.workspaceId !== 'dev-workspace' ||
      (files && refresh && arg.path !== '') ||
      (!refresh && arg.path !== filename) ||
      (!files && !refresh && arg.area !== 'unstaged')
    )
      invalid();
    const deadline = performance.now() + REQUEST_TIMEOUT;
    const current = () => {
      if (
        this.closed ||
        this.feed !== feed ||
        domain.ticket !== ticket ||
        performance.now() > deadline
      )
        unavailable();
    };
    try {
      const result = await this.withSnapshot('review', async (snapshot) => {
        current();
        const response = project(route, snapshot);
        if (Buffer.byteLength(JSON.stringify(response)) > MAX_RESPONSE)
          unavailable();
        return response;
      });
      current();
      if (refresh) domain.listed = true;
      return result;
    } catch {
      if (domain.ticket === ticket) domain.listed = false;
      unavailable();
    }
  }
}
