import { createHmac, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { openCurrentSchemaReadOnly } from '../db/openAtPath';
import { AppError } from '../error';
import {
  acquireProfileOwnership,
  createProfileSnapshot,
} from '../db/profileSnapshot';
import {
  createReadModelRoutes,
  READ_MODEL_ROUTE_CHANNELS,
  type ReadModelRouteChannel,
  type ReadModelRoutes,
} from '../ipc/readModelRoutes';

export const READ_MODEL_PROTOCOL_VERSION = 1;
export const READ_MODEL_MAX_FRAME_BYTES = 64 * 1024;
export const READ_MODEL_MAX_BUFFER_BYTES = 128 * 1024;
export const READ_MODEL_MAX_REQUEST_ID_BYTES = 128;
export const READ_MODEL_MAX_LIVE_REQUESTS = 32;
export const READ_MODEL_MAX_REQUESTS_PER_GENERATION = 4_096;

const AUTH_TAG_BYTES = 32;
const LENGTH_BYTES = 4;
const MAX_BOOTSTRAP_PATH_BYTES = 4 * 1024;

export interface ReadModelBootstrap {
  version: 1;
  generation: number;
  keyBase64: string;
  sourceProfileRoot: string;
  destinationParent: string;
  smokeHoldMs: number;
  smokeStartupHoldMs: number;
  smokeSnapshotHoldMs: number;
}

export interface ReadModelFrame {
  version: 1;
  generation: number;
  sequence: number;
  requestId: string;
  kind:
    'ready' | 'request' | 'response' | 'error' | 'shutdown' | 'shutdown_ack';
  payload: unknown;
}

export class ReadModelProtocolError extends Error {
  constructor(readonly category: string) {
    super(`read-model protocol rejected (${category})`);
    this.name = 'ReadModelProtocolError';
  }
}

function assertPositiveInteger(value: unknown, category: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new ReadModelProtocolError(category);
  }
  return value as number;
}

function assertExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  category: string,
): void {
  const keys = Object.keys(value);
  if (
    keys.length !== expected.length ||
    keys.some((key) => !expected.includes(key))
  ) {
    throw new ReadModelProtocolError(category);
  }
}

function encodeLengthPrefixed(payload: Buffer): Buffer {
  if (payload.length === 0 || payload.length > READ_MODEL_MAX_FRAME_BYTES) {
    throw new ReadModelProtocolError('frame-size');
  }
  const prefix = Buffer.allocUnsafe(LENGTH_BYTES);
  prefix.writeUInt32BE(payload.length);
  return Buffer.concat([prefix, payload]);
}

function validateFrame(value: unknown): ReadModelFrame {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ReadModelProtocolError('frame-shape');
  }
  const frame = value as Record<string, unknown>;
  assertExactKeys(
    frame,
    ['version', 'generation', 'sequence', 'requestId', 'kind', 'payload'],
    'frame-fields',
  );
  if (frame.version !== READ_MODEL_PROTOCOL_VERSION) {
    throw new ReadModelProtocolError('version');
  }
  assertPositiveInteger(frame.generation, 'generation');
  assertPositiveInteger(frame.sequence, 'sequence');
  if (
    typeof frame.requestId !== 'string' ||
    Buffer.byteLength(frame.requestId) === 0 ||
    Buffer.byteLength(frame.requestId) > READ_MODEL_MAX_REQUEST_ID_BYTES
  ) {
    throw new ReadModelProtocolError('request-id');
  }
  if (
    ![
      'ready',
      'request',
      'response',
      'error',
      'shutdown',
      'shutdown_ack',
    ].includes(String(frame.kind))
  ) {
    throw new ReadModelProtocolError('kind');
  }
  return frame as unknown as ReadModelFrame;
}

