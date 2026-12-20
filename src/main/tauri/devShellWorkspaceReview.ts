// Ordinary sessions have a terminal. Git data comes exclusively from the
// authenticated pre-terminal snapshot. Every response proves it still applies.
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
  type Stats,
} from 'node:fs';
import { join } from 'node:path';
import type { GitWorkingState } from '@shared/git';
import {
  MAX_PATCH,
  MAX_SIDE,
  NO_LINKS,
  preview,
  sealedRead,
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
]);

// Authenticated by the launcher digest before use. Manifest entries hold the
// relative path, pinned stat, and file digest or exact child names. The two
// mutable ancestor directories only contribute their own identities.
interface Snapshot {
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

export function readWorkspaceReview(root: string, digest: string) {
  const marker = join(root, 'control', 'workspace-review.json');
  const raw = sealedRead(marker, markerLimit);
  if (sha(raw) !== digest) unavailable();
  const data = JSON.parse(preview(raw)) as Snapshot;
  const info = lstatSync(marker);
  if (
    info.dev !== data.dev ||
    info.ino !== data.ino ||
    (info.mode & 0o777) !== 0o600 ||
    Buffer.byteLength(data.index) > MAX_SIDE ||
    Buffer.byteLength(data.patch) > MAX_PATCH
  )
    unavailable();
  return data;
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
function readSettingsMarker(root: string, digest: string) {
  if (realpathSync(root) !== root) unavailable();
  const marker = readWorkspaceReview(root, digest);
  const { manifest } = marker;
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

function inspect(root: string, digest: string) {
  const data = readWorkspaceReview(root, digest);
  let content: string | undefined;
  let entries: string[] | undefined;
  for (const [relative, stamp, proof] of data.manifest) {
    const path = join(root, relative);
    const ancestor = relative === '' || relative === 'control';
    if (stamp.length !== (ancestor ? 3 : 5) || (proof === null) !== ancestor)
      unavailable();
    if (typeof proof === 'string') {
      checkStat(lstatSync(path), stamp, false);
      const bytes = sealedRead(path, MAX_SIDE);
      if (sha(bytes) !== proof) unavailable();
      if (relative === tree + '/' + filename) {
        if (proof !== data.readmeSha256) unavailable();
        content = preview(bytes);
      }
      checkStat(lstatSync(path), stamp, false);
    } else {
      checkDirectory(path, stamp);
      if (
        relative === tree &&
        proof?.length === 2 &&
        proof[0] === '.git' &&
        proof[1] === filename
      )
        entries = proof.slice(1);
    }
  }
  if (content === undefined || !entries) unavailable();
  return { data, content, entries };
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
      inspect(root, digest);
    } catch {
      this.close();
    }
  }

  get revoked() {
    return this.closed;
  }

  close() {
    this.closed = true;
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
    if (this.closed || workspaceId !== 'dev-workspace') unavailable();
    return this.workspace.withReviewWorkspace(
      workspaceId,
      async (cwd, verify) => {
        if (this.closed || cwd !== join(this.root, tree)) unavailable();
        return use(cwd, async (tx) => {
          await verify(tx);
          if (this.closed) unavailable();
          inspect(this.root, this.digest);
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
    if (this.closed) unavailable();
    return this.workspace.withReviewWorkspace(
      'dev-workspace',
      async (cwd, verify) => {
        if (this.closed || cwd !== join(this.root, tree)) unavailable();
        const result = await use(inspect(this.root, this.digest));
        await verify();
        if (this.closed) unavailable();
        inspect(this.root, this.digest);
        return result;
      },
      purpose,
    );
  }

  async request(route: string, payload: unknown) {
    if (!workspaceReviewRoutes.has(route)) invalid();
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
