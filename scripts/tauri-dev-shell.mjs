#!/usr/bin/env node

import { execFile as execFileCallback, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants as fsConstants,
  realpathSync,
  openSync,
  closeSync,
  fstatSync,
  opendirSync,
} from 'node:fs';
import {
  access,
  appendFile,
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { finished } from 'node:stream/promises';
import { promisify } from 'node:util';
import {
  OFFLINE_AGENT_SLOTS,
  OFFLINE_ENVIRONMENT_SLOTS,
  OFFLINE_INTEGRATIONS_SLOTS,
  prepareWorkspaceReview,
  workspaceGitEnvironment,
  WORKSPACE_REVIEW_ENV,
} from './tauri-dev-shell-workspace-review.mjs';

import {
  AgentLauncherError,
  acquireAgentSignInSession,
} from './tauri-dev-shell-agent-launcher.mjs';
import {
  isAgentSignInLogin,
  requireAgentSignInLogin,
} from './tauri-dev-shell-agent-login.mjs';
import {
  AgentRuntimeError,
  prepareAgentRuntime,
  validateProviderExecutables,
} from './tauri-dev-shell-agent-runtime.mjs';
import {
  createDevShellStagePlan,
  nativeHostTarget,
  stageDevShellRuntime,
} from './tauri-dev-shell-stage.mjs';

const execFile = promisify(execFileCallback);
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SESSION_PREFIX = 'harness-tauri-dev-shell-';
const STARTUP_TIMEOUT_MS = 30_000;
const EXIT_TIMEOUT_MS = 120_000;
const TERMINATION_GRACE_MS = 2_000;
const PROCESS_OBSERVATION_INTERVAL_MS = 10;
const PROCESS_OBSERVATION_LABELS = Object.freeze([
  'initial-terminal',
  'explicit-close',
  'abort',
  'first-crash',
  'post-restart',
  'second-crash',
]);
const COMMAND_OUTPUT_LIMIT = 1024 * 1024;
const DEFAULT_GITHUB_BRANCH = 'feature/tauri-dev-shell';
const INITIAL_WORKTREE_DIRECTORY = 'development';
const MAX_GITHUB_PR_NUMBER = 2_147_483_647;
const MAX_GITHUB_BRANCH_BYTES = 255;
const MAX_GITHUB_FIXTURE_BYTES = 16 * 1024;
const MAX_INSPECTED_REPOSITORY_PATH_BYTES = 4 * 1024;
const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/u;
const GITHUB_REPOSITORY_PATTERN = /^[A-Za-z0-9._-]{1,100}$/u;
const GITHUB_ENVIRONMENT_DENYLIST = new Set([
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
  'GH_HOST',
  'GITHUB_HOST',
  'GH_REPO',
  'GH_ENTERPRISE_HOST',
  'GITHUB_ENTERPRISE_HOST',
  'GITHUB_API_URL',
  'GITHUB_GRAPHQL_URL',
  'GITHUB_SERVER_URL',
  'GH_CONFIG_DIR',
  'XDG_CONFIG_HOME',
]);
const GITHUB_FIXTURE_ENV = 'HARNESS_TAURI_DEV_SHELL_GITHUB_FIXTURE_B64';
const PROFILE_MODE_ENV = 'HARNESS_TAURI_DEV_SHELL_PROFILE_MODE';
const IMPORTED_PROFILE_ENV = 'HARNESS_TAURI_IMPORTED_PROFILE_ROOT';
const IMPORTED_OWNER_ENV = 'HARNESS_TAURI_IMPORTED_OWNER_ROOT';
const IMPORTED_SMOKE_RESTART_ENV = 'HARNESS_TAURI_IMPORTED_SMOKE_RESTART';
const INSPECT_REPOSITORY_ENV = 'HARNESS_TAURI_INSPECT_REPOSITORY';
const SMOKE_RESULT_ENV = 'HARNESS_TAURI_DEV_SHELL_SMOKE_RESULT';
const SMOKE_LEDGER_ENV = 'HARNESS_TAURI_DEV_SHELL_PID_LEDGER';
const REPOSITORY_SMOKE_ENV = 'HARNESS_TAURI_REPOSITORY_SMOKE';
const PROJECT_REGISTRATION_ENV = 'HARNESS_TAURI_DEV_SHELL_PROJECT_REGISTRATION';
export const ORDINARY_REGISTRATION_ENV =
  'HARNESS_TAURI_DEV_SHELL_ORDINARY_REGISTRATION';
const PROJECT_REGISTRATION_SMOKE_ENV =
  'HARNESS_TAURI_DEV_SHELL_PROJECT_REGISTRATION_SMOKE';
const SETTINGS_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_SETTINGS_SMOKE';
const SETTINGS_BEHAVIOR_SMOKE_ENV =
  'HARNESS_TAURI_DEV_SHELL_SETTINGS_BEHAVIOR_SMOKE';
const AGENT_SIGN_IN_ENV = 'HARNESS_TAURI_DEV_SHELL_AGENT_SIGN_IN';
const KNOWLEDGE_APPROVAL_ENV =
  'HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE_APPROVAL';
const KNOWLEDGE_REJECTION_ENV =
  'HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE_REJECTION';
const CHAT_ACTIONS_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_ACTIONS';
const CHAT_ACTIONS_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_CHAT_ACTIONS_SMOKE';
export const ACTION_PHASES = Object.freeze([
  'fork-before',
  'fork-after',
  'context-before',
  'context-after',
  'workspace-before',
  'workspace-after',
]);
const CHAT_FORK_STREAM_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_FORK_STREAM';
const FORK_NO_CRASH = ['workflow', 'missing', 'echo', 'failure'];
export const FORK_STREAM_PHASES = Object.freeze([
  ...FORK_NO_CRASH,
  'fork-before',
  'fork-after',
  'claim-before',
  'claim-after',
  'admitted',
  'captured',
  'delta',
  'terminal',
  'both',
]);
const CHAT_RESUME_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_RESUME';
const CHAT_STREAM_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_STREAM';
const CHAT_STREAM_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_CHAT_STREAM_SMOKE';
export const STREAM_PHASES = Object.freeze([
  'before',
  'started',
  'delta',
  'terminal',
  'workflow',
]);
export const RESUME_PHASES = Object.freeze([
  ...STREAM_PHASES,
  ...STREAM_PHASES.filter((p) => p !== 'workflow').map((p) => 'delivery-' + p),
]);
const STAGING_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_GIT_STAGING';
const STAGING_IDENTITY_ENV = 'HARNESS_TAURI_DEV_SHELL_GIT_STAGING_IDENTITY';
const STAGING_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_GIT_STAGING_SMOKE';
const WORKBENCH_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_GIT_WORKBENCH';
const WORKBENCH_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_GIT_WORKBENCH_SMOKE';
const DIFF_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_DIFF';
const DIFF_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_DIFF_SMOKE';
const CHAT_FLAGS = [
  '--fixture-chat-fork-stream',
  '--fixture-chat-resume',
  '--fixture-chat-stream',
  '--fixture-chat',
  '--fixture-chat-edit',
  '--fixture-chat-actions',
];
const CHAT_EDIT_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT_EDIT';
const CHAT_EDIT_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_CHAT_EDIT_SMOKE';
const CHAT_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_CHAT';
const CHAT_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_CHAT_SMOKE';
const KNOWLEDGE_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_KNOWLEDGE';
const KNOWLEDGE_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_KNOWLEDGE_SMOKE';
const FIXTURE_RUNS_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_RUNS';
const FIXTURE_RUNS_SMOKE_ENV = 'HARNESS_TAURI_DEV_SHELL_FIXTURE_RUNS_SMOKE';
const SETTINGS_SLOTS = [
  '.tauri-settings-user-a',
  '.tauri-settings-user-b',
  '.tauri-settings-local-a',
  '.tauri-settings-local-b',
];
const REGISTERED_SETTINGS_SLOTS = [
  '.tauri-settings-registered-local-a',
  '.tauri-settings-registered-local-b',
];
// Darwin's O_NOFOLLOW_ANY rejects symlinks in every component and replaces O_NOFOLLOW.
const OPEN_WITHOUT_SYMLINKS =
  process.platform === 'darwin' ? 0x20000000 : fsConstants.O_NOFOLLOW;
const REPOSITORY_SMOKE_PACKAGE_BINARY = join(
  'spikes/tauri-dev-shell/src-tauri/target/debug/bundle/macos',
  'Harness Tauri Development Shell.app/Contents/MacOS/harness-tauri-dev-shell',
);

export class DevShellLaunchError extends Error {
  constructor(stage, category, options) {
    super(`Tauri dev-shell launch failed at ${stage} (${category})`, options);
    this.name = 'DevShellLaunchError';
    this.stage = stage;
    this.category = category;
  }
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseDevShellArgs(argv) {
  if (argv.includes('--fixture-git-staging')) {
    if (argv.length !== 1 || nativeHostTarget() !== 'aarch64-apple-darwin')
      throw new DevShellLaunchError('arguments', 'invalid-fixture-git-staging');
    return {
      smoke: false,
      target: nativeHostTarget(),
      fixtureGitStaging: true,
    };
  }
  if (argv.includes('--fixture-git-workbench')) {
    if (argv.length !== 1 || nativeHostTarget() !== 'aarch64-apple-darwin')
      throw new DevShellLaunchError(
        'arguments',
        'invalid-fixture-git-workbench',
      );
    return {
      smoke: false,
      target: nativeHostTarget(),
      fixtureGitWorkbench: true,
    };
  }
  if (argv.includes('--fixture-diff')) {
    if (argv.length !== 1 || nativeHostTarget() !== 'aarch64-apple-darwin')
      throw new DevShellLaunchError('arguments', 'invalid-fixture-diff');
    return { smoke: false, target: nativeHostTarget(), fixtureDiff: true };
  }
  if (argv.some((arg) => CHAT_FLAGS.includes(arg))) {
    if (argv.length !== 1 || nativeHostTarget() !== 'aarch64-apple-darwin')
      throw new DevShellLaunchError('arguments', 'invalid-fixture-chat');
    return {
      smoke: false,
      target: nativeHostTarget(),
      fixtureChat: true,
      ...(argv[0] === '--fixture-chat-fork-stream'
        ? { fixtureChatForkStream: true, fixtureChatStream: true }
        : {}),
      ...(argv[0] === '--fixture-chat-resume'
        ? { fixtureChatResume: true, fixtureChatStream: true }
        : {}),
      ...(argv[0] === '--fixture-chat-stream'
        ? { fixtureChatStream: true }
        : {}),
      ...(['--fixture-chat-edit', '--fixture-chat-actions'].includes(argv[0])
        ? { fixtureChatEdit: true }
        : {}),
      ...(argv[0] === '--fixture-chat-actions'
        ? { fixtureChatActions: true }
        : {}),
    };
  }
  let agentSignIn = false;
  let fixtureRuns = false;
  let fixtureKnowledge = false;
  const fixtureKnowledgeApproval =
    argv.length === 1 && argv[0] === '--fixture-knowledge-approval';
  const fixtureKnowledgeRejection =
    fixtureKnowledgeApproval ||
    (argv.length === 1 && argv[0] === '--fixture-knowledge-rejection');
  let smoke = false;
  let profileMode = 'synthetic';
  let profileSeen = false;
  let target;
  let githubRepo;
  let githubPr;
  let githubBranch;
  let githubResolution;
  let inspectRepository;
  let projectRegistration = false;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--agent-sign-in' && !agentSignIn) {
      agentSignIn = true;
    } else if (
      (argv[index] === '--fixture-knowledge' || fixtureKnowledgeRejection) &&
      !fixtureKnowledge
    ) {
      fixtureKnowledge = true;
    } else if (argv[index] === '--fixture-runs' && !fixtureRuns) {
      fixtureRuns = true;
    } else if (argv[index] === '--smoke' && !smoke) {
      smoke = true;
    } else if (
      argv[index] === '--project-registration' &&
      !projectRegistration
    ) {
      projectRegistration = true;
    } else if (argv[index] === '--profile' && !profileSeen) {
      const value = requiredArgument(argv[index + 1]);
      if (value !== 'synthetic' && value !== 'imported-read-only') {
        throw new DevShellLaunchError('arguments', 'invalid');
      }
      profileMode = value;
      profileSeen = true;
      index += 1;
    } else if (
      argv[index] === '--inspect-repository' &&
      inspectRepository === undefined
    ) {
      inspectRepository = requiredArgument(argv[index + 1]);
      index += 1;
    } else if (argv[index] === '--target' && target === undefined) {
      const value = argv[index + 1];
      if (
        typeof value !== 'string' ||
        value.length === 0 ||
        value.startsWith('--')
      ) {
        throw new DevShellLaunchError('arguments', 'invalid');
      }
      target = value;
      index += 1;
    } else if (argv[index] === '--github-repo' && githubRepo === undefined) {
      githubRepo = requiredArgument(argv[index + 1]);
      index += 1;
    } else if (argv[index] === '--github-pr' && githubPr === undefined) {
      githubPr = requiredArgument(argv[index + 1]);
      index += 1;
    } else if (
      argv[index] === '--github-branch' &&
      githubBranch === undefined
    ) {
      githubBranch = requiredArgument(argv[index + 1]);
      index += 1;
    } else if (
      argv[index] === '--github-resolution' &&
      githubResolution === undefined
    ) {
      githubResolution = requiredArgument(argv[index + 1]);
      index += 1;
    } else {
      throw new DevShellLaunchError('arguments', 'invalid');
    }
  }
  const resolvedTarget = target ?? nativeHostTarget();
  if (resolvedTarget !== nativeHostTarget()) {
    throw new DevShellLaunchError('arguments', 'non-native-target');
  }
  const hasRepo = githubRepo !== undefined;
  const hasPr = githubPr !== undefined;
  if (
    hasRepo !== hasPr ||
    ((githubBranch !== undefined || githubResolution !== undefined) &&
      !hasRepo) ||
    (githubResolution === 'branch' && githubBranch === undefined)
  ) {
    throw new DevShellLaunchError('arguments', 'invalid');
  }
  if (profileMode === 'imported-read-only' && hasRepo) {
    throw new DevShellLaunchError('arguments', 'invalid');
  }
  assertRepositoryInspection(inspectRepository, profileMode, smoke);
  assertProjectRegistration(projectRegistration, profileMode, hasRepo);
  if (
    fixtureKnowledge &&
    (fixtureRuns ||
      agentSignIn ||
      projectRegistration ||
      profileMode !== 'synthetic' ||
      hasRepo ||
      smoke)
  ) {
    throw new DevShellLaunchError('arguments', 'invalid-fixture-knowledge');
  }
  if (
    fixtureRuns &&
    (agentSignIn ||
      projectRegistration ||
      profileMode !== 'synthetic' ||
      hasRepo)
  ) {
    throw new DevShellLaunchError('arguments', 'invalid-fixture-runs');
  }
  if (
    agentSignIn &&
    (smoke ||
      profileSeen ||
      projectRegistration ||
      hasRepo ||
      inspectRepository !== undefined)
  ) {
    throw new DevShellLaunchError('arguments', 'invalid-agent-sign-in');
  }
  return {
    smoke,
    ...(agentSignIn ? { agentSignIn: true } : {}),
    ...(fixtureRuns ? { fixtureRuns: true } : {}),
    ...(fixtureKnowledge ? { fixtureKnowledge: true } : {}),
    ...(fixtureKnowledgeRejection ? { fixtureKnowledgeRejection: true } : {}),
    ...(fixtureKnowledgeApproval ? { fixtureKnowledgeApproval: true } : {}),
    ...(projectRegistration ? { projectRegistration } : {}),
    ...(profileMode === 'imported-read-only' ? { profileMode } : {}),
    ...(inspectRepository === undefined ? {} : { inspectRepository }),
    target: resolvedTarget,
    ...(hasRepo
      ? {
          github: validateGithubCoordinates({
            branch: githubBranch ?? DEFAULT_GITHUB_BRANCH,
            prNumber: githubPr,
            repository: githubRepo,
            resolutionMode: githubResolution ?? 'number',
          }),
        }
      : {}),
  };
}

