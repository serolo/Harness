// Verification-only driver for the *default* disposable runtime. No expected
// outcomes, caller-supplied paths, scripts, selectors, or credentials.
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import {
  appendFile,
  lstat,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  offlineAgentPins,
  offlineEnvironmentPins,
  offlineIntegrationsPins,
  prepareWorkspaceReview,
  observeWorkspaceGit,
  workspaceReviewSeal,
  WORKSPACE_REVIEW_ENV,
} from '../tauri-dev-shell-workspace-review.mjs';
import {
  assertNoRuntimeResidue,
  assertNoSessionProcesses,
  createDevShellEnvironment,
  ORDINARY_REGISTRATION_ENV,
  ordinaryRegistrationSeal,
  createOwnedProcessTracker,
  devShellFixturePaths,
  observeResumeProcesses,
  terminateTrackedOwnedProcesses,
  waitForOwnedProcessTreeExit,
} from '../tauri-dev-shell.mjs';
import {
  calculateSourceDigest,
  createDevShellStagePlan,
  nativeHostTarget,
  sha256File,
} from '../tauri-dev-shell-stage.mjs';
import { treeDigest } from '../tauri-dev-shell-profile-smoke.mjs';
import { buildWorkflowComparisonBundle } from '../tauri-dev-shell-repository-smoke.mjs';
import { checkout, gitSandbox, identity, sealTree } from './fixtures.mjs';
import { agentRecord, inspectAgentSlots } from './agent-storage.mjs';
import {
  completedEnvironment,
  inspectEnvironmentSlots,
} from './environment-storage.mjs';
import {
  completedIntegrations,
  inspectIntegrationsSlots,
} from './integrations-storage.mjs';
import { scenarios } from './scenarios.mjs';

const exec = promisify(execFile);
const limit = 4096;
const systemPath = '/usr/bin:/bin:/usr/sbin:/sbin';
const fixed = { env: { PATH: systemPath }, timeout: 10000, maxBuffer: 65536 };
const invalid = (tag = 'evidence') => new Error('tauri-comparison-' + tag);
function check(condition, tag) {
  if (!condition) throw invalid(tag);
}

const outcomes = {
  workspace: ['selected'],
  files: ['readme', 'capability-error'],
  changes: ['clean', 'modified', 'error-zero', 'error-hidden'],
  toolbar: ['browser-terminal', 'terminal-only'],
  github: ['disconnected', 'reads-denied'],
  project: ['registration-denied', 'menu-only'],
  branch: ['create-enabled'],
  location: ['worktree-only', 'both'],
  prs: ['offered', 'absent'],
  issues: ['offered', 'absent'],
  usage: ['loaded', 'capability-error'],
  metrics: ['loaded', 'capability-error'],
  agents: ['preferences-only', 'cli-and-key'],
  environment: ['restricted', 'editable'],
  integrations: ['restricted', 'managed'],
  theme: ['persisted-once'],
  chat: ['composer-disabled', 'completed-reloaded'],
};

// The supervised child vouches separately for each protected observation. A
// structurally correct pipe message alone cannot mint replayable evidence.
const verifiedIntegrations = new WeakSet();
const integrationsBindings = new WeakMap();
export function consumeIntegrationsEvidence(clean) {
  return verifiedIntegrations.delete(clean);
}

export function integrationsMatch(records, challenge, markerDigest) {
  const binding = integrationsBindings.get(records);
  integrationsBindings.delete(records);
  return (
    binding !== undefined &&
    binding ===
      createHash('sha256')
        .update(
          JSON.stringify([challenge, 'integrations', markerDigest, 5, 5, 2, 2]),
        )
        .digest('hex')
  );
}

const verifiedEnvironment = new WeakSet();
const environmentBindings = new WeakMap();
export function consumeEnvironmentEvidence(clean) {
  return verifiedEnvironment.delete(clean);
}

