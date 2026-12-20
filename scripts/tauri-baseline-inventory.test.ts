import { execFile } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertAllowedTauri08Paths,
  assertAllowedTauri09Paths,
  assertAllowedTauri10Paths,
  assertBaselineManifest,
  assertReviewedBaselineManifest,
  assertReviewedTauri08BaselineManifest,
  assertReviewedTauri09BaselineManifest,
  calculateBaselineManifest,
  validateReviewedTauri09Baseline,
} from './tauri-baseline-inventory.mjs';

const temporaryRoots: string[] = [];
const scopes = [
  {
    root: 'spikes/prior',
    excludedPrefixes: ['staging/'],
  },
  {
    root: 'spikes/dev-shell',
    excludedPrefixes: ['src/owned-by-tauri-07.ts'],
  },
];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'tauri-baseline-test-'));
  temporaryRoots.push(root);
  await Promise.all([
    mkdir(join(root, 'spikes', 'prior', 'src'), { recursive: true }),
    mkdir(join(root, 'spikes', 'prior', 'staging'), { recursive: true }),
    mkdir(join(root, 'spikes', 'dev-shell', 'src'), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(root, 'spikes', 'prior', 'src', 'main.ts'), 'prior\n'),
    writeFile(join(root, 'spikes', 'prior', 'staging', 'runtime'), 'mutable\n'),
    writeFile(
      join(root, 'spikes', 'dev-shell', 'src', 'stable.ts'),
      'stable\n',
    ),
    writeFile(
      join(root, 'spikes', 'dev-shell', 'src', 'owned-by-tauri-07.ts'),
      'phase-seven\n',
    ),
  ]);
  return root;
}

describe('frozen Tauri 01-06 inventory', () => {
  it('accepts an exact source inventory while excluding artifacts and Tauri 07-owned files', async () => {
    const root = await fixture();
    const manifest = await calculateBaselineManifest(root, scopes);

    await expect(
      assertBaselineManifest(manifest, root, scopes),
    ).resolves.toEqual(manifest);

    await Promise.all([
      writeFile(join(root, 'spikes', 'prior', 'staging', 'runtime'), 'new\n'),
      writeFile(
        join(root, 'spikes', 'dev-shell', 'src', 'owned-by-tauri-07.ts'),
        'new-phase-seven\n',
      ),
    ]);
    await expect(
      assertBaselineManifest(manifest, root, scopes),
    ).resolves.toEqual(manifest);
  });

  it('rejects changed, added, linked, and structurally invalid baseline source', async () => {
    const root = await fixture();
    const manifest = await calculateBaselineManifest(root, scopes);
    const stable = join(root, 'spikes', 'dev-shell', 'src', 'stable.ts');

    await writeFile(stable, 'changed\n');
    await expect(
      assertBaselineManifest(manifest, root, scopes),
    ).rejects.toMatchObject({ category: 'baseline-changed' });

    await writeFile(stable, 'stable\n');
    await writeFile(
      join(root, 'spikes', 'dev-shell', 'src', 'unexpected.ts'),
      'unexpected\n',
    );
    await expect(
      assertBaselineManifest(manifest, root, scopes),
    ).rejects.toMatchObject({ category: 'baseline-changed' });

    await rm(join(root, 'spikes', 'dev-shell', 'src', 'unexpected.ts'));
    await symlink(stable, join(root, 'spikes', 'dev-shell', 'src', 'link.ts'));
    await expect(
      assertBaselineManifest(manifest, root, scopes),
    ).rejects.toMatchObject({ category: 'symbolic-link' });

    await expect(
      assertBaselineManifest({ ...manifest, extra: true }, root, scopes),
    ).rejects.toMatchObject({ category: 'invalid-manifest' });
  });
});

