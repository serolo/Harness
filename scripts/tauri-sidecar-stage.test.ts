import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

interface RuntimeTarget {
  archive: string;
  archiveRoot: string;
  nodeArch: 'arm64' | 'x64';
  machoArch: 'arm64' | 'x86_64';
  sha256: string;
}

interface StagePlan {
  allowDownload: boolean;
  archivePath: string;
  externalBinaryName: string;
  finalStage: string;
  repositoryRoot: string;
  runtimeUrl: string;
  stagingRoot: string;
  target: string;
  targetConfig: RuntimeTarget;
}

interface StageModule {
  RUNTIME_TARGETS: Record<string, RuntimeTarget>;
  SidecarStageError: new (
    stage: string,
    errorClass: string,
    options?: ErrorOptions,
  ) => Error & { stage: string; errorClass: string };
  runtimeTarget(target: string): RuntimeTarget;
  externalBinaryName(target: string): string;
  assertAllowedRuntimeUrl(value: string, expectedArchive: string): URL;
  assertArchiveEntries(entries: string[], expectedRoot: string): string[];
  sha256File(path: string): Promise<string>;
  verifyFileChecksum(path: string, expected: string): Promise<string>;
  assertRuntimeIdentity(
    identity: unknown,
    target: string,
  ): Record<string, unknown>;
  assertNativeArchitectures(values: string[], target: string): string[];
  assertNativeSnapshotUnchanged(
    before: Map<string, string>,
    after: Map<string, string>,
  ): void;
  createStagePlan(options: {
    target: string;
    allowDownload?: boolean;
    repositoryRoot: string;
  }): StagePlan;
  parseStageArgs(argv: string[]): { target: string; allowDownload: boolean };
  stageSidecarRuntime(
    options: {
      target: string;
      allowDownload?: boolean;
      repositoryRoot: string;
    },
    dependencies?: { fetchImplementation?: typeof fetch },
  ): Promise<unknown>;
}