export function environmentMatches(records, challenge, markerDigest) {
  const binding = environmentBindings.get(records);
  environmentBindings.delete(records);
  return (
    binding !== undefined &&
    binding ===
      createHash('sha256')
        .update(
          JSON.stringify([challenge, 'environment', markerDigest, 6, 6, 1]),
        )
        .digest('hex')
  );
}

const verifiedAgents = new WeakSet();
const agentsBindings = new WeakMap();
export function consumeAgentsEvidence(clean) {
  return verifiedAgents.delete(clean);
}

export function agentsMatch(records, challenge, markerDigest) {
  const binding = agentsBindings.get(records);
  agentsBindings.delete(records);
  return (
    binding !== undefined &&
    binding ===
      createHash('sha256')
        .update(JSON.stringify([challenge, 'agents', markerDigest, 4, 4, 8]))
        .digest('hex')
  );
}

const verifiedChat = new WeakSet();
const verifiedLocation = new WeakSet();
const verifiedRegistration = new WeakSet();
// Bind the private broker trace to the independently copied rows. No raw IDs
// or run-specific digest belong in public observations or replayable evidence.
const registrationBindings = new WeakMap();
export function registrationMatches(records, challenge, firstId, secondId) {
  const binding = registrationBindings.get(records);
  registrationBindings.delete(records);
  return (
    binding !== undefined &&
    firstId !== secondId &&
    binding ===
      createHash('sha256')
        .update(JSON.stringify([challenge, firstId, secondId]))
        .digest('hex')
  );
}
export function consumeRegistrationEvidence(clean) {
  return verifiedRegistration.delete(clean);
}
export function consumeLocationEvidence(clean) {
  return verifiedLocation.delete(clean);
}
export function consumeChatEvidence(clean) {
  return verifiedChat.delete(clean);
}

