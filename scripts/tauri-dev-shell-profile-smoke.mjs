#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { runDevShell } from './tauri-dev-shell.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INTERNAL_FIXTURE_FLAG = '--internal-fixture';
const INTERNAL_REPOSITORY_FIXTURE_FLAG = '--internal-repository-fixture';
const INTERNAL_ROLLBACK_FLAG = '--internal-rollback';
const SMOKE_PREFIX = 'harness-tauri-profile-smoke-';
const RESULT_KEYS = Object.freeze([
  'schemaVersion',
  'status',
  'routeCount',
  'projectCount',
  'workspaceCount',
  'sourceUnchanged',
  'destinationReadOnly',
  'persistedAcrossRestart',
  'pathsRedacted',
  'mutationDenied',
  'streamsDenied',
  'eventsDisabled',
  'credentialsRequireReauthentication',
  'settingsInactive',
  'rollbackProven',
  'deterministicShutdown',
  'restartCount',
]);

export class TauriProfileSmokeError extends Error {
  constructor(category, options) {
    super(`Tauri imported-profile smoke failed (${category})`, options);
    this.name = 'TauriProfileSmokeError';
    this.category = category;
  }
}

export function parseProfileSmokeArgs(argv) {
  let target;
  if (argv.length === 0) target = nativeHostTarget();
  else if (argv.length === 2 && argv[0] === '--target') target = argv[1];
  else throw new TauriProfileSmokeError('invalid');
  if (target !== nativeHostTarget())
    throw new TauriProfileSmokeError('non-native-target');
  return Object.freeze({ target });
}

export function assertProfileSmokeResult(value) {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== RESULT_KEYS.length ||
    !RESULT_KEYS.every((key) => Object.hasOwn(value, key)) ||
    value.schemaVersion !== 1 ||
    value.status !== 'passed' ||
    value.routeCount !== 4 ||
    !Number.isSafeInteger(value.projectCount) ||
    value.projectCount < 1 ||
    !Number.isSafeInteger(value.workspaceCount) ||
    value.workspaceCount < 1 ||
    value.restartCount !== 1 ||
    ![
      'sourceUnchanged',
      'destinationReadOnly',
      'persistedAcrossRestart',
      'pathsRedacted',
      'mutationDenied',
      'streamsDenied',
      'eventsDisabled',
      'credentialsRequireReauthentication',
      'settingsInactive',
      'rollbackProven',
      'deterministicShutdown',
    ].every((key) => value[key] === true)
  )
    throw new TauriProfileSmokeError('incomplete-proof');
  return Object.freeze({ ...value });
}

export function assertNativeImportedResult(value, expectedRestart) {
  const keys = [
    'schemaVersion',
    'status',
    'routeCount',
    'projectCount',
    'workspaceCount',
    'mutationDenied',
    'streamsDenied',
    'eventsDisabled',
    'pathsRedacted',
    'restartCount',
    'deterministicShutdown',
  ];
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key)) ||
    value.schemaVersion !== 1 ||
    value.status !== 'passed' ||
    value.routeCount !== 4 ||
    !Number.isSafeInteger(value.projectCount) ||
    value.projectCount < 1 ||
    !Number.isSafeInteger(value.workspaceCount) ||
    value.workspaceCount < 1 ||
    value.mutationDenied !== true ||
    value.streamsDenied !== true ||
    value.eventsDisabled !== true ||
    value.pathsRedacted !== true ||
    value.restartCount !== (expectedRestart ? 1 : 0) ||
    value.deterministicShutdown !== true
  )
    throw new TauriProfileSmokeError('native-proof');
  return value;
}

export function assertProfileFixtureEvidence(value) {
  const keys = [
    'schemaVersion',
    'dryRun',
    'applied',
    'projectCount',
    'workspaceCount',
    'credentials',
    'settingsInactive',
  ];
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key)) ||
    value.schemaVersion !== 1 ||
    value.dryRun !== true ||
    value.applied !== true ||
    !Number.isSafeInteger(value.projectCount) ||
    value.projectCount < 1 ||
    !Number.isSafeInteger(value.workspaceCount) ||
    value.workspaceCount < 1 ||
    value.credentials !== 'reauthentication_required' ||
    value.settingsInactive !== true
  )
    throw new TauriProfileSmokeError('fixture-evidence');
  return Object.freeze({ ...value });
}

export async function treeDigest(root) {
  const hash = createHash('sha256');
  async function visit(path, relativePath) {
    const entry = await lstat(path);
    if (entry.isDirectory()) {
      hash.update(`d\0${relativePath}\0`);
      const children = await readdir(path);
      children.sort();
      for (const child of children)
        await visit(join(path, child), join(relativePath, child));
    } else if (entry.isFile()) {
      const bytes = await readFile(path);
      hash.update(`f\0${relativePath}\0${bytes.length}\0`);
      hash.update(bytes);
    } else {
      throw new TauriProfileSmokeError('fixture-entry');
    }
  }
  await visit(root, '.');
  return hash.digest('hex');
}