export function decodeReadModelBootstrap(payload: Buffer): ReadModelBootstrap {
  let value: unknown;
  try {
    value = JSON.parse(payload.toString('utf8'));
  } catch {
    throw new ReadModelProtocolError('bootstrap-json');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ReadModelProtocolError('bootstrap-shape');
  }
  const bootstrap = value as Record<string, unknown>;
  assertExactKeys(
    bootstrap,
    [
      'version',
      'generation',
      'keyBase64',
      'sourceProfileRoot',
      'destinationParent',
      'smokeHoldMs',
      'smokeStartupHoldMs',
      'smokeSnapshotHoldMs',
    ],
    'bootstrap-fields',
  );
  if (
    bootstrap.version !== READ_MODEL_PROTOCOL_VERSION ||
    typeof bootstrap.keyBase64 !== 'string' ||
    Buffer.from(bootstrap.keyBase64, 'base64').length !== AUTH_TAG_BYTES ||
    typeof bootstrap.sourceProfileRoot !== 'string' ||
    Buffer.byteLength(bootstrap.sourceProfileRoot) === 0 ||
    Buffer.byteLength(bootstrap.sourceProfileRoot) > MAX_BOOTSTRAP_PATH_BYTES ||
    bootstrap.sourceProfileRoot.includes('\0') ||
    typeof bootstrap.destinationParent !== 'string' ||
    Buffer.byteLength(bootstrap.destinationParent) === 0 ||
    Buffer.byteLength(bootstrap.destinationParent) > MAX_BOOTSTRAP_PATH_BYTES ||
    bootstrap.destinationParent.includes('\0') ||
    !Number.isSafeInteger(bootstrap.smokeHoldMs) ||
    (bootstrap.smokeHoldMs as number) < 0 ||
    (bootstrap.smokeHoldMs as number) > 1_000 ||
    !Number.isSafeInteger(bootstrap.smokeStartupHoldMs) ||
    (bootstrap.smokeStartupHoldMs as number) < 0 ||
    (bootstrap.smokeStartupHoldMs as number) > 1_000 ||
    !Number.isSafeInteger(bootstrap.smokeSnapshotHoldMs) ||
    (bootstrap.smokeSnapshotHoldMs as number) < 0 ||
    (bootstrap.smokeSnapshotHoldMs as number) > 1_000
  ) {
    throw new ReadModelProtocolError('bootstrap');
  }
  assertPositiveInteger(bootstrap.generation, 'generation');
  return bootstrap as unknown as ReadModelBootstrap;
}

export function encodeReadModelFrame(
  frame: ReadModelFrame,
  key: Buffer,
): Buffer {
  if (key.length !== AUTH_TAG_BYTES) {
    throw new ReadModelProtocolError('key-size');
  }
  const body = Buffer.from(JSON.stringify(validateFrame(frame)), 'utf8');
  const tag = createHmac('sha256', key).update(body).digest();
  return encodeLengthPrefixed(Buffer.concat([tag, body]));
}

export class ReadModelFrameDecoder {
  private buffer = Buffer.alloc(0);
  private nextSequence: number;

  constructor(
    private readonly key: Buffer,
    private readonly generation: number,
    nextSequence = 1,
  ) {
    if (key.length !== AUTH_TAG_BYTES) {
      throw new ReadModelProtocolError('key-size');
    }
    assertPositiveInteger(generation, 'generation');
    this.nextSequence = assertPositiveInteger(nextSequence, 'sequence');
  }

  push(chunk: Buffer): ReadModelFrame[] {
    if (!Buffer.isBuffer(chunk)) throw new ReadModelProtocolError('chunk-type');
    if (this.buffer.length + chunk.length > READ_MODEL_MAX_BUFFER_BYTES) {
      throw new ReadModelProtocolError('buffer-size');
    }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const frames: ReadModelFrame[] = [];
    while (this.buffer.length >= LENGTH_BYTES) {
      const length = this.buffer.readUInt32BE(0);
      if (length === 0 || length > READ_MODEL_MAX_FRAME_BYTES) {
        throw new ReadModelProtocolError('frame-size');
      }
      if (this.buffer.length < LENGTH_BYTES + length) break;
      const payload = this.buffer.subarray(LENGTH_BYTES, LENGTH_BYTES + length);
      this.buffer = this.buffer.subarray(LENGTH_BYTES + length);
      frames.push(this.decodePayload(payload));
    }
    return frames;
  }

  finish(): void {
    if (this.buffer.length !== 0) {
      throw new ReadModelProtocolError('truncated-frame');
    }
  }

