#!/usr/bin/env node

import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, opendir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MANIFEST = join('ci', 'tauri-01-06-baseline.json');
const REVIEWED_MANIFEST = join('ci', 'tauri-01-07-baseline.json');
const REVIEWED_TAURI_08_MANIFEST = join('ci', 'tauri-01-08-baseline.json');
const REVIEWED_TAURI_09_MANIFEST = join('ci', 'tauri-01-09-baseline.json');
const REVIEWED_TAURI_09_COMMIT = 'af35da7ce309b90cf3a092aad5413fe372baca92';
const FULL_COMMIT_PATTERN = /^[a-f0-9]{40}$/u;
const REVIEWED_REQUIRED_PATHS = Object.freeze([
  'plans/tauri-07-github-read-parity-plan.md',
  'reports/tauri-07-github-read-parity.md',
  'reports/tauri-07-github-read-parity-implementation-report.md',
  'scripts/tauri-dev-shell-github-smoke.mjs',
  'spikes/tauri-dev-shell/src-tauri/src/broker.rs',
  'spikes/tauri-dev-shell/src/transport.ts',
  'src/main/tauri/devShellGithub.ts',
]);
const REVIEWED_TAURI_08_REQUIRED_PATHS = Object.freeze([
  'plans/tauri-08-synthetic-workspace-lifecycle-event-parity-plan.md',
  'reports/tauri-08-workspace-lifecycle-event-parity.md',
  'reports/tauri-08-workspace-lifecycle-event-parity-implementation-report.md',
  'scripts/tauri-dev-shell-workspace-smoke.mjs',
  'src/main/tauri/devShellWorkspace.ts',
  'spikes/tauri-dev-shell/src-tauri/src/broker.rs',
  'spikes/tauri-dev-shell/src/transport.ts',
]);
const REVIEWED_TAURI_08_CLOSURE_PATHS = Object.freeze([
  'reports/tauri-07-closure.md',
  'reports/tauri-08-workspace-lifecycle-event-parity.md',
  'reports/tauri-08-workspace-lifecycle-event-parity-implementation-report.md',
]);
const REVIEWED_TAURI_09_CLOSURE_PATHS = Object.freeze([
  'reports/tauri-09-profile-migration-read-shell.md',
  'reports/tauri-09-profile-migration-read-shell-implementation-report.md',
]);
const REVIEWED_TAURI_09_REQUIRED_PATHS = Object.freeze([
  'ci/tauri-profile-migration-gates.sh',
  'docs/tauri-profile-migration-rehearsal.md',
  'plans/tauri-09-durable-profile-migration-read-shell-plan.md',
  'scripts/tauri-dev-shell-profile-smoke.mjs',
  'src/main/tauri/importedProfileRead.ts',
  'src/main/tauri/profileMigration.ts',
  'src/renderer/app/ImportedProfile.tsx',
  'src/renderer/app/ImportedProfile.test.tsx',
]);
const TAURI_08_ALLOWED_EXACT_PATHS = new Set([
  'ci/tauri-01-07-baseline.json',
  'ci/tauri-dev-shell-gates.sh',
  'ci/tauri-workspace-lifecycle-gates.sh',
  'docs/tauri-route-parity.md',
  'package.json',
  'plans/tauri-08-synthetic-workspace-lifecycle-event-parity-plan.md',
  'reports/tauri-07-closure.md',
  'reports/tauri-07-github-read-parity.md',
  'reports/tauri-07-github-read-parity-implementation-report.md',
  'scripts/tauri-baseline-inventory.mjs',
  'scripts/tauri-baseline-inventory.test.ts',
  'scripts/tauri-dev-shell-stage.mjs',
  'scripts/tauri-dev-shell-stage.test.ts',
  'scripts/tauri-dev-shell-github-smoke.mjs',
  'scripts/tauri-dev-shell-github-smoke.test.ts',
  'scripts/tauri-dev-shell-smoke.mjs',
  'scripts/tauri-dev-shell-smoke.test.ts',
  'scripts/tauri-dev-shell-workspace-smoke.mjs',
  'scripts/tauri-dev-shell-workspace-smoke.test.ts',
  'scripts/tauri-dev-shell.mjs',
  'scripts/tauri-dev-shell.test.ts',
  'spikes/tauri-dev-shell/AGENTS.md',
  'spikes/tauri-dev-shell/README.md',
  'spikes/tauri-dev-shell/sidecar/tsconfig.json',
  'spikes/tauri-dev-shell/src/transport.test.ts',
  'spikes/tauri-dev-shell/src/transport.ts',
  'src/main/ipc/readModelRoutes.test.ts',
  'src/main/ipc/readModelRoutes.ts',
  'src/main/tauri/devShellPty.test.ts',
  'src/main/tauri/devShellPty.ts',
  'src/main/tauri/devShellSidecar.test.ts',
  'src/main/tauri/devShellSidecar.ts',
  'src/main/tauri/devShellWorkspace.test.ts',
  'src/main/tauri/devShellWorkspace.ts',
  'vitest.config.ts',
]);
const TAURI_08_ALLOWED_PREFIXES = Object.freeze([
  'reports/tauri-08-',
  'spikes/tauri-dev-shell/src-tauri/src/',
]);
const TAURI_09_ALLOWED_EXACT_PATHS = new Set([
  'ci/tauri-01-08-baseline.json',
  'ci/tauri-profile-migration-gates.sh',
  'docs/tauri-profile-migration-rehearsal.md',
  'docs/tauri-route-parity.md',
  'package.json',
  'plans/tauri-09-durable-profile-migration-read-shell-plan.md',
  'scripts/tauri-baseline-inventory.mjs',
  'scripts/tauri-baseline-inventory.test.ts',
  'scripts/tauri-dev-shell-profile-smoke.mjs',
  'scripts/tauri-dev-shell-profile-smoke.test.ts',
  'scripts/tauri-dev-shell-smoke.mjs',
  'scripts/tauri-dev-shell-smoke.test.ts',
  'scripts/tauri-dev-shell-stage.mjs',
  'scripts/tauri-dev-shell-stage.test.ts',
  'scripts/tauri-dev-shell.mjs',
  'scripts/tauri-dev-shell.test.ts',
  'scripts/tauri-profile-migrate.mjs',
  'scripts/tauri-profile-migrate.test.ts',
  'spikes/tauri-dev-shell/AGENTS.md',
  'spikes/tauri-dev-shell/README.md',
  'spikes/tauri-dev-shell/src/main.tsx',
  'spikes/tauri-dev-shell/src/transport.ts',
  'spikes/tauri-dev-shell/src/transport.test.ts',
  'src/renderer/app/ImportedProfile.tsx',
  'src/renderer/app/ImportedProfile.test.tsx',
  'src/renderer/app/providers.tsx',
  'src/renderer/features/sidebar/hooks.ts',
  'src/renderer/features/sidebar/Sidebar.tsx',
  'src/renderer/features/sidebar/ProjectGroup.tsx',
  'src/renderer/features/sidebar/WorkspaceItem.tsx',
  'src/main/tauri/devShellSidecar.ts',
  'src/main/tauri/devShellSidecar.test.ts',
  'src/main/tauri/importedProfileRead.ts',
  'src/main/tauri/importedProfileRead.test.ts',
  'src/main/tauri/profileMigration.ts',
  'src/main/tauri/profileMigration.test.ts',
  'vitest.config.ts',
]);
const TAURI_09_ALLOWED_PREFIXES = Object.freeze([
  'reports/tauri-09-',
  'spikes/tauri-dev-shell/src-tauri/src/',
]);
const TAURI_10_ALLOWED_PATHS = new Set([
  'ci/tauri-01-09-baseline.json',
  'ci/tauri-repository-read-gates.sh',
  'docs/tauri-route-parity.md',
  'package.json',
  'plans/tauri-10-verified-local-repository-read-plan.md',
  'reports/tauri-10-verified-local-repository-read.md',
  'reports/tauri-10-verified-local-repository-read-implementation-report.md',
  'scripts/tauri-baseline-inventory.mjs',
  'scripts/tauri-baseline-inventory.test.ts',
  'scripts/tauri-dev-shell-profile-smoke.mjs',
  'scripts/tauri-dev-shell-profile-smoke.test.ts',
  'scripts/tauri-dev-shell-repository-smoke.mjs',
  'scripts/tauri-dev-shell-repository-smoke.test.ts',
  'scripts/tauri-dev-shell.mjs',
  'scripts/tauri-dev-shell.test.ts',
  'spikes/tauri-dev-shell/AGENTS.md',
  'spikes/tauri-dev-shell/README.md',
  'spikes/tauri-dev-shell/src-tauri/src/broker.rs',
  'spikes/tauri-dev-shell/src-tauri/src/lib.rs',
  'spikes/tauri-dev-shell/src-tauri/src/supervisor.rs',
  'spikes/tauri-dev-shell/src-tauri/src/verified_repository.rs',
  'spikes/tauri-dev-shell/src/main.tsx',
  'spikes/tauri-dev-shell/src/transport.test.ts',
  'spikes/tauri-dev-shell/src/transport.ts',
  'src/main/tauri/devShellSidecar.test.ts',
  'src/main/tauri/devShellSidecar.ts',
  'src/main/tauri/importedProfileRead.test.ts',
  'src/main/tauri/importedProfileRead.ts',
  'src/renderer/app/ImportedProfile.test.tsx',
  'src/renderer/app/ImportedProfile.tsx',
  'vitest.config.ts',
]);
const MUTABLE_ARTIFACT_PREFIXES = Object.freeze([
  '.cache/',
  'dist/',
  'staging/',
  'src-tauri/binaries/',
  'src-tauri/resources/',
  'src-tauri/target/',
]);
const TAURI_07_DEV_SHELL_OWNERSHIP = Object.freeze([
  'AGENTS.md',
  'README.md',
  'src-tauri/src/',
  'src/transport.test.ts',
  'src/transport.ts',
]);