function assertProjectRegistration(enabled, profileMode, hasGithub) {
  if (
    typeof enabled !== 'boolean' ||
    (enabled && (profileMode !== 'synthetic' || hasGithub))
  ) {
    throw new DevShellLaunchError('arguments', 'invalid-project-registration');
  }
}

function assertRepositoryInspection(path, profileMode, smoke, githubFixture) {
  if (path === undefined) return;
  // The copied SQLite row must match the exact spelling approved at launch.
  // The native shell checks the filesystem and does not follow symlinks.
  if (
    profileMode !== 'imported-read-only' ||
    smoke ||
    githubFixture !== undefined ||
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    path === '/' ||
    Buffer.byteLength(path) > MAX_INSPECTED_REPOSITORY_PATH_BYTES ||
    Buffer.from(path, 'utf8').toString('utf8') !== path ||
    /\p{Cc}/u.test(path) ||
    resolve(path) !== path
  ) {
    throw new DevShellLaunchError('arguments', 'invalid');
  }
}

function requiredArgument(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.startsWith('--')
  ) {
    throw new DevShellLaunchError('arguments', 'invalid');
  }
  return value;
}

export function validateGithubCoordinates({
  repository,
  prNumber,
  branch,
  resolutionMode = 'number',
}) {
  if (typeof repository !== 'string') {
    throw new DevShellLaunchError('arguments', 'invalid-github-fixture');
  }
  const parts = repository.split('/');
  if (
    parts.length !== 2 ||
    !GITHUB_OWNER_PATTERN.test(parts[0]) ||
    !GITHUB_REPOSITORY_PATTERN.test(parts[1]) ||
    parts[1] === '.' ||
    parts[1] === '..' ||
    parts[1].toLowerCase().endsWith('.git')
  ) {
    throw new DevShellLaunchError('arguments', 'invalid-github-fixture');
  }
  const parsedPr =
    typeof prNumber === 'number'
      ? prNumber
      : typeof prNumber === 'string' && /^[1-9]\d*$/u.test(prNumber)
        ? Number(prNumber)
        : Number.NaN;
  if (
    !Number.isSafeInteger(parsedPr) ||
    parsedPr < 1 ||
    parsedPr > MAX_GITHUB_PR_NUMBER ||
    !validGithubBranch(branch) ||
    !['number', 'branch'].includes(resolutionMode)
  ) {
    throw new DevShellLaunchError('arguments', 'invalid-github-fixture');
  }
  return Object.freeze({
    owner: parts[0],
    name: parts[1],
    prNumber: parsedPr,
    branch,
    resolutionMode,
  });
}

function validGithubBranch(value) {
  return (
    typeof value === 'string' &&
    Buffer.byteLength(value) > 0 &&
    Buffer.byteLength(value) <= MAX_GITHUB_BRANCH_BYTES &&
    !/[\p{Cc}\p{Cf} ~^:?*[\\]/u.test(value) &&
    !value.startsWith('-') &&
    !value.startsWith('/') &&
    !value.endsWith('/') &&
    !value.endsWith('.') &&
    !value.includes('..') &&
    !value.includes('@{') &&
    !value.includes('//')
  );
}

export function scrubGithubEnvironment(environment) {
  return Object.fromEntries(
    Object.entries(environment).filter(
      ([key, value]) =>
        value !== undefined && !GITHUB_ENVIRONMENT_DENYLIST.has(key),
    ),
  );
}

async function canonicalDirectory(value) {
  if (typeof value !== 'string' || !isAbsolute(value)) {
    throw new DevShellLaunchError('github-fixture', 'invalid-auth-config');
  }
  try {
    const canonical = await realpath(value);
    if (!(await stat(canonical)).isDirectory())
      throw new Error('not-directory');
    return canonical;
  } catch {
    throw new DevShellLaunchError('github-fixture', 'invalid-auth-config');
  }
}

export async function resolveGithubCliExecutable(pathValue = process.env.PATH) {
  if (typeof pathValue !== 'string' || pathValue.length === 0) {
    throw new DevShellLaunchError('github-fixture', 'gh-unavailable');
  }
  for (const directory of pathValue.split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    try {
      const candidate = await realpath(join(directory, 'gh'));
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // PATH entries are untrusted hints; only a canonical executable wins.
    }
  }
  throw new DevShellLaunchError('github-fixture', 'gh-unavailable');
}

export async function prepareGithubFixture(
  coordinates,
  environment = process.env,
) {
  if (coordinates === undefined) return undefined;
  const validated = validateGithubCoordinates({
    repository: `${coordinates.owner}/${coordinates.name}`,
    prNumber: coordinates.prNumber,
    branch: coordinates.branch,
    resolutionMode: coordinates.resolutionMode,
  });
  const authConfig = { home: await canonicalDirectory(environment.HOME) };
  if (environment.GH_CONFIG_DIR !== undefined) {
    authConfig.ghConfigDir = await canonicalDirectory(
      environment.GH_CONFIG_DIR,
    );
  }
  if (environment.XDG_CONFIG_HOME !== undefined) {
    authConfig.xdgConfigHome = await canonicalDirectory(
      environment.XDG_CONFIG_HOME,
    );
  }
  return Object.freeze({
    ...validated,
    ghExecutable: await resolveGithubCliExecutable(environment.PATH),
    authConfig: Object.freeze(authConfig),
  });
}

export function encodeGithubFixtureEnvironment(githubFixture) {
  if (githubFixture === undefined) return undefined;
  const json = JSON.stringify(githubFixture);
  if (Buffer.byteLength(json) > MAX_GITHUB_FIXTURE_BYTES) {
    throw new DevShellLaunchError('github-fixture', 'fixture-too-large');
  }
  return Buffer.from(json, 'utf8').toString('base64url');
}

export function fixtureWorkspacePrNumber(githubFixture) {
  return githubFixture?.resolutionMode === 'number'
    ? githubFixture.prNumber
    : null;
}

// Keep provider, Vite, Git and other inherited overrides out of the diff session.
export function diffLaunchEnvironment(source) {
  const result = { CARGO_NET_OFFLINE: 'true' };
  for (const name of [
    'HOME',
    'PATH',
    'TMPDIR',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'LANG',
    'LC_ALL',
    'USER',
    'LOGNAME',
  ]) {
    if (Object.hasOwn(source, name) && typeof source[name] === 'string')
      result[name] = source[name];
  }
  return result;
}

export function createDevShellEnvironment({
  environment,
  sessionRoot,
  smoke,
  resultPath,
  ledgerPath,
  githubFixture,
  profileMode = 'synthetic',
  importedProfileRoot,
  importedOwnershipRoot,
  importedSmokeRestart = true,
  inspectRepository,
  projectRegistration = false,
  fixtureRuns = false,
  fixtureChat = false,
  fixtureChatActions = false,
  fixtureChatForkStream = false,
  fixtureChatResume = false,
  fixtureChatStream = false,
  fixtureChatEdit = false,
  fixtureKnowledge = false,
  fixtureKnowledgeRejection = false,
  fixtureKnowledgeApproval = false,
}) {
  assertRepositoryInspection(
    inspectRepository,
    profileMode,
    smoke,
    githubFixture,
  );
  const scrubbed = scrubGithubEnvironment(environment);
  assertProjectRegistration(
    projectRegistration,
    profileMode,
    githubFixture !== undefined,
  );
  delete scrubbed[GITHUB_FIXTURE_ENV];
  delete scrubbed[PROFILE_MODE_ENV];
  delete scrubbed[IMPORTED_PROFILE_ENV];
  delete scrubbed[IMPORTED_OWNER_ENV];
  delete scrubbed[IMPORTED_SMOKE_RESTART_ENV];
  delete scrubbed[INSPECT_REPOSITORY_ENV];
  delete scrubbed[SMOKE_RESULT_ENV];
  delete scrubbed[SMOKE_LEDGER_ENV];
  delete scrubbed[REPOSITORY_SMOKE_ENV];
  delete scrubbed[PROJECT_REGISTRATION_ENV];
  delete scrubbed[ORDINARY_REGISTRATION_ENV];
  delete scrubbed[PROJECT_REGISTRATION_SMOKE_ENV];
  delete scrubbed[SETTINGS_SMOKE_ENV];
  delete scrubbed[SETTINGS_BEHAVIOR_SMOKE_ENV];
  delete scrubbed[AGENT_SIGN_IN_ENV];
  delete scrubbed[CHAT_ACTIONS_ENV];
  delete scrubbed[CHAT_ACTIONS_SMOKE_ENV];
  delete scrubbed[CHAT_EDIT_ENV];
  delete scrubbed[CHAT_EDIT_SMOKE_ENV];
  delete scrubbed[CHAT_FORK_STREAM_ENV];
  delete scrubbed[CHAT_RESUME_ENV];
  delete scrubbed[CHAT_STREAM_ENV];
  delete scrubbed[CHAT_STREAM_SMOKE_ENV];
  delete scrubbed[WORKSPACE_REVIEW_ENV];
  delete scrubbed[STAGING_ENV];
  delete scrubbed[STAGING_IDENTITY_ENV];
  delete scrubbed[STAGING_SMOKE_ENV];
  delete scrubbed[WORKBENCH_ENV];
  delete scrubbed[WORKBENCH_SMOKE_ENV];
  delete scrubbed[DIFF_ENV];
  delete scrubbed[DIFF_SMOKE_ENV];
  delete scrubbed[CHAT_ENV];
  delete scrubbed[CHAT_SMOKE_ENV];
  delete scrubbed[KNOWLEDGE_ENV];
  delete scrubbed[KNOWLEDGE_REJECTION_ENV];
  delete scrubbed[KNOWLEDGE_APPROVAL_ENV];
  delete scrubbed[KNOWLEDGE_SMOKE_ENV];
  delete scrubbed[FIXTURE_RUNS_ENV];
  delete scrubbed[FIXTURE_RUNS_SMOKE_ENV];
  return {
    ...scrubbed,
    HARNESS_TAURI_DEV_SHELL_ROOT: sessionRoot,
    ...(fixtureChat === true && fixtureChatStream === true
      ? {
          [CHAT_STREAM_ENV]: '1',
          ...(fixtureChatForkStream === true
            ? { [CHAT_FORK_STREAM_ENV]: '1' }
            : {}),
          ...(fixtureChatResume === true ? { [CHAT_RESUME_ENV]: '1' } : {}),
        }
      : {}),
    ...(fixtureChat === true ? { [CHAT_ENV]: '1' } : {}),
    ...(fixtureChat === true && fixtureChatEdit === true
      ? {
          [CHAT_EDIT_ENV]: '1',
          ...(fixtureChatActions === true ? { [CHAT_ACTIONS_ENV]: '1' } : {}),
        }
      : {}),
    ...(fixtureKnowledge ? { [KNOWLEDGE_ENV]: '1' } : {}),
    ...(fixtureKnowledge === true &&
    fixtureKnowledgeRejection === true &&
    fixtureKnowledgeApproval === true
      ? { [KNOWLEDGE_APPROVAL_ENV]: '1' }
      : {}),
    ...(fixtureKnowledge && fixtureKnowledgeRejection === true
      ? { [KNOWLEDGE_REJECTION_ENV]: '1' }
      : {}),
    ...(fixtureRuns ? { [FIXTURE_RUNS_ENV]: '1' } : {}),
    ...(projectRegistration
      ? {
          [PROJECT_REGISTRATION_ENV]: '1',
          ...(smoke ? { [PROJECT_REGISTRATION_SMOKE_ENV]: '1' } : {}),
        }
      : {}),
    ...(profileMode === 'imported-read-only'
      ? {
          [PROFILE_MODE_ENV]:
            inspectRepository === undefined
              ? profileMode
              : 'imported-repository-read-only',
          [IMPORTED_PROFILE_ENV]: importedProfileRoot,
          [IMPORTED_OWNER_ENV]: importedOwnershipRoot,
        }
      : {}),
    ...(inspectRepository === undefined
      ? {}
      : { [INSPECT_REPOSITORY_ENV]: inspectRepository }),
    ...(githubFixture === undefined
      ? {}
      : {
          [GITHUB_FIXTURE_ENV]: encodeGithubFixtureEnvironment(githubFixture),
        }),
    ...(smoke
      ? {
          [SMOKE_LEDGER_ENV]: ledgerPath,
          [SMOKE_RESULT_ENV]: resultPath,
          ...(profileMode === 'imported-read-only'
            ? {
                [IMPORTED_SMOKE_RESTART_ENV]: importedSmokeRestart ? '1' : '0',
              }
            : {}),
        }
      : {}),
  };
}

export function assertOwnedSessionRoot(path, temporaryRoot = tmpdir()) {
  let root;
  let candidate;
  try {
    root = realpathSync(resolve(temporaryRoot));
    candidate = realpathSync(resolve(path));
  } catch (cause) {
    throw new DevShellLaunchError('cleanup', 'unowned-root', { cause });
  }
  if (
    candidate === root ||
    !candidate.startsWith(`${root}${sep}`) ||
    !basename(candidate).startsWith(SESSION_PREFIX)
  ) {
    throw new DevShellLaunchError('cleanup', 'unowned-root');
  }
  return candidate;
}

export async function resolveImportedDevProfile(home = userInfo().homedir) {
  const ownershipRoot = resolve(
    home,
    'Library',
    'Application Support',
    'Harness Tauri Migration Rehearsal',
  );
  let canonicalOwner;
  try {
    const entry = await lstat(ownershipRoot);
    canonicalOwner = await realpath(ownershipRoot);
    if (
      !entry.isDirectory() ||
      entry.isSymbolicLink() ||
      canonicalOwner !== ownershipRoot ||
      (entry.mode & 0o077) !== 0
    ) {
      throw new Error('invalid');
    }
    const pointerPath = join(canonicalOwner, 'current.json');
    const pointerFile = await open(
      pointerPath,
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    );
    let pointer;
    try {
      const pointerEntry = await pointerFile.stat();
      if (
        !pointerEntry.isFile() ||
        pointerEntry.nlink !== 1 ||
        pointerEntry.size > 4096
      )
        throw new Error('invalid pointer');
      const bytes = Buffer.alloc(4097);
      const { bytesRead } = await pointerFile.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== pointerEntry.size) throw new Error('invalid pointer');
      pointer = JSON.parse(bytes.subarray(0, bytesRead).toString('utf8'));
    } finally {
      await pointerFile.close();
    }
    if (
      !isRecord(pointer) ||
      Object.keys(pointer).length !== 3 ||
      pointer.version !== 1 ||
      typeof pointer.generation !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(
        pointer.generation,
      ) ||
      !(
        pointer.previousGeneration === null ||
        typeof pointer.previousGeneration === 'string'
      )
    ) {
      throw new Error('invalid');
    }
    const profileRoot = join(canonicalOwner, 'generations', pointer.generation);
    const databaseEntry = await lstat(join(profileRoot, 'app.db'));
    if (
      (await realpath(profileRoot)) !== profileRoot ||
      !(await stat(profileRoot)).isDirectory() ||
      !databaseEntry.isFile() ||
      databaseEntry.isSymbolicLink() ||
      databaseEntry.nlink !== 1
    ) {
      throw new Error('invalid');
    }
    return Object.freeze({ ownershipRoot: canonicalOwner, profileRoot });
  } catch (cause) {
    throw new DevShellLaunchError('imported-profile', 'unavailable', { cause });
  }
}