  private decodePayload(payload: Buffer): ReadModelFrame {
    if (payload.length <= AUTH_TAG_BYTES) {
      throw new ReadModelProtocolError('frame-size');
    }
    const supplied = payload.subarray(0, AUTH_TAG_BYTES);
    const body = payload.subarray(AUTH_TAG_BYTES);
    const expected = createHmac('sha256', this.key).update(body).digest();
    if (!timingSafeEqual(supplied, expected)) {
      throw new ReadModelProtocolError('authentication');
    }
    let value: unknown;
    try {
      value = JSON.parse(body.toString('utf8'));
    } catch {
      throw new ReadModelProtocolError('frame-json');
    }
    const frame = validateFrame(value);
    if (frame.generation !== this.generation) {
      throw new ReadModelProtocolError('generation');
    }
    if (frame.sequence !== this.nextSequence) {
      throw new ReadModelProtocolError('sequence');
    }
    this.nextSequence += 1;
    return frame;
  }
}

export function parseReadModelRequest(payload: unknown): {
  route: ReadModelRouteChannel;
  request: unknown;
} {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload)
  ) {
    throw new ReadModelProtocolError('request-shape');
  }
  const request = payload as Record<string, unknown>;
  assertExactKeys(request, ['route', 'request'], 'request-fields');
  if (
    typeof request.route !== 'string' ||
    !READ_MODEL_ROUTE_CHANNELS.includes(request.route as ReadModelRouteChannel)
  ) {
    throw new ReadModelProtocolError('unknown-route');
  }
  return {
    route: request.route as ReadModelRouteChannel,
    // JSON has no `undefined`; the two void routes use `null` on the wire and
    // recover the frozen Electron request shape before entering shared handlers.
    request:
      (request.route === 'app:ping' || request.route === 'project:list') &&
      request.request === null
        ? undefined
        : request.request,
  };
}

export function claimReadModelRequestId(
  seen: Set<string>,
  requestId: string,
): void {
  if (seen.has(requestId)) throw new ReadModelProtocolError('duplicate-id');
  if (seen.size >= READ_MODEL_MAX_REQUESTS_PER_GENERATION) {
    throw new ReadModelProtocolError('request-capacity');
  }
  seen.add(requestId);
}

export interface ReadModelSidecarSession {
  routes: ReadModelRoutes;
  exclusiveOwnership: boolean;
  close(): Promise<void>;
}

export async function openReadModelSidecarSession(
  sourceProfileRoot: string,
  destinationParent: string,
  ownerId: string,
  snapshotHoldMs = 0,
): Promise<ReadModelSidecarSession> {
  const snapshot = await createProfileSnapshot({
    sourceProfileRoot,
    destinationParent,
    ownerId,
    beforeBackup:
      snapshotHoldMs > 0
        ? async () => {
            await writeFile(join(destinationParent, 'snapshot-phase'), '1', {
              flag: 'wx',
              mode: 0o600,
            });
            await new Promise((resolve) => setTimeout(resolve, snapshotHoldMs));
          }
        : undefined,
  });
  let database;
  try {
    database = openCurrentSchemaReadOnly(snapshot.databasePath);
  } catch (error) {
    await snapshot.release();
    throw error;
  }
  let exclusiveOwnership = false;
  try {
    const duplicate = await acquireProfileOwnership(
      snapshot.profileRoot,
      'duplicate-smoke-owner',
    );
    await duplicate.release();
  } catch (error) {
    exclusiveOwnership = error instanceof AppError && error.code === 'conflict';
  }
  if (!exclusiveOwnership) {
    await database.destroy();
    await snapshot.release();
    throw new AppError('conflict', 'Profile ownership proof failed.');
  }
  const routes = createReadModelRoutes({
    ping: () => 'ok',
    projects: new ProjectsRepo(database),
    workspaces: new WorkspacesRepo(database),
  });
  return {
    routes,
    exclusiveOwnership,
    async close() {
      await database.destroy();
      await snapshot.release();
    },
  };
}

