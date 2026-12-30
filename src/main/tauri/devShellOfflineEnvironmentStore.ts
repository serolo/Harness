// Private sample IDs only. No Settings or MCP schema accepts ownership here.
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
import { readOfflineEnvironmentPins } from './devShellWorkspaceReview';

const MAX_SLOT_BYTES = 1024;
export const MAX_ENVIRONMENT_REVISION = 1_000_000;
const MAX_ROWS = 4;
const MAX_SERVERS = 2;
const MAX_ARGUMENTS = 4;
const MAX_VALUE_ID = 3;
const MAX_ARGUMENT_ID = 3;
type Pairs = [number, number][];
type Server = { server: number; args: number[]; env: Pairs };
export type EnvironmentSnapshot = {
  revision: number;
  env: Pairs;
  mcp: Server[];
};
type Identity = [number, number];
type Slot = { path: string; pin: Identity; fd: number };

function unavailable(): never {
  throw new AppError('conflict', 'Offline configuration is unavailable.');
}

export function environmentInteger(
  value: unknown,
  maximum: number,
  minimum = 0,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    Object.is(value, -0) ||
    value < minimum ||
    value > maximum
  )
    unavailable();
  return value;
}

// Read own data only. Never invoke iterators or getters on an incoming array.
function entries(value: unknown, maximum: number): unknown[] {
  if (
    types.isProxy(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > maximum ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    unavailable();
  const result: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    const field = Object.getOwnPropertyDescriptor(value, index);
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) unavailable();
    result.push(field.value);
  }
  return result;
}

export function environmentPairs(value: unknown): Pairs {
  const seen = new Set<number>();
  return entries(value, MAX_ROWS).map((row) => {
    const pair = entries(row, 2);
    const key = environmentInteger(pair[0], MAX_ROWS, 1);
    if (seen.has(key)) unavailable();
    seen.add(key);
    return [key, environmentInteger(pair[1], MAX_VALUE_ID, 1)];
  });
}

export function environmentServers(value: unknown): Server[] {
  return entries(value, MAX_SERVERS).map((row) => {
    if (types.isProxy(row)) unavailable();
    const { server, args, env } = exact(row, 'server', 'args', 'env');
    return {
      server: environmentInteger(server, MAX_SERVERS, 1),
      args: entries(args, MAX_ARGUMENTS).map((arg) =>
        environmentInteger(arg, MAX_ARGUMENT_ID),
      ),
      env: environmentPairs(env),
    };
  });
}

function snapshot(value: unknown): EnvironmentSnapshot {
  if (types.isProxy(value)) unavailable();
  const { revision, env, mcp } = exact(value, 'revision', 'env', 'mcp');
  const result = {
    revision: environmentInteger(revision, MAX_ENVIRONMENT_REVISION),
    env: environmentPairs(env),
    mcp: environmentServers(mcp),
  };
  if (!revision && (result.env.length || result.mcp.length)) unavailable();
  return result;
}

// A whole-collection save must change exactly one sibling. Reset is the only
// transition permitted to replace both, and saving an unchanged state fails.
export function environmentSuccessor(
  current: EnvironmentSnapshot,
  next: EnvironmentSnapshot,
) {
  if (
    current.revision >= MAX_ENVIRONMENT_REVISION ||
    next.revision !== current.revision + 1
  )
    return false;
  const sameEnv = isDeepStrictEqual(current.env, next.env);
  const sameMcp = isDeepStrictEqual(current.mcp, next.mcp);
  return (
    sameEnv !== sameMcp ||
    (!sameEnv && !sameMcp && !next.env.length && !next.mcp.length)
  );
}

function encodeEnvironment(launch: string, state: EnvironmentSnapshot) {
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
  const { revision, env, mcp } = JSON.parse(text.slice(1));
  const state = snapshot({ revision, env, mcp });
  if (
    !state.revision ||
    (state.revision % 2 === 1) !== odd ||
    text !== '!' + encodeEnvironment(launch, state)
  )
    unavailable();
  return state;
}

function latest(a: string, b: string, launch: string): EnvironmentSnapshot {
  const left = decode(a, launch, true);
  const right = decode(b, launch, false);
  const empty = { revision: 0, env: [], mcp: [] };
  if (!left && !right) {
    if (b) unavailable();
    return empty;
  }
  if (left?.revision === 1 && !environmentSuccessor(empty, left)) unavailable();
  if (left && right) {
    const [prior, current] =
      left.revision < right.revision ? [left, right] : [right, left];
    if (!environmentSuccessor(prior, current)) unavailable();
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

function environmentContents({ path, pin, fd }: Slot) {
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

function writeEnvironment(fd: number, value: string) {
  const bytes = Buffer.from(value);
  if (
    bytes.length > MAX_SLOT_BYTES ||
    writeSync(fd, bytes, 0, bytes.length, 0) !== bytes.length
  )
    unavailable();
}

export class DevShellOfflineEnvironmentStore {
  private known?: EnvironmentSnapshot;

  constructor(
    private readonly root: string,
    private readonly digest: string,
  ) {}

  private withFiles<T>(use: (a: Slot, b: Slot, verify: () => void) => T): T {
    try {
      const profile = join(this.root, 'runtime-profile');
      const pins = readOfflineEnvironmentPins(this.root, this.digest);
      const checkProfile = () => {
        if (realpathSync(profile) !== profile) unavailable();
        check(lstatSync(profile), pins.profile, true);
      };
      checkProfile();
      return withSlot(join(profile, '.tauri-environment-a'), pins.a, (a) =>
        withSlot(join(profile, '.tauri-environment-b'), pins.b, (b) => {
          const verify = () => {
            readOfflineEnvironmentPins(this.root, this.digest);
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

  read(): EnvironmentSnapshot {
    const state = this.withFiles((a, b) =>
      latest(environmentContents(a), environmentContents(b), this.digest),
    );
    if (this.known && !isDeepStrictEqual(state, this.known)) unavailable();
    this.known = structuredClone(state);
    return state;
  }

  commit(
    current: EnvironmentSnapshot,
    proposed: EnvironmentSnapshot,
    verifyOwner: () => void,
  ) {
    const prior = snapshot(current);
    const next = snapshot(proposed);
    if (
      !isDeepStrictEqual(prior, this.known) ||
      !environmentSuccessor(prior, next)
    )
      unavailable();
    const body = encodeEnvironment(this.digest, next);
    this.withFiles((a, b, verify) => {
      const requirePrior = () => {
        if (
          !isDeepStrictEqual(
            prior,
            latest(environmentContents(a), environmentContents(b), this.digest),
          )
        )
          unavailable();
      };
      requirePrior();
      const target = next.revision % 2 ? a : b;
      // Invalidate before overwriting an old body, so any partial write
      // recovers from the other slot. Publication is a single byte.
      writeEnvironment(target.fd, '?');
      fsyncSync(target.fd);
      verify();
      writeEnvironment(target.fd, '?' + body);
      ftruncateSync(target.fd, 1 + Buffer.byteLength(body));
      fsyncSync(target.fd);
      verifyOwner();
      verify();
      requirePrior();
      if (environmentContents(target) !== '?' + body) unavailable();
      // The final descriptor checks and readback can exhaust the deadline.
      verifyOwner();
      writeEnvironment(target.fd, '!');
      this.known = next;
      fsyncSync(target.fd);
      if (environmentContents(target) !== '!' + body) unavailable();
      if (
        !isDeepStrictEqual(
          next,
          latest(environmentContents(a), environmentContents(b), this.digest),
        )
      )
        unavailable();
    });
  }
}