export async function createImportedSessionFixture(sessionRoot) {
  const root = assertOwnedSessionRoot(sessionRoot);
  const controlRoot = join(root, 'control');
  const lifecycleJournalRoot = join(controlRoot, 'lifecycle-journal');
  await mkdir(lifecycleJournalRoot, { recursive: true, mode: 0o700 });
  return Object.freeze({
    controlRoot,
    lifecycleJournalRoot,
    managedWorktreeRoot: undefined,
    profileRoot: undefined,
    sourceDigest: undefined,
  });
}

export async function createModeFixture({
  ordinaryReview = false,
  profileMode,
  sessionRoot,
  stagePlan,
  githubFixture,
  projectRegistration = false,
  agentSignIn = false,
  fixtureDiff = false,
  fixtureChat = false,
  fixtureChatActions = false,
  fixtureChatForkStream = false,
  fixtureChatResume = false,
}) {
  assertProjectRegistration(
    projectRegistration,
    profileMode,
    githubFixture !== undefined,
  );
  if (profileMode === 'imported-read-only') {
    return createImportedSessionFixture(sessionRoot);
  }
  if (profileMode === 'synthetic') {
    return createSyntheticFixture({
      ordinaryReview,
      sessionRoot,
      stagePlan,
      githubFixture,
      projectRegistration,
      agentSignIn,
      fixtureDiff,
      fixtureChat,
      fixtureChatActions,
      fixtureChatForkStream,
      fixtureChatResume,
    });
  }
  throw new DevShellLaunchError('fixture', 'invalid-profile-mode');
}

async function waitForJson(path, timeoutMs = STARTUP_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError || error?.code === 'ENOENT') {
        await delay(50);
        continue;
      }
      throw new DevShellLaunchError('marker', 'unreadable', { cause: error });
    }
  }
  throw new DevShellLaunchError('marker', 'timeout');
}

