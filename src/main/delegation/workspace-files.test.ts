import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  atomicWriteGeneratedFile,
  MAX_FILE_BYTES,
  MAX_WRITER_OUTPUT_BYTES,
  readSafeWorkspaceFile,
  resolveSafeWriteTarget,
} from './workspace-files';

let root: string;
let workspace: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'harness-worker-files-'));
  workspace = join(root, 'workspace');
  mkdirSync(join(workspace, 'src'), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('readSafeWorkspaceFile', () => {
  it('returns bounded UTF-8 text with a stable hash and workspace-relative path', async () => {
    writeFileSync(
      join(workspace, 'src', 'safe.ts'),
      'export const safe = true;\n',
    );

    const file = await readSafeWorkspaceFile(workspace, 'src/safe.ts');

    expect(file).toMatchObject({
      relativePath: 'src/safe.ts',
      content: 'export const safe = true;\n',
      bytes: 26,
      mode: 0o644,
    });
    expect(file.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    '../outside.ts',
    'src/../../outside.ts',
    '/etc/passwd',
    'C:\\Users\\alice\\secret.txt',
    'src/\0secret.ts',
  ])('rejects path escape %j', async (requestedPath) => {
    await expect(
      readSafeWorkspaceFile(workspace, requestedPath),
    ).rejects.toThrow(/workspace-relative|traversal|escapes/);
  });

  it.each([
    '.git/config',
    '.GIT/config',
    '.harness/settings.local.toml',
    '.HARNESS/SETTINGS.LOCAL.TOML',
    './.harness/settings.local.toml',
    '.harness//settings.local.toml',
    '.env',
    '.ENV.PRODUCTION',
    '.env.local',
    '.envrc',
    'secrets/private.pem',
    'secrets/signing.KEY',
    'secrets/cert.p12',
    'secrets/id_ed25519',
  ])('rejects sensitive path %s before reading it', async (requestedPath) => {
    const absolute = join(workspace, requestedPath);
    mkdirSync(join(absolute, '..'), { recursive: true });
    writeFileSync(absolute, 'secret');

    await expect(
      readSafeWorkspaceFile(workspace, requestedPath),
    ).rejects.toThrow('sensitive path');
  });

  it('rejects private-key material even when the filename has no key extension', async () => {
    writeFileSync(
      join(workspace, 'src', 'fixture.txt'),
      '-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n',
    );

    await expect(
      readSafeWorkspaceFile(workspace, 'src/fixture.txt'),
    ).rejects.toThrow(/private-key|sensitive/i);
  });

  it.each([
    '-----BEGIN PGP PRIVATE KEY BLOCK-----\nnot-a-real-key\n-----END PGP PRIVATE KEY BLOCK-----\n',
    '-----BEGIN SSH2 ENCRYPTED PRIVATE KEY-----\nnot-a-real-key\n-----END SSH2 ENCRYPTED PRIVATE KEY-----\n',
  ])('rejects additional armored private-key material', async (content) => {
    writeFileSync(join(workspace, 'src', 'fixture.txt'), content);

    await expect(
      readSafeWorkspaceFile(workspace, 'src/fixture.txt'),
    ).rejects.toThrow(/private-key|sensitive/i);
  });

  it('rejects symlinks before following them', async () => {
    const outside = join(root, 'outside.ts');
    writeFileSync(outside, 'secret');
    symlinkSync(outside, join(workspace, 'src', 'link.ts'));

    await expect(
      readSafeWorkspaceFile(workspace, 'src/link.ts'),
    ).rejects.toThrow('regular file');
  });

  it('rejects directories, binary files, invalid UTF-8, and oversized files', async () => {
    mkdirSync(join(workspace, 'src', 'directory'));
    writeFileSync(join(workspace, 'src', 'binary.bin'), Buffer.from([1, 0, 2]));
    writeFileSync(join(workspace, 'src', 'invalid.txt'), Buffer.from([0x80]));
    writeFileSync(
      join(workspace, 'src', 'large.txt'),
      Buffer.alloc(MAX_FILE_BYTES + 1, 0x61),
    );

    await expect(
      readSafeWorkspaceFile(workspace, 'src/directory'),
    ).rejects.toThrow('regular file');
    await expect(
      readSafeWorkspaceFile(workspace, 'src/binary.bin'),
    ).rejects.toThrow('binary');
    await expect(
      readSafeWorkspaceFile(workspace, 'src/invalid.txt'),
    ).rejects.toThrow('valid UTF-8');
    await expect(
      readSafeWorkspaceFile(workspace, 'src/large.txt'),
    ).rejects.toThrow('size limit');
  });
});

describe('atomic generated-file writes', () => {
  it('creates a missing target under an existing parent and strips one outer fence', async () => {
    writeFileSync(
      join(workspace, 'src', 'reference.ts'),
      'export const a = 1;\n',
    );
    const target = await resolveSafeWriteTarget(
      workspace,
      'src/generated.ts',
      'src/reference.ts',
    );

    const result = await atomicWriteGeneratedFile(
      target,
      '```ts\nexport const generated = true;\n```',
    );

    expect(readFileSync(join(workspace, 'src', 'generated.ts'), 'utf8')).toBe(
      'export const generated = true;',
    );
    expect(result.bytes).toBe(
      Buffer.byteLength('export const generated = true;'),
    );
    expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(
      readdirSync(join(workspace, 'src')).filter((name) =>
        name.includes('.tmp'),
      ),
    ).toEqual([]);
  });

  it('rejects an existing target even when it is also the reference', async () => {
    const file = join(workspace, 'src', 'existing.sh');
    writeFileSync(file, '#!/bin/sh\necho before\n');
    chmodSync(file, 0o751);

    await expect(
      resolveSafeWriteTarget(workspace, 'src/existing.sh', 'src/existing.sh'),
    ).rejects.toThrow('only creates new files');

    expect(readFileSync(file, 'utf8')).toBe('#!/bin/sh\necho before\n');
    expect(lstatSync(file).mode & 0o777).toBe(0o751);
  });

  it('rejects overwriting a different existing target', async () => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    writeFileSync(join(workspace, 'src', 'target.ts'), 'do not overwrite');

    await expect(
      resolveSafeWriteTarget(workspace, 'src/target.ts', 'src/reference.ts'),
    ).rejects.toThrow('target already exists');
    expect(readFileSync(join(workspace, 'src', 'target.ts'), 'utf8')).toBe(
      'do not overwrite',
    );
  });

  it('requires the target parent to exist and rejects symlink targets', async () => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    symlinkSync(
      join(workspace, 'src', 'reference.ts'),
      join(workspace, 'src', 'target-link.ts'),
    );

    await expect(
      resolveSafeWriteTarget(
        workspace,
        'missing/generated.ts',
        'src/reference.ts',
      ),
    ).rejects.toThrow('parent must already exist');
    await expect(
      resolveSafeWriteTarget(
        workspace,
        'src/target-link.ts',
        'src/reference.ts',
      ),
    ).rejects.toThrow('regular file');
  });

  it('rejects a target parent reached through a symlink', async () => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    symlinkSync(join(workspace, 'src'), join(workspace, 'linked-src'), 'dir');

    await expect(
      resolveSafeWriteTarget(
        workspace,
        'linked-src/generated.ts',
        'src/reference.ts',
      ),
    ).rejects.toThrow('real directory');
    expect(() =>
      readFileSync(join(workspace, 'src', 'generated.ts')),
    ).toThrow();
  });

  it('atomically refuses a new target created while the temporary file is written', async () => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    const file = join(workspace, 'src', 'generated.ts');
    const target = await resolveSafeWriteTarget(
      workspace,
      'src/generated.ts',
      'src/reference.ts',
    );

    await expect(
      atomicWriteGeneratedFile(target, 'generated result', {
        afterFinalValidation: () => writeFileSync(file, 'concurrent result'),
      }),
    ).rejects.toThrow('target changed');
    expect(readFileSync(file, 'utf8')).toBe('concurrent result');
    expect(
      readdirSync(join(workspace, 'src')).filter((name) =>
        name.includes('.tmp'),
      ),
    ).toEqual([]);
  });

  it('refuses a replaced target parent before creating any temporary file', async () => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    const target = await resolveSafeWriteTarget(
      workspace,
      'src/generated.ts',
      'src/reference.ts',
    );
    const originalParent = join(workspace, 'src-original');
    const outsideParent = join(root, 'outside');
    mkdirSync(outsideParent);

    await expect(
      atomicWriteGeneratedFile(target, 'generated result', {
        beforeTempCreate: () => {
          renameSync(join(workspace, 'src'), originalParent);
          symlinkSync(outsideParent, join(workspace, 'src'), 'dir');
        },
      }),
    ).rejects.toThrow('target parent changed');
    expect(() => readFileSync(join(outsideParent, 'generated.ts'))).toThrow();
    expect(
      readdirSync(originalParent).filter((name) => name.includes('.tmp')),
    ).toEqual([]);
  });

  it('pins publication against a parent move after main-process validation', async () => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    const target = await resolveSafeWriteTarget(
      workspace,
      'src/generated.ts',
      'src/reference.ts',
    );
    const movedParent = join(root, 'moved-outside');
    const replacementParent = join(root, 'replacement-outside');
    mkdirSync(replacementParent);

    await expect(
      atomicWriteGeneratedFile(target, 'generated result', {
        afterCleanupGuardReady: () => {
          renameSync(join(workspace, 'src'), movedParent);
          symlinkSync(replacementParent, join(workspace, 'src'), 'dir');
        },
      }),
    ).rejects.toThrow('secure file publication failed');
    expect(() =>
      readFileSync(join(replacementParent, 'generated.ts')),
    ).toThrow();
    expect(() => readFileSync(join(movedParent, 'generated.ts'))).toThrow();
    expect(
      readdirSync(movedParent).filter((name) => name.includes('.tmp')),
    ).toEqual([]);
  });

  it('cancels before publication without creating a target or temporary file', async () => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    const target = await resolveSafeWriteTarget(
      workspace,
      'src/generated.ts',
      'src/reference.ts',
    );
    const controller = new AbortController();

    await expect(
      atomicWriteGeneratedFile(
        target,
        'generated result',
        {
          afterCleanupGuardReady: () => controller.abort(),
        },
        controller.signal,
      ),
    ).rejects.toThrow('cancelled');
    expect(() =>
      readFileSync(join(workspace, 'src', 'generated.ts')),
    ).toThrow();
    expect(
      readdirSync(join(workspace, 'src')).filter((name) =>
        name.includes('.tmp'),
      ),
    ).toEqual([]);
  });

  it('never deletes a concurrently replaced temporary filename', async () => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    const target = await resolveSafeWriteTarget(
      workspace,
      'src/generated.ts',
      'src/reference.ts',
    );
    let replacementPath = '';

    await expect(
      atomicWriteGeneratedFile(target, 'generated result', {
        afterCleanupGuardReady: () => {
          const tempName = readdirSync(join(workspace, 'src')).find((name) =>
            name.includes('.harness-worker-'),
          );
          expect(tempName).toBeDefined();
          replacementPath = join(workspace, 'src', tempName!);
          rmSync(replacementPath);
          writeFileSync(replacementPath, 'concurrent user content');
        },
      }),
    ).rejects.toThrow('secure file cleanup failed');
    expect(readFileSync(replacementPath, 'utf8')).toBe(
      'concurrent user content',
    );
    expect(() =>
      readFileSync(join(workspace, 'src', 'generated.ts')),
    ).toThrow();
  });

  it.each([
    ['empty output', '   \n'],
    ['NUL output', 'valid prefix\0invalid suffix'],
    ['oversized output', 'x'.repeat(MAX_WRITER_OUTPUT_BYTES + 1)],
    ['malformed fence', '```ts\nconst x = 1;'],
  ])('rejects %s without creating a partial target', async (_label, output) => {
    writeFileSync(join(workspace, 'src', 'reference.ts'), 'reference');
    const target = await resolveSafeWriteTarget(
      workspace,
      'src/generated.ts',
      'src/reference.ts',
    );

    await expect(atomicWriteGeneratedFile(target, output)).rejects.toThrow();
    expect(() =>
      readFileSync(join(workspace, 'src', 'generated.ts')),
    ).toThrow();
    expect(
      readdirSync(join(workspace, 'src')).filter((name) =>
        name.includes('.tmp'),
      ),
    ).toEqual([]);
  });
});
