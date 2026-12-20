import { describe, expect, it, vi } from 'vitest';
import {
  assertListeners,
  assertElectronProof,
  closeApplication,
} from './electron.mjs';

describe('Electron reference isolation', () => {
  const listeners = 'p991\nn127.0.0.1:50123\nn127.0.0.1:58900\n';
  it('requires two different loopback-only automation ports', () => {
    expect(() => assertListeners(listeners)).not.toThrow();
    for (const output of [
      '',
      'p991\n',
      'n127.0.0.1:53\n',
      listeners.replace('58900', '50123'),
      listeners.replace('127.0.0.1', '127.0.0.10.example.invalid'),
      listeners.replace('127.0.0.1', '192.0.2.1'),
      listeners.replace('50123', '0'),
      listeners.replace('50123', '65536'),
      listeners + 'n*:5432\n',
      listeners + 'n[::]:5432\n',
      listeners + 'n127.0.0.1:51515\n',
    ])
      expect(() => assertListeners(output)).toThrow();
  });
  const ready = {
    windows: 1,
    local: true,
    isolated: true,
    mock: true,
    offline: true,
    pricingBlocked: true,
  };
  it('requires a single isolated window and a pre-navigation pricing denial', () => {
    expect(() => assertElectronProof(ready)).not.toThrow();
    for (const field of Object.keys(ready)) {
      const incomplete = { ...ready };
      Reflect.deleteProperty(incomplete, field);
      expect(() => assertElectronProof(incomplete)).toThrow();
      expect(() =>
        assertElectronProof({ ...ready, [field]: 'true' }),
      ).toThrow();
      expect(() => assertElectronProof({ ...ready, [field]: false })).toThrow();
    }
    expect(() => assertElectronProof({ ...ready, windows: 2 })).toThrow();
    expect(() =>
      assertElectronProof({ ...ready, extra: 'private-canary' }),
    ).toThrow();
  });
  it('does not count disappearance of the window or a stuck quit as process exit', async () => {
    const quit = vi.fn(async () => undefined);
    await closeApplication({ close: quit, process: () => ({ exitCode: 0 }) });
    expect(quit).toHaveBeenCalledOnce();
    vi.useFakeTimers();
    try {
      for (const close of [quit, () => new Promise<void>(() => {})]) {
        const result = expect(
          closeApplication({ close, process: () => ({ exitCode: null }) }, 50),
        ).rejects.toThrow();
        await vi.advanceTimersByTimeAsync(500);
        await result;
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