// Sequential state belongs to one process, not the renderer or the report.
export function createReceiver(fixture, challenge) {
  check(
    ['clean', 'changed'].includes(fixture) &&
      typeof challenge === 'string' &&
      /^[a-f0-9]{64}$/.test(challenge),
  );
  const required = scenarios.filter((row) => row.fixture === fixture);
  let position = 0;
  return (line) => {
    const current = position;
    // Leave this receiver sealed on *any* rejection, including a partial frame.
    position = -1;
    const phase = ['ready', 'result', 'closed'][current];
    check(
      phase &&
        typeof line === 'string' &&
        line.length <= limit &&
        !/[\r\n]/.test(line),
    );
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      throw invalid();
    }
    check(
      message?.phase === phase &&
        message.fixture === fixture &&
        message.challenge === challenge &&
        JSON.stringify(message) === line,
    );
    const integrations =
      phase === 'result' &&
      fixture === 'clean' &&
      message.records?.[14]?.outcome === 'managed';
    if (integrations)
      check(
        Array.isArray(message.integrations) &&
          message.integrations.length === 6 &&
          typeof message.integrations[5] === 'string' &&
          /^[a-f0-9]{64}$/.test(message.integrations[5]) &&
          JSON.stringify(message.integrations.slice(0, 5)) ===
            JSON.stringify([1, 5, 5, 2, 2]),
      );
    const environment =
      phase === 'result' &&
      fixture === 'clean' &&
      message.records?.[13]?.outcome === 'editable';
    if (environment)
      check(
        Array.isArray(message.environment) &&
          message.environment.length === 6 &&
          typeof message.environment[5] === 'string' &&
          /^[a-f0-9]{64}$/.test(message.environment[5]) &&
          JSON.stringify(message.environment.slice(0, 5)) ===
            JSON.stringify([1, 6, 6, 1, 1]),
      );
    const agents =
      phase === 'result' &&
      fixture === 'clean' &&
      message.records?.[12]?.outcome === 'cli-and-key';
    if (agents)
      check(
        Array.isArray(message.agents) &&
          message.agents.length === 6 &&
          typeof message.agents[5] === 'string' &&
          /^[a-f0-9]{64}$/.test(message.agents[5]) &&
          JSON.stringify(message.agents.slice(0, 5)) ===
            JSON.stringify(['claude_code', 'codex', 4, 4, 8]),
      );
    const chat =
      phase === 'result' &&
      fixture === 'clean' &&
      message.records?.[16]?.outcome === 'completed-reloaded';
    const location =
      phase === 'result' &&
      fixture === 'clean' &&
      message.records?.[7]?.outcome === 'both';
    const registration =
      phase === 'result' &&
      fixture === 'clean' &&
      message.records?.[5]?.outcome === 'menu-only';
    check(
      Object.keys(message).length ===
        (phase === 'result'
          ? 4 +
            Number(integrations) +
            Number(environment) +
            Number(agents) +
            Number(chat) +
            Number(location) +
            Number(registration)
          : 3),
    );
    if (registration)
      check(
        Array.isArray(message.registration) &&
          message.registration.length === 12 &&
          typeof message.registration[11] === 'string' &&
          /^[a-f0-9]{64}$/.test(message.registration[11]) &&
          JSON.stringify(message.registration.slice(0, 11)) ===
            JSON.stringify([
              'cancelled',
              'added',
              'listed',
              'reloaded',
              'kept',
              'removed',
              'registered-again',
              'removed-again',
              'development',
              1,
              5,
            ]),
      );
    if (location)
      check(
        JSON.stringify(message.location) ===
          JSON.stringify([
            'selected',
            'created',
            'reloaded',
            'archived',
            'restored',
            'development',
            1,
            1,
            1,
            1,
            1,
            1,
          ]),
      );
    if (chat)
      check(
        JSON.stringify(message.chat) ===
          JSON.stringify([
            'empty',
            'sent',
            'partial',
            1,
            4,
            1,
            1,
            'committed',
            'reloaded',
          ]),
      );
    if (phase !== 'result') {
      position = current + 1;
      return;
    }
    const { records } = message;
    check(Array.isArray(records) && records.length === required.length);
    let stopped = false;
    for (const [i, row] of records.entries()) {
      const id = required[i].id;
      check(
        row?.id === id &&
          (!stopped || row.outcome === 'unverified') &&
          Object.keys(row).length === 2 &&
          (outcomes[id.split('.')[1]]?.includes(row.outcome) ||
            ['broken', 'unverified', 'unsafe'].includes(row.outcome)),
      );
      stopped ||= row.outcome === 'unsafe' || row.outcome === 'unverified';
    }
    if (integrations) {
      for (const row of records) Object.freeze(row);
      Object.freeze(records);
      integrationsBindings.set(records, message.integrations[5]);
    }
    if (environment) environmentBindings.set(records, message.environment[5]);
    if (agents) agentsBindings.set(records, message.agents[5]);
    if (registration)
      registrationBindings.set(records, message.registration[11]);
    position = current + 1;
    return records;
  };
}

let bundle;
let active = false;

