import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  PROMOTION_RUNTIME_TARGETS,
  assertAllowedRuntimeUrl,
  assertArchiveEntries,
  assertNativeHostTarget,
  assertPromotionSourceCommit,
  assertRuntimeIdentity,
  classifyPromotionBuild,
  createPromotionStagePlan,
  externalBinaryName,
  parseStageArgs,
  runtimeTarget,
} from './tauri-promotion-stage.mjs';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('Tauri promotion native staging boundary', () => {
  it.each([
    ['aarch64-apple-darwin', 'arm64', 'arm64'],
    ['x86_64-apple-darwin', 'x64', 'x86_64'],
  ] as const)(
    'pins Node 22.12.0 / ABI 127 for %s',
    (target, nodeArch, machoArch) => {
      expect(runtimeTarget(target)).toMatchObject({ nodeArch, machoArch });
      expect(PROMOTION_RUNTIME_TARGETS[target].sha256).toMatch(
        /^[a-f0-9]{64}$/u,
      );
      expect(externalBinaryName(target)).toBe(
        `harness-promotion-node-${target}`,
      );
      expect(parseStageArgs(['--target', target])).toEqual({ target });
    },
  );

  it('rejects cross-target staging before native execution can be claimed', () => {
    expect(() =>
      assertNativeHostTarget('aarch64-apple-darwin', 'arm64'),
    ).not.toThrow();
    expect(() =>
      assertNativeHostTarget('x86_64-apple-darwin', 'x64'),
    ).not.toThrow();
    expect(() =>
      assertNativeHostTarget('x86_64-apple-darwin', 'arm64'),
    ).toThrow('architecture-mismatch');
    expect(() => assertNativeHostTarget('aarch64-apple-darwin', 'x64')).toThrow(
      'architecture-mismatch',
    );
  });

  it('permits release-equivalent provenance only from a clean tree', () => {
    expect(classifyPromotionBuild(undefined, '')).toBe('release-equivalent');
    expect(classifyPromotionBuild('local-proof', ' M package.json\n')).toBe(
      'local-proof',
    );
    expect(() =>
      classifyPromotionBuild(undefined, '?? untracked.ts\n'),
    ).toThrow('dirty-source-tree');
    expect(() => classifyPromotionBuild('release-equivalent', '')).toThrow(
      'invalid-build-class',
    );
  });

  it('binds requested provenance to the exact repository HEAD', () => {
    const head = '948c6c5fc27f748752f3ad50999e9d59537e435a';
    expect(assertPromotionSourceCommit(head, head)).toBe(head);
    expect(() =>
      assertPromotionSourceCommit(
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        head,
      ),
    ).toThrow('source-commit-mismatch');
    expect(() => assertPromotionSourceCommit('948c6c5', head)).toThrow(
      'source-commit-mismatch',
    );
    expect(() => assertPromotionSourceCommit('not-a-commit', head)).toThrow(
      'source-commit-required',
    );
  });

  it('keeps every generated artifact inside the disposable sibling spike', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tauri-promotion-stage-'));
    roots.push(root);
    const plan = createPromotionStagePlan({
      target: 'aarch64-apple-darwin',
      repositoryRoot: root,
    });
    for (const path of [
      plan.archivePath,
      plan.stagingRoot,
      plan.externalBinaryTarget,
      plan.resourceTarget,
    ]) {
      expect(path).toContain(join(root, 'spikes', 'tauri-promotion'));
      expect(path).not.toContain(join(root, 'node_modules'));
      expect(path).not.toContain(join(root, 'src-tauri'));
    }
  });

  it('accepts only the pinned HTTPS Node origin and confined archive root', () => {
    const archive = runtimeTarget('aarch64-apple-darwin').archive;
    const valid = `https://nodejs.org/dist/v22.12.0/${archive}`;
    expect(assertAllowedRuntimeUrl(valid, archive).href).toBe(valid);
    for (const invalid of [
      valid.replace('https:', 'http:'),
      valid.replace('nodejs.org', 'nodejs.org.evil.test'),
      `${valid}?mirror=1`,
      `https://user@nodejs.org/dist/v22.12.0/${archive}`,
    ]) {
      expect(() => assertAllowedRuntimeUrl(invalid, archive)).toThrow();
    }

    const root = 'node-v22.12.0-darwin-arm64';
    expect(assertArchiveEntries([root, `${root}/bin/node`], root)).toHaveLength(
      2,
    );
    for (const entry of [
      '../outside',
      '/absolute',
      `${root}/../outside`,
      `${root}-fake/bin/node`,
    ]) {
      expect(() => assertArchiveEntries([entry], root)).toThrow();
    }
  });

  it('rejects runtime version, ABI, architecture, and platform drift', () => {
    const valid = {
      version: 'v22.12.0',
      modules: '127',
      arch: 'arm64',
      platform: 'darwin',
    };
    expect(assertRuntimeIdentity(valid, 'aarch64-apple-darwin')).toBe(valid);
    for (const identity of [
      { ...valid, version: 'v22.13.0' },
      { ...valid, modules: '128' },
      { ...valid, arch: 'x64' },
      { ...valid, platform: 'linux' },
    ]) {
      expect(() =>
        assertRuntimeIdentity(identity, 'aarch64-apple-darwin'),
      ).toThrow();
    }
  });

  it.each([
    [],
    ['--target'],
    ['--target', 'universal-apple-darwin'],
    ['--target', 'aarch64-apple-darwin', '--download'],
  ])('rejects malformed or widened staging arguments: %j', (args) => {
    expect(() => parseStageArgs(args)).toThrow();
  });
});
