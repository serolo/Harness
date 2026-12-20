import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  canonicalUpdatePayload,
  cleanupUpdateFixture,
  generateEphemeralUpdateFixture,
  tamperUpdateFixture,
  verifyUpdateFixture,
} from './tauri-update-fixtures.mjs';

const fixtures: Array<
  Awaited<ReturnType<typeof generateEphemeralUpdateFixture>>
> = [];
const otherRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    fixtures
      .splice(0)
      .map((fixture) => cleanupUpdateFixture(fixture).catch(() => undefined)),
  );
  await Promise.all(
    otherRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('ephemeral Tauri updater fixtures', () => {
  it.each(['arm64', 'x64'] as const)(
    'accepts a correctly signed forward-only %s artifact',
    async (architecture) => {
      const fixture = await generateEphemeralUpdateFixture({ architecture });
      fixtures.push(fixture);
      await expect(
        verifyUpdateFixture(fixture, {
          currentVersion: '0.1.0',
          expectedArchitecture: architecture,
        }),
      ).resolves.toEqual({ accepted: true, version: '0.2.0', architecture });
      expect((await stat(fixture.artifactPath)).mode & 0o777).toBe(0o600);
      expect((await stat(fixture.manifestPath)).mode & 0o777).toBe(0o600);
      expect(fixture.publicKey).not.toContain('PRIVATE KEY');
    },
  );

  it.each([
    ['artifact', 'artifact-tampered'],
    ['manifest', 'invalid-signature'],
    ['signature', 'invalid-signature'],
  ] as const)('rejects %s tampering', async (kind, category) => {
    const fixture = await generateEphemeralUpdateFixture({
      architecture: 'arm64',
    });
    fixtures.push(fixture);
    await tamperUpdateFixture(fixture, kind);
    await expect(
      verifyUpdateFixture(fixture, { expectedArchitecture: 'arm64' }),
    ).rejects.toMatchObject({ stage: 'verify', category });
  });

  it('rejects wrong key, architecture, channel, equal version, and downgrade', async () => {
    const fixture = await generateEphemeralUpdateFixture({
      architecture: 'arm64',
    });
    fixtures.push(fixture);
    const { publicKey } = generateKeyPairSync('ed25519');
    await expect(
      verifyUpdateFixture(
        {
          ...fixture,
          publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
        },
        { expectedArchitecture: 'arm64' },
      ),
    ).rejects.toMatchObject({ category: 'invalid-signature' });
    await expect(
      verifyUpdateFixture(fixture, { expectedArchitecture: 'x64' }),
    ).rejects.toMatchObject({ category: 'wrong-architecture' });
    await expect(
      verifyUpdateFixture(fixture, {
        currentVersion: '0.2.0',
        expectedArchitecture: 'arm64',
      }),
    ).rejects.toMatchObject({ category: 'not-forward' });
    await expect(
      verifyUpdateFixture(fixture, {
        currentVersion: '0.3.0',
        expectedArchitecture: 'arm64',
      }),
    ).rejects.toMatchObject({ category: 'not-forward' });

    const manifest = JSON.parse(
      await readFile(fixture.manifestPath, 'utf8'),
    ) as Record<string, unknown>;
    await writeFile(
      fixture.manifestPath,
      `${JSON.stringify({ ...manifest, channel: 'stable' })}\n`,
      { mode: 0o600 },
    );
    await expect(
      verifyUpdateFixture(fixture, { expectedArchitecture: 'arm64' }),
    ).rejects.toMatchObject({ category: 'wrong-channel' });
  });

  it('treats missing/truncated inputs as bounded failure and never synthesizes success', async () => {
    const fixture = await generateEphemeralUpdateFixture({
      architecture: 'arm64',
    });
    fixtures.push(fixture);
    await writeFile(fixture.manifestPath, '{', { mode: 0o600 });
    await expect(
      verifyUpdateFixture(fixture, { expectedArchitecture: 'arm64' }),
    ).rejects.toBeDefined();

    await rm(fixture.artifactPath);
    await expect(
      verifyUpdateFixture(fixture, { expectedArchitecture: 'arm64' }),
    ).rejects.toBeDefined();
  });

  it('never accepts malformed manifest metadata for signing', () => {
    const valid = {
      version: '0.2.0',
      architecture: 'arm64',
      channel: 'promotion-proof',
      artifactSha256: 'a'.repeat(64),
    };
    expect(canonicalUpdatePayload(valid).toString('utf8')).toContain(
      'version=0.2.0\n',
    );
    for (const invalid of [
      { ...valid, version: '../2.0.0' },
      { ...valid, architecture: 'universal' },
      { ...valid, channel: 'stable' },
      { ...valid, artifactSha256: 'short' },
    ]) {
      expect(() => canonicalUpdatePayload(invalid)).toThrow();
    }
  });

  it('cleans only self-created temporary fixture roots', async () => {
    const fixture = await generateEphemeralUpdateFixture({
      architecture: 'arm64',
    });
    await cleanupUpdateFixture(fixture);
    await expect(stat(fixture.root)).rejects.toMatchObject({ code: 'ENOENT' });

    const unrelated = await mkdtemp(join(tmpdir(), 'unrelated-update-proof-'));
    otherRoots.push(unrelated);
    await expect(
      cleanupUpdateFixture({ ...fixture, root: unrelated }),
    ).rejects.toMatchObject({ stage: 'cleanup', category: 'unowned-root' });
    await expect(stat(unrelated)).resolves.toBeDefined();
  });
});