async function digestSourceProfile(profileRoot) {
  const hash = createHash('sha256');
  for (const relativePath of [
    'app.db',
    'app.db-wal',
    'root-directory.json',
    'settings.toml',
    join('secrets', 'read-model-fixture.enc'),
  ]) {
    hash.update(relativePath);
    try {
      hash.update(await readFile(join(profileRoot, relativePath)));
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  return hash.digest('hex');
}

const SEED_SCRIPT = String.raw`
const Database = require(process.argv[2]);
const fs = require('node:fs');
const path = require('node:path');
const profile = process.argv[3];
const ready = process.argv[4];
const originUrl = process.argv[5];
const prNumber = process.argv[6] === '' ? null : Number(process.argv[6]);
const branch = process.argv[7];
const repositoryRoot = process.argv[8];
const worktreeRoot = process.argv[9];
const database = new Database(path.join(profile, 'app.db'));
database.pragma('journal_mode = WAL');
database.pragma('wal_autocheckpoint = 0');
database.exec([
  'CREATE TABLE projects (',
  ' id TEXT PRIMARY KEY, name TEXT NOT NULL, origin_url TEXT NOT NULL,',
  ' default_branch TEXT NOT NULL, repo_path TEXT NOT NULL, created_at INTEGER NOT NULL,',
  ' directory_name TEXT, archived_at INTEGER',
  ');',
  'CREATE TABLE workspaces (',
  ' id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, branch TEXT NOT NULL,',
  ' base_branch TEXT NOT NULL, worktree_path TEXT, status TEXT NOT NULL, source_kind TEXT,',
  ' source_ref TEXT, harness TEXT NOT NULL, port INTEGER, created_at INTEGER NOT NULL,',
  ' archived_at INTEGER, pr_number INTEGER, location TEXT NOT NULL, is_unread INTEGER NOT NULL,',
  ' is_pinned INTEGER NOT NULL, jira_site TEXT, jira_issue_key TEXT, jira_issue_title TEXT,',
  ' jira_issue_status TEXT, jira_attached_at INTEGER, jira_refreshed_at INTEGER',
  ');',
  'PRAGMA user_version = 28;',
].join('\n'));
database.pragma('wal_checkpoint(TRUNCATE)');
database.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?,?,?)').run(
  'dev-project', 'Tauri Development', originUrl,
  'main', repositoryRoot, 100, 'tauri-development', null
);
database.prepare('INSERT INTO workspaces VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
  'dev-workspace', 'dev-project', 'Development', branch, 'main',
  worktreeRoot, 'idle', 'branch', branch,
  'codex', null, 200, null, prNumber, 'worktree', 0, 1,
  null, null, null, null, null, null
);
database.pragma('wal_checkpoint(TRUNCATE)');
if(process.argv[10]==='diff') database.pragma('journal_mode = DELETE');
database.close();
fs.writeFileSync(ready, JSON.stringify({ ready: true }), { mode: 0o600 });
`;

async function createGitFixture(repositoryRoot, worktreeRoot, branch, options) {
  const git = (args) => execFile('/usr/bin/git', args, options);
  await git(['init', '-b', 'main', repositoryRoot]);
  await git([
    '-C',
    repositoryRoot,
    'config',
    'user.email',
    'tauri-dev-shell@example.invalid',
  ]);
  await git([
    '-C',
    repositoryRoot,
    'config',
    'user.name',
    'Harness Tauri Development',
  ]);
  await writeFile(
    join(repositoryRoot, 'README.md'),
    '# Disposable Tauri development workspace\n',
    { mode: 0o600 },
  );
  await git(['-C', repositoryRoot, 'add', 'README.md']);
  await git([
    '-C',
    repositoryRoot,
    'commit',
    '-m',
    'Seed disposable Tauri workspace',
  ]);
  await git([
    '-C',
    repositoryRoot,
    'worktree',
    'add',
    '-b',
    branch,
    worktreeRoot,
  ]);
}

function registrationGitEnvironment(controlRoot) {
  return {
    PATH: '/usr/bin:/bin',
    HOME: controlRoot,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TEMPLATE_DIR: '',
    GIT_TERMINAL_PROMPT: '0',
  };
}

async function createProjectRegistrationFixture(controlRoot, ordinary = false) {
  const root = join(controlRoot, 'onboarding-repository');
  await mkdir(root, { mode: 0o700 });
  // Seed only the private checkout. Ignore ambient templates, hooks, and credential helpers.
  const options = {
    cwd: root,
    env: ordinary
      ? workspaceGitEnvironment(controlRoot)
      : registrationGitEnvironment(controlRoot),
  };
  await execFile(
    '/usr/bin/git',
    ['init', '--template=', '-b', 'main'],
    options,
  );
  await writeFile(
    join(root, 'README.md'),
    '# Disposable project registration\n',
    {
      mode: 0o600,
      flag: 'wx',
    },
  );
  await execFile('/usr/bin/git', ['add', '--', 'README.md'], options);
  await execFile(
    '/usr/bin/git',
    [
      '-c',
      'user.email=tauri-dev-shell@example.invalid',
      '-c',
      'user.name=Harness Tauri Development',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '-m',
      'Seed disposable project registration',
    ],
    options,
  );
  return root;
}

// The ordinary checkout is independent of the Development manifest. Include
// even its index and directory identities, and never run Git to verify it.
export async function ordinaryRegistrationSeal(root) {
  const hash = createHash('sha256');
  let entries = 0;
  let bytes = 0n;
  const check = (ok) => {
    if (!ok)
      throw new DevShellLaunchError(
        'fixture',
        'registration-repository-invalid',
      );
  };
  // Node opens a directory stream by name. Verify every ancestor on both
  // sides of that open, before reading even the first entry. A rename and
  // swap back still changes the parent directory's ctime.
  function children(path, same) {
    const session = dirname(dirname(root));
    const snapshot = () => {
      const pins = [];
      for (let current = path; ; current = dirname(current)) {
        check(current === session || current.startsWith(session + sep));
        const fd = openSync(
          current,
          fsConstants.O_RDONLY |
            fsConstants.O_DIRECTORY |
            OPEN_WITHOUT_SYMLINKS |
            fsConstants.O_NONBLOCK,
        );
        try {
          const stat = fstatSync(fd, { bigint: true });
          if (current === path) same(stat);
          pins.push([stat.dev, stat.ino, stat.ctimeNs].join(':'));
        } finally {
          closeSync(fd);
        }
        if (current === session) return pins.join('/');
      }
    };
    const before = snapshot();
    const stream = opendirSync(path, { bufferSize: 4 });
    try {
      check(snapshot() === before);
      const names = [];
      for (let entry = stream.readSync(); entry; entry = stream.readSync()) {
        check(
          entries + names.length < 128 &&
            /^[a-zA-Z0-9._-]+$/u.test(entry.name) &&
            entry.name !== '.' &&
            entry.name !== '..',
        );
        names.push(entry.name);
      }
      return names.sort();
    } finally {
      stream.closeSync();
    }
  }
  async function visit(path, depth) {
    check(++entries <= 128 && depth <= 12);
    const info = await lstat(path, { bigint: true });
    const directory = info.isDirectory();
    check(
      (directory || (info.isFile() && info.nlink === 1n)) &&
        info.uid === BigInt(process.getuid()) &&
        !(info.mode & (depth ? 0o022n : 0o077n)) &&
        (await realpath(path)) === path,
    );
    const same = (other) =>
      check(
        other.dev === info.dev &&
          other.ino === info.ino &&
          other.ctimeNs === info.ctimeNs &&
          other.size === info.size,
      );
    hash.update(
      JSON.stringify([
        path.slice(root.length),
        Number(info.mode),
        String(info.dev),
        String(info.ino),
        String(info.size),
      ]),
    );
    const handle = await open(
      path,
      fsConstants.O_RDONLY |
        OPEN_WITHOUT_SYMLINKS |
        fsConstants.O_NONBLOCK |
        (directory ? fsConstants.O_DIRECTORY : 0),
    );
    try {
      same(await handle.stat({ bigint: true }));
      if (directory) {
        for (const name of children(path, same)) {
          await visit(join(path, name), depth + 1);
        }
      } else {
        bytes += info.size;
        check(bytes <= 1024n * 1024n);
        const buffer = Buffer.alloc(Number(info.size) + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        check(BigInt(bytesRead) === info.size);
        hash.update(buffer.subarray(0, bytesRead));
      }
      same(await handle.stat({ bigint: true }));
      same(await lstat(path, { bigint: true }));
    } finally {
      await handle.close();
    }
  }
  await visit(root, 0);
  return hash.digest('hex');
}

async function digestProjectRegistrationFixture(root, pinIdentity = false) {
  const digest = createHash('sha256');
  let entries = 0;
  let bytes = 0;
  async function visit(path) {
    const metadata = await lstat(path);
    if (++entries > 128 || (await realpath(path)) !== path) {
      throw new DevShellLaunchError(
        'fixture',
        'registration-repository-invalid',
      );
    }
    digest.update(
      JSON.stringify([
        path.slice(root.length),
        metadata.mode,
        metadata.size,
        ...(pinIdentity ? [metadata.dev, metadata.ino] : []),
      ]),
    );
    if (metadata.isDirectory()) {
      for (const child of (await readdir(path)).sort())
        await visit(join(path, child));
      return;
    }
    bytes += metadata.size;
    if (!metadata.isFile() || metadata.nlink !== 1 || bytes > 1024 * 1024) {
      throw new DevShellLaunchError(
        'fixture',
        'registration-repository-invalid',
      );
    }
    const file = await open(
      path,
      fsConstants.O_RDONLY | OPEN_WITHOUT_SYMLINKS | fsConstants.O_NONBLOCK,
    );
    try {
      const opened = await file.stat();
      if (
        opened.dev !== metadata.dev ||
        opened.ino !== metadata.ino ||
        opened.size !== metadata.size
      ) {
        throw new DevShellLaunchError(
          'fixture',
          'registration-repository-invalid',
        );
      }
      const data = Buffer.alloc(metadata.size + 1);
      const { bytesRead } = await file.read(data, 0, data.length, 0);
      if (bytesRead !== metadata.size) {
        throw new DevShellLaunchError(
          'fixture',
          'registration-repository-invalid',
        );
      }
      digest.update(data.subarray(0, bytesRead));
    } finally {
      await file.close();
    }
  }
  try {
    await visit(root);
    return digest.digest('hex');
  } catch (cause) {
    throw new DevShellLaunchError(
      'fixture',
      'registration-repository-invalid',
      {
        cause,
      },
    );
  }
}

export function devShellFixturePaths(sessionRoot) {
  const root = assertOwnedSessionRoot(sessionRoot);
  const controlRoot = join(root, 'control');
  const managedWorktreeRoot = join(root, 'managed-worktrees');
  return Object.freeze({
    controlRoot,
    lifecycleJournalRoot: join(controlRoot, 'lifecycle-journal'),
    managedWorktreeRoot,
    repositoryRoot: join(root, 'repository'),
    runtimeProfileRoot: join(root, 'runtime-profile'),
    sourceProfileRoot: join(root, 'profile-source'),
    worktreeRoot: join(managedWorktreeRoot, INITIAL_WORKTREE_DIRECTORY),
  });
}

export async function createSyntheticFixture({
  ordinaryReview = false,
  sessionRoot,
  stagePlan,
  githubFixture,
  projectRegistration = false,
  agentSignIn = false,
  fixtureDiff = false,
  fixtureChat = false,
  fixtureChatActions = false,
  fixtureChatForkStream = false,
  fixtureChatResume = false,
}) {
  assertProjectRegistration(
    projectRegistration,
    'synthetic',
    githubFixture !== undefined,
  );
  const {
    controlRoot,
    lifecycleJournalRoot,
    managedWorktreeRoot,
    repositoryRoot,
    runtimeProfileRoot,
    sourceProfileRoot,
    worktreeRoot,
  } = devShellFixturePaths(sessionRoot);
  const secretsRoot = join(sourceProfileRoot, 'secrets');
  await Promise.all(
    [
      controlRoot,
      sourceProfileRoot,
      repositoryRoot,
      managedWorktreeRoot,
      lifecycleJournalRoot,
      secretsRoot,
    ].map((path) => mkdir(path, { recursive: true, mode: 0o700 })),
  );
  const initialBranch = githubFixture?.branch ?? DEFAULT_GITHUB_BRANCH;
  let registrationRoot;
  if (fixtureDiff) {
    const { seedDiffFixture } =
      await import('./tauri-dev-shell-diff-fixture.mjs');
    await seedDiffFixture(repositoryRoot, worktreeRoot, initialBranch);
  } else if (projectRegistration) {
    try {
      await createGitFixture(repositoryRoot, worktreeRoot, initialBranch, {
        env: registrationGitEnvironment(controlRoot),
      });
      registrationRoot = await createProjectRegistrationFixture(controlRoot);
    } catch (cause) {
      throw new DevShellLaunchError('fixture', 'registration-seed-failed', {
        cause,
      });
    }
  } else {
    await createGitFixture(
      repositoryRoot,
      worktreeRoot,
      initialBranch,
      agentSignIn || fixtureChat
        ? { env: registrationGitEnvironment(controlRoot) }
        : {
            env: workspaceGitEnvironment(controlRoot),
            timeout: 5000,
            maxBuffer: 64 * 1024,
            killSignal: 'SIGKILL',
          },
    );
  }
  await Promise.all([
    writeFile(
      join(sourceProfileRoot, 'root-directory.json'),
      '{"version":1}\n',
      { mode: 0o600 },
    ),
    writeFile(join(sourceProfileRoot, 'settings.toml'), 'theme = "system"\n', {
      mode: 0o600,
    }),
    writeFile(
      join(secretsRoot, 'read-model-fixture.enc'),
      'opaque-synthetic-ciphertext\n',
      { mode: 0o600 },
    ),
  ]);

  const seedPath = join(controlRoot, 'seed.cjs');
  const readyPath = join(controlRoot, 'seed-ready.json');
  const nativeModule = join(
    stagePlan.resourceTarget,
    'node_modules',
    'better-sqlite3',
  );
  const emptyRoot = join(managedWorktreeRoot, 'chat-empty');
  if (
    ordinaryReview &&
    (fixtureChat ||
      fixtureDiff ||
      githubFixture ||
      agentSignIn ||
      projectRegistration)
  )
    throw new DevShellLaunchError('fixture', 'conflicting-ordinary-seed');
  if (ordinaryReview)
    registrationRoot = await createProjectRegistrationFixture(
      controlRoot,
      true,
    );
  if (fixtureChat) {
    await execFile(
      '/usr/bin/git',
      ['-C', repositoryRoot, 'worktree', 'add', '-b', 'chat-empty', emptyRoot],
      { env: registrationGitEnvironment(controlRoot) },
    );
  }
  // The minimal two-table seed cannot hold a conversation. Both launchers
  // run the existing migrations on a new private file before copying it.
  if (fixtureChat || ordinaryReview) {
    const { build } = await import('esbuild');
    const bundled = await build({
      absWorkingDir: REPOSITORY_ROOT,
      entryPoints: [
        ordinaryReview
          ? 'src/main/tauri/devShellOrdinaryChatSeed.ts'
          : 'src/main/tauri/devShellChatSeed.ts',
      ],
      alias: { '@shared': join(REPOSITORY_ROOT, 'src/shared') },
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      plugins: [
        {
          name: 'staged-sqlite',
          setup(context) {
            context.onResolve({ filter: /^better-sqlite3$/ }, () => ({
              path: nativeModule,
              external: true,
            }));
          },
        },
      ],
      logLevel: 'silent',
      footer: {
        js: ordinaryReview
          ? "module.exports.seedOrdinaryChatProfile(process.argv[3],process.argv[8],process.argv[9]).then(()=>require('node:fs').writeFileSync(process.argv[4],JSON.stringify({ready:true}),{flag:'wx',mode:384})).catch(()=>{process.exitCode=1});"
          : "module.exports.seedChatProfile(process.argv[3],process.argv[8],process.argv[9],process.argv[10],process.argv[11]==='codex'?'codex':undefined,process.argv[11]==='resume').then(()=>require('node:fs').writeFileSync(process.argv[4],JSON.stringify({ready:true}),{flag:'wx',mode:384})).catch(()=>{process.exitCode=1});",
      },
    });
    await writeFile(seedPath, bundled.outputFiles[0].contents, {
      mode: 0o600,
      flag: 'wx',
    });
  } else await writeFile(seedPath, SEED_SCRIPT, { mode: 0o600 });
  const stagedNode = stagePlan.externalBinaryTarget;
  const workspacePrNumber = fixtureWorkspacePrNumber(githubFixture);
  const seeder = spawn(
    stagedNode,
    [
      seedPath,
      nativeModule,
      sourceProfileRoot,
      readyPath,
      githubFixture === undefined
        ? 'https://invalid.example/dev-shell.git'
        : `https://github.com/${githubFixture.owner}/${githubFixture.name}.git`,
      workspacePrNumber === null ? '' : String(workspacePrNumber),
      initialBranch,
      repositoryRoot,
      worktreeRoot,
      ...(fixtureDiff ? ['diff'] : []),
      ...(fixtureChat ? [emptyRoot] : []),
      ...(fixtureChat && (fixtureChatActions || fixtureChatForkStream)
        ? ['codex']
        : []),
      ...(fixtureChat && fixtureChatResume ? ['resume'] : []),
    ],
    {
      stdio: 'ignore',
      ...(fixtureChat || ordinaryReview || fixtureDiff
        ? {
            env: { PATH: '/usr/bin:/bin' },
            timeout: STARTUP_TIMEOUT_MS,
          }
        : {}),
    },
  );
  await new Promise((resolveSeeder, rejectSeeder) => {
    seeder.once('error', (cause) =>
      rejectSeeder(
        new DevShellLaunchError('fixture', 'seed-spawn-failed', { cause }),
      ),
    );
    seeder.once('exit', (code, signal) => {
      if (code === 0 && signal === null) resolveSeeder();
      else rejectSeeder(new DevShellLaunchError('fixture', 'seed-exited'));
    });
  });
  await waitForJson(readyPath);
  if (fixtureChatForkStream || fixtureDiff) {
    // The chat seeder checkpointed and closed SQLite. Keep the unrelated
    // settings and secret sentinel in the immutable source fixture only.
    await mkdir(runtimeProfileRoot, { mode: 0o700 });
    await cp(
      join(sourceProfileRoot, 'app.db'),
      join(runtimeProfileRoot, 'app.db'),
      {
        errorOnExist: true,
        force: false,
      },
    );
  } else {
    await cp(sourceProfileRoot, runtimeProfileRoot, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
  }
  if (!fixtureDiff)
    await Promise.all(
      [
        ...SETTINGS_SLOTS,
        ...(ordinaryReview
          ? [
              ...OFFLINE_AGENT_SLOTS,
              ...OFFLINE_ENVIRONMENT_SLOTS,
              ...OFFLINE_INTEGRATIONS_SLOTS,
            ]
          : []),
        ...(projectRegistration || ordinaryReview
          ? REGISTERED_SETTINGS_SLOTS
          : []),
      ].map((slot) =>
        writeFile(join(runtimeProfileRoot, slot), '', {
          flag: 'wx',
          mode: 0o600,
        }),
      ),
    );
  return {
    controlRoot,
    lifecycleJournalRoot,
    managedWorktreeRoot,
    profileRoot: sourceProfileRoot,
    repositoryRoot,
    runtimeProfileRoot,
    sourceDigest:
      fixtureChat || fixtureDiff
        ? await digestProjectRegistrationFixture(sourceProfileRoot, true)
        : await digestSourceProfile(sourceProfileRoot),
    ...(registrationRoot === undefined
      ? {}
      : {
          registrationRoot,
          registrationDigest: ordinaryReview
            ? await ordinaryRegistrationSeal(registrationRoot)
            : await digestProjectRegistrationFixture(registrationRoot),
        }),
    sourceProfileRoot,
    worktreeRoot,
  };
}

function childHasExited(child) {
  return (
    (child.exitCode !== undefined && child.exitCode !== null) ||
    (child.signalCode !== undefined && child.signalCode !== null)
  );
}

async function terminateChild(child) {
  if (child === undefined || childHasExited(child)) {
    return;
  }
  child.kill('SIGTERM');
  const deadline = Date.now() + TERMINATION_GRACE_MS;
  while (Date.now() < deadline && !childHasExited(child)) await delay(25);
  if (!childHasExited(child)) {
    child.kill('SIGKILL');
    const killDeadline = Date.now() + TERMINATION_GRACE_MS;
    while (Date.now() < killDeadline && !childHasExited(child)) {
      await delay(25);
    }
  }
}

async function ownedDescendantPids(rootPid) {
  try {
    const { stdout } = await execFile('/bin/ps', ['-axo', 'pid=,ppid='], {
      maxBuffer: COMMAND_OUTPUT_LIMIT,
    });
    const children = new Map();
    for (const line of stdout.split('\n')) {
      const match = /^\s*(\d+)\s+(\d+)\s*$/u.exec(line);
      if (match === null) continue;
      const pid = Number(match[1]);
      const parentPid = Number(match[2]);
      const siblings = children.get(parentPid) ?? [];
      siblings.push(pid);
      children.set(parentPid, siblings);
    }
    const descendants = [];
    const pending = [...(children.get(rootPid) ?? [])];
    while (pending.length > 0) {
      const pid = pending.pop();
      if (pid === undefined || descendants.includes(pid)) continue;
      descendants.push(pid);
      pending.push(...(children.get(pid) ?? []));
    }
    return descendants.reverse();
  } catch {
    return [];
  }
}

async function processTable() {
  let stdout;
  try {
    ({ stdout } = await execFile(
      '/bin/ps',
      ['-axo', 'pid=,ppid=,pgid=,lstart='],
      {
        encoding: 'utf8',
        maxBuffer: COMMAND_OUTPUT_LIMIT,
      },
    ));
  } catch (cause) {
    throw new DevShellLaunchError('cleanup', 'process-scan-failed', { cause });
  }

  const processes = [];
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/u.exec(line);
    if (match === null) continue;
    const pid = Number(match[1]);
    const parentPid = Number(match[2]);
    const processGroupId = Number(match[3]);
    if (
      ![pid, parentPid, processGroupId].every(Number.isSafeInteger) ||
      pid <= 0 ||
      parentPid < 0 ||
      processGroupId <= 0
    ) {
      throw new DevShellLaunchError('cleanup', 'process-scan-invalid');
    }
    processes.push({
      pid,
      parentPid,
      processGroupId,
      startedAt: match[4],
    });
  }
  return processes;
}

function processIdentity(process) {
  return `${process.pid}:${process.startedAt}`;
}

function matchingOwnedProcesses(tracker, processes) {
  return processes.filter((process) => {
    const observed = tracker.identities.get(processIdentity(process));
    return (
      observed !== undefined &&
      observed.pid === process.pid &&
      observed.processGroupId === process.processGroupId &&
      observed.startedAt === process.startedAt
    );
  });
}

export function createOwnedProcessTracker(rootPid) {
  if (!Number.isSafeInteger(rootPid) || rootPid <= 0) {
    throw new DevShellLaunchError('cleanup', 'process-tracker-invalid');
  }
  return {
    rootPid,
    identities: new Map(),
    observationBarriers: new Set(),
    processGroupIds: new Set(),
    observationCount: 0,
  };
}

export async function observeOwnedProcessTree(tracker) {
  if (
    !isRecord(tracker) ||
    !Number.isSafeInteger(tracker.rootPid) ||
    tracker.rootPid <= 0 ||
    !(tracker.identities instanceof Map) ||
    !(tracker.observationBarriers instanceof Set) ||
    !(tracker.processGroupIds instanceof Set)
  ) {
    throw new DevShellLaunchError('cleanup', 'process-tracker-invalid');
  }
  const processes = await processTable();
  const byPid = new Map(processes.map((process) => [process.pid, process]));
  const children = new Map();
  for (const process of processes) {
    const siblings = children.get(process.parentPid) ?? [];
    siblings.push(process.pid);
    children.set(process.parentPid, siblings);
  }

  // Only continue ancestry through an identity observed in an earlier snapshot. A recycled PID
  // must never grant ownership over an unrelated process tree.
  const pending = [];
  const root = byPid.get(tracker.rootPid);
  if (
    root !== undefined &&
    (tracker.identities.size === 0 ||
      tracker.identities.has(processIdentity(root)))
  ) {
    pending.push(root.pid);
  }
  for (const process of processes) {
    if (tracker.identities.has(processIdentity(process))) {
      pending.push(process.pid);
    }
  }

  const owned = new Set();
  while (pending.length > 0) {
    const pid = pending.pop();
    if (pid === undefined || owned.has(pid)) continue;
    const process = byPid.get(pid);
    if (process === undefined) continue;
    owned.add(pid);
    tracker.identities.set(processIdentity(process), process);
    tracker.processGroupIds.add(process.processGroupId);
    pending.push(...(children.get(pid) ?? []));
  }
  tracker.observationCount += 1;
  return owned.size;
}

export async function acknowledgeProcessObservationBarriers(
  controlRoot,
  tracker,
  verifyCheckpoint,
) {
  if (
    typeof controlRoot !== 'string' ||
    !isAbsolute(controlRoot) ||
    !isRecord(tracker) ||
    !(tracker.observationBarriers instanceof Set)
  ) {
    throw new DevShellLaunchError('cleanup', 'process-tracker-invalid');
  }
  for (const label of PROCESS_OBSERVATION_LABELS) {
    if (tracker.observationBarriers.has(label)) continue;
    const readyPath = join(controlRoot, `process-observation-${label}.ready`);
    const acknowledgementPath = join(
      controlRoot,
      `process-observation-${label}.ack`,
    );
    const temporaryAcknowledgementPath = `${acknowledgementPath}.tmp`;
    let metadata;
    try {
      metadata = await lstat(readyPath);
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw new DevShellLaunchError('cleanup', 'process-barrier-probe-failed', {
        cause: error,
      });
    }
    if (!metadata.isFile() || metadata.isSymbolicLink()) {
      throw new DevShellLaunchError('cleanup', 'process-barrier-invalid');
    }
    let readyContent;
    try {
      readyContent = await readFile(readyPath, 'utf8');
    } catch (cause) {
      throw new DevShellLaunchError('cleanup', 'process-barrier-probe-failed', {
        cause,
      });
    }
    if (readyContent !== '{"ready":true}\n') {
      throw new DevShellLaunchError('cleanup', 'process-barrier-invalid');
    }
    // The ready marker holds this exact smoke process alive. Observe after validating it, then
    // publish the acknowledgement atomically so Rust cannot consume partial content.
    await observeOwnedProcessTree(tracker);
    await verifyCheckpoint?.(label);
    try {
      await writeFile(temporaryAcknowledgementPath, '{"observed":true}\n', {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      });
      await rename(temporaryAcknowledgementPath, acknowledgementPath);
    } catch (cause) {
      throw new DevShellLaunchError('cleanup', 'process-barrier-ack-failed', {
        cause,
      });
    }
    tracker.observationBarriers.add(label);
  }
  return tracker.observationBarriers.size;
}

export async function assertObservedProcessCoverage(tracker, ledger) {
  await assertNoLiveLedgerProcesses(ledger);
  if (
    !isRecord(tracker) ||
    !(tracker.identities instanceof Map) ||
    !(tracker.observationBarriers instanceof Set) ||
    !(tracker.processGroupIds instanceof Set) ||
    !Number.isSafeInteger(tracker.observationCount) ||
    tracker.observationCount <= 0 ||
    tracker.observationBarriers.size !== PROCESS_OBSERVATION_LABELS.length ||
    !PROCESS_OBSERVATION_LABELS.every((label) =>
      tracker.observationBarriers.has(label),
    ) ||
    tracker.identities.size < ledger.processCount + 1 ||
    tracker.processGroupIds.size < ledger.processGroupCount + 1
  ) {
    throw new DevShellLaunchError(
      'cleanup',
      'insufficient-process-observation',
    );
  }
  return true;
}

async function assertFixtureProcessCoverage(
  tracker,
  ledger,
  expectedRestart = true,
) {
  const processCount = expectedRestart ? 2 : 1;
  if (
    !isRecord(ledger) ||
    Object.keys(ledger).length !== 4 ||
    ledger.schemaVersion !== 3 ||
    ledger.processCount !== processCount ||
    ledger.processGroupCount !== processCount ||
    ledger.destinationRootCount !== processCount
  ) {
    throw new DevShellLaunchError('ledger', 'invalid');
  }
  if (
    !isRecord(tracker) ||
    !(tracker.identities instanceof Map) ||
    !(tracker.processGroupIds instanceof Set) ||
    !Number.isSafeInteger(tracker.observationCount) ||
    tracker.observationCount <= 0 ||
    tracker.identities.size < ledger.processCount + 1 ||
    tracker.processGroupIds.size < ledger.processGroupCount + 1
  ) {
    throw new DevShellLaunchError(
      'cleanup',
      'insufficient-process-observation',
    );
  }
  return true;
}

export async function assertOwnedProcessTreeExited(tracker) {
  if (
    !isRecord(tracker) ||
    !(tracker.identities instanceof Map) ||
    !(tracker.processGroupIds instanceof Set) ||
    tracker.identities.size === 0
  ) {
    throw new DevShellLaunchError('cleanup', 'process-tracker-invalid');
  }
  const processes = await processTable();
  if (
    processes.some((process) =>
      tracker.identities.has(processIdentity(process)),
    )
  ) {
    throw new DevShellLaunchError('cleanup', 'owned-process-survived');
  }
  if (
    processes.some((process) =>
      tracker.processGroupIds.has(process.processGroupId),
    )
  ) {
    throw new DevShellLaunchError('cleanup', 'owned-process-group-survived');
  }
  return true;
}

export async function waitForOwnedProcessTreeExit(
  tracker,
  timeoutMs = TERMINATION_GRACE_MS,
) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0) {
    throw new DevShellLaunchError('cleanup', 'process-tracker-invalid');
  }
  const deadline = Date.now() + timeoutMs;
  let waiting = true;
  while (waiting) {
    try {
      return await assertOwnedProcessTreeExited(tracker);
    } catch (error) {
      if (
        !(error instanceof DevShellLaunchError) ||
        !['owned-process-survived', 'owned-process-group-survived'].includes(
          error.category,
        )
      ) {
        throw error;
      }
      if (Date.now() >= deadline) {
        waiting = false;
      } else {
        await delay(25);
      }
    }
  }
  throw new DevShellLaunchError('cleanup', 'owned-process-exit-timeout');
}

async function signalMatchingOwnedProcesses(tracker, signal) {
  const matches = matchingOwnedProcesses(tracker, await processTable());
  const processGroups = new Set(
    matches.map((process) => process.processGroupId),
  );
  for (const processGroup of processGroups) {
    try {
      process.kill(-processGroup, signal);
    } catch (error) {
      if (error?.code !== 'ESRCH' && error?.code !== 'EPERM') throw error;
    }
  }
  for (const ownedProcess of matches) {
    try {
      process.kill(ownedProcess.pid, signal);
    } catch (error) {
      if (error?.code !== 'ESRCH' && error?.code !== 'EPERM') throw error;
    }
  }
  return matches.length;
}

export async function terminateTrackedOwnedProcesses(
  tracker,
  timeoutMs = TERMINATION_GRACE_MS,
) {
  if (
    !isRecord(tracker) ||
    !(tracker.identities instanceof Map) ||
    !(tracker.processGroupIds instanceof Set) ||
    tracker.identities.size === 0 ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs <= 0
  ) {
    throw new DevShellLaunchError('cleanup', 'process-tracker-invalid');
  }

  await signalMatchingOwnedProcesses(tracker, 'SIGTERM');
  try {
    return await waitForOwnedProcessTreeExit(tracker, timeoutMs);
  } catch (error) {
    if (
      !(error instanceof DevShellLaunchError) ||
      error.category !== 'owned-process-exit-timeout'
    ) {
      throw error;
    }
  }
  await signalMatchingOwnedProcesses(tracker, 'SIGKILL');
  return waitForOwnedProcessTreeExit(tracker, timeoutMs);
}

export async function cleanupDevShellProcesses(child, tracker) {
  try {
    await terminateProcessGroup(child);
  } finally {
    if (tracker?.identities instanceof Map && tracker.identities.size > 0) {
      await terminateTrackedOwnedProcesses(tracker);
    }
  }
}

// A terminal signal can interrupt the foreground ps child as well as npm.
// Never use partial output or treat an observation failure as an empty tree.
export async function observeResumeProcesses(
  tracker,
  observe = observeOwnedProcessTree,
) {
  try {
    await observe(tracker);
  } catch (error) {
    if (
      !(error instanceof DevShellLaunchError) ||
      error.stage !== 'cleanup' ||
      error.category !== 'process-scan-failed' ||
      !['SIGINT', 'SIGTERM', 'SIGHUP'].includes(error.cause?.signal)
    )
      throw error;
    await observe(tracker);
  }
}

async function monitorOwnedProcessTree(
  child,
  tracker,
  state,
  controlRoot,
  verifyCheckpoint,
  observe = observeOwnedProcessTree,
) {
  try {
    while (!state.stopped && !childHasExited(child)) {
      await observe(tracker);
      await acknowledgeProcessObservationBarriers(
        controlRoot,
        tracker,
        verifyCheckpoint,
      );
      await delay(PROCESS_OBSERVATION_INTERVAL_MS);
    }
  } catch (error) {
    state.error = error;
  }
}

async function terminateExactOwnedTree(child) {
  const descendants = await ownedDescendantPids(child.pid);
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    for (const pid of descendants) {
      try {
        process.kill(pid, signal);
      } catch (error) {
        if (error?.code !== 'ESRCH' && error?.code !== 'EPERM') throw error;
      }
    }
    await terminateChild(child);
    if (childHasExited(child)) return;
  }
}

