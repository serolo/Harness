import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { arch, tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertReleaseEquivalentSource,
  createBenchmarkProvenanceManifest,
  parseProvenanceArgs,
  writeBenchmarkProvenance,
} from './benchmark-provenance';
import { parseArtifactManifest } from './benchmark-desktop';

function nativeTarget(): 'darwin-arm64' | 'darwin-x64' {
  const architecture = arch();
  if (architecture !== 'arm64' && architecture !== 'x64') {
    throw new Error('test requires a supported architecture');
  }
  return `darwin-${architecture}`;
}

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) =>
      rm(root, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

describe('benchmark provenance writer', () => {
  it('requires the exact clean source commit for release-equivalent output', () => {
    expect(() =>
      assertReleaseEquivalentSource('abcdef123456', 'abcdef123456', ''),
    ).not.toThrow();
    expect(() =>
      assertReleaseEquivalentSource(
        'abcdef123456',
        'abcdef123456',
        ' M package.json\n',
      ),
    ).toThrow('exact clean source commit');
    expect(() =>
      assertReleaseEquivalentSource('abcdef123456', 'fedcba654321', ''),
    ).toThrow('exact clean source commit');
  });

  it('parses an explicit native-host pre-sign request', () => {
    expect(
      parseProvenanceArgs([
        '--app',
        '/tmp/Candidate.app',
        '--runtime',
        'tauri',
        '--commit',
        'abcdef123456',
        '--target',
        nativeTarget(),
      ]),
    ).toEqual({
      appPath: '/tmp/Candidate.app',
      runtime: 'tauri',
      sourceCommit: 'abcdef123456',
      target: nativeTarget(),
    });
  });

  it('rejects cross-host targets and untrusted commit/app inputs', () => {
    const otherTarget =
      nativeTarget() === 'darwin-arm64' ? 'darwin-x64' : 'darwin-arm64';
    for (const args of [
      [
        '--app',
        '/tmp/Candidate.app',
        '--runtime',
        'tauri',
        '--commit',
        'abcdef123456',
        '--target',
        otherTarget,
      ],
      [
        '--app',
        'relative.app',
        '--runtime',
        'tauri',
        '--commit',
        'abcdef123456',
        '--target',
        nativeTarget(),
      ],
      [
        '--app',
        '/tmp/Candidate.app',
        '--runtime',
        'tauri',
        '--commit',
        '../main',
        '--target',
        nativeTarget(),
      ],
    ]) {
      expect(() => parseProvenanceArgs(args)).toThrow();
    }
  });

  it('writes one closed owner-only manifest and refuses replacement', async () => {
    const root = await mkdtemp(join(tmpdir(), 'benchmark-provenance-test-'));
    temporaryRoots.push(root);
    const appPath = join(root, 'Candidate.app');
    await mkdir(join(appPath, 'Contents'), { recursive: true });
    const options = {
      appPath,
      runtime: 'tauri' as const,
      sourceCommit: 'abcdef123456',
      target: nativeTarget(),
    };

    const destination = await writeBenchmarkProvenance(options);
    const manifest = JSON.parse(await readFile(destination, 'utf8')) as unknown;
    expect(
      parseArtifactManifest(manifest, 'tauri', arch() as 'arm64' | 'x64'),
    ).toEqual(
      createBenchmarkProvenanceManifest(
        'tauri',
        'abcdef123456',
        nativeTarget(),
      ),
    );
    expect((await stat(destination)).mode & 0o777).toBe(0o600);
    await expect(writeBenchmarkProvenance(options)).rejects.toMatchObject({
      code: 'EEXIST',
    });
  });
});