const stageModuleUrl = pathToFileURL(
  join(process.cwd(), 'scripts', 'tauri-sidecar-stage.mjs'),
).href;
const stage = (await import(stageModuleUrl)) as StageModule;
const tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempRoots
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('Tauri sidecar runtime staging boundary', () => {
  it.each([
    ['aarch64-apple-darwin', 'arm64'],
    ['x86_64-apple-darwin', 'x86_64'],
  ] as const)(
    'pins the runtime and external name for %s',
    (target, machoArch) => {
      const manifest = stage.runtimeTarget(target);

      expect(manifest).toMatchObject({ machoArch });
      expect(manifest.sha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(stage.externalBinaryName(target)).toBe(`harness-node-${target}`);
    },
  );

  it('rejects unsupported targets and malformed CLI combinations', () => {
    expect(() => stage.runtimeTarget('universal-apple-darwin')).toThrow();
    expect(() => stage.parseStageArgs([])).toThrow();
    expect(() => stage.parseStageArgs(['--target'])).toThrow();
    expect(() =>
      stage.parseStageArgs(['--target', 'aarch64-apple-darwin', '--unknown']),
    ).toThrow();
    expect(
      stage.parseStageArgs(['--target', 'aarch64-apple-darwin', '--download']),
    ).toEqual({ target: 'aarch64-apple-darwin', allowDownload: true });
  });

  it('accepts only the exact pinned nodejs.org archive URL', () => {
    const archive = stage.RUNTIME_TARGETS['aarch64-apple-darwin']!.archive;
    const valid = `https://nodejs.org/dist/v22.12.0/${archive}`;

    expect(stage.assertAllowedRuntimeUrl(valid, archive).href).toBe(valid);
    for (const invalid of [
      `http://nodejs.org/dist/v22.12.0/${archive}`,
      `https://example.com/dist/v22.12.0/${archive}`,
      `https://nodejs.org.evil.test/dist/v22.12.0/${archive}`,
      `https://user@nodejs.org/dist/v22.12.0/${archive}`,
      `${valid}?mirror=1`,
      `${valid}#fragment`,
      `https://nodejs.org/dist/v22.12.0/other.tar.gz`,
    ]) {
      expect(() => stage.assertAllowedRuntimeUrl(invalid, archive)).toThrow();
    }
  });

  it('rejects archive entries that escape or impersonate the pinned root', () => {
    const root = 'node-v22.12.0-darwin-arm64';
    expect(
      stage.assertArchiveEntries([root, `${root}/bin/node`], root),
    ).toEqual([root, `${root}/bin/node`]);

    for (const entry of [
      '../outside',
      '/absolute',
      `${root}/../outside`,
      `${root}-suffix/bin/node`,
      `${root}/bad\0entry`,
    ]) {
      expect(() => stage.assertArchiveEntries([entry], root)).toThrow();
    }
  });

  it('verifies archive content and reports checksum mismatch without content', async () => {
    const root = await createTempRoot();
    const archive = join(root, 'runtime.tar.gz');
    await writeFile(archive, 'synthetic runtime archive');
    const expected = createHash('sha256')
      .update('synthetic runtime archive')
      .digest('hex');

    await expect(stage.sha256File(archive)).resolves.toBe(expected);
    await expect(stage.verifyFileChecksum(archive, expected)).resolves.toBe(
      expected,
    );
    await expect(
      stage.verifyFileChecksum(archive, '0'.repeat(64)),
    ).rejects.toMatchObject({ stage: 'checksum', errorClass: 'mismatch' });
  });

  it('rejects runtime ABI, platform, and architecture mismatches', () => {
    const target = 'aarch64-apple-darwin';
    const valid = {
      version: 'v22.12.0',
      modules: '127',
      arch: 'arm64',
      platform: 'darwin',
    };
    expect(stage.assertRuntimeIdentity(valid, target)).toEqual(valid);

    for (const identity of [
      { ...valid, version: 'v22.13.0' },
      { ...valid, modules: '130' },
      { ...valid, arch: 'x64' },
      { ...valid, platform: 'linux' },
    ]) {
      expect(() => stage.assertRuntimeIdentity(identity, target)).toThrow();
    }
    expect(stage.assertNativeArchitectures(['arm64', 'arm64'], target)).toEqual(
      ['arm64', 'arm64'],
    );
    expect(() =>
      stage.assertNativeArchitectures(['arm64', 'x86_64'], target),
    ).toThrow();
  });

  it('fails root isolation when a native binding is changed, added, or removed', () => {
    const before = new Map([
      ['/node_modules/better-sqlite3/addon.node', 'hash-a'],
      ['/node_modules/node-pty/pty.node', 'hash-b'],
    ]);
    expect(() =>
      stage.assertNativeSnapshotUnchanged(before, new Map(before)),
    ).not.toThrow();

    for (const after of [
      new Map([
        ['/node_modules/better-sqlite3/addon.node', 'changed'],
        ['/node_modules/node-pty/pty.node', 'hash-b'],
      ]),
      new Map([['/node_modules/better-sqlite3/addon.node', 'hash-a']]),
      new Map([...before, ['/node_modules/node-pty/extra.node', 'hash-c']]),
    ]) {
      expect(() =>
        stage.assertNativeSnapshotUnchanged(before, after),
      ).toThrow();
    }
  });

  it('plans every artifact beneath the isolated sidecar tree', async () => {
    const repositoryRoot = await createTempRoot();
    const plan = stage.createStagePlan({
      target: 'aarch64-apple-darwin',
      repositoryRoot,
    });
    const sidecarRoot = join(repositoryRoot, 'spikes', 'tauri-sidecar');

    expect(plan.archivePath.startsWith(`${sidecarRoot}/`)).toBe(true);
    expect(plan.stagingRoot.startsWith(`${sidecarRoot}/`)).toBe(true);
    expect(plan.finalStage.startsWith(`${sidecarRoot}/`)).toBe(true);
    expect(plan.archivePath).not.toContain(`${repositoryRoot}/node_modules/`);
    expect(plan.allowDownload).toBe(false);
  });

  it('fails an offline cache miss before fetch/build and leaves root bindings unchanged', async () => {
    const repositoryRoot = await createTempRoot();
    const binding = join(
      repositoryRoot,
      'node_modules',
      'node-pty',
      'build',
      'Release',
      'pty.node',
    );
    await mkdir(join(binding, '..'), { recursive: true });
    await writeFile(binding, 'electron-native-sentinel');
    const fetchImplementation = vi.fn<typeof fetch>();
    const target =
      process.arch === 'x64' ? 'x86_64-apple-darwin' : 'aarch64-apple-darwin';

    await expect(
      stage.stageSidecarRuntime(
        { target, repositoryRoot },
        { fetchImplementation },
      ),
    ).rejects.toMatchObject({ stage: 'cache', errorClass: 'archive-miss' });
    expect(fetchImplementation).not.toHaveBeenCalled();
    await expect(readFile(binding, 'utf8')).resolves.toBe(
      'electron-native-sentinel',
    );
  });

  it('rejects a host/target mismatch before fetching or creating a stage', async () => {
    if (process.platform !== 'darwin') return;
    const repositoryRoot = await createTempRoot();
    const target =
      process.arch === 'arm64' ? 'x86_64-apple-darwin' : 'aarch64-apple-darwin';
    const fetchImplementation = vi.fn<typeof fetch>();

    await expect(
      stage.stageSidecarRuntime(
        { target, allowDownload: true, repositoryRoot },
        { fetchImplementation },
      ),
    ).rejects.toMatchObject({
      stage: 'host-validation',
      errorClass: 'architecture-mismatch',
    });
    expect(fetchImplementation).not.toHaveBeenCalled();
  });
});

async function createTempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tauri-sidecar-stage-test-'));
  tempRoots.push(root);
  return root;
}
