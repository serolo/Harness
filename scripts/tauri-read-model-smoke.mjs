#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { execFile as execFileCallback, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const DEFAULT_TIMEOUT_MS = 90_000;

const EXPECTED_ROUTES = Object.freeze([
  'app:ping',
  'project:list',
  'workspace:list',
  'workspace:get',
]);
export const EXPECTED_RESPONSE_DIGESTS = Object.freeze([
  'c48b5b1a9776c84602de2306d7903a7241158a5077e7a8519af75c33441b8334',
  '23f1b29155a1fa3cc365a4784490b981f2435d96d44c0d1d127ef2a488861dd1',
  'bdf1c55bb454b539f15fe631bde3562c61c4c424d95f195596c29b948fc39cf5',
  'f59f26067c37c34923bffcb470ca527d788a40ac420cb084e141e866e76b586b',
  'ab96a4cada38b26d5e97933725550eb41c29fd466e27562881d6dfd8c2000061',
  '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
  '13f94ef712eec409ac667f05ee9edfa78a1462d4a7a99d1654171b11ba357e78',
  '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
]);
const RESULT_FIELDS = new Set([
  'schemaVersion',
  'protocolVersion',
  'nodeVersion',
  'nodeModuleAbi',
  'architecture',
  'routeCount',
  'parityCaseCount',
  'errorCategories',
  'responseDigests',
  'sourceDigestUnchanged',
  'exclusiveOwnership',
  'crashRecovery',
  'pendingFailedExactlyOnce',
  'noReplayObserved',
  'restartCount',
  'secondCrashOpenedCircuit',
  'deterministicShutdown',
  'processGroupsGone',
  'destinationRemoved',
  'hostileCloseMatrix',
]);

export class ReadModelSmokeError extends Error {
  constructor(stage, category, options) {
    super(`Tauri read-model smoke failed at ${stage} (${category})`, options);
    this.name = 'ReadModelSmokeError';
    this.stage = stage;
    this.category = category;
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseSmokeArgs(argv) {
  let appPath = resolve(
    'spikes/tauri-read-model/src-tauri/target/release/bundle/macos/Harness Tauri Read Model Spike.app',
  );
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let scenario = 'all';
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--app') {
      appPath = argv[++index];
    } else if (argv[index] === '--timeout-ms') {
      timeoutMs = Number(argv[++index]);
    } else if (argv[index] === '--scenario') {
      scenario = argv[++index];
    } else {
      throw new ReadModelSmokeError('arguments', 'invalid');
    }
  }
  if (
    !isAbsolute(appPath) ||
    !appPath.endsWith('.app') ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1_000 ||
    timeoutMs > 300_000 ||
    scenario !== 'all'
  )
    throw new ReadModelSmokeError('arguments', 'invalid');
  return { appPath, timeoutMs, scenario };
}

export function assertSmokeOwnedFixture(fixtureRoot, smokeRoot) {
  const root = resolve(smokeRoot);
  const fixture = resolve(fixtureRoot);
  if (fixture === root || !fixture.startsWith(`${root}${sep}`)) {
    throw new ReadModelSmokeError('fixture', 'not-smoke-owned');
  }
  return fixture;
}

export function assertReadModelSmokeResult(value) {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== RESULT_FIELDS.size ||
    Object.keys(value).some((field) => !RESULT_FIELDS.has(field))
  ) {
    throw new ReadModelSmokeError('result', 'invalid-shape');
  }
  const requiredTrue = [
    'sourceDigestUnchanged',
    'exclusiveOwnership',
    'crashRecovery',
    'pendingFailedExactlyOnce',
    'noReplayObserved',
    'secondCrashOpenedCircuit',
    'deterministicShutdown',
    'processGroupsGone',
    'destinationRemoved',
    'hostileCloseMatrix',
  ];
  if (
    value.schemaVersion !== 1 ||
    value.protocolVersion !== 1 ||
    value.nodeVersion !== 'v22.12.0' ||
    value.nodeModuleAbi !== '127' ||
    !['arm64', 'x64'].includes(value.architecture) ||
    value.routeCount !== EXPECTED_ROUTES.length ||
    !Number.isSafeInteger(value.parityCaseCount) ||
    value.parityCaseCount < 8 ||
    value.restartCount !== 1 ||
    requiredTrue.some((field) => value[field] !== true) ||
    !Array.isArray(value.errorCategories) ||
    value.errorCategories.length < 8 ||
    value.errorCategories.some(
      (entry) =>
        typeof entry !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/u.test(entry),
    ) ||
    !Array.isArray(value.responseDigests) ||
    value.responseDigests.length !== value.parityCaseCount ||
    JSON.stringify(value.responseDigests) !==
      JSON.stringify(EXPECTED_RESPONSE_DIGESTS) ||
    value.responseDigests.some(
      (digest) => typeof digest !== 'string' || !/^[a-f0-9]{64}$/u.test(digest),
    )
  ) {
    throw new ReadModelSmokeError('result', 'incomplete-proof');
  }
  return value;
}