export const BASELINE_SCOPES = Object.freeze(
  [
    'spikes/tauri-shell',
    'spikes/tauri-sidecar',
    'spikes/tauri-read-model',
    'spikes/tauri-promotion',
    'spikes/tauri-dev-shell',
  ].map((root) =>
    Object.freeze({
      root,
      excludedPrefixes: Object.freeze([
        ...MUTABLE_ARTIFACT_PREFIXES,
        ...(root === 'spikes/tauri-dev-shell'
          ? TAURI_07_DEV_SHELL_OWNERSHIP
          : []),
      ]),
    }),
  ),
);

export class TauriBaselineInventoryError extends Error {
  constructor(category, options) {
    super(`Tauri baseline inventory failed (${category})`, options);
    this.name = 'TauriBaselineInventoryError';
    this.category = category;
  }
}

export function assertReviewedBaselineManifest(manifest) {
  if (
    !exactKeys(manifest, [
      'schemaVersion',
      'baseline',
      'commit',
      'reviewedAt',
      'reviewedBy',
    ]) ||
    manifest.schemaVersion !== 1 ||
    manifest.baseline !== 'tauri-01-07' ||
    typeof manifest.commit !== 'string' ||
    !FULL_COMMIT_PATTERN.test(manifest.commit) ||
    manifest.reviewedAt !== '2026-11-21' ||
    manifest.reviewedBy !== 'Sebastian Romero'
  ) {
    throw new TauriBaselineInventoryError('invalid-reviewed-manifest');
  }
  return Object.freeze({ ...manifest });
}