async function validateBundle(candidate) {
  await candidate.check();
  const plan = createDevShellStagePlan({ target: nativeHostTarget() });
  const bin = dirname(candidate.executable);
  const node = join(bin, 'harness-dev-shell-node');
  const resources = join(dirname(bin), 'Resources/dev-shell');
  const snapshot = async () =>
    JSON.stringify([
      await identity(candidate.executable),
      await sha256File(candidate.executable),
      await identity(node),
      await sha256File(node),
      await sealTree(resources),
    ]);
  const original = await snapshot();
  const manifest = JSON.parse(
    await readFile(join(resources, 'stage-manifest.json'), 'utf8'),
  );
  check(
    manifest.target === 'aarch64-apple-darwin' &&
      manifest.nodeModuleAbi === '127' &&
      manifest.nodeVersion === 'v22.12.0' &&
      manifest.sourceDigest === (await calculateSourceDigest(plan, false)),
    'stage',
  );
  check(
    (await treeDigest(resources)) === (await treeDigest(plan.resourceTarget)) &&
      (await sha256File(node)) ===
        (await sha256File(plan.externalBinaryTarget)),
    'resources',
  );
  const modules = (await readdir(resources, { recursive: true })).filter(
    (path) => path.endsWith('.node'),
  );
  check(modules.length === 3, 'modules');
  for (const file of [
    candidate.executable,
    node,
    ...modules.map((path) => join(resources, path)),
  ]) {
    await identity(file);
    check(
      (await exec('/usr/bin/lipo', ['-archs', file], fixed)).stdout.trim() ===
        'arm64',
      'architecture',
    );
  }
  check(
    (
      await exec(
        node,
        ['-p', 'process.version+"/"+process.versions.modules+"/"+process.arch'],
        fixed,
      )
    ).stdout.trim() === 'v22.12.0/127/arm64',
    'node',
  );
  return async () => {
    await candidate.check();
    check((await snapshot()) === original, 'bundle-change');
  };
}

export async function buildTauri(signal) {
  check(!bundle && !active, 'busy');
  active = true;
  try {
    const current = await buildWorkflowComparisonBundle(signal);
    try {
      current.verify = await validateBundle(current);
      signal.throwIfAborted();
    } catch (error) {
      await current.cleanup();
      throw error;
    }
    bundle = current;
    return async () => {
      check(bundle === current && !active, 'busy');
      await current.cleanup();
      bundle = undefined;
    };
  } finally {
    active = false;
  }
}

const offline =
  '(version 1)(allow default)(deny network-outbound (remote ip "*:*"))(deny network-bind (local ip "*:*"))';
const policy =
  gitSandbox +
  '\n(allow process-exec (literal (param "APP")) (literal (param "NODE")))';

// Isolate the ordinary seed worker without changing the coordinator's environment.
const seed = `
import {createSyntheticFixture} from './scripts/tauri-dev-shell.mjs';
import {createDevShellStagePlan,nativeHostTarget} from './scripts/tauri-dev-shell-stage.mjs';
await createSyntheticFixture({ordinaryReview:true,sessionRoot:process.env.HARNESS_TAURI_DEV_SHELL_ROOT,stagePlan:createDevShellStagePlan({target:nativeHostTarget()})});
`;

