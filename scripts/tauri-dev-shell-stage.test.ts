import {
  link,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertAllowedRuntimeUrl,
  assertArchiveEntries,
  assertNativeArchitectures,
  assertNativeHostTarget,
  assertRuntimeIdentity,
  assertSidecarBundleSource,
  calculateSourceDigest,
  createDevShellBuildPlugins,
  createDevShellStagePlan,
  externalBinaryName,
  nativeHostTarget,
  parseStageArgs,
  runtimeTarget,
  sha256File,
  verifyKnowledgeAddon,
} from './tauri-dev-shell-stage.mjs';

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('Tauri dev-shell native staging boundary', () => {
  it('rejects missing, linked, tampered, wrong-architecture and unloadable Knowledge artifacts', async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), 'tauri-dev-knowledge-stage-')),
    );
    temporaryRoots.push(root);
    const resources = join(root, 'resources');
    await mkdir(resources);
    const external = join(root, 'external.node');
    const addon = join(resources, 'basicsearchreplay_rs.node');
    // Return the expected load probe output so the later probe cannot mask
    // an earlier missing digest, target, or link check.
    const probe = join(root, 'node-probe');
    await writeFile(probe, '#!/bin/sh\nprintf ok\n', { mode: 0o700 });
    // A bare arm64 Mach-O bundle header is enough for lipo. It has no executable code.
    const header = Buffer.from(
      'cffaedfe0c000001000000000800000000000000000000000000000000000000',
      'hex',
    );
    await writeFile(external, header);
    const digest = await sha256File(external);
    const denied = (target = 'aarch64-apple-darwin', node = probe) =>
      expect(
        verifyKnowledgeAddon(resources, node, target, digest),
      ).rejects.toMatchObject({
        stage: 'knowledge',
        category: 'invalid-addon',
      });
    await denied();
    await symlink(external, addon);
    await denied();
    await unlink(addon);
    await link(external, addon);
    await denied();
    await unlink(addon);
    await writeFile(addon, Buffer.concat([header, Buffer.of(1)]));
    await denied();
    // With a matching digest, a thin x86_64 bundle is still ineligible.
    const intel = Buffer.from(header);
    intel.writeUInt32LE(0x01000007, 4);
    await writeFile(addon, intel);
    await expect(
      verifyKnowledgeAddon(
        resources,
        probe,
        'aarch64-apple-darwin',
        await sha256File(addon),
      ),
    ).rejects.toMatchObject({ stage: 'knowledge', category: 'invalid-addon' });
    await writeFile(addon, header);
    await verifyKnowledgeAddon(
      resources,
      probe,
      'aarch64-apple-darwin',
      digest,
    );
    await denied('x86_64-apple-darwin');
    await denied('aarch64-apple-darwin', '/usr/bin/false');
  });

  it('pins exact runtime targets, external names, URLs, ABI, and architectures', () => {
    expect(runtimeTarget('aarch64-apple-darwin')).toMatchObject({
      nodeArch: 'arm64',
      machoArch: 'arm64',
    });
    expect(externalBinaryName('x86_64-apple-darwin')).toBe(
      'harness-dev-shell-node-x86_64-apple-darwin',
    );
    expect(
      assertAllowedRuntimeUrl(
        'https://nodejs.org/dist/v22.12.0/node-v22.12.0-darwin-arm64.tar.gz',
        'node-v22.12.0-darwin-arm64.tar.gz',
      ).href,
    ).toBe(
      'https://nodejs.org/dist/v22.12.0/node-v22.12.0-darwin-arm64.tar.gz',
    );
    expect(
      assertRuntimeIdentity(
        {
          version: 'v22.12.0',
          modules: '127',
          arch: 'arm64',
          platform: 'darwin',
        },
        'aarch64-apple-darwin',
      ),
    ).toMatchObject({ modules: '127' });
    expect(
      assertNativeArchitectures(['x86_64', 'x86_64'], 'x86_64-apple-darwin'),
    ).toEqual(['x86_64', 'x86_64']);
  });

  it.each([
    'http://nodejs.org/dist/v22.12.0/node-v22.12.0-darwin-arm64.tar.gz',
    'https://evil.invalid/dist/v22.12.0/node-v22.12.0-darwin-arm64.tar.gz',
    'https://nodejs.org/dist/v22.12.0/node-v22.12.0-darwin-arm64.tar.gz?x=1',
    'https://user@nodejs.org/dist/v22.12.0/node-v22.12.0-darwin-arm64.tar.gz',
  ])('rejects untrusted runtime URL %s', (url) => {
    expect(() =>
      assertAllowedRuntimeUrl(url, 'node-v22.12.0-darwin-arm64.tar.gz'),
    ).toThrow(expect.objectContaining({ category: 'untrusted-url' }));
  });

  it('rejects traversal, absolute, sibling, and empty archive entries', () => {
    expect(
      assertArchiveEntries(
        ['node-v22.12.0-darwin-arm64', 'node-v22.12.0-darwin-arm64/bin/node'],
        'node-v22.12.0-darwin-arm64',
      ),
    ).toHaveLength(2);
    for (const entries of [
      [],
      ['/absolute'],
      ['node-v22.12.0-darwin-arm64/../escape'],
      ['node-v22.12.0-darwin-arm64-sibling/bin/node'],
      ['node-v22.12.0-darwin-arm64/\0bad'],
    ]) {
      expect(() =>
        assertArchiveEntries(entries, 'node-v22.12.0-darwin-arm64'),
      ).toThrow();
    }
  });

  it('fails closed on target, ABI, platform, and architecture mismatch', () => {
    expect(() => runtimeTarget('linux-x64')).toThrow(
      expect.objectContaining({ category: 'unsupported-target' }),
    );
    expect(() => nativeHostTarget('linux', 'x64')).toThrow(
      expect.objectContaining({ category: 'unsupported-platform' }),
    );
    expect(() =>
      assertNativeHostTarget('x86_64-apple-darwin', 'darwin', 'arm64'),
    ).toThrow(expect.objectContaining({ category: 'architecture-mismatch' }));
    expect(() =>
      assertRuntimeIdentity(
        {
          version: 'v22.12.0',
          modules: '128',
          arch: 'arm64',
          platform: 'darwin',
        },
        'aarch64-apple-darwin',
      ),
    ).toThrow(expect.objectContaining({ category: 'identity-mismatch' }));
    expect(() =>
      assertNativeArchitectures(['arm64', 'x86_64'], 'aarch64-apple-darwin'),
    ).toThrow(expect.objectContaining({ category: 'architecture-mismatch' }));
  });

  it('confines every generated path to the disposable spike root', () => {
    const repositoryRoot = resolve('/private/repository');
    const plan = createDevShellStagePlan({
      target: 'aarch64-apple-darwin',
      repositoryRoot,
    });
    const spikeRoot = join(repositoryRoot, 'spikes', 'tauri-dev-shell');

    for (const path of [
      plan.archivePath,
      plan.cacheRoot,
      plan.externalBinaryTarget,
      plan.finalStage,
      plan.nativeRoot,
      plan.resourceTarget,
      plan.sidecarPackageRoot,
      plan.stagingRoot,
    ]) {
      expect(path.startsWith(`${spikeRoot}${sep}`)).toBe(true);
    }
  });

  it('replaces only production logging with a sidecar-neutral no-op module', () => {
    const root = resolve('/private/repository');
    const [plugin] = createDevShellBuildPlugins(root);
    const importer = join(
      root,
      'src',
      'main',
      'integrations',
      'github',
      'client.ts',
    );
    const id = plugin.resolveId('../../logging', importer);

    expect(id).toBe('\0harness-tauri-dev-shell-logging');
    expect(plugin.resolveId('../../error', importer)).toBeNull();
    expect(plugin.load(id)).toContain('debug() {}');
    expect(plugin.load('\0different')).toBeNull();
  });

  it('allows only bundled code, Node built-ins, and the two staged native modules', () => {
    expect(
      assertSidecarBundleSource(
        [
          'import fs from "node:fs";',
          'import Database from "better-sqlite3";',
          'import pty from "node-pty";',
          'export const ready = true;',
        ].join('\n'),
      ),
    ).toContain('ready');
    expect(() =>
      assertSidecarBundleSource('import electron from "electron";'),
    ).toThrow(expect.objectContaining({ category: 'electron-import' }));
    expect(() =>
      assertSidecarBundleSource('import value from "unmanaged-package";'),
    ).toThrow(expect.objectContaining({ category: 'unmanaged-import' }));
  });

  it('invalidates the stage when only the embedded Knowledge activity changes', async () => {
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), 'tauri-activity-stage-'),
    );
    temporaryRoots.push(repositoryRoot);
    const plan = createDevShellStagePlan({
      repositoryRoot,
      target: 'aarch64-apple-darwin',
    });
    await mkdir(join(repositoryRoot, 'src/shared'), { recursive: true });
    for (const file of [
      'src/main/tauri/devShellKnowledgePages.json',
      'scripts/tauri-dev-shell-agent-login.mjs',
      'scripts/tauri-dev-shell-agent-runtime.mjs',
      'scripts/tauri-dev-shell-stage.mjs',
      'spikes/tauri-dev-shell/sidecar/package.json',
      'spikes/tauri-dev-shell/sidecar/package-lock.json',
      ...[
        'Cargo.lock',
        'Cargo.toml',
        'build.rs',
        'src/lib.rs',
        'src/port.rs',
        'index.cjs',
      ].map((name) => 'spikes/tauri-dev-shell/knowledge-search-rs/' + name),
    ]) {
      const path = join(repositoryRoot, file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, '');
    }
    const manifest = join(
      repositoryRoot,
      'src/main/tauri/devShellKnowledgeActivity.json',
    );
    const digest = () => calculateSourceDigest(plan, true);
    await writeFile(manifest, '{"history":[],"proposals":[]}');
    const before = await digest();
    await writeFile(manifest, '{"history":[{}],"proposals":[]}');
    expect(await digest()).not.toBe(before);
    await writeFile(manifest, '{"history":[],"proposals":[]}');
    expect(await digest()).toBe(before);
  });

  it('parses only the native target and computes deterministic file digests', async () => {
    const target = nativeHostTarget();
    expect(parseStageArgs(['--target', target])).toEqual({ target });
    expect(() => parseStageArgs([])).toThrow();
    expect(() =>
      parseStageArgs(['--target', target, '--target', target]),
    ).toThrow();

    const root = await mkdtemp(join(tmpdir(), 'tauri-dev-stage-test-'));
    temporaryRoots.push(root);
    const path = join(root, 'fixture');
    await writeFile(path, 'abc');
    await expect(sha256File(path)).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