export async function terminateProcessGroup(child) {
  if (
    child === undefined ||
    !Number.isSafeInteger(child.pid) ||
    child.pid <= 0
  ) {
    return;
  }
  if (childHasExited(child)) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch (error) {
    if (error?.code === 'EPERM') {
      await terminateExactOwnedTree(child);
      return;
    }
    if (error?.code !== 'ESRCH') throw error;
    return;
  }
  const deadline = Date.now() + TERMINATION_GRACE_MS;
  let groupAlive = true;
  while (Date.now() < deadline) {
    try {
      process.kill(-child.pid, 0);
      await delay(25);
    } catch (error) {
      if (error?.code === 'ESRCH') {
        groupAlive = false;
        break;
      }
      if (error?.code === 'EPERM') {
        await terminateExactOwnedTree(child);
        return;
      }
      throw error;
    }
  }
  if (groupAlive) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if (error?.code === 'EPERM') {
        await terminateExactOwnedTree(child);
        return;
      }
      if (error?.code !== 'ESRCH') throw error;
    }
  }
}

function waitForChild(child, timeoutMs) {
  return new Promise((resolveWait, rejectWait) => {
    const timeout =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            rejectWait(new DevShellLaunchError('tauri', 'timeout'));
          }, timeoutMs);
    child.once('error', (cause) => {
      if (timeout !== undefined) clearTimeout(timeout);
      rejectWait(new DevShellLaunchError('tauri', 'spawn-failed', { cause }));
    });
    child.once('exit', (code, signal) => {
      if (timeout !== undefined) clearTimeout(timeout);
      resolveWait({ code, signal });
    });
  });
}

export async function assertNoLiveLedgerProcesses(ledger) {
  if (
    !isRecord(ledger) ||
    Object.keys(ledger).length !== 4 ||
    ![
      'schemaVersion',
      'processCount',
      'processGroupCount',
      'destinationRootCount',
    ].every((field) => Object.hasOwn(ledger, field)) ||
    ledger.schemaVersion !== 3 ||
    ledger.processCount !== 2 ||
    ledger.processGroupCount !== 2 ||
    ledger.destinationRootCount !== 2
  ) {
    throw new DevShellLaunchError('ledger', 'invalid');
  }
  return ledger;
}

export async function assertNoSessionProcesses(sessionRoot) {
  const ownedRoot = assertOwnedSessionRoot(sessionRoot);
  let stdout;
  try {
    ({ stdout } = await execFile('/bin/ps', ['-axo', 'command='], {
      encoding: 'utf8',
      maxBuffer: COMMAND_OUTPUT_LIMIT,
    }));
  } catch (cause) {
    throw new DevShellLaunchError('cleanup', 'process-scan-failed', { cause });
  }
  if (stdout.split('\n').some((line) => line.includes(ownedRoot))) {
    throw new DevShellLaunchError('cleanup', 'session-process-survived');
  }
  return true;
}

export async function assertNoRuntimeResidue(
  controlRoot,
  { lifecycleJournalRoot, managedWorktreeRoot, fixtureChat = false } = {},
) {
  let entries;
  try {
    entries = await readdir(controlRoot);
  } catch (cause) {
    throw new DevShellLaunchError('cleanup', 'residue-probe-failed', {
      cause,
    });
  }
  if (
    entries.some(
      (entry) =>
        entry.startsWith('runtime-') ||
        entry.startsWith('owner-') ||
        entry.startsWith('operation-') ||
        entry.startsWith('process-observation-') ||
        entry.endsWith('.tmp'),
    )
  ) {
    throw new DevShellLaunchError('cleanup', 'runtime-residue');
  }
  if (lifecycleJournalRoot !== undefined) {
    try {
      if ((await readdir(lifecycleJournalRoot)).length !== 0) {
        throw new DevShellLaunchError('cleanup', 'journal-residue');
      }
    } catch (cause) {
      if (cause instanceof DevShellLaunchError) throw cause;
      throw new DevShellLaunchError('cleanup', 'residue-probe-failed', {
        cause,
      });
    }
  }
  if (managedWorktreeRoot !== undefined) {
    try {
      const worktrees = await readdir(managedWorktreeRoot, {
        withFileTypes: true,
      });
      const expected = new Set([INITIAL_WORKTREE_DIRECTORY]);
      if (fixtureChat === true) expected.add('chat-empty');
      if (
        worktrees.length !== expected.size ||
        worktrees.some(
          (entry) => !entry.isDirectory() || !expected.has(entry.name),
        )
      ) {
        throw new DevShellLaunchError('cleanup', 'worktree-residue');
      }
    } catch (cause) {
      if (cause instanceof DevShellLaunchError) throw cause;
      throw new DevShellLaunchError('cleanup', 'residue-probe-failed', {
        cause,
      });
    }
  }
  return true;
}

async function repositorySmokeLaunch(variant, profileHome) {
  try {
    if (
      typeof profileHome !== 'string' ||
      dirname(profileHome) !== (await realpath(tmpdir())) ||
      !/^harness-tauri-profile-smoke-[A-Za-z0-9]{6}$/u.test(
        basename(profileHome),
      )
    ) {
      throw new Error('fixture root');
    }
    const home = await lstat(profileHome);
    if (
      !home.isDirectory() ||
      home.uid !== process.getuid?.() ||
      (home.mode & 0o077) !== 0 ||
      (await realpath(profileHome)) !== profileHome
    ) {
      throw new Error('fixture root');
    }

    // Smoke gets its checkout only from the private fixture. Public arguments
    // cannot grant repository access while enabling the smoke driver.
    const checkout =
      variant === 'granted' ? join(profileHome, 'checkout') : undefined;
    if (checkout !== undefined) {
      const entry = await lstat(checkout);
      if (
        !entry.isDirectory() ||
        entry.uid !== home.uid ||
        (entry.mode & 0o022) !== 0 ||
        (await realpath(checkout)) !== checkout
      ) {
        throw new Error('fixture checkout');
      }
    }

    return { checkout, executable: await packagedSmokeExecutable() };
  } catch {
    throw new DevShellLaunchError('repository-smoke', 'fixture-unavailable');
  }
}

async function packagedSmokeExecutable() {
  const executable = join(REPOSITORY_ROOT, REPOSITORY_SMOKE_PACKAGE_BINARY);
  if (
    !(await lstat(executable)).isFile() ||
    (await realpath(executable)) !== executable
  ) {
    throw new Error('fixture app');
  }
  await access(executable, fsConstants.X_OK);
  return executable;
}

async function worktreeProof(root) {
  const { dev, ino } = await lstat(root);
  return `${dev}:${ino}:${await digestProjectRegistrationFixture(root)}`;
}

// The supervisor holds the replacement idle at its observation barrier.
// Copy the database and any WAL there and after exit. No probe opens a live DB.
async function verifyForkDatabase(plan, fixture, phase, checkpoint) {
  const root = fixture.runtimeProfileRoot;
  const recovered = checkpoint === 'recovered';
  const crash = !FORK_NO_CRASH.includes(phase);
  const attempted = ![
    'fork-before',
    'fork-after',
    'claim-before',
    'claim-after',
    'admitted',
  ].includes(phase);
  const snapshot = await mkdtemp(join(fixture.controlRoot, 'fork-check-'));
  try {
    const checked = async (file, optional = false) => {
      const info = await lstat(file).catch((error) => {
        if (optional && error.code === 'ENOENT') return null;
        throw error;
      });
      if (!info) return false;
      if (
        !info.isFile() ||
        info.uid !== process.getuid() ||
        info.nlink !== 1 ||
        (await realpath(file)) !== file ||
        info.size > 64 * 1024 * 1024
      )
        throw new Error();
      return info;
    };
    for (const [file, expected] of [
      ['.stream-barrier', crash ? phase : null],
      [
        '.fork-attempt',
        (recovered ? attempted : !['claim-after', 'admitted'].includes(phase))
          ? '1'
          : null,
      ],
    ]) {
      const path = join(root, file);
      const info = await checked(path, true);
      if (
        expected === null
          ? info
          : !info ||
            info.size !== expected.length ||
            (info.mode & 0o077) !== 0 ||
            (await readFile(path, 'utf8')) !== expected
      )
        throw new Error();
    }
    for (const [name, dir] of [
      ['source', fixture.profileRoot],
      ['runtime', root],
    ]) {
      for (const suffix of ['', '-wal']) {
        const path = join(dir, 'app.db' + suffix);
        if (await checked(path, !!suffix))
          await cp(path, join(snapshot, name + suffix), {
            force: false,
            errorOnExist: true,
          });
      }
    }
    await execFile(
      plan.externalBinaryTarget,
      [
        join(
          REPOSITORY_ROOT,
          'scripts/tauri-dev-shell-chat-fork-stream-probe.cjs',
        ),
        join(plan.resourceTarget, 'node_modules', 'better-sqlite3'),
        join(snapshot, 'source'),
        join(snapshot, 'runtime'),
        phase,
        checkpoint,
      ],
      { env: { PATH: '/usr/bin:/bin' }, timeout: 5000, maxBuffer: 1024 },
    );
    if (
      (await digestProjectRegistrationFixture(fixture.profileRoot, true)) !==
      fixture.sourceDigest
    )
      throw new Error();
  } catch {
    throw new DevShellLaunchError(
      'fork-stream',
      checkpoint + '-storage-proof-failed',
    );
  } finally {
    await rm(snapshot, { recursive: true, force: true });
  }
}

