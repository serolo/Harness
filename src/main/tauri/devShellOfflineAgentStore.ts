// The launch marker (never a path from the renderer) pins two pre-existing
// files. Only the supervised sidecar that owns this profile can publish.
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  type Stats,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../error';
import { NO_LINKS } from './devShellDiffGit';
import { exact } from './devShellGitWorkbench';
import { readOfflineAgentPins } from './devShellWorkspaceReview';

const MAX_SLOT_BYTES = 1024;
export const MAX_AGENT_REVISION = 1_000_000;
export type OfflineProvider = 'claude_code' | 'codex';
export interface OfflineAgentState {
  revision: number;
  installed: boolean;
  cli: boolean;
  configured: boolean;
  error: boolean;
}
type Snapshot = Record<OfflineProvider, OfflineAgentState> & {
  sequence: number;
};
type Identity = [number, number];
type Slot = { path: string; pin: Identity; fd: number };

const initial = {
  revision: 0,
  installed: true,
  cli: false,
  configured: false,
  error: false,
};

function unavailable(): never {
  throw new AppError('conflict', 'Offline agent state is unavailable.');
}

function state(value: unknown): OfflineAgentState {
  const { revision, installed, cli, configured, error } = exact(
    value,
    'revision',
    'installed',
    'cli',
    'configured',
    'error',
  );
  if (
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision > MAX_AGENT_REVISION ||
    typeof installed !== 'boolean' ||
    typeof cli !== 'boolean' ||
    typeof configured !== 'boolean' ||
    typeof error !== 'boolean' ||
    (!installed && (error || cli || configured)) ||
    (error && (cli || configured))
  )
    unavailable();
  const result = { revision, installed, cli, configured, error };
  if (!revision && !isDeepStrictEqual(initial, result)) unavailable();
  return result;
}

function encode(launch: string, snapshot: Snapshot) {
  const body = {
    version: 1,
    launch,
    sequence: snapshot.sequence,
    claude_code: state(snapshot.claude_code),
    codex: state(snapshot.codex),
  };
  const checksum = createHash('sha256')
    .update(JSON.stringify(body))
    .digest('hex');
  return JSON.stringify({ ...body, checksum });
}

function check(info: Stats, [dev, ino]: Identity, directory = false) {
  if (
    info.uid !== process.getuid?.() ||
    info.dev !== dev ||
    info.ino !== ino ||
    (info.mode & 0o7777) !== (directory ? 0o700 : 0o600) ||
    (directory
      ? !info.isDirectory()
      : !info.isFile() || info.nlink !== 1 || info.size > MAX_SLOT_BYTES)
  )
    unavailable();
  return info;
}

function withSlot<T>(path: string, pin: Identity, use: (slot: Slot) => T) {
  check(lstatSync(path), pin);
  const fd = openSync(path, constants.O_RDWR | constants.O_NONBLOCK | NO_LINKS);
  try {
    check(fstatSync(fd), pin);
    return use({ path, pin, fd });
  } finally {
    closeSync(fd);
  }
}

function contents({ path, pin, fd }: Slot) {
  const before = check(fstatSync(fd), pin);
  const bytes = Buffer.alloc(before.size + 1);
  if (
    readSync(fd, bytes, 0, bytes.length, 0) !== before.size ||
    check(fstatSync(fd), pin).ctimeMs !== before.ctimeMs ||
    check(lstatSync(path), pin).ctimeMs !== before.ctimeMs
  )
    unavailable();
  return bytes.subarray(0, before.size).toString('utf8');
}

function decode(text: string, launch: string, odd: boolean) {
  // A staged record never has authority. A *committed* record that fails
  // validation must fail the whole read, even if the other slot looks valid.
  if (!text || text.startsWith('?')) return undefined;
  if (!text.startsWith('!')) unavailable();
  const record = JSON.parse(text.slice(1)) as Snapshot;
  const { sequence } = record;
  const claude_code = state(record.claude_code);
  const codex = state(record.codex);
  const snapshot = { sequence, claude_code, codex };
  if (
    sequence < 1 ||
    sequence !== claude_code.revision + codex.revision ||
    (sequence % 2 === 1) !== odd ||
    text !== '!' + encode(launch, snapshot)
  )
    unavailable();
  return snapshot;
}