export function assertAllowedTauri08Paths(paths) {
  if (
    !Array.isArray(paths) ||
    paths.some(
      (path) =>
        typeof path !== 'string' ||
        path.length === 0 ||
        (!TAURI_08_ALLOWED_EXACT_PATHS.has(path) &&
          !TAURI_08_ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))),
    )
  ) {
    throw new TauriBaselineInventoryError('unreviewed-tauri-08-path');
  }
  return Object.freeze([...new Set(paths)].sort());
}

export function assertReviewedTauri08BaselineManifest(manifest) {
  if (
    !exactKeys(manifest, [
      'schemaVersion',
      'baseline',
      'commit',
      'reviewedAt',
      'reviewedBy',
      'closureDigests',
    ]) ||
    manifest.schemaVersion !== 1 ||
    manifest.baseline !== 'tauri-01-08' ||
    manifest.commit !== 'b45385ecaf6788eff7802321a9846b2b515a975e' ||
    manifest.reviewedAt !== '2026-11-21' ||
    manifest.reviewedBy !== 'Sebastian Romero' ||
    !exactKeys(manifest.closureDigests, REVIEWED_TAURI_08_CLOSURE_PATHS) ||
    !Object.values(manifest.closureDigests).every(
      (value) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value),
    )
  ) {
    throw new TauriBaselineInventoryError('invalid-reviewed-08-manifest');
  }
  return Object.freeze({ ...manifest });
}