export function assertPidLedger(value) {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 3 ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.pids) ||
    !Array.isArray(value.processGroups) ||
    [...value.pids, ...value.processGroups].some(
      (pid) => !Number.isSafeInteger(pid) || pid <= 0,
    ) ||
    new Set(value.pids).size !== value.pids.length ||
    new Set(value.processGroups).size !== value.processGroups.length
  ) {
    throw new ReadModelSmokeError('pid-ledger', 'invalid-shape');
  }
  return value;
}

export async function assertNoLiveProcesses(ledger) {
  for (const pid of ledger.pids) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error?.code === 'ESRCH') continue;
      throw new ReadModelSmokeError('cleanup', 'pid-probe-failed');
    }
    throw new ReadModelSmokeError('cleanup', 'pid-survived');
  }
  for (const processGroup of ledger.processGroups) {
    try {
      process.kill(-processGroup, 0);
    } catch (error) {
      if (error?.code === 'ESRCH') continue;
      throw new ReadModelSmokeError('cleanup', 'pgid-probe-failed');
    }
    throw new ReadModelSmokeError('cleanup', 'process-group-survived');
  }
}

export async function assertRemoved(path) {
  try {
    await stat(path);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw new ReadModelSmokeError('cleanup', 'destination-probe-failed');
  }
  throw new ReadModelSmokeError('cleanup', 'destination-survived');
}

export async function readMarker(path) {
  try {
    const canonical = await realpath(path);
    return JSON.parse(await readFile(canonical, 'utf8'));
  } catch (cause) {
    throw new ReadModelSmokeError('marker', 'unreadable', { cause });
  }
}

async function resolveBundle(appPath) {
  const canonicalApp = await realpath(appPath).catch((cause) => {
    throw new ReadModelSmokeError('artifact', 'missing-app', { cause });
  });
  const plist = join(canonicalApp, 'Contents', 'Info.plist');
  const { stdout } = await execFile('/usr/bin/plutil', [
    '-extract',
    'CFBundleExecutable',
    'raw',
    '-o',
    '-',
    plist,
  ]).catch((cause) => {
    throw new ReadModelSmokeError('artifact', 'invalid-plist', { cause });
  });
  const name = stdout.trim();
  if (!name || basename(name) !== name)
    throw new ReadModelSmokeError('artifact', 'invalid-executable');
  const executable = await realpath(
    join(canonicalApp, 'Contents', 'MacOS', name),
  );
  await access(executable, constants.X_OK);
  const packagedNode = join(
    canonicalApp,
    'Contents',
    'MacOS',
    'harness-read-model-node',
  );
  const nativeModule = join(
    canonicalApp,
    'Contents',
    'Resources',
    'read-model',
    'node_modules',
    'better-sqlite3',
  );
  await access(packagedNode, constants.X_OK);
  await stat(nativeModule);
  return { executable, packagedNode, nativeModule };
}

const SEED_SCRIPT = `
const Database = require(process.argv[2]);
const fs = require('node:fs');
const path = require('node:path');
const profile = process.argv[3];
const ready = process.argv[4];
const db = new Database(path.join(profile, 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('wal_autocheckpoint = 0');
db.exec(\`
CREATE TABLE projects (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, origin_url TEXT NOT NULL,
 default_branch TEXT NOT NULL, repo_path TEXT NOT NULL, created_at INTEGER NOT NULL,
 directory_name TEXT, archived_at INTEGER
);
CREATE TABLE workspaces (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, branch TEXT NOT NULL,
 base_branch TEXT NOT NULL, worktree_path TEXT, status TEXT NOT NULL, source_kind TEXT,
 source_ref TEXT, harness TEXT NOT NULL, port INTEGER, created_at INTEGER NOT NULL,
 archived_at INTEGER, pr_number INTEGER, location TEXT NOT NULL, is_unread INTEGER NOT NULL,
 is_pinned INTEGER NOT NULL, jira_site TEXT, jira_issue_key TEXT, jira_issue_title TEXT,
 jira_issue_status TEXT, jira_attached_at INTEGER, jira_refreshed_at INTEGER
);
PRAGMA user_version = 28;
\`);
const project = db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?,?,?)');
project.run('project-1','Older','https://invalid/one.git','main','/synthetic/one',100,'older',null);
project.run('project-2','Newest','https://invalid/two.git','main','/synthetic/two',200,'newest',null);
project.run('project-unicode','雪','https://invalid/unicode.git','main','/synthetic/unicode',150,'unicode',null);
const workspace = db.prepare('INSERT INTO workspaces VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
workspace.run('workspace-active','project-2','Active','feature','main','/synthetic/worktree','idle',null,null,'codex',null,300,null,null,'worktree',0,1,null,null,null,null,null,null);
workspace.run('workspace-archived','project-2','Archived','old','main',null,'archived',null,null,'codex',null,250,260,null,'worktree',0,0,null,null,null,null,null,null);
workspace.run('workspace-unicode','project-unicode','東京','unicode','main','/synthetic/unicode-tree','needs_attention',null,null,'codex',null,275,null,null,'worktree',1,0,null,null,null,null,null,null);
fs.writeFileSync(ready, JSON.stringify({ready:true}));
const stop = () => { try { db.close(); } finally { process.exit(0); } };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
setInterval(() => {}, 1000);
`;