describe('reviewed Tauri 01-07 baseline', () => {
  const manifest = {
    schemaVersion: 1,
    baseline: 'tauri-01-07',
    commit: '1299ef089e953bb4de18852905d3eaf864c1072e',
    reviewedAt: '2026-11-21',
    reviewedBy: 'Sebastian Romero',
  };

  it('requires the exact full-SHA reviewed manifest', () => {
    expect(assertReviewedBaselineManifest(manifest)).toEqual(manifest);
    expect(() =>
      assertReviewedBaselineManifest({ ...manifest, commit: '1299ef0' }),
    ).toThrow(
      expect.objectContaining({ category: 'invalid-reviewed-manifest' }),
    );
    expect(() =>
      assertReviewedBaselineManifest({ ...manifest, extra: true }),
    ).toThrow(
      expect.objectContaining({ category: 'invalid-reviewed-manifest' }),
    );
  });

  it('allows only the planned Tauri 08 ownership surface', () => {
    expect(
      assertAllowedTauri08Paths([
        'src/main/tauri/devShellWorkspace.ts',
        'spikes/tauri-dev-shell/src-tauri/src/broker.rs',
        'reports/tauri-08-workspace-lifecycle-event-parity.md',
      ]),
    ).toEqual([
      'reports/tauri-08-workspace-lifecycle-event-parity.md',
      'spikes/tauri-dev-shell/src-tauri/src/broker.rs',
      'src/main/tauri/devShellWorkspace.ts',
    ]);
    expect(() => assertAllowedTauri08Paths(['src/shared/ipc.ts'])).toThrow(
      expect.objectContaining({ category: 'unreviewed-tauri-08-path' }),
    );
    expect(() =>
      assertAllowedTauri08Paths([
        'spikes/tauri-dev-shell/src-tauri/capabilities/main.json',
      ]),
    ).toThrow(
      expect.objectContaining({ category: 'unreviewed-tauri-08-path' }),
    );
  });
});

describe('reviewed Tauri 01-08 baseline', () => {
  const manifest = {
    schemaVersion: 1,
    baseline: 'tauri-01-08',
    commit: 'b45385ecaf6788eff7802321a9846b2b515a975e',
    reviewedAt: '2026-11-21',
    reviewedBy: 'Sebastian Romero',
    closureDigests: {
      'reports/tauri-07-closure.md': 'a'.repeat(64),
      'reports/tauri-08-workspace-lifecycle-event-parity.md': 'b'.repeat(64),
      'reports/tauri-08-workspace-lifecycle-event-parity-implementation-report.md':
        'c'.repeat(64),
    },
  };

  it('pins the exact full reviewed commit and named approval', () => {
    expect(assertReviewedTauri08BaselineManifest(manifest)).toEqual(manifest);
    for (const invalid of [
      { ...manifest, commit: 'b45385e' },
      { ...manifest, commit: 'a'.repeat(40) },
      { ...manifest, baseline: 'tauri-01-09' },
      { ...manifest, reviewedAt: '2026-11-22' },
      { ...manifest, reviewedBy: 'Different Reviewer' },
      { ...manifest, extra: true },
    ]) {
      expect(() => assertReviewedTauri08BaselineManifest(invalid)).toThrow(
        expect.objectContaining({ category: 'invalid-reviewed-08-manifest' }),
      );
    }
  });

  it('allows only the planned Tauri 09 ownership surface', () => {
    expect(
      assertAllowedTauri09Paths([
        'plans/tauri-09-durable-profile-migration-read-shell-plan.md',
        'src/main/tauri/profileMigration.ts',
        'spikes/tauri-dev-shell/src-tauri/src/supervisor.rs',
        'reports/tauri-09-profile-migration-read-shell.md',
      ]),
    ).toEqual([
      'plans/tauri-09-durable-profile-migration-read-shell-plan.md',
      'reports/tauri-09-profile-migration-read-shell.md',
      'spikes/tauri-dev-shell/src-tauri/src/supervisor.rs',
      'src/main/tauri/profileMigration.ts',
    ]);

    for (const path of [
      'src/shared/ipc.ts',
      'src/preload/index.ts',
      'src/main/ipc/register.ts',
      'src-tauri/src/main.rs',
      'spikes/tauri-dev-shell/src-tauri/capabilities/main.json',
      'reports/tauri-08-workspace-lifecycle-event-parity.md',
    ]) {
      expect(() => assertAllowedTauri09Paths([path])).toThrow(
        expect.objectContaining({ category: 'unreviewed-tauri-09-path' }),
      );
    }
  });
});