export function assertAllowedTauri09Paths(paths) {
  if (
    !Array.isArray(paths) ||
    paths.some(
      (path) =>
        typeof path !== 'string' ||
        path.length === 0 ||
        (!TAURI_09_ALLOWED_EXACT_PATHS.has(path) &&
          !TAURI_09_ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))),
    )
  ) {
    throw new TauriBaselineInventoryError('unreviewed-tauri-09-path');
  }
  return Object.freeze([...new Set(paths)].sort());
}

export function assertReviewedTauri09BaselineManifest(manifest) {
  if (
    !exactKeys(manifest, [
      'schemaVersion',
      'baseline',
      'commit',
      'reviewedAt',
      'reviewedBy',
      'closureDigests',
    ]) ||
    manifest.schemaVersion !== 1 ||
    manifest.baseline !== 'tauri-01-09' ||
    manifest.commit !== REVIEWED_TAURI_09_COMMIT ||
    manifest.reviewedAt !== '2026-11-25' ||
    manifest.reviewedBy !== 'Sebastian Romero' ||
    !exactKeys(manifest.closureDigests, REVIEWED_TAURI_09_CLOSURE_PATHS) ||
    !Object.values(manifest.closureDigests).every(
      (value) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value),
    )
  ) {
    throw new TauriBaselineInventoryError('invalid-reviewed-09-manifest');
  }
  return Object.freeze({
    ...manifest,
    closureDigests: Object.freeze({ ...manifest.closureDigests }),
  });
}

export function assertAllowedTauri10Paths(paths) {
  if (
    !Array.isArray(paths) ||
    paths.some((path) => !TAURI_10_ALLOWED_PATHS.has(path))
  ) {
    throw new TauriBaselineInventoryError('unreviewed-tauri-10-path');
  }
  return Object.freeze([...new Set(paths)].sort());
}

function portablePath(value) {
  return value.split(sep).join('/');
}

function excluded(relativePath, excludedPrefixes) {
  if (relativePath.split('/').includes('.DS_Store')) return true;
  return excludedPrefixes.some(
    (prefix) =>
      relativePath === prefix.replace(/\/$/u, '') ||
      relativePath.startsWith(prefix),
  );
}

async function collectScopeFiles(repositoryRoot, scope) {
  const canonicalRepository = resolve(repositoryRoot);
  const scopeRoot = resolve(canonicalRepository, scope.root);
  if (
    scopeRoot === canonicalRepository ||
    !scopeRoot.startsWith(`${canonicalRepository}${sep}`)
  ) {
    throw new TauriBaselineInventoryError('invalid-scope');
  }
  const files = [];
  const pending = [scopeRoot];
  try {
    while (pending.length > 0) {
      const directory = pending.pop();
      for await (const entry of await opendir(directory)) {
        const absolutePath = join(directory, entry.name);
        const relativePath = portablePath(relative(scopeRoot, absolutePath));
        if (excluded(relativePath, scope.excludedPrefixes)) continue;
        const metadata = await lstat(absolutePath);
        if (metadata.isSymbolicLink()) {
          throw new TauriBaselineInventoryError('symbolic-link');
        }
        if (metadata.isDirectory()) {
          pending.push(absolutePath);
        } else if (metadata.isFile()) {
          files.push({ absolutePath, relativePath });
        } else {
          throw new TauriBaselineInventoryError('unsupported-entry');
        }
      }
    }
  } catch (cause) {
    if (cause instanceof TauriBaselineInventoryError) throw cause;
    throw new TauriBaselineInventoryError('unreadable-scope', { cause });
  }
  return files.sort((left, right) =>
    left.relativePath < right.relativePath
      ? -1
      : left.relativePath > right.relativePath
        ? 1
        : 0,
  );
}

