// Only synthetic status and a revision are durable. The launch digest binds
// both slots to the original marker, independently of the active workspace.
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
import { isDeepStrictEqual, types } from 'node:util';
import { AppError } from '../error';
import { NO_LINKS } from './devShellDiffGit';
import { exact } from './devShellGitWorkbench';
import { readOfflineIntegrationsPins } from './devShellWorkspaceReview';

const MAX_SLOT_BYTES = 1024;
export const MAX_INTEGRATIONS_REVISION = 1_000_000;
export const SIGNED_OUT = 0;
export const MISSING = 1;
export const INSPECTION_FAILED = 3;
export const CONNECTED = 4;
export type IntegrationsSnapshot = { revision: number; status: number };
type Identity = [number, number];
type Slot = { path: string; pin: Identity; fd: number };

function unavailable(): never {
  throw new AppError('conflict', 'Offline integrations are unavailable.');
}

export function integrationsInteger(
  value: unknown,
  maximum: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    !Object.is(value, -0) &&
    value >= 0 &&
    value <= maximum
  );
}

export function validIntegrationsSnapshot(
  value: unknown,
): value is IntegrationsSnapshot {
  if (types.isProxy(value)) return false;
  try {
    const { revision, status } = exact(value, 'revision', 'status');
    return (
      integrationsInteger(revision, MAX_INTEGRATIONS_REVISION) &&
      integrationsInteger(status, CONNECTED) &&
      (revision !== 0 || status === SIGNED_OUT)
    );
  } catch {
    return false;
  }
}

// A connected record can only be renewed or logged out. The missing sample
// requires an explicit switch to an installed sample before sign-in.
export function integrationsSuccessor(
  current: IntegrationsSnapshot,
  next: IntegrationsSnapshot,
) {
  if (
    !validIntegrationsSnapshot(current) ||
    !validIntegrationsSnapshot(next) ||
    next.revision !== current.revision + 1
  )
    return false;
  if (current.status === CONNECTED)
    return next.status === CONNECTED || next.status === SIGNED_OUT;
  if (next.status === CONNECTED) return current.status !== MISSING;
  return next.status !== current.status;
}

function encodeIntegrations(launch: string, state: IntegrationsSnapshot) {
  const body = { version: 1, launch, ...state };
  const checksum = createHash('sha256')
    .update(JSON.stringify(body))
    .digest('hex');
  return JSON.stringify({ ...body, checksum });
}

function decode(text: string, launch: string, odd: boolean) {
  // A torn stage has no authority, even when its body still looks complete.
  if (!text || text.startsWith('?')) return undefined;
  if (!text.startsWith('!')) unavailable();
  const { revision, status } = JSON.parse(text.slice(1));
  const state = { revision, status };
  if (
    !validIntegrationsSnapshot(state) ||
    !state.revision ||
    (state.revision % 2 === 1) !== odd ||
    text !== '!' + encodeIntegrations(launch, state)
  )
    unavailable();
  return state;
}

function latest(a: string, b: string, launch: string): IntegrationsSnapshot {
  const left = decode(a, launch, true);
  const right = decode(b, launch, false);
  const empty = { revision: 0, status: SIGNED_OUT };
  if (!left && !right) {
    if (b) unavailable();
    return empty;
  }
  if (left?.revision === 1 && !integrationsSuccessor(empty, left))
    unavailable();
  if (left && right) {
    const [prior, current] =
      left.revision < right.revision ? [left, right] : [right, left];
    if (!integrationsSuccessor(prior, current)) unavailable();
    return current;
  }
  // After the first revision, a missing sibling is only possible mid-stage.
  if (left && (left.revision === 1 || b)) return left;
  if (right && a) return right;
  unavailable();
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

function integrationsContents({ path, pin, fd }: Slot) {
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

function writeIntegrations(fd: number, value: string) {
  const bytes = Buffer.from(value);
  if (
    bytes.length > MAX_SLOT_BYTES ||
    writeSync(fd, bytes, 0, bytes.length, 0) !== bytes.length
  )
    unavailable();
}

export class DevShellOfflineIntegrationsStore {
  private known?: IntegrationsSnapshot;

  constructor(
    private readonly root: string,
    private readonly digest: string,
  ) {}

  private withFiles<T>(use: (a: Slot, b: Slot, verify: () => void) => T): T {
    try {
      const profile = join(this.root, 'runtime-profile');
      const pins = readOfflineIntegrationsPins(this.root, this.digest);
      const checkProfile = () => {
        if (realpathSync(profile) !== profile) unavailable();
        check(lstatSync(profile), pins.profile, true);
        const fd = openSync(
          profile,
          constants.O_RDONLY | constants.O_DIRECTORY | NO_LINKS,
        );
        try {
          check(fstatSync(fd), pins.profile, true);
        } finally {
          closeSync(fd);
        }
      };
      checkProfile();
      return withSlot(join(profile, '.tauri-integrations-a'), pins.a, (a) =>
        withSlot(join(profile, '.tauri-integrations-b'), pins.b, (b) => {
          const verify = () => {
            readOfflineIntegrationsPins(this.root, this.digest);
            checkProfile();
            for (const slot of [a, b]) {
              check(lstatSync(slot.path), slot.pin);
              check(fstatSync(slot.fd), slot.pin);
            }
          };
          verify();
          const result = use(a, b, verify);
          verify();
          return result;
        }),
      );
    } catch {
      // The underlying filesystem error may disclose a private path.
      unavailable();
    }
  }

  read(): IntegrationsSnapshot {
    const state = this.withFiles((a, b) =>
      latest(integrationsContents(a), integrationsContents(b), this.digest),
    );
    if (this.known && !isDeepStrictEqual(state, this.known)) unavailable();
    this.known = structuredClone(state);
    return state;
  }

  commit(
    current: IntegrationsSnapshot,
    proposed: IntegrationsSnapshot,
    verifyOwner: () => void,
  ) {
    if (
      !integrationsSuccessor(current, proposed) ||
      !isDeepStrictEqual(current, this.known)
    )
      unavailable();
    // Copy validated values in canonical order before any ownership callbacks.
    const prior = { revision: current.revision, status: current.status };
    const next = { revision: proposed.revision, status: proposed.status };
    const body = encodeIntegrations(this.digest, next);
    this.withFiles((a, b, verify) => {
      const requirePrior = () => {
        if (
          !isDeepStrictEqual(
            prior,
            latest(
              integrationsContents(a),
              integrationsContents(b),
              this.digest,
            ),
          )
        )
          unavailable();
      };
      requirePrior();
      const target = next.revision % 2 ? a : b;
      // Invalidate before overwriting an old body, so any partial write
      // recovers from the other slot. Publication is a single byte.
      writeIntegrations(target.fd, '?');
      fsyncSync(target.fd);
      verify();
      writeIntegrations(target.fd, '?' + body);
      ftruncateSync(target.fd, 1 + Buffer.byteLength(body));
      fsyncSync(target.fd);
      verifyOwner();
      verify();
      requirePrior();
      if (integrationsContents(target) !== '?' + body) unavailable();
      // The final descriptor checks and readback can exhaust the deadline.
      verifyOwner();
      writeIntegrations(target.fd, '!');
      this.known = next;
      fsyncSync(target.fd);
      if (integrationsContents(target) !== '!' + body) unavailable();
      if (
        !isDeepStrictEqual(
          next,
          latest(integrationsContents(a), integrationsContents(b), this.digest),
        )
      )
        unavailable();
    });
  }
}