describe('reviewed Tauri 01-09 baseline', () => {
  const evidenceReport = 'reports/tauri-09-profile-migration-read-shell.md';
  const implementationReport =
    'reports/tauri-09-profile-migration-read-shell-implementation-report.md';
  const manifest = {
    schemaVersion: 1,
    baseline: 'tauri-01-09',
    commit: 'af35da7ce309b90cf3a092aad5413fe372baca92',
    reviewedAt: '2026-11-25',
    reviewedBy: 'Sebastian Romero',
    closureDigests: {
      [evidenceReport]: 'a'.repeat(64),
      [implementationReport]: 'b'.repeat(64),
    },
  };

  it('requires the reviewed commit, reviewer, and both exact report digests', () => {
    expect(assertReviewedTauri09BaselineManifest(manifest)).toEqual(manifest);

    for (const invalid of [
      { ...manifest, commit: 'af35da7' },
      { ...manifest, commit: 'a'.repeat(40) },
      { ...manifest, reviewedBy: 'Different Reviewer' },
      { ...manifest, reviewedAt: '2026-11-24' },
      { ...manifest, closureDigests: { [evidenceReport]: 'a'.repeat(64) } },
      {
        ...manifest,
        closureDigests: {
          ...manifest.closureDigests,
          [implementationReport]: 'a',
        },
      },
      {
        ...manifest,
        closureDigests: {
          ...manifest.closureDigests,
          'extra.md': 'a'.repeat(64),
        },
      },
    ]) {
      expect(() => assertReviewedTauri09BaselineManifest(invalid)).toThrow(
        expect.objectContaining({ category: 'invalid-reviewed-09-manifest' }),
      );
    }
  });

  it('allows only exact Tauri 10A ownership paths', () => {
    const nativeReader =
      'spikes/tauri-dev-shell/src-tauri/src/verified_repository.rs';
    const plan = 'plans/tauri-10-verified-local-repository-read-plan.md';
    expect(assertAllowedTauri10Paths([nativeReader, plan, plan])).toEqual([
      plan,
      nativeReader,
    ]);

    for (const path of [
      evidenceReport,
      implementationReport,
      `${nativeReader}.extra`,
      `${plan} `,
      'src/main/tauri/profileMigration.ts',
      'src/shared/ipc.ts',
      'src/preload/index.ts',
      'src-tauri/src/main.rs',
      'spikes/tauri-dev-shell/src-tauri/capabilities/main.json',
    ]) {
      expect(() => assertAllowedTauri10Paths([nativeReader, path])).toThrow(
        expect.objectContaining({ category: 'unreviewed-tauri-10-path' }),
      );
    }
  });

  it('rejects a staged protected edit even when the checkout shows the approved bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tauri-baseline-index-test-'));
    temporaryRoots.push(root);
    const source = fileURLToPath(new URL('..', import.meta.url));
    const runGit = promisify(execFile);
    const options = {
      cwd: root,
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    };
    await runGit(
      'git',
      ['clone', '--quiet', '--shared', '--no-checkout', source, '.'],
      options,
    );
    await runGit(
      'git',
      ['checkout', '--quiet', '--detach', manifest.commit],
      options,
    );
    const manifestPath = 'ci/tauri-01-09-baseline.json';
    await writeFile(
      join(root, manifestPath),
      await readFile(join(source, manifestPath)),
    );
    await expect(validateReviewedTauri09Baseline(root)).resolves.toMatchObject({
      changedPaths: [manifestPath],
    });

    const protectedPath =
      'spikes/tauri-dev-shell/src-tauri/capabilities/main.json';
    const target = join(root, protectedPath);
    const original = await readFile(target);
    await writeFile(target, '{}\n');
    await runGit('git', ['add', '--', protectedPath], options);
    await writeFile(target, original);

    await expect(validateReviewedTauri09Baseline(root)).rejects.toMatchObject({
      category: 'unreviewed-tauri-10-path',
    });
  });
});
