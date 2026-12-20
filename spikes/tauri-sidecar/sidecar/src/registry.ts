import { MAX_ID_BYTES, MAX_LIVE_REQUESTS, ProtocolError } from './protocol.js';

export class RequestRegistry {
  private readonly active = new Set<string>();

  begin(requestId: string): void {
    if (
      Buffer.byteLength(requestId) === 0 ||
      Buffer.byteLength(requestId) > MAX_ID_BYTES
    ) {
      throw new ProtocolError('request-id');
    }
    if (this.active.has(requestId)) throw new ProtocolError('duplicate-id');
    if (this.active.size >= MAX_LIVE_REQUESTS) {
      throw new ProtocolError('request-capacity');
    }
    this.active.add(requestId);
  }

  finish(requestId: string): boolean {
    return this.active.delete(requestId);
  }

  clear(): void {
    this.active.clear();
  }

  get size(): number {
    return this.active.size;
  }
}
