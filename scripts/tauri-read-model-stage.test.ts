import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertAllowedRuntimeUrl,
  assertArchiveEntries,
  assertRuntimeIdentity,
  createReadModelStagePlan,
  externalBinaryName,
  parseStageArgs,
  runtimeTarget,
  sha256File,
} from './tauri-read-model-stage.mjs';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('Tauri read-model isolated staging', () => {
  it.each([
    ['aarch64-apple-darwin', 'arm64'],
    ['x86_64-apple-darwin', 'x86_64'],
  ] as const)('pins Node 22.12.0 for %s', (target, machoArch) => {
    expect(runtimeTarget(target)).toMatchObject({ machoArch });
    expect(externalBinaryName(target)).toBe(
      `harness-read-model-node-${target}`,
    );
    expect(parseStageArgs(['--target', target])).toEqual({ target });
  });

  it('keeps cache, native tree, resources, and external binary in its sibling spike', async () => {
    const root = await mkdtemp(join(tmpdir(), 'read-model-stage-'));
    roots.push(root);
    const plan = createReadModelStagePlan({
      target: 'aarch64-apple-darwin',
      repositoryRoot: root,
    });
    for (const path of [
      plan.archivePath,
      plan.stagingRoot,
      plan.nativeRoot,
      plan.externalBinaryTarget,
      plan.resourceTarget,
    ]) {
      expect(path).toContain(join(root, 'spikes', 'tauri-read-model'));
      expect(path).not.toContain(join('spikes', 'tauri-sidecar'));
      expect(path).not.toContain(join(root, 'node_modules'));
    }
  });

  it('accepts only pinned origin/archive and confined archive entries', () => {
    const archive = runtimeTarget('aarch64-apple-darwin').archive;
    expect(
      assertAllowedRuntimeUrl(
        `https://nodejs.org/dist/v22.12.0/${archive}`,
        archive,
      ).hostname,
    ).toBe('nodejs.org');
    expect(() =>
      assertAllowedRuntimeUrl(`https://example.test/${archive}`, archive),
    ).toThrow();
    expect(
      assertArchiveEntries(
        ['node-v22.12.0-darwin-arm64', 'node-v22.12.0-darwin-arm64/bin/node'],
        'node-v22.12.0-darwin-arm64',
      ),
    ).toHaveLength(2);
    expect(() =>
      assertArchiveEntries(['../private'], 'node-v22.12.0-darwin-arm64'),
    ).toThrow();
  });

  it('verifies runtime identity and content digests', async () => {
    const identity = {
      version: 'v22.12.0',
      modules: '127',
      arch: 'arm64',
      platform: 'darwin',
    };
    expect(assertRuntimeIdentity(identity, 'aarch64-apple-darwin')).toBe(
      identity,
    );
    expect(() =>
      assertRuntimeIdentity(
        { ...identity, modules: '128' },
        'aarch64-apple-darwin',
      ),
    ).toThrow();
    const root = await mkdtemp(join(tmpdir(), 'read-model-digest-'));
    roots.push(root);
    const file = join(root, 'fixture');
    await writeFile(file, 'synthetic');
    await expect(sha256File(file)).resolves.toBe(
      createHash('sha256').update('synthetic').digest('hex'),
    );
  });
});