async function digestScope(repositoryRoot, scope) {
  const files = await collectScopeFiles(repositoryRoot, scope);
  const digest = createHash('sha256');
  for (const file of files) {
    digest.update(file.relativePath);
    digest.update('\0');
    digest.update(await readFile(file.absolutePath));
    digest.update('\0');
  }
  return Object.freeze({
    root: scope.root,
    fileCount: files.length,
    sha256: digest.digest('hex'),
  });
}

export async function calculateBaselineManifest(
  repositoryRoot = REPOSITORY_ROOT,
  scopes = BASELINE_SCOPES,
) {
  return Object.freeze({
    schemaVersion: 1,
    baseline: 'tauri-01-06',
    scopes: await Promise.all(
      scopes.map((scope) => digestScope(repositoryRoot, scope)),
    ),
  });
}

function exactKeys(value, expected) {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

export async function assertBaselineManifest(
  manifest,
  repositoryRoot = REPOSITORY_ROOT,
  scopes = BASELINE_SCOPES,
) {
  if (
    !exactKeys(manifest, ['schemaVersion', 'baseline', 'scopes']) ||
    manifest.schemaVersion !== 1 ||
    manifest.baseline !== 'tauri-01-06' ||
    !Array.isArray(manifest.scopes) ||
    manifest.scopes.length !== scopes.length ||
    manifest.scopes.some(
      (scope, index) =>
        !exactKeys(scope, ['root', 'fileCount', 'sha256']) ||
        scope.root !== scopes[index].root ||
        !Number.isSafeInteger(scope.fileCount) ||
        scope.fileCount < 1 ||
        typeof scope.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(scope.sha256),
    )
  ) {
    throw new TauriBaselineInventoryError('invalid-manifest');
  }
  const actual = await calculateBaselineManifest(repositoryRoot, scopes);
  if (
    actual.scopes.some(
      (scope, index) =>
        scope.fileCount !== manifest.scopes[index].fileCount ||
        scope.sha256 !== manifest.scopes[index].sha256,
    )
  ) {
    throw new TauriBaselineInventoryError('baseline-changed');
  }
  return actual;
}

export async function validateBaselineManifest(
  repositoryRoot = REPOSITORY_ROOT,
  manifestPath = DEFAULT_MANIFEST,
) {
  let manifest;
  try {
    manifest = JSON.parse(
      await readFile(resolve(repositoryRoot, manifestPath), 'utf8'),
    );
  } catch (cause) {
    throw new TauriBaselineInventoryError('unreadable-manifest', { cause });
  }
  return assertBaselineManifest(manifest, repositoryRoot);
}

async function git(repositoryRoot, args) {
  try {
    return await execFile('/usr/bin/git', args, {
      cwd: repositoryRoot,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
  } catch (cause) {
    throw new TauriBaselineInventoryError('git-validation-failed', { cause });
  }
}

function outputPaths(stdout) {
  return stdout
    .split('\n')
    .map((path) => path.trim())
    .filter(Boolean);
}

export async function validateReviewedBaseline(
  repositoryRoot = REPOSITORY_ROOT,
  manifestPath = REVIEWED_MANIFEST,
) {
  let manifest;
  try {
    manifest = assertReviewedBaselineManifest(
      JSON.parse(await readFile(resolve(repositoryRoot, manifestPath), 'utf8')),
    );
  } catch (cause) {
    if (cause instanceof TauriBaselineInventoryError) throw cause;
    throw new TauriBaselineInventoryError('unreadable-reviewed-manifest', {
      cause,
    });
  }

  await git(repositoryRoot, ['cat-file', '-e', `${manifest.commit}^{commit}`]);
  await git(repositoryRoot, [
    'merge-base',
    '--is-ancestor',
    manifest.commit,
    'HEAD',
  ]);
  for (const path of REVIEWED_REQUIRED_PATHS) {
    await git(repositoryRoot, ['cat-file', '-e', `${manifest.commit}:${path}`]);
  }

  const closure = await readFile(
    resolve(repositoryRoot, 'reports', 'tauri-07-closure.md'),
    'utf8',
  ).catch((cause) => {
    throw new TauriBaselineInventoryError('unreadable-closure', { cause });
  });
  if (
    !closure.includes(manifest.commit) ||
    !closure.includes('Sebastian Romero') ||
    !closure.includes('CLOSED FOR TAURI 08 ENTRY')
  ) {
    throw new TauriBaselineInventoryError('closure-mismatch');
  }

  const [tracked, deleted, untracked] = await Promise.all([
    git(repositoryRoot, [
      'diff',
      '--name-only',
      '--diff-filter=ACDMRTUXB',
      manifest.commit,
      '--',
    ]),
    git(repositoryRoot, [
      'diff',
      '--name-only',
      '--diff-filter=D',
      manifest.commit,
      '--',
    ]),
    git(repositoryRoot, ['ls-files', '--others', '--exclude-standard']),
  ]);
  if (outputPaths(deleted.stdout).length !== 0) {
    throw new TauriBaselineInventoryError('tauri-08-deletion');
  }
  const changedPaths = assertAllowedTauri08Paths([
    ...outputPaths(tracked.stdout),
    ...outputPaths(untracked.stdout),
  ]);
  return Object.freeze({ manifest, changedPaths });
}

export async function validateReviewedTauri08Baseline(
  repositoryRoot = REPOSITORY_ROOT,
  manifestPath = REVIEWED_TAURI_08_MANIFEST,
) {
  let manifest;
  try {
    manifest = assertReviewedTauri08BaselineManifest(
      JSON.parse(await readFile(resolve(repositoryRoot, manifestPath), 'utf8')),
    );
  } catch (cause) {
    if (cause instanceof TauriBaselineInventoryError) throw cause;
    throw new TauriBaselineInventoryError('unreadable-reviewed-08-manifest', {
      cause,
    });
  }
  await git(repositoryRoot, ['cat-file', '-e', `${manifest.commit}^{commit}`]);
  await git(repositoryRoot, [
    'merge-base',
    '--is-ancestor',
    manifest.commit,
    'HEAD',
  ]);
  for (const path of REVIEWED_TAURI_08_REQUIRED_PATHS) {
    await git(repositoryRoot, ['cat-file', '-e', `${manifest.commit}:${path}`]);
  }
  for (const path of REVIEWED_TAURI_08_CLOSURE_PATHS) {
    const { stdout } = await git(repositoryRoot, [
      'show',
      `${manifest.commit}:${path}`,
    ]);
    if (
      createHash('sha256').update(stdout).digest('hex') !==
      manifest.closureDigests[path]
    ) {
      throw new TauriBaselineInventoryError('reviewed-08-closure-mismatch');
    }
  }
  const [tracked, deleted, untracked] = await Promise.all([
    git(repositoryRoot, [
      'diff',
      '--name-only',
      '--diff-filter=ACDMRTUXB',
      manifest.commit,
      '--',
    ]),
    git(repositoryRoot, [
      'diff',
      '--name-only',
      '--diff-filter=D',
      manifest.commit,
      '--',
    ]),
    git(repositoryRoot, ['ls-files', '--others', '--exclude-standard']),
  ]);
  if (outputPaths(deleted.stdout).length !== 0) {
    throw new TauriBaselineInventoryError('tauri-09-deletion');
  }
  const changedPaths = assertAllowedTauri09Paths([
    ...outputPaths(tracked.stdout),
    ...outputPaths(untracked.stdout),
  ]);
  return Object.freeze({ manifest, changedPaths });
}

export async function validateReviewedTauri09Baseline(
  repositoryRoot = REPOSITORY_ROOT,
  manifestPath = REVIEWED_TAURI_09_MANIFEST,
) {
  let manifest;
  try {
    manifest = assertReviewedTauri09BaselineManifest(
      JSON.parse(await readFile(resolve(repositoryRoot, manifestPath), 'utf8')),
    );
  } catch (cause) {
    if (cause instanceof TauriBaselineInventoryError) throw cause;
    throw new TauriBaselineInventoryError('unreadable-reviewed-09-manifest', {
      cause,
    });
  }

  await git(repositoryRoot, ['cat-file', '-e', `${manifest.commit}^{commit}`]);
  await git(repositoryRoot, [
    'merge-base',
    '--is-ancestor',
    manifest.commit,
    'HEAD',
  ]);
  for (const path of REVIEWED_TAURI_09_REQUIRED_PATHS) {
    await git(repositoryRoot, ['cat-file', '-e', `${manifest.commit}:${path}`]);
  }
  for (const path of REVIEWED_TAURI_09_CLOSURE_PATHS) {
    const { stdout } = await git(repositoryRoot, [
      'show',
      `${manifest.commit}:${path}`,
    ]);
    if (
      createHash('sha256').update(stdout).digest('hex') !==
      manifest.closureDigests[path]
    ) {
      throw new TauriBaselineInventoryError('reviewed-09-closure-mismatch');
    }
  }

  // Preserve path bytes instead of trimming them, and treat renames as deletions plus additions.
  const diff = ['diff', '--name-only', '--no-renames', '-z'];
  const baseline = [manifest.commit, '--'];
  // A working-tree file can match the baseline while the staged version differs.
  const [
    workingTree,
    staged,
    workingTreeDisruptive,
    stagedDisruptive,
    untracked,
  ] = await Promise.all([
    git(repositoryRoot, [...diff, ...baseline]),
    git(repositoryRoot, [...diff, '--cached', ...baseline]),
    git(repositoryRoot, [...diff, '--diff-filter=DT', ...baseline]),
    git(repositoryRoot, [...diff, '--cached', '--diff-filter=DT', ...baseline]),
    git(repositoryRoot, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);
  if (workingTreeDisruptive.stdout !== '' || stagedDisruptive.stdout !== '') {
    throw new TauriBaselineInventoryError('tauri-10-deletion-or-type-change');
  }
  const changedPaths = assertAllowedTauri10Paths(
    [workingTree, staged, untracked].flatMap(({ stdout }) =>
      stdout.split('\0').filter(Boolean),
    ),
  );
  return Object.freeze({ manifest, changedPaths });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--reviewed-01-09') {
    const result = await validateReviewedTauri09Baseline();
    process.stdout.write(
      `${JSON.stringify({
        status: 'passed',
        baseline: result.manifest.baseline,
        changedPathCount: result.changedPaths.length,
      })}\n`,
    );
    return;
  }
  if (args.length === 1 && args[0] === '--reviewed-01-08') {
    const result = await validateReviewedTauri08Baseline();
    process.stdout.write(
      `${JSON.stringify({
        status: 'passed',
        baseline: result.manifest.baseline,
        changedPathCount: result.changedPaths.length,
      })}\n`,
    );
    return;
  }
  if (args.length === 1 && args[0] === '--reviewed-01-07') {
    const result = await validateReviewedBaseline();
    process.stdout.write(
      `${JSON.stringify({
        status: 'passed',
        baseline: result.manifest.baseline,
        changedPathCount: result.changedPaths.length,
      })}\n`,
    );
    return;
  }
  if (args.length !== 0) {
    throw new TauriBaselineInventoryError('invalid-arguments');
  }
  const result = await validateBaselineManifest();
  process.stdout.write(
    `${JSON.stringify({
      status: 'passed',
      scopeCount: result.scopes.length,
      fileCount: result.scopes.reduce(
        (total, scope) => total + scope.fileCount,
        0,
      ),
    })}\n`,
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main().catch((error) => {
    process.stderr.write(
      `${
        error instanceof TauriBaselineInventoryError
          ? error.message
          : 'Tauri baseline inventory failed'
      }\n`,
    );
    process.exitCode = 1;
  });
}