// Verify the actual SQLite state after every owned child exited. The history
// projection intentionally hides detached turns and cannot prove retention.
async function verifyChatEditDatabase(
  stagePlan,
  fixture,
  phase,
  stream = false,
  resume = false,
) {
  try {
    const barrierPhase = resume ? phase.replace(/^delivery-/u, '') : phase;
    const actions = ACTION_PHASES.includes(phase);
    const barrier = join(
      fixture.runtimeProfileRoot,
      stream
        ? '.stream-barrier'
        : actions
          ? '.actions-barrier'
          : '.edit-barrier',
    );
    if (!stream || phase !== 'workflow') {
      const stat = await lstat(barrier);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size !== barrierPhase.length ||
        (stat.mode & 0o077) !== 0 ||
        (await readFile(barrier, 'utf8')) !== barrierPhase
      )
        throw new Error();
    }
    const paths = [fixture.profileRoot, fixture.runtimeProfileRoot].map(
      (root) => join(root, 'app.db'),
    );
    for (const path of paths) {
      const dbFile = await lstat(path);
      if (
        !dbFile.isFile() ||
        dbFile.nlink !== 1 ||
        dbFile.uid !== process.getuid() ||
        (await realpath(path)) !== path
      )
        throw new Error();
    }
    // A read-only SQLite open can create SHM/WAL files. Probe a private
    // snapshot of the checkpointed source instead of opening it in place.
    const snapshot = join(fixture.controlRoot, 'source-probe.db');
    await cp(paths[0], snapshot, { force: false, errorOnExist: true });
    const probe = [
      'const DB=require(process.argv[1]);',
      'const read=(file)=>{const db=new DB(file,{readonly:true,fileMustExist:true});',
      "const rows=['turns','events'].map(table=>db.prepare('SELECT id FROM '+table+' ORDER BY id').all());",
      "const detached=db.prepare('SELECT idx FROM turns WHERE context_id IS NULL').all();db.close();return {rows,detached}};",
      'const a=read(process.argv[2]), b=read(process.argv[3]);',
      'if(a.rows[0].length!==3 || !a.rows[1].length || JSON.stringify(a.rows)!==JSON.stringify(b.rows) || a.detached.length || b.detached.length!==1 || b.detached[0].idx!==1) process.exitCode=1;',
    ].join('');
    await execFile(
      stagePlan.externalBinaryTarget,
      [
        ...(stream
          ? [
              join(
                REPOSITORY_ROOT,
                resume
                  ? 'scripts/tauri-dev-shell-chat-resume-probe.cjs'
                  : 'scripts/tauri-dev-shell-chat-stream-probe.cjs',
              ),
            ]
          : actions
            ? [
                join(
                  REPOSITORY_ROOT,
                  'scripts/tauri-dev-shell-chat-actions-probe.cjs',
                ),
              ]
            : ['-e', probe]),
        join(stagePlan.resourceTarget, 'node_modules', 'better-sqlite3'),
        snapshot,
        paths[1],
        ...(stream || actions ? [phase] : []),
      ],
      {
        env: { PATH: '/usr/bin:/bin' },
        timeout: STARTUP_TIMEOUT_MS,
        maxBuffer: 1024,
      },
    );
    for (const suffix of ['', '-wal', '-shm'])
      await rm(snapshot + suffix, { force: true });
    if (
      (await digestProjectRegistrationFixture(fixture.profileRoot, true)) !==
      fixture.sourceDigest
    )
      throw new Error();
  } catch {
    throw new DevShellLaunchError('chat-edit', 'storage-proof-failed');
  }
}

function launchSnapshot(input) {
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null)
    throw new DevShellLaunchError('arguments', 'invalid-fixture-chat');
  const snapshot = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    const desc = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== 'string' || !desc?.enumerable || !('value' in desc))
      throw new DevShellLaunchError('arguments', 'invalid-fixture-chat');
    snapshot[key] = desc.value;
  }
  return snapshot;
}

export async function runDevShell(options = {}, dependencies = {}) {
  options = launchSnapshot(options);
  dependencies = launchSnapshot(dependencies);
  for (const [flag, proof, category] of [
    ['fixtureGitStaging', 'gitStagingSmoke', 'invalid-fixture-git-staging'],
    ['fixtureDiff', 'diffSmoke', 'invalid-fixture-diff'],
    [
      'fixtureGitWorkbench',
      'gitWorkbenchSmoke',
      'invalid-fixture-git-workbench',
    ],
  ]) {
    if (!Object.hasOwn(options, flag) && !Object.hasOwn(dependencies, proof))
      continue;
    if (
      options[flag] !== true ||
      nativeHostTarget() !== 'aarch64-apple-darwin' ||
      (options.target !== undefined && options.target !== nativeHostTarget()) ||
      Object.keys(options).some(
        (k) => !['target', 'smoke', flag].includes(k),
      ) ||
      Object.keys(dependencies).some((k) => k !== proof) ||
      (Object.hasOwn(dependencies, proof) &&
        !(
          flag === 'fixtureGitStaging'
            ? [
                'workflow',
                'before',
                'prepared',
                'after',
                'replace-before',
                'replace-after',
              ]
            : ['workflow', 'restart']
        ).includes(dependencies[proof])) ||
      (options.smoke === undefined ? false : options.smoke) !==
        (dependencies[proof] !== undefined) ||
      Object.keys(process.env).some(
        (k) =>
          k.startsWith('HARNESS_TAURI_DEV_SHELL_') ||
          [
            IMPORTED_PROFILE_ENV,
            IMPORTED_OWNER_ENV,
            INSPECT_REPOSITORY_ENV,
          ].includes(k),
      )
    )
      throw new DevShellLaunchError('arguments', category);
  }
  if (
    Object.hasOwn(options, 'fixtureChatForkStream') ||
    Object.hasOwn(options, 'fixtureChatResume') ||
    Object.hasOwn(options, 'fixtureChatStream') ||
    Object.hasOwn(dependencies, 'chatStreamSmoke') ||
    Object.hasOwn(options, 'fixtureChatActions') ||
    Object.hasOwn(dependencies, 'chatActionsSmoke') ||
    options.fixtureChatEdit !== undefined ||
    dependencies.chatEditSmoke !== undefined ||
    options.fixtureChat !== undefined ||
    dependencies.chatSmoke !== undefined
  ) {
    if (
      options.fixtureChat !== true ||
      (Object.hasOwn(options, 'fixtureChatForkStream') &&
        (options.fixtureChatForkStream !== true ||
          options.fixtureChatStream !== true ||
          Object.hasOwn(options, 'fixtureChatResume'))) ||
      (Object.hasOwn(options, 'fixtureChatResume') &&
        (options.fixtureChatResume !== true ||
          options.fixtureChatStream !== true)) ||
      (Object.hasOwn(options, 'fixtureChatStream') &&
        (options.fixtureChatStream !== true ||
          Object.hasOwn(options, 'fixtureChatEdit') ||
          Object.hasOwn(options, 'fixtureChatActions') ||
          Object.keys(dependencies).some((k) => k !== 'chatStreamSmoke'))) ||
      (Object.hasOwn(dependencies, 'chatStreamSmoke') &&
        (options.fixtureChatStream !== true ||
          !(
            options.fixtureChatForkStream
              ? FORK_STREAM_PHASES
              : options.fixtureChatResume
                ? RESUME_PHASES
                : STREAM_PHASES
          ).includes(dependencies.chatStreamSmoke))) ||
      (Object.hasOwn(options, 'fixtureChatActions') &&
        (options.fixtureChatActions !== true ||
          options.fixtureChatEdit !== true ||
          Object.hasOwn(dependencies, 'chatEditSmoke'))) ||
      (Object.hasOwn(dependencies, 'chatActionsSmoke') &&
        (options.fixtureChatActions !== true ||
          !ACTION_PHASES.includes(dependencies.chatActionsSmoke))) ||
      (Object.hasOwn(options, 'fixtureChatEdit') &&
        options.fixtureChatEdit !== true) ||
      (Object.hasOwn(dependencies, 'chatEditSmoke') &&
        (options.fixtureChatEdit !== true ||
          !['before', 'after'].includes(dependencies.chatEditSmoke))) ||
      (options.fixtureChatEdit === true &&
        Object.hasOwn(dependencies, 'chatSmoke')) ||
      nativeHostTarget() !== 'aarch64-apple-darwin' ||
      (options.target !== undefined && options.target !== nativeHostTarget()) ||
      (options.smoke === undefined ? false : options.smoke) !==
        (dependencies.chatStreamSmoke !== undefined ||
          dependencies.chatSmoke === true ||
          dependencies.chatEditSmoke !== undefined ||
          dependencies.chatActionsSmoke !== undefined) ||
      (dependencies.chatSmoke !== undefined &&
        dependencies.chatSmoke !== true) ||
      Object.keys(options).some(
        (k) =>
          ![
            'fixtureChat',
            'fixtureChatStream',
            'fixtureChatForkStream',
            'fixtureChatResume',
            'fixtureChatActions',
            'fixtureChatEdit',
            'target',
            'smoke',
          ].includes(k),
      ) ||
      Object.keys(dependencies).some(
        (k) =>
          k !== 'chatSmoke' &&
          k !== 'chatEditSmoke' &&
          k !== 'chatStreamSmoke' &&
          k !== 'chatActionsSmoke',
      )
    )
      throw new DevShellLaunchError('arguments', 'invalid-fixture-chat');
  }
  if (options.agentSignIn === undefined || options.agentSignIn === false) {
    if (isAgentSignInLogin()) {
      throw new DevShellLaunchError('agent-sign-in', 'dedicated-login');
    }
    return runDevShellInstance(options, dependencies);
  }
  if (
    options.agentSignIn !== true ||
    options.smoke ||
    options.projectRegistration ||
    options.fixtureRuns ||
    options.fixtureKnowledge ||
    options.fixtureKnowledgeRejection ||
    options.fixtureKnowledgeApproval ||
    options.githubFixture !== undefined ||
    options.inspectRepository !== undefined ||
    (options.profileMode !== undefined &&
      options.profileMode !== 'synthetic') ||
    (options.target !== undefined && options.target !== nativeHostTarget()) ||
    Object.keys(dependencies).length !== 0
  ) {
    throw new DevShellLaunchError('agent-sign-in', 'incompatible-options');
  }

  // Validate admission before building, creating a fixture, or invoking a provider.
  let stage = 'ineligible-account';
  let session;
  let instanceOwnsCleanup = false;
  try {
    const login = await requireAgentSignInLogin();
    stage = 'temporary-root-mismatch';
    if ((await realpath(tmpdir())) !== login.temporaryRoot) {
      throw new DevShellLaunchError('agent-sign-in', stage);
    }
    stage = 'provider-validation';
    await validateProviderExecutables();
    stage = 'package-build';
    const { buildDevShellSmokeBundle } =
      await import('./tauri-dev-shell-repository-smoke.mjs');
    const target = nativeHostTarget();
    const stagedRuntime = await stageDevShellRuntime({
      target,
      repositoryRoot: REPOSITORY_ROOT,
    });
    const stagePlan = createDevShellStagePlan({
      target,
      repositoryRoot: REPOSITORY_ROOT,
    });
    // Launch the packaged executable directly. A cargo/Vite wrapper could outlive
    // this launcher and start another broker after the exclusive lease was released.
    await buildDevShellSmokeBundle();
    const executable = await packagedSmokeExecutable();
    const verifyKeychain = async () => {
      try {
        await execFile(executable, ['--agent-sign-in-preflight'], {
          cwd: REPOSITORY_ROOT,
          env: { PATH: '/usr/bin:/bin', TMPDIR: login.temporaryRoot },
          timeout: 5_000,
          maxBuffer: 4096,
        });
      } catch {
        throw new DevShellLaunchError('agent-sign-in', 'keychain-preflight');
      }
    };
    await verifyKeychain();
    stage = 'session-recovery';
    session = await acquireAgentSignInSession(login, verifyKeychain);
    instanceOwnsCleanup = true;
    stage = 'fixture-or-cleanup';
    return await runDevShellInstance(options, dependencies, {
      session,
      stage: stagedRuntime,
      stagePlan,
      executable,
      temporaryRoot: login.temporaryRoot,
    });
  } catch (error) {
    if (
      error instanceof AgentLauncherError ||
      error instanceof AgentRuntimeError ||
      error instanceof DevShellLaunchError
    )
      throw error;
    throw new DevShellLaunchError('agent-sign-in', stage);
  } finally {
    try {
      if (!instanceOwnsCleanup) {
        await session?.dispose().catch(() => {
          throw new DevShellLaunchError('agent-sign-in', 'fixture-or-cleanup');
        });
      }
    } finally {
      await session?.unlock();
    }
  }
}

// npm can relay an interrupt already delivered by the foreground terminal.
// Keep these handlers installed until the detached group and copy are gone.
export function installResumeSignalHandlers(onSignal, signals = process) {
  let stopping = false;
  const handlers = ['SIGINT', 'SIGTERM', 'SIGHUP'].map((signal) => {
    const handler = () => {
      if (stopping) return;
      stopping = true;
      onSignal(signal);
    };
    signals.on(signal, handler);
    return () => signals.off(signal, handler);
  });
  return () => handlers.forEach((remove) => remove());
}

