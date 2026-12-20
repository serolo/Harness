import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  BootstrapDecoder,
  FrameDecoder,
  MAX_BUFFER_BYTES,
  MAX_FRAME_BYTES,
  MAX_ID_BYTES,
  PROTOCOL_VERSION,
  encodeAuthenticatedFrame,
  encodeBootstrapFrame,
  type FrameBody,
} from './protocol';

const KEY = Buffer.from(
  '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
  'hex',
);

function body(overrides: Partial<FrameBody> = {}): FrameBody {
  return {
    version: PROTOCOL_VERSION,
    generation: 7,
    sequence: 1,
    requestId: 'request-1',
    kind: 'probe',
    payload: { text: 'synthetic-🙂-漢字', bytes: 'AAEC/w==' },
    ...overrides,
  };
}

function flipByte(value: Buffer, index: number): Buffer {
  const copy = Buffer.from(value);
  copy[index] ^= 0xff;
  return copy;
}

describe('authenticated sidecar protocol', () => {
  it('round-trips Unicode and binary-safe payloads', () => {
    const expected = body();
    const decoder = new FrameDecoder(KEY, {
      generation: expected.generation,
      nextSequence: expected.sequence,
    });

    expect(decoder.push(encodeAuthenticatedFrame(expected, KEY))).toEqual([
      expected,
    ]);
    expect(decoder.finish()).toBeUndefined();
  });

  it('buffers every possible split point without losing synchronization', () => {
    const expected = body();
    const encoded = encodeAuthenticatedFrame(expected, KEY);

    for (let split = 1; split < encoded.length; split += 1) {
      const decoder = new FrameDecoder(KEY, {
        generation: 7,
        nextSequence: 1,
      });
      expect(decoder.push(encoded.subarray(0, split))).toEqual([]);
      expect(decoder.push(encoded.subarray(split))).toEqual([expected]);
      expect(decoder.finish()).toBeUndefined();
    }
  });

  it('decodes coalesced frames and advances the expected sequence', () => {
    const first = body();
    const second = body({ sequence: 2, requestId: 'request-2' });
    const decoder = new FrameDecoder(KEY, {
      generation: 7,
      nextSequence: 1,
    });

    expect(
      decoder.push(
        Buffer.concat([
          encodeAuthenticatedFrame(first, KEY),
          encodeAuthenticatedFrame(second, KEY),
        ]),
      ),
    ).toEqual([first, second]);
  });

  it.each([
    ['authentication', (encoded: Buffer) => flipByte(encoded, 4)],
    [
      'body corruption',
      (encoded: Buffer) => flipByte(encoded, encoded.length - 1),
    ],
  ])('fails closed on %s without reflecting payload content', (_, mutate) => {
    const secretText = 'do-not-reflect-this-payload';
    const encoded = encodeAuthenticatedFrame(
      body({ payload: { text: secretText } }),
      KEY,
    );
    const decoder = new FrameDecoder(KEY, {
      generation: 7,
      nextSequence: 1,
    });

    expect(() => decoder.push(mutate(encoded))).toThrow();
    try {
      decoder.push(mutate(encoded));
    } catch (error) {
      expect(String(error)).not.toContain(secretText);
      expect(String(error)).not.toContain(KEY.toString('hex'));
    }
  });

  it.each([
    ['version', body({ version: PROTOCOL_VERSION + 1 })],
    ['generation', body({ generation: 8 })],
    ['sequence', body({ sequence: 2 })],
  ])('rejects an unexpected %s', (_, value) => {
    const decoder = new FrameDecoder(KEY, {
      generation: 7,
      nextSequence: 1,
    });
    expect(() => decoder.push(encodeAuthenticatedFrame(value, KEY))).toThrow();
  });

  it('rejects identifiers above the UTF-8 byte limit', () => {
    expect(Buffer.byteLength('é'.repeat(MAX_ID_BYTES / 2), 'utf8')).toBe(
      MAX_ID_BYTES,
    );
    expect(() =>
      encodeAuthenticatedFrame(
        body({ requestId: 'é'.repeat(MAX_ID_BYTES / 2 + 1) }),
        KEY,
      ),
    ).toThrow();
  });

  it('accepts the exact frame limit and rejects limit plus one', () => {
    const template = body({ payload: { data: '' } });
    const bodyBytes = Buffer.byteLength(JSON.stringify(template), 'utf8');
    const fillerBytes = MAX_FRAME_BYTES - 32 - bodyBytes;
    const atLimit = body({ payload: { data: 'x'.repeat(fillerBytes) } });

    expect(encodeAuthenticatedFrame(atLimit, KEY)).toHaveLength(
      MAX_FRAME_BYTES + 4,
    );
    expect(() =>
      encodeAuthenticatedFrame(
        body({ payload: { data: 'x'.repeat(fillerBytes + 1) } }),
        KEY,
      ),
    ).toThrow();
  });

  it('rejects a declared frame above the limit before allocating its body', () => {
    const declaredOversize = Buffer.alloc(4);
    declaredOversize.writeUInt32BE(MAX_FRAME_BYTES + 1);
    const decoder = new FrameDecoder(KEY);

    expect(() => decoder.push(declaredOversize)).toThrow();
  });

  it('bounds aggregate undecoded input', () => {
    const partial = Buffer.alloc(MAX_BUFFER_BYTES + 1);
    partial.writeUInt32BE(MAX_FRAME_BYTES);
    const decoder = new FrameDecoder(KEY);

    expect(() => decoder.push(partial)).toThrow();
  });

  it('rejects truncated EOF instead of accepting a partial frame', () => {
    const encoded = encodeAuthenticatedFrame(body(), KEY);
    const decoder = new FrameDecoder(KEY);
    expect(decoder.push(encoded.subarray(0, encoded.length - 1))).toEqual([]);
    expect(() => decoder.finish()).toThrow();
  });

  it('has a deterministic HMAC envelope independent of the decoder', () => {
    const expected = body();
    const encoded = encodeAuthenticatedFrame(expected, KEY);
    const declaredLength = encoded.readUInt32BE(0);
    const mac = encoded.subarray(4, 36);
    const canonicalBody = encoded.subarray(36);

    expect(declaredLength).toBe(encoded.length - 4);
    expect(mac).toEqual(
      createHmac('sha256', KEY).update(canonicalBody).digest(),
    );
    expect(JSON.parse(canonicalBody.toString('utf8'))).toEqual(expected);
  });

  it('matches the committed cross-language golden vector', () => {
    const vector = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL('../../fixtures/protocol-vectors.json', import.meta.url),
        ),
        'utf8',
      ),
    ) as {
      keyBase64: string;
      body: FrameBody;
      encodedBase64: string;
    };

    const key = Buffer.from(vector.keyBase64, 'base64');
    expect(encodeAuthenticatedFrame(vector.body, key).toString('base64')).toBe(
      vector.encodedBase64,
    );
    const decoder = new FrameDecoder(key, {
      generation: vector.body.generation,
      nextSequence: vector.body.sequence,
    });
    expect(decoder.push(Buffer.from(vector.encodedBase64, 'base64'))).toEqual([
      vector.body,
    ]);
  });
});