async function prepare(sessionRoot, fixture) {
  const paths = devShellFixturePaths(sessionRoot);
  const { repositoryRoot, sourceProfileRoot, worktreeRoot } = paths;
  const env = createDevShellEnvironment({
    sessionRoot,
    smoke: false,
    environment: {
      PATH: systemPath,
      HOME: sessionRoot,
      TMPDIR: tmpdir(),
      LANG: 'en_US.UTF-8',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TEMPLATE_DIR: '',
      GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: '',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_CONFIG_COUNT: '4',
      GIT_CONFIG_KEY_0: 'core.hooksPath',
      GIT_CONFIG_VALUE_0: '/dev/null',
      GIT_CONFIG_KEY_1: 'core.fsmonitor',
      GIT_CONFIG_VALUE_1: 'false',
      GIT_CONFIG_KEY_2: 'credential.helper',
      GIT_CONFIG_VALUE_2: '',
      GIT_CONFIG_KEY_3: 'commit.gpgSign',
      GIT_CONFIG_VALUE_3: 'false',
    },
  });
  await exec(
    '/usr/bin/sandbox-exec',
    ['-p', offline, process.execPath, '--input-type=module', '-e', seed],
    { ...fixed, cwd: checkout, env, timeout: 20000 },
  );
  const readme = join(worktreeRoot, 'README.md');
  await identity(readme);
  if (fixture === 'changed')
    await appendFile(readme, '\nTracked comparison edit.\n');
  // Capture all Git facts before handoff. At shutdown compare exact bytes
  // and identities (including both indexes) without running Git on the tree.
  const control = await identity(paths.controlRoot, true);
  const registered = join(paths.controlRoot, 'onboarding-repository');
  const registrationPin = await ordinaryRegistrationSeal(registered);
  const snapshot = async () =>
    JSON.stringify([
      workspaceReviewSeal(sessionRoot),
      await sealTree(sourceProfileRoot),
    ]);
  const integrationsPins = offlineIntegrationsPins(sessionRoot);
  const environmentPins = offlineEnvironmentPins(sessionRoot);
  const agentPins = offlineAgentPins(sessionRoot);
  const original = await snapshot();
  const grant = await prepareWorkspaceReview(sessionRoot);
  const git = (...args) => observeWorkspaceGit(sessionRoot, args);
  const expected = '# Disposable Tauri development workspace\n';
  check(
    (await git('show', 'HEAD:README.md')) === expected &&
      (await readFile(readme, 'utf8')) ===
        expected +
          (fixture === 'changed' ? '\nTracked comparison edit.\n' : '') &&
      (await git('status', '--porcelain')) ===
        (fixture === 'changed' ? ' M README.md\n' : '') &&
      (await git('branch', '--show-current')) === 'feature/tauri-dev-shell\n' &&
      (await git('remote')) === '' &&
      (await git('worktree', 'list', '--porcelain')).split('worktree ')
        .length === 3 &&
      (await git('ls-files', '--stage')) ===
        (await git('-C', repositoryRoot, 'ls-files', '--stage')),
    'git',
  );
  return {
    paths,
    agentPins,
    environmentPins,
    integrationsPins,
    verifyIntegrations: async (managed) => {
      await inspectIntegrationsSlots(
        paths.runtimeProfileRoot,
        integrationsPins,
        managed ? completedIntegrations(grant) : { a: '', b: '' },
      );
    },
    verifyEnvironment: async () => {
      await inspectEnvironmentSlots(
        paths.runtimeProfileRoot,
        environmentPins,
        completedEnvironment(grant),
      );
    },
    verifyAgents: async () => {
      await inspectAgentSlots(paths.runtimeProfileRoot, agentPins, {
        a: agentRecord(grant, [4], [3, true]),
        b: agentRecord(grant, [4], [4]),
      });
    },
    env: {
      ...createDevShellEnvironment({
        sessionRoot,
        smoke: false,
        environment: {
          PATH: systemPath,
          HOME: sessionRoot,
          TMPDIR: tmpdir(),
          LANG: 'en_US.UTF-8',
        },
      }),
      [WORKSPACE_REVIEW_ENV]: grant,
      [ORDINARY_REGISTRATION_ENV]: registrationPin,
    },
    verify: async () =>
      check(
        (await identity(paths.controlRoot, true)) === control &&
          (await snapshot()) === original &&
          (await ordinaryRegistrationSeal(registered)) === registrationPin,
        'seal',
      ),
  };
}