async function runDevShellInstance(
  {
    smoke = false,
    target = nativeHostTarget(),
    githubFixture,
    profileMode = 'synthetic',
    importedSmokeRestart = true,
    inspectRepository,
    projectRegistration = false,
    fixtureRuns = false,
    fixtureDiff = false,
    fixtureGitStaging = false,
    fixtureGitWorkbench = false,
    fixtureChat = false,
    fixtureChatActions = false,
    fixtureChatForkStream = false,
    fixtureChatResume = false,
    fixtureChatStream = false,
    fixtureChatEdit = false,
    fixtureKnowledge = false,
    fixtureKnowledgeRejection = false,
    fixtureKnowledgeApproval = false,
  } = {},
  {
    repositoryRoot = REPOSITORY_ROOT,
    profileHome,
    captureOutput,
    repositorySmoke,
    settingsSmoke = false,
    settingsBehaviorSmoke = false,
    fixtureRunsSmoke = false,
    knowledgeSmoke,
    diffSmoke,
    gitStagingSmoke,
    gitWorkbenchSmoke,
    chatEditSmoke,
    chatActionsSmoke,
    chatStreamSmoke,
    chatSmoke = chatStreamSmoke !== undefined ||
      chatEditSmoke !== undefined ||
      chatActionsSmoke !== undefined,
    interruptFixtureRuns = false,
    interruptAtRetention = false,
  } = {},
  agentLaunch,
) {
  assertRepositoryInspection(
    inspectRepository,
    profileMode,
    smoke,
    githubFixture,
  );
  assertProjectRegistration(
    projectRegistration,
    profileMode,
    githubFixture !== undefined,
  );
  if (
    typeof fixtureKnowledge !== 'boolean' ||
    typeof fixtureKnowledgeRejection !== 'boolean' ||
    typeof fixtureKnowledgeApproval !== 'boolean' ||
    (fixtureKnowledgeApproval && !fixtureKnowledgeRejection) ||
    (fixtureKnowledgeRejection &&
      (!fixtureKnowledge ||
        profileHome !== undefined ||
        repositoryRoot !== REPOSITORY_ROOT ||
        target !== nativeHostTarget())) ||
    (fixtureKnowledge &&
      (fixtureRuns ||
        agentLaunch ||
        projectRegistration ||
        profileMode !== 'synthetic' ||
        githubFixture !== undefined ||
        inspectRepository !== undefined ||
        smoke !== Boolean(knowledgeSmoke) ||
        target !== 'aarch64-apple-darwin')) ||
    (knowledgeSmoke !== undefined &&
      (!fixtureKnowledge ||
        !(
          fixtureKnowledgeApproval
            ? ['approval', 'approval-event']
            : fixtureKnowledgeRejection
              ? ['rejection']
              : ['1', 'missing']
        ).includes(knowledgeSmoke) ||
        settingsSmoke ||
        settingsBehaviorSmoke ||
        fixtureRunsSmoke ||
        repositorySmoke ||
        profileHome !== undefined ||
        repositoryRoot !== REPOSITORY_ROOT ||
        target !== nativeHostTarget()))
  ) {
    throw new DevShellLaunchError('arguments', 'invalid-fixture-knowledge');
  }
  if (
    fixtureRuns &&
    (fixtureRuns !== true ||
      agentLaunch ||
      projectRegistration ||
      profileMode !== 'synthetic' ||
      githubFixture !== undefined ||
      (smoke && !fixtureRunsSmoke))
  ) {
    throw new DevShellLaunchError('arguments', 'invalid-fixture-runs');
  }
  if (
    fixtureRunsSmoke &&
    (!fixtureRuns ||
      !smoke ||
      settingsSmoke ||
      settingsBehaviorSmoke ||
      repositorySmoke ||
      profileHome !== undefined ||
      repositoryRoot !== REPOSITORY_ROOT ||
      target !== nativeHostTarget())
  ) {
    throw new DevShellLaunchError('fixture-runs-smoke', 'invalid-options');
  }
  if (interruptFixtureRuns && !fixtureRunsSmoke) {
    throw new DevShellLaunchError('fixture-runs-smoke', 'invalid-options');
  }
  if (inspectRepository !== undefined && profileHome !== undefined) {
    throw new DevShellLaunchError('arguments', 'invalid');
  }
  if (interruptAtRetention && (!settingsBehaviorSmoke || projectRegistration)) {
    throw new DevShellLaunchError('settings-behavior-smoke', 'invalid-options');
  }
  if (
    settingsBehaviorSmoke &&
    (!smoke ||
      settingsSmoke ||
      profileMode !== 'synthetic' ||
      githubFixture !== undefined ||
      inspectRepository !== undefined ||
      repositorySmoke !== undefined ||
      profileHome !== undefined ||
      repositoryRoot !== REPOSITORY_ROOT ||
      target !== nativeHostTarget())
  ) {
    throw new DevShellLaunchError('settings-behavior-smoke', 'invalid-options');
  }
  const reviewFixture = fixtureDiff || fixtureGitWorkbench || fixtureGitStaging;
  const reviewSmoke = diffSmoke ?? gitWorkbenchSmoke ?? gitStagingSmoke;
  let behaviorExecutable;
  if (
    settingsBehaviorSmoke ||
    fixtureRunsSmoke ||
    knowledgeSmoke ||
    reviewSmoke ||
    chatSmoke
  ) {
    try {
      behaviorExecutable = await packagedSmokeExecutable();
    } catch {
      throw new DevShellLaunchError(
        'settings-behavior-smoke',
        'app-unavailable',
      );
    }
  }
  if (
    settingsSmoke &&
    (!smoke ||
      profileMode !== 'synthetic' ||
      githubFixture !== undefined ||
      projectRegistration ||
      repositorySmoke !== undefined ||
      profileHome !== undefined ||
      target !== nativeHostTarget())
  ) {
    throw new DevShellLaunchError('settings-smoke', 'invalid-options');
  }
  let repositoryLaunch;
  if (repositorySmoke !== undefined) {
    if (
      (repositorySmoke !== 'plain' && repositorySmoke !== 'granted') ||
      smoke !== true ||
      profileMode !== 'imported-read-only' ||
      importedSmokeRestart !== (repositorySmoke === 'granted') ||
      githubFixture !== undefined ||
      inspectRepository !== undefined ||
      repositoryRoot !== REPOSITORY_ROOT ||
      target !== nativeHostTarget()
    ) {
      throw new DevShellLaunchError('repository-smoke', 'invalid-options');
    }
    repositoryLaunch = await repositorySmokeLaunch(
      repositorySmoke,
      profileHome,
    );
  }
  const stage =
    agentLaunch?.stage ??
    (await stageDevShellRuntime({ target, repositoryRoot, fixtureKnowledge }));
  const stagePlan =
    agentLaunch?.stagePlan ??
    createDevShellStagePlan({ target, repositoryRoot });
  const sessionRoot =
    agentLaunch?.session.root ??
    (await realpath(await mkdtemp(join(tmpdir(), SESSION_PREFIX))));
  if (!agentLaunch) assertOwnedSessionRoot(sessionRoot);
  const stagingRoot = fixtureGitStaging
    ? await lstat(sessionRoot, { bigint: true })
    : undefined;

  let fixture;
  let reviewSeal;
  let tauri;
  let processObservation;
  let processTracker;
  let outputDrained;
  const processObservationState = { error: undefined, stopped: false };
  let signalReceived;
  let retentionInterrupted = false;
  let fixtureRunsInterrupted = false;
  const resultPath = join(sessionRoot, 'control', 'smoke-result.json');
  const ledgerPath = join(sessionRoot, 'control', 'pid-ledger.json');
  const onSignal = (signal) => {
    signalReceived = signal;
    void terminateProcessGroup(tauri);
  };
  const signalHandlers = new Map(
    ['SIGINT', 'SIGTERM'].map((signal) => [signal, () => onSignal(signal)]),
  );
  const ordinaryReview =
    profileMode === 'synthetic' &&
    process.platform === 'darwin' &&
    process.arch === 'arm64' &&
    target === nativeHostTarget() &&
    !smoke &&
    !reviewFixture &&
    !agentLaunch &&
    !projectRegistration &&
    !githubFixture &&
    !inspectRepository &&
    !fixtureRuns &&
    !fixtureChat &&
    !fixtureKnowledge &&
    !settingsSmoke &&
    !settingsBehaviorSmoke &&
    !repositorySmoke;
  // npm may forward the terminal interrupt to a launcher which already
  // received it. Retain the handler through child and profile cleanup.
  const guardSignals =
    fixtureChatResume ||
    fixtureChatForkStream ||
    reviewFixture ||
    ordinaryReview;
  const disposeResumeSignals = guardSignals
    ? installResumeSignalHandlers(onSignal)
    : undefined;
  if (!guardSignals)
    for (const [signal, handler] of signalHandlers)
      process.once(signal, handler);

  try {
    if (!agentLaunch) await chmod(sessionRoot, 0o700);
    fixture = await createModeFixture({
      ordinaryReview,
      profileMode,
      sessionRoot,
      stagePlan,
      githubFixture,
      projectRegistration,
      agentSignIn: agentLaunch !== undefined,
      // The review modes share only the seed and checkpoint setup.
      fixtureDiff: reviewFixture,
      fixtureChat,
      fixtureChatActions,
      fixtureChatForkStream,
      fixtureChatResume,
    });
    if (fixtureGitStaging) {
      const { sealGitStagingFixture } =
        await import('./tauri-dev-shell-git-staging-fixture.mjs');
      reviewSeal = await sealGitStagingFixture(fixture);
    } else if (fixtureGitWorkbench) {
      const { sealGitWorkbenchFixture } =
        await import('./tauri-dev-shell-git-workbench-fixture.mjs');
      reviewSeal = await sealGitWorkbenchFixture(fixture);
    } else if (fixtureDiff) {
      const { sealDiffFixture } =
        await import('./tauri-dev-shell-diff-fixture.mjs');
      reviewSeal = await sealDiffFixture(fixture);
    }
    if (fixtureChatForkStream)
      await writeFile(
        join(fixture.controlRoot, '.fixture-chat-fork-stream'),
        'fixture-chat-fork-stream-v1\n',
        { mode: 0o600, flag: 'wx' },
      );
    if (fixtureChatResume)
      await writeFile(
        join(fixture.controlRoot, '.fixture-chat-resume'),
        'fixture-chat-resume-v1\n',
        { mode: 0o600, flag: 'wx' },
      );
    if (fixtureChatStream)
      await writeFile(
        join(fixture.controlRoot, '.fixture-chat-stream'),
        'fixture-chat-stream-v1\n',
        { mode: 0o600, flag: 'wx' },
      );
    if (fixtureChatActions) {
      await writeFile(
        join(fixture.controlRoot, '.fixture-chat-actions'),
        'fixture-chat-actions-v1\n',
        { mode: 0o600, flag: 'wx' },
      );
    }
    if (fixtureChatEdit) {
      await writeFile(
        join(fixture.controlRoot, '.fixture-chat-edit'),
        'fixture-chat-edit-v1\n',
        { mode: 0o600, flag: 'wx' },
      );
    }
    if (fixtureChat) {
      await writeFile(
        join(fixture.controlRoot, '.fixture-chat'),
        'fixture-chat-v1\n',
        { mode: 0o600, flag: 'wx' },
      );
    }
    if (fixtureKnowledge) {
      await writeFile(
        join(fixture.controlRoot, '.fixture-knowledge'),
        'fixture-knowledge-v1\n',
        { mode: 0o600, flag: 'wx' },
      );
      if (fixtureKnowledgeRejection) {
        // Initialize once per launch. The same private runtime copy survives
        // sidecar restart, while the source profile and page corpus stay fixed.
        const ids = ['sample-queue', 'sample-retry'];
        for (const [index, id] of ids.entries()) {
          const slot = Buffer.alloc(2048);
          slot.write(
            `v${fixtureKnowledgeApproval ? 2 : 1}:dev-project:${id}\n`,
          );
          await writeFile(
            join(fixture.runtimeProfileRoot, `.knowledge-rejection-${index}`),
            slot,
            { mode: 0o600, flag: 'wx' },
          );
        }
        await writeFile(
          join(fixture.controlRoot, '.fixture-knowledge-rejection'),
          'fixture-knowledge-rejection-v1\n',
          { mode: 0o600, flag: 'wx' },
        );
      }
      if (fixtureKnowledgeApproval) {
        await writeFile(
          join(fixture.controlRoot, '.fixture-knowledge-approval'),
          'fixture-knowledge-approval-v1\n',
          { mode: 0o600, flag: 'wx' },
        );
      }
      if (knowledgeSmoke === 'missing') {
        // Only omit the addon from a fresh private copy. Never edit the built app.
        const app = dirname(dirname(dirname(behaviorExecutable)));
        const copy = join(sessionRoot, basename(app));
        const addon = join(
          app,
          'Contents/Resources/dev-shell/basicsearchreplay_rs.node',
        );
        if (!(await lstat(addon)).isFile())
          throw new DevShellLaunchError('knowledge', 'missing-source');
        await cp(app, copy, {
          recursive: true,
          filter: (file) => file !== addon,
        });
        behaviorExecutable = join(
          copy,
          'Contents/MacOS',
          basename(behaviorExecutable),
        );
      }
    }
    if (fixtureRuns) {
      await writeFile(
        join(fixture.controlRoot, '.fixture-runs'),
        'fixture-runs-v1\n',
        { mode: 0o600, flag: 'wx' },
      );
    }
    if (agentLaunch) {
      await prepareAgentRuntime(fixture.runtimeProfileRoot);
      // A lease and an armed recovery record must both exist before starting the broker.
      await agentLaunch.session.arm();
    }
    const proveRetainedCheckout = settingsBehaviorSmoke && !projectRegistration;
    if (proveRetainedCheckout) {
      await appendFile(
        join(fixture.worktreeRoot, 'README.md'),
        '\nTracked retention proof.\n',
      );
      await writeFile(
        join(fixture.worktreeRoot, 'archive-untracked.txt'),
        'Untracked retention proof.\n',
        { flag: 'wx', mode: 0o600 },
      );
    }
    const checkoutBefore = proveRetainedCheckout
      ? await worktreeProof(fixture.worktreeRoot)
      : undefined;
    const verifyRetainedCheckout = async () => {
      if ((await worktreeProof(fixture.worktreeRoot)) !== checkoutBefore) {
        throw new DevShellLaunchError(
          'settings-behavior-smoke',
          'retained-checkout-changed',
        );
      }
    };
    const settingsRepositoryBefore =
      settingsSmoke || knowledgeSmoke || chatSmoke
        ? await digestProjectRegistrationFixture(
            fixture.repositoryRoot,
            fixtureChat,
          )
        : undefined;
    const settingsWorktreesBefore =
      settingsSmoke || knowledgeSmoke || chatSmoke
        ? await digestProjectRegistrationFixture(
            fixture.managedWorktreeRoot,
            fixtureChat,
          )
        : undefined;
    const importedProfile =
      profileMode === 'imported-read-only'
        ? await resolveImportedDevProfile(profileHome)
        : undefined;
    const tauriCli = join(
      repositoryRoot,
      'node_modules',
      '@tauri-apps',
      'cli',
      'tauri.js',
    );
    const environment = createDevShellEnvironment({
      environment: reviewFixture
        ? diffLaunchEnvironment(process.env)
        : agentLaunch
          ? {
              PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
              TMPDIR: agentLaunch.temporaryRoot,
            }
          : process.env,
      sessionRoot,
      smoke,
      resultPath,
      ledgerPath,
      githubFixture,
      profileMode,
      importedProfileRoot: importedProfile?.profileRoot,
      importedOwnershipRoot: importedProfile?.ownershipRoot,
      importedSmokeRestart,
      inspectRepository,
      projectRegistration,
      fixtureRuns,
      fixtureChat,
      fixtureChatStream,
      fixtureChatEdit,
      fixtureChatActions,
      fixtureChatForkStream,
      fixtureChatResume,
      fixtureKnowledge,
      fixtureKnowledgeRejection,
      fixtureKnowledgeApproval,
    });
    if (ordinaryReview) {
      environment[ORDINARY_REGISTRATION_ENV] = fixture.registrationDigest;
      environment[WORKSPACE_REVIEW_ENV] =
        await prepareWorkspaceReview(sessionRoot);
    }
    if (reviewSeal) {
      environment[
        fixtureGitStaging
          ? STAGING_ENV
          : fixtureGitWorkbench
            ? WORKBENCH_ENV
            : DIFF_ENV
      ] = reviewSeal.digest;
      if (fixtureGitStaging)
        environment[STAGING_IDENTITY_ENV] = reviewSeal.identity;
      if (gitStagingSmoke) environment[STAGING_SMOKE_ENV] = gitStagingSmoke;
      if (gitWorkbenchSmoke)
        environment[WORKBENCH_SMOKE_ENV] = gitWorkbenchSmoke;
      if (diffSmoke) environment[DIFF_SMOKE_ENV] = diffSmoke;
    }
    if (chatSmoke) environment[CHAT_SMOKE_ENV] = '1';
    if (chatStreamSmoke) environment[CHAT_STREAM_SMOKE_ENV] = chatStreamSmoke;
    if (chatActionsSmoke)
      environment[CHAT_ACTIONS_SMOKE_ENV] = chatActionsSmoke;
    if (chatEditSmoke) environment[CHAT_EDIT_SMOKE_ENV] = chatEditSmoke;
    if (knowledgeSmoke) environment[KNOWLEDGE_SMOKE_ENV] = knowledgeSmoke;
    if (settingsSmoke) environment[SETTINGS_SMOKE_ENV] = '1';
    if (settingsBehaviorSmoke) environment[SETTINGS_BEHAVIOR_SMOKE_ENV] = '1';
    if (fixtureRunsSmoke) environment[FIXTURE_RUNS_SMOKE_ENV] = '1';
    if (agentLaunch) environment[AGENT_SIGN_IN_ENV] = '1';
    if (repositoryLaunch !== undefined) {
      environment[REPOSITORY_SMOKE_ENV] = '1';
      if (repositoryLaunch.checkout !== undefined) {
        environment[PROFILE_MODE_ENV] = 'imported-repository-read-only';
        environment[INSPECT_REPOSITORY_ENV] = repositoryLaunch.checkout;
      }
    }
    const packagedExecutable =
      agentLaunch?.executable ??
      repositoryLaunch?.executable ??
      behaviorExecutable;
    const args = packagedExecutable
      ? []
      : [
          tauriCli,
          'dev',
          '--config',
          'spikes/tauri-dev-shell/src-tauri/tauri.conf.json',
        ];
    if (guardSignals && signalReceived !== undefined)
      throw new DevShellLaunchError('signal', signalReceived.toLowerCase());
    tauri = spawn(packagedExecutable ?? process.execPath, args, {
      cwd: repositoryRoot,
      detached: true,
      env: environment,
      stdio: agentLaunch
        ? ['ignore', 'inherit', 'inherit', agentLaunch.session.lockFd]
        : captureOutput === undefined
          ? 'inherit'
          : ['ignore', 'pipe', 'pipe'],
    });
    if (tauri.pid === undefined) {
      throw new DevShellLaunchError('tauri', 'spawn-failed');
    }
    if (captureOutput !== undefined) {
      tauri.stdout.on('data', captureOutput);
      tauri.stderr.on('data', captureOutput);
      outputDrained = Promise.all([
        finished(tauri.stdout),
        finished(tauri.stderr),
      ]).then(
        () => true,
        () => false,
      );
    }
    processTracker = createOwnedProcessTracker(tauri.pid);
    processObservation = monitorOwnedProcessTree(
      tauri,
      processTracker,
      processObservationState,
      fixture.controlRoot,
      fixtureChatForkStream && chatStreamSmoke
        ? async (label) => {
            if (label === 'post-restart')
              await verifyForkDatabase(
                stagePlan,
                fixture,
                chatStreamSmoke,
                'recovered',
              );
          }
        : proveRetainedCheckout
          ? async (label) => {
              if (label !== 'first-crash' && label !== 'post-restart') return;
              await verifyRetainedCheckout();
              if (label === 'first-crash' && interruptAtRetention) {
                retentionInterrupted = true;
                process.kill(process.pid, 'SIGTERM');
              }
            }
          : fixtureRunsSmoke
            ? async (label) => {
                const expected = {
                  'initial-terminal': 2,
                  'first-crash': 1,
                  'post-restart': 0,
                }[label];
                if (expected === undefined)
                  throw new DevShellLaunchError(
                    'fixture-runs-smoke',
                    'unexpected-barrier',
                  );
                const owned = matchingOwnedProcesses(
                  processTracker,
                  await processTable(),
                );
                const sidecar = owned.find(
                  ({ pid, processGroupId }) =>
                    pid !== tauri.pid && pid === processGroupId,
                );
                if (
                  !sidecar ||
                  owned.filter(
                    ({ parentPid, processGroupId }) =>
                      parentPid === sidecar.pid &&
                      processGroupId === sidecar.pid,
                  ).length !== expected
                ) {
                  throw new DevShellLaunchError(
                    'fixture-runs-smoke',
                    'missing-live-child-proof',
                  );
                }
                if (label === 'initial-terminal' && interruptFixtureRuns) {
                  fixtureRunsInterrupted = true;
                  process.kill(process.pid, 'SIGTERM');
                }
              }
            : undefined,
      guardSignals ? observeResumeProcesses : observeOwnedProcessTree,
    );
    const exit = await waitForChild(tauri, smoke ? EXIT_TIMEOUT_MS : undefined);
    processObservationState.stopped = true;
    await processObservation;
    if (processObservationState.error !== undefined) {
      throw processObservationState.error;
    }
    if (signalReceived !== undefined) {
      if (fixtureRunsInterrupted && signalReceived === 'SIGTERM') {
        const sourceDigestUnchanged =
          (await digestSourceProfile(fixture.profileRoot)) ===
          fixture.sourceDigest;
        if (!sourceDigestUnchanged)
          throw new DevShellLaunchError('fixture', 'source-mutated');
        return { fixtureRunsInterrupted, sourceDigestUnchanged };
      }
      if (retentionInterrupted && signalReceived === 'SIGTERM') {
        const sourceDigestUnchanged =
          (await digestSourceProfile(fixture.profileRoot)) ===
          fixture.sourceDigest;
        if (!sourceDigestUnchanged)
          throw new DevShellLaunchError('fixture', 'source-mutated');
        await verifyRetainedCheckout();
        return { retentionInterrupted, sourceDigestUnchanged };
      }
      throw new DevShellLaunchError('signal', signalReceived.toLowerCase());
    }
    if (exit.code !== 0 || exit.signal !== null) {
      throw new DevShellLaunchError('tauri', 'unclean-exit');
    }
    const sourceDigestUnchanged =
      fixture.profileRoot === undefined ||
      (fixtureChat || reviewFixture
        ? await digestProjectRegistrationFixture(fixture.profileRoot, true)
        : await digestSourceProfile(fixture.profileRoot)) ===
        fixture.sourceDigest;
    if (!sourceDigestUnchanged) {
      throw new DevShellLaunchError('fixture', 'source-mutated');
    }
    if (proveRetainedCheckout) await verifyRetainedCheckout();
    if (
      (settingsSmoke || knowledgeSmoke || chatSmoke) &&
      ((await digestProjectRegistrationFixture(
        fixture.repositoryRoot,
        fixtureChat,
      )) !== settingsRepositoryBefore ||
        (await digestProjectRegistrationFixture(
          fixture.managedWorktreeRoot,
          fixtureChat,
        )) !== settingsWorktreesBefore)
    ) {
      throw new DevShellLaunchError('settings-smoke', 'checkout-mutated');
    }
    if (
      !ordinaryReview &&
      fixture.registrationRoot !== undefined &&
      (await digestProjectRegistrationFixture(fixture.registrationRoot)) !==
        fixture.registrationDigest
    ) {
      throw new DevShellLaunchError(
        'fixture',
        'registration-repository-mutated',
      );
    }
    if (!smoke) return { stage, sourceDigestUnchanged };
    if (fixtureChatForkStream && chatStreamSmoke)
      await verifyForkDatabase(stagePlan, fixture, chatStreamSmoke, 'final');
    else if (chatStreamSmoke)
      await verifyChatEditDatabase(
        stagePlan,
        fixture,
        chatStreamSmoke,
        true,
        fixtureChatResume,
      );
    if (chatEditSmoke || chatActionsSmoke)
      await verifyChatEditDatabase(
        stagePlan,
        fixture,
        chatEditSmoke ?? chatActionsSmoke,
      );

    const [result, ledger] =
      fixtureGitStaging || fixtureGitWorkbench
        ? [
            reviewSeal.readProof('smoke-result.json'),
            reviewSeal.readProof('pid-ledger.json'),
          ]
        : await Promise.all([waitForJson(resultPath), waitForJson(ledgerPath)]);
    if (
      projectRegistration &&
      result?.rendererProjectRegistrationObserved !== true
    ) {
      throw new DevShellLaunchError('renderer', 'registration-proof-missing');
    }
    if (knowledgeSmoke || chatSmoke || reviewSmoke) {
      const restarted = reviewSmoke
        ? !['workflow', 'replace-before', 'replace-after'].includes(reviewSmoke)
        : knowledgeSmoke !== 'missing' &&
          !(fixtureChatForkStream
            ? FORK_NO_CRASH.includes(chatStreamSmoke)
            : chatStreamSmoke === 'workflow');
      await assertFixtureProcessCoverage(processTracker, ledger, restarted);
      const barriers = processTracker.observationBarriers;
      if (
        barriers.size !== (restarted ? 2 : 1) ||
        !barriers.has('first-crash') ||
        (restarted && !barriers.has('post-restart'))
      )
        throw new DevShellLaunchError('knowledge', 'missing-process-proof');
    } else if (fixtureRunsSmoke) {
      await assertFixtureProcessCoverage(processTracker, ledger, true);
      if (
        processTracker.observationBarriers.size !== 3 ||
        !['initial-terminal', 'first-crash', 'post-restart'].every((label) =>
          processTracker.observationBarriers.has(label),
        )
      ) {
        throw new DevShellLaunchError(
          'fixture-runs-smoke',
          'missing-process-proof',
        );
      }
    } else if (settingsSmoke || settingsBehaviorSmoke) {
      await assertFixtureProcessCoverage(processTracker, ledger, true);
      if (
        processTracker.observationBarriers.size !==
          (proveRetainedCheckout ? 3 : 2) ||
        (proveRetainedCheckout &&
          !processTracker.observationBarriers.has('initial-terminal')) ||
        !processTracker.observationBarriers.has('first-crash') ||
        !processTracker.observationBarriers.has('post-restart')
      ) {
        throw new DevShellLaunchError(
          'settings-smoke',
          'missing-process-proof',
        );
      }
    } else if (profileMode === 'imported-read-only') {
      await assertFixtureProcessCoverage(
        processTracker,
        ledger,
        importedSmokeRestart,
      );
    } else {
      await assertObservedProcessCoverage(processTracker, ledger);
    }
    await waitForOwnedProcessTreeExit(processTracker);
    await assertNoSessionProcesses(sessionRoot);
    await assertNoRuntimeResidue(fixture.controlRoot, {
      fixtureChat,
      lifecycleJournalRoot: fixture.lifecycleJournalRoot,
      managedWorktreeRoot: fixture.managedWorktreeRoot,
    });
    if (outputDrained !== undefined) {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        TERMINATION_GRACE_MS,
      );
      const deadline = new Promise((resolveDrain) =>
        controller.signal.addEventListener('abort', () => resolveDrain(false), {
          once: true,
        }),
      );
      try {
        if (!(await Promise.race([outputDrained, deadline])))
          throw new DevShellLaunchError('cleanup', 'output-drain-failed');
      } finally {
        clearTimeout(timeout);
      }
    }
    return {
      ledger,
      result,
      sourceDigestUnchanged,
      stage,
      retainedCheckoutUnchanged: proveRetainedCheckout,
    };
  } finally {
    try {
      processObservationState.stopped = true;
      await processObservation;
      for (const [signal, handler] of signalHandlers) {
        process.removeListener(signal, handler);
      }
      // Never erase the private authority root while an observed owned identity/group may survive.
      // A cleanup failure deliberately retains the root.
      await cleanupDevShellProcesses(tauri, processTracker);
      if (ordinaryReview && fixture?.registrationRoot)
        await verifyRegistrationSeal(fixture);
      if (retentionInterrupted || fixtureRunsInterrupted)
        await assertNoSessionProcesses(sessionRoot);
      if (stagingRoot || reviewSeal)
        await cleanupReviewSession(
          sessionRoot,
          stagingRoot,
          reviewSeal,
          fixture,
        );
      else if (agentLaunch) await agentLaunch.session.dispose();
      else
        await rm(assertOwnedSessionRoot(sessionRoot), {
          recursive: true,
          force: true,
        });
    } finally {
      disposeResumeSignals?.();
    }
  }
}