function latest(a: string, b: string, launch: string) {
  const left = decode(a, launch, true);
  const right = decode(b, launch, false);
  if (!left && !right) {
    if (b) unavailable();
    return { sequence: 0, claude_code: { ...initial }, codex: { ...initial } };
  }
  if (left && right) {
    const [current, prior] =
      left.sequence > right.sequence ? [left, right] : [right, left];
    if (
      current.sequence !== prior.sequence + 1 ||
      (!isDeepStrictEqual(current.claude_code, prior.claude_code) &&
        !isDeepStrictEqual(current.codex, prior.codex))
    )
      unavailable();
    return current;
  }
  if (left && (left.sequence === 1 || b)) return left;
  if (right && a) return right;
  unavailable();
}

function write(fd: number, value: string) {
  const bytes = Buffer.from(value);
  if (
    bytes.length > MAX_SLOT_BYTES ||
    writeSync(fd, bytes, 0, bytes.length, 0) !== bytes.length
  )
    unavailable();
}

export class DevShellOfflineAgentStore {
  private known?: Snapshot;

  constructor(
    private readonly root: string,
    private readonly digest: string,
  ) {}

  private withFiles<T>(use: (a: Slot, b: Slot, verify: () => void) => T): T {
    try {
      const profile = join(this.root, 'runtime-profile');
      const pins = readOfflineAgentPins(this.root, this.digest);
      const checkProfile = () => {
        if (realpathSync(profile) !== profile) unavailable();
        check(lstatSync(profile), pins.profile, true);
      };
      checkProfile();
      return withSlot(join(profile, '.tauri-agents-a'), pins.a, (a) =>
        withSlot(join(profile, '.tauri-agents-b'), pins.b, (b) => {
          const verify = () => {
            readOfflineAgentPins(this.root, this.digest);
            checkProfile();
            for (const slot of [a, b]) {
              check(lstatSync(slot.path), slot.pin);
              check(fstatSync(slot.fd), slot.pin);
            }
          };
          const result = use(a, b, verify);
          verify();
          return result;
        }),
      );
    } catch {
      // Filesystem errors can include a path. Never return the raw cause.
      unavailable();
    }
  }

  read(): Snapshot {
    const snapshot = this.withFiles((a, b) =>
      latest(contents(a), contents(b), this.digest),
    );
    if (this.known && !isDeepStrictEqual(snapshot, this.known)) unavailable();
    this.known = structuredClone(snapshot);
    return snapshot;
  }

  commit(
    current: Snapshot,
    provider: OfflineProvider,
    next: OfflineAgentState,
    verifyOwner: () => void,
  ) {
    if (
      (provider !== 'claude_code' && provider !== 'codex') ||
      !isDeepStrictEqual(current, this.known) ||
      next.revision !== current[provider].revision + 1
    )
      unavailable();
    const snapshot = {
      ...current,
      sequence: current.sequence + 1,
      [provider]: state(next),
    };
    const body = encode(this.digest, snapshot);
    this.withFiles((a, b, verify) => {
      if (
        !isDeepStrictEqual(
          current,
          latest(contents(a), contents(b), this.digest),
        )
      )
        unavailable();
      const target = snapshot.sequence % 2 ? a : b;
      // Invalidate the inactive slot before overwriting any of its body.
      // Process loss during staging leaves the prior complete slot intact.
      write(target.fd, '?');
      fsyncSync(target.fd);
      write(target.fd, '?' + body);
      ftruncateSync(target.fd, 1 + Buffer.byteLength(body));
      fsyncSync(target.fd);
      verify();
      if (contents(target) !== '?' + body) unavailable();
      verifyOwner();
      // One byte publishes the staged body. Never erase a possible commit
      // after a failed sync or lost reply. A fresh read must recover it.
      write(target.fd, '!');
      this.known = structuredClone(snapshot);
      fsyncSync(target.fd);
      if (contents(target) !== '!' + body) unavailable();
    });
  }
}