// Accept exactly one bounded response per outstanding request. A malformed
// frame, second reply in the same chunk, EOF or abort poisons the whole pair.
function supervise(child, fixture, challenge, signal) {
  const tracker = createOwnedProcessTracker(child.pid);
  const receive = createReceiver(fixture, challenge);
  let buffer = '',
    pending,
    failed = false,
    done = false,
    bytes = 0;
  const fail = () => {
    failed = true;
    pending?.reject(invalid('pipe'));
    pending = undefined;
    if (!child.stdin.destroyed) child.stdin.destroy();
  };
  signal.addEventListener('abort', fail, { once: true });
  for (const stream of [child, child.stdin, child.stdout, child.stderr])
    stream.on('error', fail);
  child.stderr.on('data', (data) => {
    bytes += data.length;
    if (bytes > 65536) fail();
  });
  const closed = new Promise((resolve) => {
    child.once('close', (code, signalName) => {
      if (!done || pending || buffer || code !== 0 || signalName) fail();
      resolve(true);
    });
  });
  child.stdout.on('end', () => {
    if (!done) fail();
  });
  child.stdout.on('data', (data) => {
    if (!pending || buffer.length + data.length > limit) return fail();
    buffer += data.toString('utf8');
    if (!buffer.includes('\n')) return;
    try {
      check(buffer.endsWith('\n'));
      const records = receive(buffer.slice(0, -1));
      done = pending.last;
      buffer = '';
      pending.resolve(records);
      pending = undefined;
    } catch {
      fail();
    }
  });
  const alive = () =>
    !failed &&
    !signal.aborted &&
    child.exitCode === null &&
    child.signalCode === null &&
    !child.stdin.destroyed;
  const observe = async () => {
    try {
      await observeResumeProcesses(tracker);
    } catch {
      fail();
    }
  };
  let scan = observe();
  let scanning = true;
  const monitor = (async () => {
    while (scanning && alive()) {
      await scan;
      await pause(160);
      if (scanning && alive()) scan = observe();
    }
    await scan;
  })();
  const ask = async (command, last = false) => {
    check(!pending && !done && alive(), 'pipe');
    const timer = setTimeout(fail, 60000);
    try {
      const records = await new Promise((resolve, reject) => {
        pending = { resolve, reject, last };
        child.stdin.write(command + '\n');
      });
      if (!last) {
        await observe();
        // The supervisor starts its Node child in a new session.
        const sidecar = [...tracker.identities.values()].some(
          (p) => p.parentPid === child.pid && p.processGroupId === p.pid,
        );
        check(
          alive() && sidecar && tracker.processGroupIds.has(child.pid),
          'identity',
        );
      }
      return records;
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    alive,
    ask,
    async finish() {
      if (!done) fail();
      scanning = false;
      await monitor;
      if (!(await Promise.race([closed, pause(4000, false, { ref: false })]))) {
        fail();
        await terminateTrackedOwnedProcesses(tracker);
        check(
          await Promise.race([closed, pause(4000, false, { ref: false })]),
          'exit',
        );
      }
      signal.removeEventListener('abort', fail);
      await waitForOwnedProcessTreeExit(tracker);
      return done && !failed;
    },
  };
}

// The native app waits for the coordinator's acknowledgement before disposing
// its database. Inspect a private copy while the writer is quiescent. Never
// let the verifier create a SHM file in the live SQLite directory.
async function verifyRegistrations(paths, records, challenge) {
  const profile = await identity(paths.runtimeProfileRoot, true);
  const dir = await mkdtemp(join(paths.controlRoot, 'registration-proof-'));
  const owner = await identity(dir, true);
  try {
    for (const name of ['app.db', 'app.db-wal']) {
      const file = join(paths.runtimeProfileRoot, name);
      const source = await open(
        file,
        constants.O_RDONLY | constants.O_NONBLOCK | 0x20000000,
      ).catch((error) => {
        if (name === 'app.db-wal' && error.code === 'ENOENT') return null;
        throw error;
      });
      if (!source) continue;
      try {
        const before = await source.stat({ bigint: true });
        check(
          before.isFile() &&
            before.nlink === 1n &&
            before.uid === BigInt(process.getuid()) &&
            before.size <= 32n * 1024n * 1024n,
          'storage',
        );
        const copy = Buffer.alloc(Number(before.size) + 1);
        const { bytesRead } = await source.read(copy, 0, copy.length, 0);
        const after = await lstat(file, { bigint: true });
        check(
          before.ino === after.ino &&
            before.dev === after.dev &&
            before.ctimeNs === after.ctimeNs &&
            BigInt(bytesRead) === before.size,
          'storage',
        );
        await writeFile(join(dir, name), copy.subarray(0, bytesRead), {
          flag: 'wx',
          mode: 0o600,
        });
      } finally {
        await source.close();
      }
    }
    check(
      (await identity(paths.runtimeProfileRoot, true)) === profile &&
        (await identity(dir, true)) === owner,
      'owner',
    );
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(dir, 'app.db'), { readOnly: true });
    try {
      const rows = db
        .prepare(
          'SELECT id,name,repo_path,origin_url,default_branch,created_at,archived_at,directory_name FROM projects ORDER BY created_at,id LIMIT 4',
        )
        .all();
      check(
        rows.length === 3 &&
          rows[0].id === 'dev-project' &&
          rows[0].archived_at === null &&
          rows[1].directory_name !== rows[2].directory_name &&
          rows[1].id !== rows[2].id &&
          rows[1].archived_at <= rows[2].created_at &&
          rows
            .slice(1)
            .every(
              (row) =>
                /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
                  row.id,
                ) &&
                row.repo_path ===
                  join(paths.controlRoot, 'onboarding-repository') &&
                row.name === 'Onboarding Repository' &&
                row.origin_url === '' &&
                row.default_branch === 'main' &&
                row.archived_at >= row.created_at &&
                row.created_at > 100,
            ) &&
          !db
            .prepare(
              "SELECT 1 FROM workspaces WHERE project_id != 'dev-project' LIMIT 1",
            )
            .get(),
        'storage',
      );
      check(
        registrationMatches(records, challenge, rows[1].id, rows[2].id),
        'storage',
      );
    } finally {
      db.close();
    }
  } finally {
    check((await identity(dir, true)) === owner, 'owner');
    await rm(dir, { recursive: true });
  }
}