async function waitForJson(path, timeoutMs, validator) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return validator(JSON.parse(await readFile(path, 'utf8')));
    } catch (error) {
      if (error instanceof SyntaxError || error?.code === 'ENOENT') {
        await new Promise((resolvePoll) => setTimeout(resolvePoll, 100));
        continue;
      }
      throw error;
    }
  }
  throw new ReadModelSmokeError('marker', 'timeout');
}

function waitForExit(child, timeoutMs) {
  return new Promise((resolveExit, reject) => {
    const timer = setTimeout(
      () => reject(new ReadModelSmokeError('app-exit', 'timeout')),
      timeoutMs,
    );
    child.once('error', (cause) => {
      clearTimeout(timer);
      reject(new ReadModelSmokeError('app-launch', 'failed', { cause }));
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (code === 0 && signal === null) resolveExit();
      else reject(new ReadModelSmokeError('app-exit', 'unclean'));
    });
  });
}

async function fixtureDigest(profile) {
  const digest = createHash('sha256');
  for (const relative of [
    'app.db',
    'app.db-wal',
    'root-directory.json',
    'settings.toml',
    join('secrets', 'read-model-fixture.enc'),
  ]) {
    digest.update(relative);
    digest.update(await readFile(join(profile, relative)));
  }
  return digest.digest('hex');
}

export async function runSmoke({ appPath, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (process.platform !== 'darwin')
    throw new ReadModelSmokeError('host', 'unsupported-platform');
  const bundle = await resolveBundle(appPath);
  const smokeRoot = await mkdtemp(
    join(tmpdir(), 'harness-tauri-read-model-smoke-'),
  );
  const profile = join(smokeRoot, 'harness-tauri-read-model-source');
  const secrets = join(profile, 'secrets');
  const home = join(smokeRoot, 'home');
  await mkdir(secrets, { recursive: true, mode: 0o700 });
  await mkdir(home, { mode: 0o700 });
  await writeFile(join(profile, 'root-directory.json'), '{"version":1}\n');
  await writeFile(join(profile, 'settings.toml'), 'theme = "system"\n');
  await writeFile(
    join(secrets, 'read-model-fixture.enc'),
    'opaque-synthetic-ciphertext\n',
  );
  const seedPath = join(smokeRoot, 'seed.cjs');
  const readyPath = join(smokeRoot, 'seed-ready.json');
  await writeFile(seedPath, SEED_SCRIPT, { mode: 0o600 });
  const seeder = spawn(
    bundle.packagedNode,
    [seedPath, bundle.nativeModule, profile, readyPath],
    { stdio: 'ignore' },
  );
  const resultPath = join(smokeRoot, 'result.json');
  const ledgerPath = join(smokeRoot, 'pids.json');
  let app;
  try {
    await waitForJson(readyPath, timeoutMs, (value) => {
      if (value?.ready !== true)
        throw new ReadModelSmokeError('fixture', 'seed-failed');
      return value;
    });
    const before = await fixtureDigest(profile);
    app = spawn(bundle.executable, [], {
      env: {
        ...process.env,
        HOME: home,
        TMPDIR: smokeRoot,
        HARNESS_TAURI_READ_MODEL_SOURCE_PROFILE: profile,
        HARNESS_TAURI_READ_MODEL_SMOKE_RESULT: resultPath,
        HARNESS_TAURI_READ_MODEL_PID_LEDGER: ledgerPath,
      },
      stdio:
        process.env.HARNESS_TAURI_READ_MODEL_DEBUG === '1'
          ? ['ignore', 'inherit', 'inherit']
          : 'ignore',
    });
    const [result, ledger] = await Promise.all([
      waitForJson(resultPath, timeoutMs, assertReadModelSmokeResult),
      waitForJson(ledgerPath, timeoutMs, assertPidLedger),
      waitForExit(app, timeoutMs),
    ]);
    if ((await fixtureDigest(profile)) !== before)
      throw new ReadModelSmokeError('source', 'mutated');
    await assertNoLiveProcesses(ledger);
    return result;
  } finally {
    if (app && app.exitCode === null && app.signalCode === null)
      app.kill('SIGKILL');
    if (seeder.exitCode === null && seeder.signalCode === null)
      seeder.kill('SIGTERM');
    await rm(smokeRoot, { recursive: true, force: true });
  }
}

async function main() {
  const options = parseSmokeArgs(process.argv.slice(2));
  const result = await runSmoke(options);
  process.stdout.write(
    `${JSON.stringify({ status: 'passed', routeCount: result.routeCount, restartCount: result.restartCount })}\n`,
  );
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof ReadModelSmokeError ? error.message : 'Tauri read-model smoke failed (unexpected)'}\n`,
    );
    process.exitCode = 1;
  });
}