describe('private bootstrap framing', () => {
  it('buffers a split bootstrap and returns the fixed launch data once', () => {
    const expected = {
      generation: 9,
      keyBase64: KEY.toString('base64'),
      tempRoot: '/tmp/synthetic-sidecar-root',
    };
    const encoded = encodeBootstrapFrame(expected);
    const decoder = new BootstrapDecoder();

    expect(decoder.push(encoded.subarray(0, 3))).toEqual([]);
    expect(decoder.push(encoded.subarray(3))).toEqual([expected]);
    expect(decoder.finish()).toBeUndefined();
  });

  it('rejects invalid key material and trailing partial bootstrap data', () => {
    expect(() =>
      encodeBootstrapFrame({
        generation: 1,
        keyBase64: Buffer.alloc(31).toString('base64'),
        tempRoot: '/tmp/synthetic',
      }),
    ).toThrow();

    const decoder = new BootstrapDecoder();
    expect(decoder.push(Buffer.from([0, 0, 0, 8, 1, 2]))).toEqual([]);
    expect(() => decoder.finish()).toThrow();
  });

  it('rejects unknown bootstrap fields instead of widening the launch authority', () => {
    const payload = Buffer.from(
      JSON.stringify({
        generation: 1,
        keyBase64: KEY.toString('base64'),
        tempRoot: '/tmp/synthetic',
        executable: '/unreviewed/runtime',
      }),
    );
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32BE(payload.length);

    expect(() =>
      new BootstrapDecoder().push(Buffer.concat([prefix, payload])),
    ).toThrow();
  });
});