export async function openTauri(fixture, signal) {
  check(['clean', 'changed'].includes(fixture) && bundle && !active, 'launch');
  signal.throwIfAborted();
  active = true;
  let committed;
  let integrationsUsed;
  let sessionRoot,
    owner,
    prepared,
    pipe,
    ran = false,
    finished = false;
  const verifyOwner = async () =>
    check(owner && (await identity(sessionRoot, true)) === owner, 'owner');
  const close = async () => {
    check(!finished, 'duplicate');
    finished = true;
    try {
      if (ran && pipe?.alive()) {
        await verifyOwner();
        await pipe.ask('ack ' + challenge, true);
      }
    } finally {
      const graceful = !pipe || (await pipe.finish());
      if (owner) {
        await verifyOwner();
        await assertNoSessionProcesses(sessionRoot);
        try {
          if (prepared) {
            if (integrationsUsed !== undefined)
              await prepared.verifyIntegrations(integrationsUsed);
            if (committed?.[13]?.outcome === 'editable')
              await prepared.verifyEnvironment();
            if (committed?.[12]?.outcome === 'cli-and-key')
              await prepared.verifyAgents();
            await prepared.verify();
            await assertNoRuntimeResidue(
              prepared.paths.controlRoot,
              prepared.paths,
            );
          }
        } finally {
          await verifyOwner();
          await rm(sessionRoot, { recursive: true });
          await lstat(sessionRoot).then(
            () => check(false),
            (e) => check(e.code === 'ENOENT'),
          );
          active = false;
        }
      } else active = false;
      check(graceful, 'shutdown');
    }
    if (committed && !signal.aborted) {
      if (committed[14].outcome === 'managed')
        verifiedIntegrations.add(committed);
      if (committed[13].outcome === 'editable')
        verifiedEnvironment.add(committed);
      if (committed[12].outcome === 'cli-and-key')
        verifiedAgents.add(committed);
      if (committed[16].outcome === 'completed-reloaded')
        verifiedChat.add(committed);
      if (committed[7].outcome === 'both') verifiedLocation.add(committed);
      if (committed[5].outcome === 'menu-only')
        verifiedRegistration.add(committed);
    }
  };
  const challenge = randomBytes(32).toString('hex');
  try {
    await bundle.verify();
    sessionRoot = await mkdtemp(
      join(await realpath(tmpdir()), 'harness-tauri-dev-shell-'),
    );
    owner = await identity(sessionRoot, true);
    const metadata = await lstat(sessionRoot);
    check((metadata.mode & 0o777) === 0o700, 'permissions');
    prepared = await prepare(sessionRoot, fixture);
    await verifyOwner();
    await prepared.verify();
    const frame = JSON.stringify({
      fixture,
      challenge,
      device: metadata.dev,
      inode: metadata.ino,
    });
    const once = join(prepared.paths.controlRoot, 'workflow.once');
    await writeFile(once, frame, { flag: 'wx', mode: 0o600 });
    await identity(once);
    await verifyOwner();
    await bundle.verify();
    signal.throwIfAborted();
    const { executable } = bundle;
    const child = spawn(
      '/usr/bin/sandbox-exec',
      [
        '-p',
        policy,
        '-D',
        'APP=' + executable,
        '-D',
        'NODE=' + join(dirname(executable), 'harness-dev-shell-node'),
        executable,
      ],
      { env: prepared.env, cwd: sessionRoot, detached: true, stdio: 'pipe' },
    );
    if (!child.pid) {
      child.once('error', () => {});
      throw invalid('spawn');
    }
    pipe = supervise(child, fixture, challenge, signal);
    await pipe.ask(frame);
    await verifyOwner();
    check(
      !(await readdir(prepared.paths.controlRoot)).includes('workflow.once'),
      'replay',
    );
    return {
      pid: child.pid,
      alive: pipe.alive,
      close,
      run: async () => {
        check(!ran && !finished, 'duplicate');
        await verifyOwner();
        const records = await pipe.ask('start ' + challenge);
        // ran only requests orderly shutdown. A failed inspection can never
        // populate committed, the sole source of receipts after clean exit.
        ran = true;
        const managed =
          fixture === 'clean' && records[14]?.outcome === 'managed';
        // No authority from a partially completed workflow. A restricted panel
        // or the changed fixture must leave both original files empty.
        if (
          managed ||
          fixture === 'changed' ||
          records[14]?.outcome === 'restricted'
        ) {
          if (managed)
            check(
              integrationsMatch(
                records,
                challenge,
                prepared.env[WORKSPACE_REVIEW_ENV],
              ),
            );
          await verifyOwner();
          await prepared.verify();
          await prepared.verifyIntegrations(managed);
          integrationsUsed = managed;
        }
        if (fixture === 'clean' && records[13]?.outcome === 'editable') {
          const grant = prepared.env[WORKSPACE_REVIEW_ENV];
          check(environmentMatches(records, challenge, grant));
          await verifyOwner();
          await prepared.verify();
          await prepared.verifyEnvironment();
        }
        if (fixture === 'clean' && records[12]?.outcome === 'cli-and-key') {
          const grant = prepared.env[WORKSPACE_REVIEW_ENV];
          check(agentsMatch(records, challenge, grant));
          await verifyOwner();
          await prepared.verify();
          await prepared.verifyAgents();
        }
        if (fixture === 'clean' && records[5]?.outcome === 'menu-only') {
          await verifyOwner();
          await prepared.verify();
          await verifyRegistrations(prepared.paths, records, challenge);
        }
        if (
          fixture === 'clean' &&
          (managed ||
            records[13]?.outcome === 'editable' ||
            records[12]?.outcome === 'cli-and-key' ||
            records[16]?.outcome === 'completed-reloaded' ||
            records[7]?.outcome === 'both' ||
            records[5]?.outcome === 'menu-only')
        ) {
          committed = Object.freeze(records.map((row) => Object.freeze(row)));
          return committed;
        }
        return records;
      },
    };
  } catch {
    try {
      await close();
    } catch {
      throw new Error('cleanup');
    }
    throw invalid('launch');
  }
}