function contentFreeError(error: unknown): unknown {
  if (error instanceof AppError) return error.toJSON();
  const candidate = error as {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
  if (
    candidate?.code === 'invalid_input' &&
    candidate.message === 'invalid read-model request'
  ) {
    return {
      __appError: true,
      code: 'invalid_input',
      message: 'invalid read-model request',
    };
  }
  if (
    candidate?.code === 'conflict' &&
    candidate.message === 'Database migration is required.' &&
    (candidate.details as { category?: unknown })?.category ===
      'migration_required'
  ) {
    return {
      __appError: true,
      code: 'conflict',
      message: 'Database migration is required.',
      details: { category: 'migration_required' },
    };
  }
  const category =
    error instanceof ReadModelProtocolError ? error.category : 'request-failed';
  return {
    __appError: true,
    code: 'internal',
    message: 'read-model request failed',
    details: { category },
  };
}

export async function runReadModelSidecar(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<void> {
  let bootstrap: ReadModelBootstrap | undefined;
  let decoder: ReadModelFrameDecoder | undefined;
  let session: ReadModelSidecarSession | undefined;
  let buffer = Buffer.alloc(0);
  let outgoingSequence = 1;
  const seen = new Set<string>();

  const write = (
    requestId: string,
    kind: ReadModelFrame['kind'],
    payload: unknown,
  ) => {
    if (!bootstrap) throw new ReadModelProtocolError('not-ready');
    const key = Buffer.from(bootstrap.keyBase64, 'base64');
    output.write(
      encodeReadModelFrame(
        {
          version: READ_MODEL_PROTOCOL_VERSION,
          generation: bootstrap.generation,
          sequence: outgoingSequence++,
          requestId,
          kind,
          payload,
        },
        key,
      ),
    );
  };

  for await (const rawChunk of input) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    if (!bootstrap) {
      if (buffer.length + chunk.length > READ_MODEL_MAX_BUFFER_BYTES) {
        throw new ReadModelProtocolError('buffer-size');
      }
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < LENGTH_BYTES) continue;
      const length = buffer.readUInt32BE(0);
      if (length === 0 || length > READ_MODEL_MAX_FRAME_BYTES) {
        throw new ReadModelProtocolError('frame-size');
      }
      if (buffer.length < LENGTH_BYTES + length) continue;
      bootstrap = decodeReadModelBootstrap(
        buffer.subarray(LENGTH_BYTES, LENGTH_BYTES + length),
      );
      const trailing = buffer.subarray(LENGTH_BYTES + length);
      buffer = Buffer.alloc(0);
      if (bootstrap.smokeStartupHoldMs > 0) {
        await writeFile(
          join(bootstrap.destinationParent, 'startup-phase'),
          '1',
          { flag: 'wx', mode: 0o600 },
        );
        await new Promise((resolve) =>
          setTimeout(resolve, bootstrap!.smokeStartupHoldMs),
        );
      }
      session = await openReadModelSidecarSession(
        bootstrap.sourceProfileRoot,
        bootstrap.destinationParent,
        `generation-${bootstrap.generation}`,
        bootstrap.smokeSnapshotHoldMs,
      );
      decoder = new ReadModelFrameDecoder(
        Buffer.from(bootstrap.keyBase64, 'base64'),
        bootstrap.generation,
      );
      write('ready', 'ready', {
        protocolVersion: READ_MODEL_PROTOCOL_VERSION,
        nodeVersion: process.version,
        nodeModuleAbi: process.versions.modules,
        architecture: process.arch,
        routes: READ_MODEL_ROUTE_CHANNELS.length,
        exclusiveOwnership: session.exclusiveOwnership,
      });
      if (trailing.length === 0) continue;
      for (const frame of decoder.push(trailing)) {
        await handle(frame);
        if (!session) return;
      }
      continue;
    }
    for (const frame of decoder!.push(chunk)) {
      await handle(frame);
      if (!session) return;
    }
  }
  decoder?.finish();
  await session?.close();

  async function handle(frame: ReadModelFrame): Promise<void> {
    if (frame.kind === 'shutdown') {
      await session!.close();
      session = undefined;
      seen.clear();
      write(frame.requestId, 'shutdown_ack', { stopped: true });
      return;
    }
    if (frame.kind !== 'request') {
      throw new ReadModelProtocolError('unexpected-kind');
    }
    claimReadModelRequestId(seen, frame.requestId);
    try {
      const { route, request } = parseReadModelRequest(frame.payload);
      if (
        bootstrap!.smokeHoldMs > 0 &&
        route === 'workspace:get' &&
        (request as { id?: unknown })?.id === 'workspace-archived'
      ) {
        await writeFile(
          join(bootstrap!.destinationParent, 'active-read-attempt'),
          '1',
          { flag: 'wx', mode: 0o600 },
        );
        await new Promise((resolve) =>
          setTimeout(resolve, bootstrap!.smokeHoldMs),
        );
      }
      const response = await session!.routes[route](request as never);
      write(frame.requestId, 'response', response);
    } catch (error) {
      write(frame.requestId, 'error', contentFreeError(error));
    }
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runReadModelSidecar().catch(() => {
    process.stderr.write('read-model sidecar failed\n');
    process.exitCode = 70;
  });
}
