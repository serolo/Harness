import { createHmac, timingSafeEqual } from 'node:crypto';

export const PROTOCOL_VERSION = 1;
export const MAX_FRAME_BYTES = 64 * 1024;
export const MAX_BUFFER_BYTES = 128 * 1024;
export const MAX_ID_BYTES = 128;
export const MAX_LIVE_REQUESTS = 32;
export const AUTH_TAG_BYTES = 32;

const LENGTH_BYTES = 4;
const MAX_KIND_BYTES = 32;
const FRAME_KINDS = new Set([
  'ready',
  'request',
  'response',
  'error',
  'shutdown',
  'shutdown_ack',
  'probe',
  'stream_chunk',
  'stream_start',
  'stream_credit',
  'stream_end',
  'stream_cancel',
]);

export interface Bootstrap {
  version?: number;
  generation: number;
  keyBase64: string;
  tempRoot: string;
}

export interface FrameBody {
  version: number;
  generation: number;
  sequence: number;
  requestId: string;
  kind: string;
  payload: unknown;
}

export class ProtocolError extends Error {
  constructor(readonly category: string) {
    super(`sidecar protocol rejected (${category})`);
    this.name = 'ProtocolError';
  }
}

function encodeLengthPrefixed(payload: Buffer): Buffer {
  if (payload.length === 0 || payload.length > MAX_FRAME_BYTES) {
    throw new ProtocolError('frame-size');
  }
  const prefix = Buffer.allocUnsafe(LENGTH_BYTES);
  prefix.writeUInt32BE(payload.length);
  return Buffer.concat([prefix, payload]);
}

function validateSafeInteger(value: unknown, category: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new ProtocolError(category);
  }
  return value as number;
}

function validateFrameBody(value: unknown): FrameBody {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ProtocolError('body-shape');
  }
  const candidate = value as Record<string, unknown>;
  const expectedKeys = [
    'version',
    'generation',
    'sequence',
    'requestId',
    'kind',
    'payload',
  ];
  if (
    Object.keys(candidate).length !== expectedKeys.length ||
    expectedKeys.some((key) => !(key in candidate))
  ) {
    throw new ProtocolError('body-fields');
  }
  if (candidate.version !== PROTOCOL_VERSION) {
    throw new ProtocolError('version');
  }
  validateSafeInteger(candidate.generation, 'generation');
  validateSafeInteger(candidate.sequence, 'sequence');
  if (
    typeof candidate.requestId !== 'string' ||
    Buffer.byteLength(candidate.requestId) === 0 ||
    Buffer.byteLength(candidate.requestId) > MAX_ID_BYTES
  ) {
    throw new ProtocolError('request-id');
  }
  if (
    typeof candidate.kind !== 'string' ||
    Buffer.byteLength(candidate.kind) > MAX_KIND_BYTES ||
    !FRAME_KINDS.has(candidate.kind)
  ) {
    throw new ProtocolError('kind');
  }
  return candidate as unknown as FrameBody;
}

function assertKey(key: Buffer): void {
  if (key.length !== AUTH_TAG_BYTES) throw new ProtocolError('key-size');
}

export function encodeBootstrapFrame(bootstrap: Bootstrap): Buffer {
  if (
    (bootstrap.version !== undefined &&
      bootstrap.version !== PROTOCOL_VERSION) ||
    !Number.isSafeInteger(bootstrap.generation) ||
    bootstrap.generation < 1 ||
    Buffer.from(bootstrap.keyBase64, 'base64').length !== AUTH_TAG_BYTES ||
    bootstrap.tempRoot.length === 0 ||
    bootstrap.tempRoot.includes('\0')
  ) {
    throw new ProtocolError('bootstrap');
  }
  return encodeLengthPrefixed(Buffer.from(JSON.stringify(bootstrap), 'utf8'));
}

export function encodeAuthenticatedFrame(body: FrameBody, key: Buffer): Buffer {
  assertKey(key);
  const validated = validateFrameBody(body);
  const bodyBytes = Buffer.from(JSON.stringify(validated), 'utf8');
  const mac = createHmac('sha256', key).update(bodyBytes).digest();
  return encodeLengthPrefixed(Buffer.concat([mac, bodyBytes]));
}