async function verifyRegistrationSeal(fixture) {
  if (
    (await ordinaryRegistrationSeal(fixture.registrationRoot)) !==
    fixture.registrationDigest
  )
    throw new DevShellLaunchError('fixture', 'registration-repository-mutated');
}

async function cleanupReviewSession(
  sessionRoot,
  stagingRoot,
  reviewSeal,
  fixture,
) {
  if (stagingRoot) {
    await assertNoSessionProcesses(sessionRoot);
    const { assertStagingCleanup } =
      await import('./tauri-dev-shell-git-staging-fixture.mjs');
    if (
      reviewSeal &&
      (await digestProjectRegistrationFixture(fixture.profileRoot, true)) !==
        fixture.sourceDigest
    )
      throw new DevShellLaunchError('fixture', 'diff-mutated');
    await assertStagingCleanup(sessionRoot, stagingRoot, reviewSeal);
    if (assertOwnedSessionRoot(sessionRoot) !== sessionRoot)
      throw new DevShellLaunchError('cleanup', 'unowned-root');
    await rm(sessionRoot, { recursive: true, force: true });
  } else if (reviewSeal) {
    await assertNoSessionProcesses(sessionRoot);
    try {
      if (
        !(await reviewSeal.unchanged()) ||
        (await digestProjectRegistrationFixture(fixture.profileRoot, true)) !==
          fixture.sourceDigest
      )
        throw new DevShellLaunchError('fixture', 'diff-mutated');
    } finally {
      await rm(assertOwnedSessionRoot(sessionRoot), {
        recursive: true,
        force: true,
      });
    }
  }
}

export async function prepareDevShellLaunch(args) {
  const options = parseDevShellArgs(args);
  if (options.github === undefined) return options;
  return {
    ...options,
    githubFixture: await prepareGithubFixture(options.github),
  };
}

async function main() {
  const options = await prepareDevShellLaunch(process.argv.slice(2));
  await runDevShell(options);
  if (options.projectRegistration && options.smoke) {
    process.stdout.write(
      `${JSON.stringify({
        rendererProjectRegistrationObserved: true,
        sourceProfileUnchanged: true,
        fixtureRepositoryUnchanged: true,
        fixtureRemoved: true,
      })}\n`,
    );
  }
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  main().catch((error) => {
    const safe =
      error instanceof DevShellLaunchError ||
      (error instanceof Error &&
        !process.argv.some(
          (arg) =>
            CHAT_FLAGS.includes(arg) ||
            arg === '--fixture-diff' ||
            arg === '--fixture-git-staging' ||
            arg === '--fixture-git-workbench',
        ));
    process.stderr.write(
      (safe ? error.message : 'Tauri dev-shell launch failed') + '\n',
    );
    process.exitCode = 1;
  });
}
