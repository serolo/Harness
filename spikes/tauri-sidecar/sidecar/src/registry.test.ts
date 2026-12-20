import { describe, expect, it } from 'vitest';

import { MAX_LIVE_REQUESTS } from './protocol';
import { RequestRegistry } from './registry';

describe('sidecar request registry', () => {
  it('reserves an id until its exact terminal path releases it', () => {
    const registry = new RequestRegistry();
    registry.begin('request-1');

    expect(() => registry.begin('request-1')).toThrow();
    expect(registry.finish('request-1')).toBe(true);
    expect(registry.finish('request-1')).toBe(false);
    expect(() => registry.begin('request-1')).not.toThrow();
  });

  it('enforces live capacity before accepting another request', () => {
    const registry = new RequestRegistry();
    for (let index = 0; index < MAX_LIVE_REQUESTS; index += 1) {
      registry.begin(`request-${index}`);
    }

    expect(registry.size).toBe(MAX_LIVE_REQUESTS);
    expect(() => registry.begin('one-too-many')).toThrow();
    expect(registry.size).toBe(MAX_LIVE_REQUESTS);
  });

  it('clears all ownership on generation teardown', () => {
    const registry = new RequestRegistry();
    registry.begin('request-1');
    registry.begin('request-2');

    registry.clear();

    expect(registry.size).toBe(0);
    expect(() => registry.begin('request-1')).not.toThrow();
  });
});
