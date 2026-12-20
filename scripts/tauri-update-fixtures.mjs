#!/usr/bin/env node

import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const PREFIX = 'harness-tauri-update-proof-';

export class UpdateFixtureError extends Error {
  constructor(stage, category, options) {
    super(`Tauri update fixture failed at ${stage} (${category})`, options);
    this.name = 'UpdateFixtureError';
    this.stage = stage;
    this.category = category;
  }
}

export function canonicalUpdatePayload(manifest) {
  if (
    !manifest ||
    !/^\d+\.\d+\.\d+$/u.test(manifest.version) ||
    !['arm64', 'x64'].includes(manifest.architecture) ||
    manifest.channel !== 'promotion-proof' ||
    !/^[a-f0-9]{64}$/u.test(manifest.artifactSha256)
  ) {
    throw new UpdateFixtureError('manifest', 'invalid');
  }
  return Buffer.from(
    `version=${manifest.version}\narchitecture=${manifest.architecture}\nchannel=${manifest.channel}\nartifactSha256=${manifest.artifactSha256}\n`,
    'utf8',
  );
}

export async function generateEphemeralUpdateFixture({
  architecture = process.arch,
  root,
} = {}) {
  if (!['arm64', 'x64'].includes(architecture))
    throw new UpdateFixtureError('arguments', 'unsupported-architecture');
  const fixtureRoot = root
    ? resolve(root)
    : await mkdtemp(join(tmpdir(), PREFIX));
  await mkdir(fixtureRoot, { recursive: true, mode: 0o700 });
  const artifact = Buffer.from('disposable-tauri-update-v2', 'utf8');
  const manifest = {
    version: '0.2.0',
    architecture,
    channel: 'promotion-proof',
    artifactSha256: createHash('sha256').update(artifact).digest('hex'),
  };
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const signature = sign(
    null,
    canonicalUpdatePayload(manifest),
    privateKey,
  ).toString('base64');
  const artifactPath = join(fixtureRoot, 'candidate.bin');
  const manifestPath = join(fixtureRoot, 'manifest.json');
  await writeFile(artifactPath, artifact, { mode: 0o600, flag: 'wx' });
  await writeFile(
    manifestPath,
    `${JSON.stringify({ ...manifest, signature })}\n`,
    {
      mode: 0o600,
      flag: 'wx',
    },
  );
  return {
    root: fixtureRoot,
    artifactPath,
    manifestPath,
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
  };
}

export async function verifyUpdateFixture(
  fixture,
  { currentVersion = '0.1.0', expectedArchitecture = process.arch } = {},
) {
  const manifest = JSON.parse(await readFile(fixture.manifestPath, 'utf8'));
  const artifact = await readFile(fixture.artifactPath);
  if (manifest.architecture !== expectedArchitecture)
    throw new UpdateFixtureError('verify', 'wrong-architecture');
  if (manifest.channel !== 'promotion-proof')
    throw new UpdateFixtureError('verify', 'wrong-channel');
  if (compareVersions(manifest.version, currentVersion) <= 0)
    throw new UpdateFixtureError('verify', 'not-forward');
  if (
    createHash('sha256').update(artifact).digest('hex') !==
    manifest.artifactSha256
  )
    throw new UpdateFixtureError('verify', 'artifact-tampered');
  const valid = verify(
    null,
    canonicalUpdatePayload(manifest),
    fixture.publicKey,
    Buffer.from(manifest.signature, 'base64'),
  );
  if (!valid) throw new UpdateFixtureError('verify', 'invalid-signature');
  return {
    accepted: true,
    version: manifest.version,
    architecture: manifest.architecture,
  };
}

export async function tamperUpdateFixture(fixture, kind) {
  if (kind === 'artifact') {
    await writeFile(fixture.artifactPath, Buffer.from('tampered', 'utf8'), {
      mode: 0o600,
    });
  } else if (kind === 'manifest') {
    const manifest = JSON.parse(await readFile(fixture.manifestPath, 'utf8'));
    await writeFile(
      fixture.manifestPath,
      `${JSON.stringify({ ...manifest, version: '0.3.0' })}\n`,
      { mode: 0o600 },
    );
  } else if (kind === 'signature') {
    const manifest = JSON.parse(await readFile(fixture.manifestPath, 'utf8'));
    await writeFile(
      fixture.manifestPath,
      `${JSON.stringify({ ...manifest, signature: Buffer.alloc(64).toString('base64') })}\n`,
      { mode: 0o600 },
    );
  } else {
    throw new UpdateFixtureError('tamper', 'unknown-kind');
  }
}

export async function cleanupUpdateFixture(fixture) {
  const root = resolve(fixture.root);
  const temporary = resolve(tmpdir());
  if (
    root === temporary ||
    !root.startsWith(`${temporary}${sep}`) ||
    !root.split(sep).at(-1)?.startsWith(PREFIX)
  )
    throw new UpdateFixtureError('cleanup', 'unowned-root');
  await rm(root, { recursive: true, force: true });
}

function compareVersions(left, right) {
  const leftParts = left.split('.').map(Number);
  const rightParts = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] !== rightParts[index])
      return leftParts[index] - rightParts[index];
  }
  return 0;
}
