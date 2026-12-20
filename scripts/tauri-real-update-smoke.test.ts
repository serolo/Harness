import { describe, expect, it } from 'vitest';
import {
  allowedRoute,
  proofManifest,
  rehearsalEnvironment,
} from './tauri-real-update-smoke.mjs';

describe('disposable updater feed', () => {
  const port = 51234;
  const request = {
    method: 'GET',
    url: '/manifest.json',
    host: `127.0.0.1:${port}`,
    peer: '127.0.0.1',
  };

  it('serves only two fixed routes at the fixture origin', () => {
    expect(allowedRoute(request, port)).toBe('manifest');
    expect(allowedRoute({ ...request, url: '/update.app.tar.gz' }, port)).toBe(
      'archive',
    );
    for (const fields of [
      { method: 'POST' },
      { url: '/manifest.json?version=0.2.0' },
      { host: `localhost:${port}` },
      { peer: '10.0.0.1' },
      { url: '/latest-mac.yml' },
    ]) {
      expect(allowedRoute({ ...request, ...fields }, port)).toBeNull();
    }
  });

  it('binds the feed manifest to the disposable version and architecture', () => {
    expect(proofManifest(port, 'test-signature', 'arm64')).toEqual({
      version: '0.2.0',
      url: `http://127.0.0.1:${port}/update.app.tar.gz`,
      signature: 'test-signature',
      architecture: 'arm64',
      channel: 'promotion-proof',
    });
    expect(() => proofManifest(0, 'test-signature', 'arm64')).toThrow(
      'manifest',
    );
    expect(() => proofManifest(port, 'test-signature', 'universal')).toThrow(
      'manifest',
    );
  });

  it('drops release and GitHub credentials before starting build tools', () => {
    const parent = {
      PATH: '/usr/bin',
      APPLE_API_KEY: 'fixture',
      CSC_LINK: 'fixture',
      MAC_CSC_KEY_PASSWORD: 'fixture',
      GH_TOKEN: 'fixture',
      GITHUB_TOKEN: 'fixture',
      TAURI_SIGNING_PRIVATE_KEY: 'fixture',
      HARNESS_TAURI_PROMOTION_SOURCE_COMMIT: 'fixture',
    };
    expect(rehearsalEnvironment(parent)).toEqual({ PATH: '/usr/bin' });
    expect(parent.MAC_CSC_KEY_PASSWORD).toBe('fixture');
  });
});