async function runElectronHelper(flag, home) {
  const electron = createRequire(import.meta.url)('electron');
  if (typeof electron !== 'string')
    throw new TauriProfileSmokeError('electron-runtime');
  const tsx = join(REPOSITORY_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const child = spawn(
    electron,
    [
      tsx,
      '--tsconfig',
      join(REPOSITORY_ROOT, 'tsconfig.main.json'),
      fileURLToPath(import.meta.url),
      flag,
      home,
    ],
    {
      cwd: REPOSITORY_ROOT,
      stdio: 'inherit',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    },
  );
  await new Promise((resolveChild, rejectChild) => {
    child.once('error', rejectChild);
    child.once('exit', (code, signal) => {
      if (code === 0 && signal === null) resolveChild();
      else rejectChild(new TauriProfileSmokeError('electron-helper'));
    });
  });
}

function fixtureLocations(home) {
  const support = join(home, 'Library', 'Application Support');
  return {
    sourceProfileRoot: join(support, 'Harness'),
    destinationParent: join(support, 'Harness Tauri Migration Rehearsal'),
  };
}

async function assertFixtureHome(home) {
  const temp = await realpath(tmpdir());
  const entry = await lstat(home);
  if (
    dirname(home) !== temp ||
    !new RegExp(`^${SMOKE_PREFIX}[A-Za-z0-9]{6}$`, 'u').test(basename(home)) ||
    !entry.isDirectory() ||
    (entry.mode & 0o077) !== 0 ||
    entry.uid !== process.getuid?.() ||
    (await realpath(home)) !== home
  )
    throw new TauriProfileSmokeError('fixture-root');
}

async function createAndImportFixture(home, repositoryFixture = false) {
  await assertFixtureHome(home);
  const [{ default: BetterSqlite3 }, { runMigrations }, migration] =
    await Promise.all([
      import('better-sqlite3'),
      import('../src/main/db/migrations/index.ts'),
      import('../src/main/tauri/profileMigration.ts'),
    ]);
  const locations = fixtureLocations(home);
  const checkout = join(home, 'checkout');
  if (repositoryFixture) {
    await mkdir(checkout, { mode: 0o700 });
    await mkdir(join(checkout, '.git'), { mode: 0o700 });
    // The fixture is an unborn primary checkout. Its local branch intentionally
    // differs from the workspace's copied branch, and it needs no Git process.
    await mkdir(join(checkout, '.git', 'objects'), { mode: 0o700 });
    await mkdir(join(checkout, '.git', 'refs'), { mode: 0o700 });
    await writeFile(
      join(checkout, '.git', 'HEAD'),
      'ref: refs/heads/fixture-live-branch\n',
      { mode: 0o600, flag: 'wx' },
    );
    await writeFile(join(checkout, 'sample.txt'), 'Launcher-owned fixture\n', {
      mode: 0o600,
      flag: 'wx',
    });
  }
  for (const component of [
    'Library',
    'Library/Application Support',
    'Library/Application Support/Harness',
  ]) {
    await mkdir(join(home, component), { mode: 0o700 });
  }
  await writeFile(
    join(locations.sourceProfileRoot, 'settings.toml'),
    'theme = "dark"\nprivate = "smoke-token-looking-value"\n',
    { mode: 0o600 },
  );
  await writeFile(
    join(locations.sourceProfileRoot, 'root-directory.json'),
    `${JSON.stringify({ path: '/Volumes/External Harness Fixture' })}\n`,
    { mode: 0o600 },
  );
  await mkdir(join(locations.sourceProfileRoot, 'secrets'), { mode: 0o700 });
  await writeFile(
    join(locations.sourceProfileRoot, 'secrets', 'legacy-token.enc'),
    'fixture-secret-ciphertext',
    { mode: 0o600 },
  );
  await mkdir(join(locations.sourceProfileRoot, 'logs'), { mode: 0o700 });
  await writeFile(
    join(locations.sourceProfileRoot, 'logs', 'fixture.log'),
    'private log',
    { mode: 0o600 },
  );

  const database = new BetterSqlite3(
    join(locations.sourceProfileRoot, 'app.db'),
  );
  try {
    runMigrations(database);
    database.pragma('journal_mode = WAL');
    database.pragma('wal_checkpoint(TRUNCATE)');
    database.pragma('wal_autocheckpoint = 0');
    const projectIds = [randomUUID(), randomUUID()];
    const workspaceIds = [randomUUID(), randomUUID(), randomUUID()];
    const insertProject = database.prepare(
      'INSERT INTO projects (id,name,origin_url,default_branch,repo_path,created_at,directory_name,archived_at) VALUES (?,?,?,?,?,?,?,NULL)',
    );
    const insertWorkspace = database.prepare(
      'INSERT INTO workspaces (id,project_id,name,branch,base_branch,worktree_path,status,source_kind,source_ref,harness,port,created_at,archived_at,pr_number,location,is_unread,is_pinned) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,?,?)',
    );
    database.transaction(() => {
      insertProject.run(
        projectIds[0],
        'Private Fixture Alpha',
        'https://example.invalid/alpha',
        'main',
        '/Volumes/External/alpha',
        100,
        'private-alpha',
      );
      insertProject.run(
        projectIds[1],
        'Private Fixture Beta',
        'https://example.invalid/beta',
        'trunk',
        repositoryFixture ? checkout : '/Volumes/External/beta',
        200,
        'private-beta',
      );
      for (const [index, projectId] of [
        projectIds[0],
        projectIds[0],
        projectIds[1],
      ].entries()) {
        insertWorkspace.run(
          workspaceIds[index],
          projectId,
          `Private Workspace ${index + 1}`,
          `feature/private-${index + 1}`,
          index === 2 ? 'trunk' : 'main',
          `/Volumes/External/worktree-${index + 1}`,
          'idle',
          'branch',
          `feature/private-${index + 1}`,
          'codex',
          null,
          300 + index,
          'worktree',
          0,
          index === 0 ? 1 : 0,
        );
      }
      database
        .prepare(
          'INSERT INTO integrations (id,kind,account_label,token_ref,created_at) VALUES (?,?,?,?,?)',
        )
        .run(
          randomUUID(),
          'github',
          'private-account',
          'legacy-token.enc',
          400,
        );
    })();

    const sourceBefore = await treeDigest(locations.sourceProfileRoot);
    const dryRun = await migration.runProfileMigration({
      ...locations,
      mode: 'dry-run',
      ownerId: 'fixture-dry-run',
    });
    const applied = await migration.runProfileMigration({
      ...locations,
      mode: 'apply',
      ownerId: 'fixture-apply',
    });
    if (sourceBefore !== (await treeDigest(locations.sourceProfileRoot))) {
      throw new TauriProfileSmokeError('source-changed');
    }
    await writeFile(
      join(home, 'fixture-evidence.json'),
      JSON.stringify({
        schemaVersion: 1,
        dryRun: dryRun.status === 'ready',
        applied: applied.status === 'applied',
        projectCount: applied.projectCount,
        workspaceCount: applied.workspaceCount,
        credentials: applied.credentials,
        settingsInactive:
          applied.preservedSettings && applied.preservedRootPreference,
      }),
      { mode: 0o600 },
    );
  } finally {
    database.close();
  }
}

export async function createRepositorySmokeFixture() {
  const home = await realpath(await mkdtemp(join(tmpdir(), SMOKE_PREFIX)));
  try {
    await chmod(home, 0o700);
    await runElectronHelper(INTERNAL_REPOSITORY_FIXTURE_FLAG, home);
    const evidence = assertProfileFixtureEvidence(
      JSON.parse(await readFile(join(home, 'fixture-evidence.json'), 'utf8')),
    );
    return {
      home,
      checkout: join(home, 'checkout'),
      evidence,
      ...fixtureLocations(home),
    };
  } catch (error) {
    await rm(home, { recursive: true, force: true });
    throw error;
  }
}

async function rollbackFixture(home) {
  await assertFixtureHome(home);
  for (const component of ['Library', 'Library/Application Support']) {
    const path = join(home, component);
    if (!(await lstat(path)).isDirectory() || (await realpath(path)) !== path)
      throw new TauriProfileSmokeError('fixture-root');
  }
  const { runProfileMigration } =
    await import('../src/main/tauri/profileMigration.ts');
  const result = await runProfileMigration({
    ...fixtureLocations(home),
    mode: 'rollback',
    ownerId: 'fixture-rollback',
  });
  if (result.status !== 'rolled-back')
    throw new TauriProfileSmokeError('rollback');
}

async function runNativeProfileSmoke() {
  const home = await realpath(await mkdtemp(join(tmpdir(), SMOKE_PREFIX)));
  await chmod(home, 0o700);
  try {
    await runElectronHelper(INTERNAL_FIXTURE_FLAG, home);
    const locations = fixtureLocations(home);
    const evidence = assertProfileFixtureEvidence(
      JSON.parse(await readFile(join(home, 'fixture-evidence.json'), 'utf8')),
    );
    const sourceBefore = await treeDigest(locations.sourceProfileRoot);
    const destinationBefore = await treeDigest(locations.destinationParent);
    let output = '';
    let outputBytes = 0;
    const captureOutput = (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes <= 256 * 1024) output += chunk.toString('utf8');
    };
    const first = assertNativeImportedResult(
      (
        await runDevShell(
          {
            smoke: true,
            profileMode: 'imported-read-only',
            importedSmokeRestart: true,
          },
          { profileHome: home, captureOutput },
        )
      ).result,
      true,
    );
    const destinationAfterFirst = await treeDigest(locations.destinationParent);
    const second = assertNativeImportedResult(
      (
        await runDevShell(
          {
            smoke: true,
            profileMode: 'imported-read-only',
            importedSmokeRestart: false,
          },
          { profileHome: home, captureOutput },
        )
      ).result,
      false,
    );
    if (
      first.projectCount !== evidence.projectCount ||
      first.workspaceCount !== evidence.workspaceCount ||
      second.projectCount !== evidence.projectCount ||
      second.workspaceCount !== evidence.workspaceCount
    )
      throw new TauriProfileSmokeError('fixture-counts');
    const destinationAfterSecond = await treeDigest(
      locations.destinationParent,
    );
    const sourceAfterLaunches = await treeDigest(locations.sourceProfileRoot);
    if (outputBytes > 256 * 1024)
      throw new TauriProfileSmokeError('output-capacity');
    const privateEvidence =
      JSON.stringify({ first, second, evidence }) + output;
    const pathsRedacted = ![
      home,
      'Private Fixture',
      'Private Workspace',
      'legacy-token',
      'smoke-token-looking-value',
      '/Volumes/External',
      'private-account',
      'fixture-secret-ciphertext',
    ].some((sentinel) => privateEvidence.includes(sentinel));
    await runElectronHelper(INTERNAL_ROLLBACK_FLAG, home);
    const sourceAfterRollback = await treeDigest(locations.sourceProfileRoot);
    let rollbackProven = false;
    try {
      await lstat(join(locations.destinationParent, 'current.json'));
    } catch (error) {
      rollbackProven = error?.code === 'ENOENT';
    }
    const result = {
      schemaVersion: 1,
      status: 'passed',
      routeCount: 4,
      projectCount: first.projectCount,
      workspaceCount: first.workspaceCount,
      sourceUnchanged:
        sourceBefore === sourceAfterLaunches &&
        sourceBefore === sourceAfterRollback,
      destinationReadOnly:
        destinationBefore === destinationAfterFirst &&
        destinationAfterFirst === destinationAfterSecond,
      persistedAcrossRestart:
        first.projectCount === second.projectCount &&
        first.workspaceCount === second.workspaceCount,
      pathsRedacted:
        pathsRedacted && first.pathsRedacted && second.pathsRedacted,
      mutationDenied: first.mutationDenied && second.mutationDenied,
      streamsDenied: first.streamsDenied && second.streamsDenied,
      eventsDisabled: first.eventsDisabled && second.eventsDisabled,
      credentialsRequireReauthentication:
        evidence.credentials === 'reauthentication_required',
      settingsInactive: evidence.settingsInactive === true,
      rollbackProven,
      deterministicShutdown:
        first.deterministicShutdown && second.deterministicShutdown,
      restartCount: first.restartCount + second.restartCount,
    };
    if (process.env.HARNESS_TAURI_PROFILE_SMOKE_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify(result)}\n`);
    }
    return assertProfileSmokeResult(result);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 2 && argv[0] === INTERNAL_REPOSITORY_FIXTURE_FLAG) {
    await createAndImportFixture(resolve(argv[1]), true);
    return;
  }
  if (argv.length === 2 && argv[0] === INTERNAL_FIXTURE_FLAG) {
    await createAndImportFixture(resolve(argv[1]));
    return;
  }
  if (argv.length === 2 && argv[0] === INTERNAL_ROLLBACK_FLAG) {
    await rollbackFixture(resolve(argv[1]));
    return;
  }
  parseProfileSmokeArgs(argv);
  process.stdout.write(`${JSON.stringify(await runNativeProfileSmoke())}\n`);
}

const invoked = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : undefined;
if (invoked === import.meta.url) {
  main().catch((error) => {
    const category =
      process.argv.includes(INTERNAL_FIXTURE_FLAG) ||
      process.argv.includes(INTERNAL_REPOSITORY_FIXTURE_FLAG) ||
      process.argv.includes(INTERNAL_ROLLBACK_FLAG)
        ? error?.details?.category
        : undefined;
    process.stderr.write(
      `${typeof category === 'string' && /^[a-z-]{1,64}$/u.test(category) ? `Tauri fixture operation failed (${category})` : error instanceof TauriProfileSmokeError ? error.message : 'Tauri imported-profile smoke failed'}\n`,
    );
    process.exitCode = 1;
  });
}
