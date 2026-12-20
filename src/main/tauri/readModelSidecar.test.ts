import { Buffer } from 'node:buffer';

import { describe, expect, it } from 'vitest';

import {
  decodeReadModelBootstrap,
  claimReadModelRequestId,
  encodeReadModelFrame,
  parseReadModelRequest,
  READ_MODEL_MAX_BUFFER_BYTES,
  ReadModelFrameDecoder,
  type ReadModelFrame,
  type ReadModelProtocolError,
} from './readModelSidecar';

const key = Buffer.alloc(32, 7);

function frame(overrides: Partial<ReadModelFrame> = {}): ReadModelFrame {
  return {
    version: 1,
    generation: 3,
    sequence: 1,
    requestId: 'request-1',
    kind: 'request',
    payload: { route: 'app:ping', request: undefined },
    ...overrides,
  };
}

describe('read-model sidecar protocol', () => {
  it('rejects reuse of a completed request id for the generation', () => {
    const seen = new Set<string>();
    claimReadModelRequestId(seen, 'request-1');
    expect(() => claimReadModelRequestId(seen, 'request-1')).toThrow(
      expect.objectContaining<Partial<ReadModelProtocolError>>({
        category: 'duplicate-id',
      }),
    );
  });

  it('round-trips authenticated frames across fragmented input', () => {
    const encoded = encodeReadModelFrame(frame(), key);
    const decoder = new ReadModelFrameDecoder(key, 3);

    expect(decoder.push(encoded.subarray(0, 9))).toEqual([]);
    expect(decoder.push(encoded.subarray(9))).toEqual([frame()]);
    expect(() => decoder.finish()).not.toThrow();
  });

  it.each([
    [
      'authentication',
      () => {
        const encoded = encodeReadModelFrame(frame(), key);
        encoded[8] ^= 1;
        return new ReadModelFrameDecoder(key, 3).push(encoded);
      },
    ],
    [
      'generation',
      () =>
        new ReadModelFrameDecoder(key, 4).push(
          encodeReadModelFrame(frame(), key),
        ),
    ],
    [
      'sequence',
      () =>
        new ReadModelFrameDecoder(key, 3, 2).push(
          encodeReadModelFrame(frame(), key),
        ),
    ],
    [
      'buffer-size',
      () =>
        new ReadModelFrameDecoder(key, 3).push(
          Buffer.alloc(READ_MODEL_MAX_BUFFER_BYTES + 1),
        ),
    ],
  ])('rejects %s failures without frame content', (category, operation) => {
    expect(operation).toThrowError(
      expect.objectContaining<Partial<ReadModelProtocolError>>({ category }),
    );
  });

  it('requires an exact private bootstrap shape', () => {
    const valid = {
      version: 1,
      generation: 1,
      keyBase64: key.toString('base64'),
      sourceProfileRoot: '/private/synthetic/source',
      destinationParent: '/private/synthetic/destination',
      smokeHoldMs: 0,
      smokeStartupHoldMs: 0,
      smokeSnapshotHoldMs: 0,
    };
    expect(
      decodeReadModelBootstrap(Buffer.from(JSON.stringify(valid))),
    ).toEqual(valid);
    expect(() =>
      decodeReadModelBootstrap(
        Buffer.from(JSON.stringify({ ...valid, profileDiscovery: true })),
      ),
    ).toThrowError(expect.objectContaining({ category: 'bootstrap-fields' }));
  });

  it('exposes exactly the four routes and rejects generic fallbacks', () => {
    expect(
      parseReadModelRequest({ route: 'app:ping', request: undefined }),
    ).toEqual({
      route: 'app:ping',
      request: undefined,
    });
    for (const route of ['db:query', 'workspace:archive', '', 'app:ping:any']) {
      expect(() =>
        parseReadModelRequest({ route, request: undefined }),
      ).toThrowError(expect.objectContaining({ category: 'unknown-route' }));
    }
    expect(() =>
      parseReadModelRequest({
        route: 'app:ping',
        request: undefined,
        path: '/private',
      }),
    ).toThrowError(expect.objectContaining({ category: 'request-fields' }));
  });
});