abstract class LengthPrefixedDecoder<T> {
  private buffer = Buffer.alloc(0);

  push(chunk: Buffer): T[] {
    if (!Buffer.isBuffer(chunk)) throw new ProtocolError('chunk-type');
    if (this.buffer.length + chunk.length > MAX_BUFFER_BYTES) {
      throw new ProtocolError('buffer-size');
    }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const values: T[] = [];
    while (this.buffer.length >= LENGTH_BYTES) {
      const length = this.buffer.readUInt32BE(0);
      if (length === 0 || length > MAX_FRAME_BYTES) {
        throw new ProtocolError('frame-size');
      }
      const frameLength = LENGTH_BYTES + length;
      if (this.buffer.length < frameLength) break;
      const payload = this.buffer.subarray(LENGTH_BYTES, frameLength);
      this.buffer = this.buffer.subarray(frameLength);
      values.push(this.decodePayload(payload));
    }
    return values;
  }

  finish(): void {
    if (this.buffer.length !== 0) throw new ProtocolError('truncated-frame');
  }

  protected abstract decodePayload(payload: Buffer): T;
}

export class BootstrapDecoder extends LengthPrefixedDecoder<Bootstrap> {
  protected decodePayload(payload: Buffer): Bootstrap {
    let value: unknown;
    try {
      value = JSON.parse(payload.toString('utf8'));
    } catch {
      throw new ProtocolError('bootstrap-json');
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ProtocolError('bootstrap-shape');
    }
    const candidate = value as Record<string, unknown>;
    const allowedKeys = new Set([
      'version',
      'generation',
      'keyBase64',
      'tempRoot',
    ]);
    if (
      ![3, 4].includes(Object.keys(candidate).length) ||
      Object.keys(candidate).some((key) => !allowedKeys.has(key)) ||
      (candidate.version !== undefined &&
        candidate.version !== PROTOCOL_VERSION) ||
      !Number.isSafeInteger(candidate.generation) ||
      (candidate.generation as number) < 1 ||
      typeof candidate.keyBase64 !== 'string' ||
      Buffer.from(candidate.keyBase64, 'base64').length !== AUTH_TAG_BYTES ||
      typeof candidate.tempRoot !== 'string' ||
      candidate.tempRoot.length === 0 ||
      candidate.tempRoot.includes('\0')
    ) {
      throw new ProtocolError('bootstrap-fields');
    }
    return candidate as unknown as Bootstrap;
  }
}

export class FrameDecoder extends LengthPrefixedDecoder<FrameBody> {
  private nextSequence: number;
  private readonly generation: number;

  constructor(
    private readonly key: Buffer,
    options: { generation?: number; nextSequence?: number } | number = {},
  ) {
    super();
    assertKey(key);
    this.generation = validateSafeInteger(
      typeof options === 'number' ? options : (options.generation ?? 1),
      'generation',
    );
    this.nextSequence = validateSafeInteger(
      typeof options === 'number' ? 1 : (options.nextSequence ?? 1),
      'sequence',
    );
  }

  protected decodePayload(payload: Buffer): FrameBody {
    if (payload.length <= AUTH_TAG_BYTES) throw new ProtocolError('frame-size');
    const suppliedMac = payload.subarray(0, AUTH_TAG_BYTES);
    const bodyBytes = payload.subarray(AUTH_TAG_BYTES);
    const expectedMac = createHmac('sha256', this.key)
      .update(bodyBytes)
      .digest();
    if (!timingSafeEqual(suppliedMac, expectedMac)) {
      throw new ProtocolError('authentication');
    }
    let value: unknown;
    try {
      value = JSON.parse(bodyBytes.toString('utf8'));
    } catch {
      throw new ProtocolError('body-json');
    }
    const frame = validateFrameBody(value);
    if (frame.generation !== this.generation) {
      throw new ProtocolError('generation');
    }
    if (frame.sequence !== this.nextSequence) {
      throw new ProtocolError('sequence');
    }
    this.nextSequence += 1;
    return frame;
  }
}
