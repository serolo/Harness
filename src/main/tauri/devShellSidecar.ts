import { AsyncLocalStorage } from 'node:async_hooks';
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  open,
  readFile,
  readdir,
  realpath,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  AgentRuntimeError,
  openAgentRuntime,
  type AgentProvider,
  type AgentRuntime,
} from '../../../scripts/tauri-dev-shell-agent-runtime.mjs';
import { isAgentSignInLogin } from '../../../scripts/tauri-dev-shell-agent-login.mjs';
import { openCurrentSchemaReadOnly, openDbAtPath } from '../db/openAtPath';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { AppError } from '../error';
import { parseOrdinaryStart } from './devShellOrdinaryConcurrency';
import { parseChildStart } from './devShellOrdinaryForkExecutionStore';
import {
  createReadModelRoutes,
  type ReadModelRoutes,
} from '../ipc/readModelRoutes';
import { ANALYTICS_FRAME_BYTES, DevShellAnalytics } from './devShellAnalytics';
import {
  DevShellOfflineAgents,
  OFFLINE_AGENTS_FRAME_BYTES,
} from './devShellOfflineAgents';
import {
  DevShellOfflineEnvironment,
  OFFLINE_ENVIRONMENT_FRAME_BYTES,
} from './devShellOfflineEnvironment';
import {
  DevShellOfflineIntegrations,
  OFFLINE_INTEGRATIONS_FRAME_BYTES,
} from './devShellOfflineIntegrations';
import {
  DevShellOfflineGithub,
  OFFLINE_GITHUB_FRAME_BYTES,
} from './devShellOfflineGithub';
import {
  DEV_SHELL_GITHUB_ROUTES,
  DevShellGithubFixtureError,
  openDevShellGithubSession,
  parseDevShellGithubFixture,
  type DevShellGithubFixture,
  type DevShellGithubSession,
} from './devShellGithub';
import {
  DevShellKnowledge,
  KNOWLEDGE_READS,
  ACCEPT_PROPOSAL,
  REJECT_PROPOSAL,
} from './devShellKnowledge';
import {
  openKnowledgeRejections,
  type KnowledgeRejections,
} from './devShellKnowledgeRejections';
import {
  CHAT_ACTIONS,
  CHAT_EDITS,
  CHAT_READS,
  DevShellChat,
  isChatWorkspace,
} from './devShellChat';
import { openOrdinaryChat } from './devShellOrdinaryChat';
import type { DevShellChatStream } from './devShellChatStream';
import { DevShellGitWorkbench } from './devShellGitWorkbench';
import {
  DevShellGitStaging,
  STAGING_PHASES,
  type StagingSmoke,
} from './devShellGitStaging';
import { parseStagingPin, type StagingPin } from './devShellGitStagingIndex';
import { DevShellDiff } from './devShellDiff';
import { sealedRead } from './devShellDiffGit';
import { DevShellFixtureRuns } from './devShellFixtureRuns';
import {
  DEV_SHELL_PROJECT_REGISTRATION_ROUTES,
  DevShellProjectRegistration,
  isRegistrationProjectId,
} from './devShellProjectRegistration';
import { DevShellPtyRegistry, type DevShellPtySink } from './devShellPty';
import {
  DEV_SHELL_SETTINGS_ROUTES,
  DevShellSettings,
  type DevShellSettingsRoute,
} from './devShellSettings';
import {
  DEV_SHELL_INITIAL_WORKSPACE_ID,
  DEV_SHELL_PROJECT_ID,
  DEV_SHELL_WORKSPACE_COMMAND_ROUTES,
  DEV_SHELL_WORKSPACE_STREAM_ROUTES,
  DevShellWorkspaceSession,
  projectDevShellProject,
  projectDevShellWorkspace,
  type DevShellWorkspaceCommandRoute,
  type DevShellWorkspaceEvent,
  type DevShellWorkspaceStreamRoute,
} from './devShellWorkspace';
import { combinedRoutes } from './devShellCombinedDiff';
import {
  DevShellWorkspaceReview,
  workspaceReviewRoutes,
} from './devShellWorkspaceReview';
import {
  openImportedProfileReadSession,
  type ImportedProfileReadSession,
} from './importedProfileRead';

export const DEV_SHELL_PROTOCOL_VERSION = 1;
export const DEV_SHELL_MAX_FRAME_BYTES = 64 * 1024;
export const DEV_SHELL_MAX_BUFFER_BYTES = 128 * 1024;
export const DEV_SHELL_MAX_RESPONSE_FRAME_BYTES = 1024 * 1024;
export const DEV_SHELL_MAX_REQUEST_ID_BYTES = 128;
export const DEV_SHELL_MAX_OWNER_BYTES = 128;
export const DEV_SHELL_MAX_LIVE_REQUESTS = 32;

const AUTH_TAG_BYTES = 32;
const LENGTH_BYTES = 4;
const MAX_PATH_BYTES = 4 * 1024;
const MAX_PROJECT_ID_BYTES = 128;
const MAX_REQUESTS_PER_GENERATION = 4_096;
const AUTHORIZE_REPOSITORY_PROJECT = '__harness:authorizedRepositoryProject';
const LIST_AGENTS = 'harness:list';
const LOGIN_AGENT = 'onboarding:login';
const DISCONNECT_AGENT = '__harness:disconnectDisposableAgent';
const OFFLINE_AGENTS = '__harness:offlineAgents';
const OFFLINE_ENVIRONMENT = '__harness:offlineEnvironment';
const OFFLINE_INTEGRATIONS = '__harness:offlineIntegrations';
const READ_MODEL_ROUTES = new Set([
  'app:ping',
  'project:list',
  'workspace:list',
  'workspace:get',
]);
const GITHUB_READ_ROUTES = new Set<string>(DEV_SHELL_GITHUB_ROUTES);
const WORKSPACE_COMMAND_ROUTES = new Set<string>(
  DEV_SHELL_WORKSPACE_COMMAND_ROUTES,
);
const WORKSPACE_STREAM_ROUTES = new Set<string>(
  DEV_SHELL_WORKSPACE_STREAM_ROUTES,
);
const SETTINGS_ROUTES = new Set<string>(DEV_SHELL_SETTINGS_ROUTES);
const COMMAND_ROUTES = new Set([
  ...READ_MODEL_ROUTES,
  ...CHAT_READS,
  ...CHAT_EDITS,
  ...CHAT_ACTIONS,
  ...KNOWLEDGE_READS,
  ACCEPT_PROPOSAL,
  REJECT_PROPOSAL,
  ...GITHUB_READ_ROUTES,
  ...WORKSPACE_COMMAND_ROUTES,
  ...SETTINGS_ROUTES,
  ...DEV_SHELL_PROJECT_REGISTRATION_ROUTES,
  'pty:write',
  'pty:resize',
  'pty:close',
  'pty:requestClose',
  'run:list',
  'run:stop',
]);

type DevShellFrameKind =
  | 'ready'
  | 'request'
  | 'response'
  | 'staging_scratch'
  | 'error'
  | 'stream_start'
  | 'stream_chunk'
  | 'stream_credit'
  | 'stream_end'
  | 'stream_cancel'
  | 'workspace_retire'
  | 'shutdown'
  | 'shutdown_ack'
  | 'event';

const STREAM_PHASES = [
  'before',
  'started',
  'delta',
  'terminal',
  'workflow',
] as const;
const FORK_PHASES = [
  'fork-before',
  'fork-after',
  'claim-before',
  'claim-after',
  'admitted',
  'captured',
  'delta',
  'terminal',
  'both',
  'workflow',
  'missing',
  'echo',
  'failure',
] as const;

export interface SyntheticDevShellBootstrap {
  version: 1;
  profileMode: 'synthetic';
  generation: number;
  keyBase64: string;
  sourceProfileRoot: string;
  destinationParent: string;
  runtimeProfileRoot: string;
  repositoryRoot: string;
  managedWorktreeRoot: string;
  lifecycleJournalRoot: string;
  projectId: typeof DEV_SHELL_PROJECT_ID;
  initialWorkspaceId: typeof DEV_SHELL_INITIAL_WORKSPACE_ID;
  gitExecutable: '/usr/bin/git';
  workspaceRoots: ReadonlyArray<{ id: string; path: string }>;
  githubFixture: DevShellGithubFixture | null;
  projectRegistration?: true;
  agentSignIn?: true;
  workspaceReview?: string;
  ordinaryRegistration?: string;
  fixtureGitStaging?: string;
  stagingIndex?: StagingPin;
  stagingInactive?: StagingPin;
  stagingSmoke?: StagingSmoke;
  fixtureGitWorkbench?: string;
  gitWorkbenchSmoke?: true;
  fixtureDiff?: string;
  diffSmoke?: true;
  fixtureRuns?: true;
  fixtureChat?: true;
  chatStream?: true;
  chatResume?: true;
  chatForkStream?: true;
  chatForkProof?: true;
  chatStreamSmoke?:
    (typeof STREAM_PHASES)[number] | (typeof FORK_PHASES)[number];
  fixtureChatEdit?: true;
  fixtureChatActions?: true;
  chatActionsSmoke?: `${'fork' | 'context' | 'workspace'}-${'before' | 'after'}`;
  chatEditSmoke?: 'before' | 'after';
  fixtureKnowledge?: true;
  fixtureKnowledgeRejection?: true;
  fixtureKnowledgeApproval?: true;
  knowledgeRejectionPins?: KnowledgeRejectionPins;
}

interface ImportedDevShellBootstrapCore {
  version: 1;
  generation: number;
  keyBase64: string;
  runtimeProfileRoot: string;
  ownershipRoot: string;
  ownerToken: string;
}

export type ImportedDevShellBootstrap = ImportedDevShellBootstrapCore &
  (
    | { profileMode: 'imported-read-only' }
    | {
        profileMode: 'imported-repository-read-only';
        approvedRepositoryPath: string;
      }
  );

export type DevShellBootstrap =
  SyntheticDevShellBootstrap | ImportedDevShellBootstrap;

export interface DevShellFrame {
  version: 1;
  generation: number;
  sequence: number;
  requestId: string;
  kind: DevShellFrameKind;
  payload: unknown;
}

export class DevShellProtocolError extends Error {
  constructor(readonly category: string) {
    super(`dev-shell protocol rejected (${category})`);
    this.name = 'DevShellProtocolError';
  }
}

function exactRecord(
  value: unknown,
  keys: readonly string[],
  category: string,
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DevShellProtocolError(category);
  }
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record);
  if (
    actual.length !== keys.length ||
    actual.some((key) => !keys.includes(key))
  ) {
    throw new DevShellProtocolError(`${category}-fields`);
  }
  return record;
}

type FileIdentity = { dev: string; ino: string };
export interface KnowledgeRejectionPins {
  root: FileIdentity;
  slots: [FileIdentity, FileIdentity];
}

function validateRejectionPins(value: unknown): void {
  const category = 'knowledge-rejection-pins';
  const pins = exactRecord(value, ['root', 'slots'], category);
  if (!Array.isArray(pins.slots) || pins.slots.length !== 2)
    throw new DevShellProtocolError(category);
  const ids = new Set<string>();
  for (const entry of [pins.root, ...pins.slots]) {
    const { dev, ino } = exactRecord(entry, ['dev', 'ino'], category);
    for (const field of [dev, ino]) {
      if (
        typeof field !== 'string' ||
        !/^(0|[1-9][0-9]{0,19})$/u.test(field) ||
        BigInt(field) > 0xffffffffffffffffn
      )
        throw new DevShellProtocolError(category);
    }
    const key = String(dev) + '/' + String(ino);
    if (ino === '0' || ids.has(key)) throw new DevShellProtocolError(category);
    ids.add(key);
  }
}

function positiveInteger(value: unknown, category: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new DevShellProtocolError(category);
  }
  return value as number;
}

function boundedString(
  value: unknown,
  maximum: number,
  category: string,
): string {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value) === 0 ||
    Buffer.byteLength(value) > maximum ||
    value.includes('\0')
  ) {
    throw new DevShellProtocolError(category);
  }
  return value;
}

function parseFrame(value: unknown): DevShellFrame {
  const frame = exactRecord(
    value,
    ['version', 'generation', 'sequence', 'requestId', 'kind', 'payload'],
    'frame',
  );
  if (frame.version !== DEV_SHELL_PROTOCOL_VERSION) {
    throw new DevShellProtocolError('version');
  }
  positiveInteger(frame.generation, 'generation');
  positiveInteger(frame.sequence, 'sequence');
  boundedString(frame.requestId, DEV_SHELL_MAX_REQUEST_ID_BYTES, 'request-id');
  if (
    typeof frame.kind !== 'string' ||
    ![
      'ready',
      'request',
      'response',
      'staging_scratch',
      'error',
      'stream_start',
      'stream_chunk',
      'stream_credit',
      'stream_end',
      'stream_cancel',
      'workspace_retire',
      'shutdown',
      'shutdown_ack',
      'event',
    ].includes(frame.kind)
  ) {
    throw new DevShellProtocolError('kind');
  }
  return frame as unknown as DevShellFrame;
}

function lengthPrefix(payload: Buffer, maximumBytes: number): Buffer {
  if (payload.length === 0 || payload.length > maximumBytes) {
    throw new DevShellProtocolError('frame-size');
  }
  const prefix = Buffer.allocUnsafe(LENGTH_BYTES);
  prefix.writeUInt32BE(payload.length);
  return Buffer.concat([prefix, payload]);
}

export function encodeDevShellFrame(
  frame: DevShellFrame,
  key: Buffer,
  maximumBytes = DEV_SHELL_MAX_FRAME_BYTES,
): Buffer {
  if (key.length !== AUTH_TAG_BYTES)
    throw new DevShellProtocolError('key-size');
  const body = Buffer.from(JSON.stringify(parseFrame(frame)), 'utf8');
  const tag = createHmac('sha256', key).update(body).digest();
  return lengthPrefix(Buffer.concat([tag, body]), maximumBytes);
}

export class DevShellFrameDecoder {
  private buffer = Buffer.alloc(0);
  private nextSequence: number;

  constructor(
    private readonly key: Buffer,
    private readonly generation: number,
    nextSequence = 1,
  ) {
    if (key.length !== AUTH_TAG_BYTES)
      throw new DevShellProtocolError('key-size');
    positiveInteger(generation, 'generation');
    this.nextSequence = positiveInteger(nextSequence, 'sequence');
  }

  push(chunk: Buffer): DevShellFrame[] {
    if (!Buffer.isBuffer(chunk)) throw new DevShellProtocolError('chunk-type');
    if (this.buffer.length + chunk.length > DEV_SHELL_MAX_BUFFER_BYTES) {
      throw new DevShellProtocolError('buffer-size');
    }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const frames: DevShellFrame[] = [];
    while (this.buffer.length >= LENGTH_BYTES) {
      const length = this.buffer.readUInt32BE(0);
      if (length <= AUTH_TAG_BYTES || length > DEV_SHELL_MAX_FRAME_BYTES) {
        throw new DevShellProtocolError('frame-size');
      }
      if (this.buffer.length < LENGTH_BYTES + length) break;
      const payload = this.buffer.subarray(LENGTH_BYTES, LENGTH_BYTES + length);
      this.buffer = this.buffer.subarray(LENGTH_BYTES + length);
      frames.push(this.decode(payload));
    }
    return frames;
  }

  finish(): void {
    if (this.buffer.length !== 0)
      throw new DevShellProtocolError('truncated-frame');
  }

  private decode(payload: Buffer): DevShellFrame {
    const supplied = payload.subarray(0, AUTH_TAG_BYTES);
    const body = payload.subarray(AUTH_TAG_BYTES);
    const expected = createHmac('sha256', this.key).update(body).digest();
    if (!timingSafeEqual(supplied, expected)) {
      throw new DevShellProtocolError('authentication');
    }
    let value: unknown;
    try {
      value = JSON.parse(body.toString('utf8'));
    } catch {
      throw new DevShellProtocolError('frame-json');
    }
    const frame = parseFrame(value);
    // The private native sender emits compact JSON with ASCII IDs. Exact
    // round-trip also rejects duplicate keys lost by JSON.parse, at any depth.
    if (
      frame.kind === 'request' &&
      (frame.payload as { route?: unknown } | null)?.route ===
        OFFLINE_ENVIRONMENT &&
      (payload.length + LENGTH_BYTES > OFFLINE_ENVIRONMENT_FRAME_BYTES ||
        !body.equals(Buffer.from(JSON.stringify(frame))))
    )
      throw new DevShellProtocolError('offline-environment-frame');
    if (
      frame.kind === 'request' &&
      (frame.payload as { route?: unknown } | null)?.route ===
        OFFLINE_INTEGRATIONS &&
      (payload.length + LENGTH_BYTES > OFFLINE_INTEGRATIONS_FRAME_BYTES ||
        !body.equals(Buffer.from(JSON.stringify(frame))))
    )
      throw new DevShellProtocolError('offline-integrations-frame');
    if (frame.generation !== this.generation) {
      throw new DevShellProtocolError('generation');
    }
    if (frame.sequence !== this.nextSequence) {
      throw new DevShellProtocolError('sequence');
    }
    this.nextSequence += 1;
    return frame;
  }
}

export function decodeDevShellBootstrap(payload: Buffer): DevShellBootstrap {
  let value: unknown;
  try {
    value = JSON.parse(payload.toString('utf8'));
  } catch {
    throw new DevShellProtocolError('bootstrap-json');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DevShellProtocolError('bootstrap');
  }
  const probe = value as Record<string, unknown>;
  const repositoryInspection =
    probe.profileMode === 'imported-repository-read-only';
  if (probe.profileMode === 'imported-read-only' || repositoryInspection) {
    const imported = exactRecord(
      value,
      [
        'version',
        'profileMode',
        'generation',
        'keyBase64',
        'runtimeProfileRoot',
        'ownershipRoot',
        'ownerToken',
        ...(repositoryInspection ? ['approvedRepositoryPath'] : []),
      ],
      'bootstrap',
    );
    if (imported.version !== DEV_SHELL_PROTOCOL_VERSION) {
      throw new DevShellProtocolError('version');
    }
    positiveInteger(imported.generation, 'generation');
    if (
      typeof imported.keyBase64 !== 'string' ||
      Buffer.from(imported.keyBase64, 'base64').length !== AUTH_TAG_BYTES
    ) {
      throw new DevShellProtocolError('bootstrap-key');
    }
    boundedString(
      imported.runtimeProfileRoot,
      MAX_PATH_BYTES,
      'runtime-profile',
    );
    boundedString(imported.ownershipRoot, MAX_PATH_BYTES, 'ownership-root');
    if (
      typeof imported.ownerToken !== 'string' ||
      !/^[A-Za-z0-9+/]{22}==$/u.test(imported.ownerToken)
    ) {
      throw new DevShellProtocolError('ownership-token');
    }
    if (repositoryInspection) {
      if (imported.generation !== 1) {
        throw new DevShellProtocolError('repository-generation');
      }
      const path = boundedString(
        imported.approvedRepositoryPath,
        MAX_PATH_BYTES,
        'approved-repository-path',
      );
      if (
        !isAbsolute(path) ||
        path === '/' ||
        resolve(path) !== path ||
        Buffer.from(path, 'utf8').toString('utf8') !== path ||
        /\p{Cc}/u.test(path)
      ) {
        throw new DevShellProtocolError('approved-repository-path');
      }
    }
    return imported as unknown as ImportedDevShellBootstrap;
  }
  const workspaceReview = Object.hasOwn(probe, 'workspaceReview');
  const fixtureGitStaging = Object.hasOwn(probe, 'fixtureGitStaging');
  const stagingInactive = Object.hasOwn(probe, 'stagingInactive');
  const stagingSmoke = Object.hasOwn(probe, 'stagingSmoke');
  const fixtureGitWorkbench = Object.hasOwn(probe, 'fixtureGitWorkbench');
  const gitWorkbenchSmoke = Object.hasOwn(probe, 'gitWorkbenchSmoke');
  const fixtureDiff = Object.hasOwn(probe, 'fixtureDiff');
  const diffSmoke = Object.hasOwn(probe, 'diffSmoke');
  const projectRegistration = Object.hasOwn(probe, 'projectRegistration');
  const agentSignIn = Object.hasOwn(probe, 'agentSignIn');
  const fixtureChat = Object.hasOwn(probe, 'fixtureChat');
  const chatStream = Object.hasOwn(probe, 'chatStream');
  const chatResume = Object.hasOwn(probe, 'chatResume');
  const chatForkStream = Object.hasOwn(probe, 'chatForkStream');
  const chatForkProof = Object.hasOwn(probe, 'chatForkProof');
  const chatStreamSmoke = Object.hasOwn(probe, 'chatStreamSmoke');
  const fixtureChatEdit = Object.hasOwn(probe, 'fixtureChatEdit');
  const fixtureChatActions = Object.hasOwn(probe, 'fixtureChatActions');
  const chatActionsSmoke = Object.hasOwn(probe, 'chatActionsSmoke');
  const chatEditSmoke = Object.hasOwn(probe, 'chatEditSmoke');
  const fixtureKnowledge = Object.hasOwn(probe, 'fixtureKnowledge');
  const rejection = Object.hasOwn(probe, 'fixtureKnowledgeRejection');
  const approval = Object.hasOwn(probe, 'fixtureKnowledgeApproval');
  const fixtureRuns = Object.hasOwn(probe, 'fixtureRuns');
  const bootstrap = exactRecord(
    value,
    [
      'version',
      'profileMode',
      'generation',
      'keyBase64',
      'sourceProfileRoot',
      'destinationParent',
      'runtimeProfileRoot',
      'repositoryRoot',
      'managedWorktreeRoot',
      'lifecycleJournalRoot',
      'projectId',
      'initialWorkspaceId',
      'gitExecutable',
      'workspaceRoots',
      'githubFixture',
      ...(workspaceReview ? ['workspaceReview', 'ordinaryRegistration'] : []),
      ...(fixtureGitStaging ? ['fixtureGitStaging', 'stagingIndex'] : []),
      ...(fixtureGitStaging && stagingInactive ? ['stagingInactive'] : []),
      ...(fixtureGitStaging && stagingSmoke ? ['stagingSmoke'] : []),
      ...(fixtureGitWorkbench ? ['fixtureGitWorkbench'] : []),
      ...(gitWorkbenchSmoke ? ['gitWorkbenchSmoke'] : []),
      ...(fixtureDiff ? ['fixtureDiff'] : []),
      ...(diffSmoke ? ['diffSmoke'] : []),
      ...(projectRegistration ? ['projectRegistration'] : []),
      ...(agentSignIn ? ['agentSignIn'] : []),
      ...(fixtureRuns ? ['fixtureRuns'] : []),
      ...(fixtureChat ? ['fixtureChat'] : []),
      ...(chatStream ? ['chatStream'] : []),
      ...(chatResume ? ['chatResume'] : []),
      ...(chatForkStream ? ['chatForkStream'] : []),
      ...(chatForkProof ? ['chatForkProof'] : []),
      ...(chatStreamSmoke ? ['chatStreamSmoke'] : []),
      ...(fixtureChatEdit ? ['fixtureChatEdit'] : []),
      ...(chatEditSmoke ? ['chatEditSmoke'] : []),
      ...(fixtureChatActions ? ['fixtureChatActions'] : []),
      ...(chatActionsSmoke ? ['chatActionsSmoke'] : []),
      ...(fixtureKnowledge ? ['fixtureKnowledge'] : []),
      ...(approval ? ['fixtureKnowledgeApproval'] : []),
      ...(rejection
        ? ['fixtureKnowledgeRejection', 'knowledgeRejectionPins']
        : []),
    ],
    'bootstrap',
  );
  if (bootstrap.version !== DEV_SHELL_PROTOCOL_VERSION) {
    throw new DevShellProtocolError('version');
  }
  if (bootstrap.profileMode !== 'synthetic') {
    throw new DevShellProtocolError('profile-mode');
  }
  // Both independent seals belong to the ordinary launch. Never promote
  // the standalone registration flag or accept a partial ordinary grant.
  if (
    workspaceReview &&
    (Object.keys(bootstrap).length !== 17 ||
      typeof bootstrap.ordinaryRegistration !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(bootstrap.ordinaryRegistration) ||
      typeof bootstrap.workspaceReview !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(bootstrap.workspaceReview) ||
      bootstrap.githubFixture !== null ||
      !Array.isArray(bootstrap.workspaceRoots) ||
      (bootstrap.workspaceRoots.length !== 1 &&
        !(bootstrap.generation === 2 && bootstrap.workspaceRoots.length === 0)))
  ) {
    throw new DevShellProtocolError('workspace-review');
  }
  const reviews = [fixtureGitStaging, fixtureGitWorkbench, fixtureDiff].filter(
    Boolean,
  ).length;
  const reviewDigest =
    bootstrap.fixtureGitStaging ??
    bootstrap.fixtureGitWorkbench ??
    bootstrap.fixtureDiff;
  if (
    reviews &&
    (reviews !== 1 ||
      typeof reviewDigest !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(reviewDigest) ||
      bootstrap.githubFixture !== null ||
      projectRegistration ||
      agentSignIn ||
      fixtureRuns ||
      fixtureKnowledge ||
      fixtureChat)
  )
    throw new DevShellProtocolError('fixture-diff-mode');
  if (fixtureGitStaging) {
    try {
      const active = parseStagingPin(bootstrap.stagingIndex);
      if (
        (bootstrap.generation === 1 &&
          (active.revision !== 0 || stagingInactive)) ||
        (stagingInactive &&
          Math.abs(
            parseStagingPin(bootstrap.stagingInactive).revision -
              active.revision,
          ) !== 1) ||
        (stagingSmoke &&
          (bootstrap.generation !== 1 ||
            !STAGING_PHASES.some((phase) => bootstrap.stagingSmoke === phase)))
      )
        throw new DevShellProtocolError('fixture-git-staging');
    } catch {
      throw new DevShellProtocolError('fixture-git-staging');
    }
  }
  if (
    gitWorkbenchSmoke &&
    (!fixtureGitWorkbench ||
      bootstrap.gitWorkbenchSmoke !== true ||
      bootstrap.generation !== 1)
  )
    throw new DevShellProtocolError('fixture-git-workbench-smoke');
  if (
    diffSmoke &&
    (!fixtureDiff || bootstrap.diffSmoke !== true || bootstrap.generation !== 1)
  )
    throw new DevShellProtocolError('fixture-diff-smoke');
  if (
    projectRegistration &&
    (bootstrap.projectRegistration !== true || bootstrap.githubFixture !== null)
  ) {
    throw new DevShellProtocolError('project-registration-mode');
  }
  if (
    agentSignIn &&
    (bootstrap.agentSignIn !== true ||
      projectRegistration ||
      bootstrap.githubFixture !== null)
  ) {
    throw new DevShellProtocolError('agent-sign-in-mode');
  }
  if (
    fixtureChat &&
    (bootstrap.fixtureChat !== true ||
      fixtureRuns ||
      agentSignIn ||
      fixtureKnowledge ||
      projectRegistration ||
      bootstrap.githubFixture !== null)
  )
    throw new DevShellProtocolError('fixture-chat-mode');
  if (
    chatStream &&
    (!fixtureChat || fixtureChatEdit || bootstrap.chatStream !== true)
  )
    throw new DevShellProtocolError('fixture-chat-stream-mode');
  if (chatResume && (!chatStream || bootstrap.chatResume !== true))
    throw new DevShellProtocolError('fixture-chat-resume-mode');
  if (
    chatForkStream &&
    (!chatStream || chatResume || bootstrap.chatForkStream !== true)
  )
    throw new DevShellProtocolError('fixture-chat-fork-stream-mode');
  if (
    chatForkProof &&
    (!chatForkStream ||
      bootstrap.chatForkProof !== true ||
      (bootstrap.generation === 1 && !chatStreamSmoke))
  )
    throw new DevShellProtocolError('fixture-chat-fork-proof');
  const phases: readonly string[] = chatForkStream
    ? FORK_PHASES
    : STREAM_PHASES;
  if (
    chatStreamSmoke &&
    (!chatStream ||
      bootstrap.generation !== 1 ||
      typeof bootstrap.chatStreamSmoke !== 'string' ||
      (chatForkStream && !chatForkProof) ||
      !phases.includes(bootstrap.chatStreamSmoke))
  )
    throw new DevShellProtocolError('fixture-chat-stream-smoke');
  if (fixtureChatEdit && (!fixtureChat || bootstrap.fixtureChatEdit !== true))
    throw new DevShellProtocolError('fixture-chat-edit-mode');
  if (
    fixtureChatActions &&
    (!fixtureChatEdit || bootstrap.fixtureChatActions !== true || chatEditSmoke)
  )
    throw new DevShellProtocolError('fixture-chat-actions-mode');
  if (
    chatActionsSmoke &&
    (!fixtureChatActions ||
      bootstrap.generation !== 1 ||
      typeof bootstrap.chatActionsSmoke !== 'string' ||
      !/^(fork|context|workspace)-(before|after)$/u.test(
        bootstrap.chatActionsSmoke,
      ))
  )
    throw new DevShellProtocolError('fixture-chat-actions-smoke');
  if (
    chatEditSmoke &&
    (!fixtureChatEdit ||
      bootstrap.generation !== 1 ||
      (bootstrap.chatEditSmoke !== 'before' &&
        bootstrap.chatEditSmoke !== 'after'))
  )
    throw new DevShellProtocolError('fixture-chat-edit-smoke');
  if (
    fixtureKnowledge &&
    (bootstrap.fixtureKnowledge !== true ||
      fixtureRuns ||
      agentSignIn ||
      projectRegistration ||
      bootstrap.githubFixture !== null)
  )
    throw new DevShellProtocolError('fixture-knowledge-mode');
  if (approval && (!rejection || bootstrap.fixtureKnowledgeApproval !== true))
    throw new DevShellProtocolError('fixture-knowledge-approval-mode');
  if (rejection) {
    if (!fixtureKnowledge || bootstrap.fixtureKnowledgeRejection !== true)
      throw new DevShellProtocolError('fixture-knowledge-rejection-mode');
    validateRejectionPins(bootstrap.knowledgeRejectionPins);
  }
  if (
    fixtureRuns &&
    (bootstrap.fixtureRuns !== true ||
      agentSignIn ||
      projectRegistration ||
      bootstrap.githubFixture !== null)
  ) {
    throw new DevShellProtocolError('fixture-runs-mode');
  }
  positiveInteger(bootstrap.generation, 'generation');
  if (
    typeof bootstrap.keyBase64 !== 'string' ||
    Buffer.from(bootstrap.keyBase64, 'base64').length !== AUTH_TAG_BYTES
  ) {
    throw new DevShellProtocolError('bootstrap-key');
  }
  boundedString(bootstrap.sourceProfileRoot, MAX_PATH_BYTES, 'source-profile');
  boundedString(bootstrap.destinationParent, MAX_PATH_BYTES, 'destination');
  boundedString(
    bootstrap.runtimeProfileRoot,
    MAX_PATH_BYTES,
    'runtime-profile',
  );
  boundedString(bootstrap.repositoryRoot, MAX_PATH_BYTES, 'repository-root');
  const managedWorktreeRoot = boundedString(
    bootstrap.managedWorktreeRoot,
    MAX_PATH_BYTES,
    'managed-worktree-root',
  );
  boundedString(
    bootstrap.lifecycleJournalRoot,
    MAX_PATH_BYTES,
    'lifecycle-journal-root',
  );
  if (
    bootstrap.projectId !== DEV_SHELL_PROJECT_ID ||
    bootstrap.initialWorkspaceId !== DEV_SHELL_INITIAL_WORKSPACE_ID ||
    bootstrap.gitExecutable !== '/usr/bin/git'
  ) {
    throw new DevShellProtocolError('synthetic-authority');
  }
  if (
    !Array.isArray(bootstrap.workspaceRoots) ||
    bootstrap.workspaceRoots.length > 1
  ) {
    throw new DevShellProtocolError('workspace-roots');
  }
  for (const entry of bootstrap.workspaceRoots) {
    const mapping = exactRecord(entry, ['id', 'path'], 'workspace-root');
    const workspaceId = boundedString(
      mapping.id,
      DEV_SHELL_MAX_REQUEST_ID_BYTES,
      'workspace-id',
    );
    const workspacePath = boundedString(
      mapping.path,
      MAX_PATH_BYTES,
      'workspace-path',
    );
    if (
      workspaceId !== DEV_SHELL_INITIAL_WORKSPACE_ID ||
      workspacePath !== join(managedWorktreeRoot, 'development')
    ) {
      throw new DevShellProtocolError('workspace-root');
    }
  }
  let githubFixture: DevShellGithubFixture | null;
  try {
    githubFixture = parseDevShellGithubFixture(bootstrap.githubFixture);
  } catch (error) {
    if (error instanceof DevShellGithubFixtureError) {
      throw new DevShellProtocolError(error.category);
    }
    throw error;
  }
  return { ...bootstrap, githubFixture } as unknown as DevShellBootstrap;
}

function boundaryError(error: unknown): unknown {
  if (error instanceof AppError) return error.toJSON();
  if (error instanceof AgentRuntimeError) {
    const message =
      error.category === 'not-installed'
        ? 'A supported provider CLI is unavailable.'
        : error.category === 'busy'
          ? 'Another agent connection operation is in progress.'
          : error.category === 'timeout'
            ? 'Agent sign-in timed out.'
            : 'The disposable agent connection could not be verified.';
    return new AppError('conflict', message).toJSON();
  }
  const category =
    error instanceof DevShellProtocolError ? error.category : 'request-failed';
  return {
    __appError: true,
    code: 'internal',
    message: 'development shell request failed',
    details: { category },
  };
}

function requestEnvelope(
  payload: unknown,
  allowResume = false,
  fork = false,
  ordinary = false,
): {
  route: string;
  request: unknown;
  owner: string;
  resumeSourceTurnId?: string;
  forkStream?: unknown;
  ordinaryChild?: unknown;
  ordinaryStart?: unknown;
} {
  const child =
    ordinary &&
    !fork &&
    typeof payload === 'object' &&
    payload !== null &&
    Object.hasOwn(payload, 'ordinaryChild');
  const start =
    ordinary &&
    !fork &&
    !child &&
    typeof payload === 'object' &&
    payload !== null &&
    Object.hasOwn(payload, 'ordinaryStart');
  const resume =
    allowResume &&
    typeof payload === 'object' &&
    payload !== null &&
    Object.hasOwn(payload, 'resumeSourceTurnId');
  const envelope = exactRecord(
    payload,
    [
      'route',
      'request',
      'owner',
      ...(resume ? ['resumeSourceTurnId'] : []),
      ...(fork ? ['forkStream'] : []),
      ...(child ? ['ordinaryChild'] : []),
      ...(start ? ['ordinaryStart'] : []),
    ],
    'request',
  );
  if (
    (resume || fork || child || start) &&
    (envelope.route !== 'turn:start' || envelope.owner !== 'main')
  )
    throw new DevShellProtocolError('fixture-chat-resume-route');
  const resumeSourceTurnId = resume
    ? boundedString(envelope.resumeSourceTurnId, 36, 'resume-source')
    : undefined;
  return {
    ...(fork ? { forkStream: envelope.forkStream } : {}),
    ...(child
      ? {
          ordinaryChild: parseChildStart(
            envelope.ordinaryChild,
            resumeSourceTurnId,
          ),
        }
      : {}),
    ...(start
      ? {
          ordinaryStart: parseOrdinaryStart(
            envelope.ordinaryStart,
            resumeSourceTurnId,
          ),
        }
      : {}),
    ...(resume ? { resumeSourceTurnId } : {}),
    route: boundedString(envelope.route, 64, 'route'),
    request: envelope.request,
    owner: boundedString(envelope.owner, DEV_SHELL_MAX_OWNER_BYTES, 'owner'),
  };
}

function agentProvider(
  request: unknown,
  owner: string,
  login: boolean,
): AgentProvider {
  const payload = exactRecord(
    request,
    login ? ['provider', 'method'] : ['provider'],
    'agent-request',
  );
  if (
    owner !== 'main' ||
    (payload.provider !== 'claude' && payload.provider !== 'codex') ||
    (login && payload.method !== 'cli')
  ) {
    throw new DevShellProtocolError('agent-request');
  }
  return payload.provider;
}

function repositoryProjectSelector(request: unknown, owner: string): string {
  if (owner !== 'main') throw new DevShellProtocolError('repository-owner');
  const selector = exactRecord(request, ['projectId'], 'repository-project');
  const projectId = boundedString(
    selector.projectId,
    MAX_PROJECT_ID_BYTES,
    'project-id',
  );
  if (
    projectId.trim() !== projectId ||
    Buffer.from(projectId, 'utf8').toString('utf8') !== projectId ||
    /\p{Cc}/u.test(projectId)
  ) {
    throw new DevShellProtocolError('project-id');
  }
  return projectId;
}

function creditEnvelope(payload: unknown): {
  owner: string;
  ptyId: string;
  count: number;
} {
  const envelope = exactRecord(payload, ['owner', 'ptyId', 'count'], 'credit');
  return {
    owner: boundedString(envelope.owner, DEV_SHELL_MAX_OWNER_BYTES, 'owner'),
    ptyId: boundedString(
      envelope.ptyId,
      DEV_SHELL_MAX_REQUEST_ID_BYTES,
      'pty-id',
    ),
    count: positiveInteger(envelope.count, 'credit-count'),
  };
}

function cancelEnvelope(payload: unknown): { owner: string } {
  const envelope = exactRecord(payload, ['owner'], 'cancel');
  return {
    owner: boundedString(envelope.owner, DEV_SHELL_MAX_OWNER_BYTES, 'owner'),
  };
}

async function invokeReadRoute(
  session: DevShellReadModelSession,
  route: string,
  request: unknown,
): Promise<unknown> {
  if (!READ_MODEL_ROUTES.has(route)) {
    throw new DevShellProtocolError('unknown-route');
  }
  const normalized =
    (route === 'app:ping' || route === 'project:list') && request === null
      ? undefined
      : request;
  return session.routes[route as keyof typeof session.routes](
    normalized as never,
  );
}

type LiveStream =
  | { kind: 'pty'; owner: string; ptyId: string }
  | { kind: 'chat'; owner: string; controller: AbortController }
  | { kind: 'workspace'; owner: string; controller: AbortController }
  | {
      kind: 'agent';
      owner: string;
      controller: AbortController;
      cancelRequested: boolean;
    };

interface DevShellReadModelSession {
  profileMode: DevShellBootstrap['profileMode'];
  routes: ReadModelRoutes;
  authorizesRepositoryProject?(projectId: string): Promise<boolean>;
  registration?: DevShellProjectRegistration;
  agentRuntime?: AgentRuntime;
  settings?: DevShellSettings;
  fixtureRuns?: DevShellFixtureRuns;
  chat?: DevShellChat;
  ordinaryChat?: DevShellChatStream;
  workspaceReview?: DevShellWorkspaceReview;
  analytics?: DevShellAnalytics;
  offlineGithub?: DevShellOfflineGithub;
  offlineAgents?: DevShellOfflineAgents;
  offlineEnvironment?: DevShellOfflineEnvironment;
  offlineIntegrations?: DevShellOfflineIntegrations;
  review?: DevShellDiff | DevShellGitWorkbench | DevShellGitStaging;
  knowledge?: DevShellKnowledge;
  github: DevShellGithubSession | undefined;
  workspace: DevShellWorkspaceSession | undefined;
  exclusiveOwnership: boolean;
  cancelGithub(): Promise<void>;
  close(): Promise<void>;
}

const PROFILE_OWNER_MARKER = '.tauri-dev-shell-owner';

async function canonicalRoot(path: string, category: string): Promise<string> {
  if (!isAbsolute(path) || resolve(path) !== path) {
    throw new DevShellProtocolError(category);
  }
  try {
    const stat = await lstat(path);
    const canonical = await realpath(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || canonical !== path) {
      throw new DevShellProtocolError(category);
    }
    return canonical;
  } catch (error) {
    if (error instanceof DevShellProtocolError) throw error;
    throw new DevShellProtocolError(category);
  }
}

async function acquireRuntimeProfileOwnership(
  runtimeProfileRoot: string,
  generation: number,
): Promise<() => Promise<void>> {
  const root = await canonicalRoot(runtimeProfileRoot, 'runtime-profile');
  const markerPath = join(root, PROFILE_OWNER_MARKER);
  const marker = { version: 1, generation } as const;
  try {
    await writeFile(markerPath, `${JSON.stringify(marker)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new AppError('conflict', 'runtime profile is already owned');
    }
    throw error;
  }
  let released = false;
  return async () => {
    if (released) return;
    const stat = await lstat(markerPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new AppError('conflict', 'runtime profile owner marker changed');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(markerPath, 'utf8')) as unknown;
    } catch {
      throw new AppError('conflict', 'runtime profile owner marker changed');
    }
    const record = exactRecord(
      parsed,
      ['version', 'generation'],
      'owner-marker',
    );
    if (record.version !== 1 || record.generation !== generation) {
      throw new AppError('conflict', 'runtime profile owner marker changed');
    }
    await unlink(markerPath);
    released = true;
  };
}

// Rust pins the identities across restarts. Check the full mode combination
// independently before opening SQLite in each synthetic fork generation.
async function verifyForkProfile(bootstrap: SyntheticDevShellBootstrap) {
  const category = 'fixture-chat-fork-profile';
  const invalid = () => new DevShellProtocolError(category);
  const runtime = await canonicalRoot(bootstrap.runtimeProfileRoot, category);
  const root = dirname(runtime);
  const control = join(root, 'control');
  if (
    runtime !== join(root, 'runtime-profile') ||
    bootstrap.destinationParent !== control ||
    bootstrap.sourceProfileRoot !== join(root, 'profile-source') ||
    bootstrap.repositoryRoot !== join(root, 'repository') ||
    bootstrap.managedWorktreeRoot !== join(root, 'managed-worktrees') ||
    bootstrap.lifecycleJournalRoot !== join(control, 'lifecycle-journal')
  )
    throw invalid();
  await canonicalRoot(control, category);
  const grants = [
    '.fixture-chat',
    '.fixture-chat-stream',
    '.fixture-chat-fork-stream',
  ];
  if (
    (await readdir(control)).some(
      (name) => name.startsWith('.fixture-') && !grants.includes(name),
    )
  )
    throw invalid();
  const noLinks =
    process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;
  for (const name of grants) {
    const file = await open(
      join(control, name),
      constants.O_RDONLY | constants.O_NONBLOCK | noLinks,
    );
    try {
      const stat = await file.stat();
      const content = name.slice(1) + '-v1\n';
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.uid !== process.getuid?.() ||
        (stat.mode & 0o777) !== 0o600 ||
        stat.size !== content.length ||
        (await file.readFile('utf8')) !== content
      )
        throw invalid();
    } finally {
      await file.close();
    }
  }
  const entries = await readdir(runtime);
  if (!entries.includes('app.db')) throw invalid();
  for (const name of entries) {
    const proof =
      bootstrap.chatForkProof &&
      bootstrap.generation > 1 &&
      (name === '.fork-attempt' || name === '.stream-barrier');
    if (
      !proof &&
      !/^(?:app\.db(?:-wal|-shm)?|\.tauri-settings-(?:user|local)-[ab])$/u.test(
        name,
      )
    )
      throw invalid();
    const stat = await lstat(join(runtime, name));
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.())
      throw invalid();
  }
}

// Only the first authenticated chat smoke generation can reach this barrier.
// A normal edit, including one using the proof label, has no such callback.
// Hard exit tests SQLite's actual rollback and committed-but-unacknowledged paths.
async function chatBarrier(
  bootstrap: SyntheticDevShellBootstrap,
  attempt = false,
) {
  const root = await canonicalRoot(
    bootstrap.runtimeProfileRoot,
    'runtime-profile',
  );
  const pin = await lstat(root);
  const marker = attempt
    ? '.fork-attempt'
    : bootstrap.chatStreamSmoke
      ? '.stream-barrier'
      : bootstrap.chatActionsSmoke
        ? '.actions-barrier'
        : '.edit-barrier';
  return async (phase: string): Promise<void> => {
    if (
      !attempt &&
      phase !==
        (bootstrap.chatStreamSmoke ??
          bootstrap.chatActionsSmoke ??
          bootstrap.chatEditSmoke)
    )
      return;
    const current = await lstat(root);
    if (
      !current.isDirectory() ||
      current.dev !== pin.dev ||
      current.ino !== pin.ino ||
      (await realpath(root)) !== root
    )
      throw new DevShellProtocolError('fixture-chat-edit-root');
    await writeFile(join(root, marker), attempt ? '1' : phase, {
      mode: 0o600,
      flag: 'wx',
    });
    if (!attempt) process.kill(process.pid, 'SIGKILL');
  };
}

// No writable database, workspace reconciliation, PTY registry, Settings,
// providers or event producers are initialized in this dedicated reader.
async function openReviewSession(
  bootstrap: SyntheticDevShellBootstrap,
): Promise<DevShellReadModelSession> {
  const category = 'fixture-diff-profile';
  const runtime = await canonicalRoot(bootstrap.runtimeProfileRoot, category);
  const root = dirname(runtime);
  const control = await canonicalRoot(bootstrap.destinationParent, category);
  // The three modes share the sealed checkout layout and no route grants.
  const staging = bootstrap.fixtureGitStaging !== undefined;
  const workbench = bootstrap.fixtureGitWorkbench !== undefined;
  const kind = staging
    ? 'fixture-git-staging'
    : workbench
      ? 'fixture-git-workbench'
      : 'fixture-diff';
  const digest =
    bootstrap.fixtureGitStaging ??
    bootstrap.fixtureGitWorkbench ??
    bootstrap.fixtureDiff;
  const tree = join(root, 'managed-worktrees', 'development');
  const marker = join(control, '.' + kind);
  if (
    !digest ||
    runtime !== join(root, 'runtime-profile') ||
    control !== join(root, 'control') ||
    bootstrap.sourceProfileRoot !== join(root, 'profile-source') ||
    bootstrap.lifecycleJournalRoot !== join(control, 'lifecycle-journal') ||
    bootstrap.repositoryRoot !== join(root, 'repository') ||
    bootstrap.managedWorktreeRoot !== dirname(tree) ||
    bootstrap.workspaceRoots.length !== 1 ||
    bootstrap.workspaceRoots[0].path !== tree ||
    (await readdir(control)).some(
      (name) => name.startsWith('.fixture-') && name !== '.' + kind,
    ) ||
    ((await lstat(marker)).mode & 0o777) !== 0o600 ||
    (!staging &&
      sealedRead(marker, 128).toString('utf8') !==
        kind + '-v1\n' + digest + '\n')
  )
    throw new DevShellProtocolError(category);
  const Review = workbench ? DevShellGitWorkbench : DevShellDiff;
  // Staging's extended marker is attested against the original linked index,
  // independently of the supervisor's committed pointer on every restart.
  const review = staging
    ? new DevShellGitStaging(
        bootstrap.repositoryRoot,
        tree,
        runtime,
        digest,
        bootstrap.stagingIndex,
        bootstrap.stagingSmoke,
        bootstrap.stagingInactive,
      )
    : new Review(
        bootstrap.repositoryRoot,
        tree,
        runtime,
        digest,
        workbench ? bootstrap.gitWorkbenchSmoke : bootstrap.diffSmoke,
      );
  const db = openCurrentSchemaReadOnly(join(runtime, 'app.db'));
  try {
    const projects = new ProjectsRepo(db);
    const workspaces = new WorkspacesRepo(db);
    const project = await projects.list();
    const workspace = await workspaces.listByProject(bootstrap.projectId);
    if (
      project.length !== 1 ||
      project[0].id !== bootstrap.projectId ||
      project[0].repoPath !== bootstrap.repositoryRoot ||
      workspace.length !== 1 ||
      workspace[0].id !== bootstrap.initialWorkspaceId ||
      workspace[0].worktreePath !== tree ||
      workspace[0].baseBranch !== 'main' ||
      workspace[0].branch !== 'feature/tauri-dev-shell'
    )
      throw new DevShellProtocolError(category);
    review.verify();
    const routes = createReadModelRoutes({
      ping: () => 'ok',
      projects,
      workspaces,
      project: projectDevShellProject,
      workspace: projectDevShellWorkspace,
    });
    return {
      profileMode: 'synthetic',
      routes,
      review,
      github: undefined,
      workspace: undefined,
      exclusiveOwnership: true,
      cancelGithub: () => Promise.resolve(),
      async close() {
        review.close();
        await db.destroy();
      },
    };
  } catch (error) {
    review.close();
    await db.destroy();
    throw error;
  }
}

// A destructive archive can remove the seed checkout without removing the
// registered project. Check the committed row after journal reconciliation.
async function verifyArchivedSeed(
  bootstrap: SyntheticDevShellBootstrap,
  workspaces: WorkspacesRepo,
): Promise<void> {
  const seed = await workspaces.getById(bootstrap.initialWorkspaceId);
  if (
    seed?.projectId !== bootstrap.projectId ||
    seed.location !== 'worktree' ||
    seed.status !== 'archived' ||
    !Number.isSafeInteger(seed.archivedAt) ||
    seed.worktreePath !== null
  ) {
    throw new DevShellProtocolError('workspace-review');
  }
  // A dangling link is still an entry. Only ENOENT confirms absence.
  try {
    await lstat(join(bootstrap.managedWorktreeRoot, 'development'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
  }
  throw new DevShellProtocolError('workspace-review');
}

// Propagate the originating private request id across queued transactions.
// The broker must never publish a retired page's chat status on a new feed.
const chatOwner = new AsyncLocalStorage<string>();
const lifecycleOperation = new AsyncLocalStorage<string>();

async function openDevShellReadModelSession(
  bootstrap: DevShellBootstrap,
  registry: DevShellPtyRegistry | undefined,
  emit: (
    event: DevShellWorkspaceEvent | 'settings:changed' | 'knowledge:changed',
    payload: unknown,
    requestId?: string,
    lifecycle?: { owner: string; operation: string },
  ) => void,
): Promise<DevShellReadModelSession> {
  // This account is reserved for authentication-only sessions even when it
  // is not the foreground login. A normal session could otherwise start a
  // same-UID terminal with access to the disposable credential directories.
  if (
    isAgentSignInLogin() &&
    (bootstrap.profileMode !== 'synthetic' || bootstrap.agentSignIn !== true)
  ) {
    throw new DevShellProtocolError('agent-sign-in-account');
  }
  if (bootstrap.profileMode !== 'synthetic') {
    const repositoryInspection =
      bootstrap.profileMode === 'imported-repository-read-only';
    const imported: ImportedProfileReadSession =
      await openImportedProfileReadSession({
        profileRoot: bootstrap.runtimeProfileRoot,
        ownershipRoot: bootstrap.ownershipRoot,
        generation: bootstrap.generation,
        ownerToken: bootstrap.ownerToken,
        requirePublishedGeneration: true,
        ...(repositoryInspection
          ? { approvedRepositoryPath: bootstrap.approvedRepositoryPath }
          : {}),
      });
    return {
      profileMode: bootstrap.profileMode,
      routes: imported.routes,
      ...(repositoryInspection
        ? {
            authorizesRepositoryProject: (projectId: string) =>
              imported.authorizesRepositoryProject(projectId),
          }
        : {}),
      github: undefined,
      workspace: undefined,
      exclusiveOwnership: true,
      cancelGithub: () => Promise.resolve(),
      close: () => imported.close(),
    };
  }
  if (
    bootstrap.fixtureDiff ||
    bootstrap.fixtureGitWorkbench ||
    bootstrap.fixtureGitStaging
  )
    return openReviewSession(bootstrap);
  if (bootstrap.chatForkStream) await verifyForkProfile(bootstrap);
  const agentRuntime = bootstrap.agentSignIn
    ? await openAgentRuntime(bootstrap.runtimeProfileRoot)
    : undefined;
  if (registry === undefined && !agentRuntime)
    throw new DevShellProtocolError('pty-registry');
  const releaseOwnership = await acquireRuntimeProfileOwnership(
    bootstrap.runtimeProfileRoot,
    bootstrap.generation,
  );
  let database;
  try {
    database = openDbAtPath(join(bootstrap.runtimeProfileRoot, 'app.db'));
  } catch (error) {
    await releaseOwnership();
    throw error;
  }

  const projects = new ProjectsRepo(database);
  const workspaces = new WorkspacesRepo(database);
  let workspace: DevShellWorkspaceSession | undefined;
  let workspaceReview: DevShellWorkspaceReview | undefined;
  let github: DevShellGithubSession | undefined;
  let registration: DevShellProjectRegistration | undefined;
  let settings: DevShellSettings | undefined;
  let fixtureRuns: DevShellFixtureRuns | undefined;
  let chat: DevShellChat | undefined;
  let ordinaryChat: DevShellChatStream | undefined;
  let knowledge: DevShellKnowledge | undefined;
  let rejections: KnowledgeRejections | undefined;
  const closeSettings = async () => {
    try {
      await settings?.close();
    } finally {
      rejections?.close();
    }
  };
  try {
    if (bootstrap.projectRegistration || bootstrap.ordinaryRegistration) {
      registration = await DevShellProjectRegistration.open({
        destinationParent: bootstrap.destinationParent,
        runtimeProfileRoot: bootstrap.runtimeProfileRoot,
        projects,
        workspaces,
        ordinary: bootstrap.ordinaryRegistration
          ? {
              digest: bootstrap.ordinaryRegistration,
              database,
              checkOwner(owner) {
                if (!workspace) throw new DevShellProtocolError('not-ready');
                workspace.observeWorkspaceFeed(owner);
              },
            }
          : undefined,
        onMembershipChanged: () => emit('settings:changed', {}),
      });
    }
    const runtimeSettings = await DevShellSettings.open({
      runtimeProfileRoot: bootstrap.runtimeProfileRoot,
      database,
      registration,
      fixtureKnowledge: bootstrap.fixtureKnowledge,
      generation: bootstrap.generation,
      emitChanged: () => emit('settings:changed', {}),
    });
    settings = runtimeSettings;
    if (bootstrap.fixtureKnowledge) {
      if (
        bootstrap.fixtureKnowledgeRejection &&
        bootstrap.knowledgeRejectionPins
      )
        rejections = openKnowledgeRejections(
          bootstrap.runtimeProfileRoot,
          bootstrap.knowledgeRejectionPins,
          bootstrap.fixtureKnowledgeApproval,
        );
      knowledge = new DevShellKnowledge(
        runtimeSettings,
        undefined,
        rejections
          ? {
              rejections,
              emitChanged: () =>
                emit('knowledge:changed', { projectId: DEV_SHELL_PROJECT_ID }),
            }
          : undefined,
      );
    }
    if (registry) {
      workspace = await DevShellWorkspaceSession.open({
        authority: {
          projectId: bootstrap.projectId,
          initialWorkspaceId: bootstrap.initialWorkspaceId,
          runtimeProfileRoot: bootstrap.runtimeProfileRoot,
          repositoryRoot: bootstrap.repositoryRoot,
          managedWorktreeRoot: bootstrap.managedWorktreeRoot,
          lifecycleJournalRoot: bootstrap.lifecycleJournalRoot,
          gitExecutable: bootstrap.gitExecutable,
        },
        projects,
        workspaces,
        ptys: registry,
        projectFolder: bootstrap.workspaceReview
          ? { database, digest: bootstrap.workspaceReview }
          : undefined,
        emit: (event, payload, owner) => {
          if (!owner) return emit(event, payload);
          const operation = lifecycleOperation.getStore();
          if (!operation)
            throw new DevShellProtocolError('project-folder-owner');
          emit(event, payload, 'events', { owner, operation });
        },
        getBranchPrefix: () => runtimeSettings.getBranchPrefix(),
        getDefaultHarness: () => runtimeSettings.getDefaultHarness(),
        getArchivePolicy: () => runtimeSettings.getArchivePolicy(),
        chatBusy: () => ordinaryChat?.busy === true,
        drainFixtureRuns: async (id) => fixtureRuns?.drain(id),
      });
    }
    if (bootstrap.workspaceReview) {
      if (!workspace) throw new DevShellProtocolError('workspace-review');
      if (bootstrap.workspaceRoots.length === 0)
        await verifyArchivedSeed(bootstrap, workspaces);
      workspaceReview = new DevShellWorkspaceReview(
        dirname(bootstrap.repositoryRoot),
        bootstrap.workspaceReview,
        workspace,
      );
      // On restart a changed checkout revokes chat, not unrelated shell
      // features. Never mint a new manifest from a changed worktree.
      if (!workspaceReview.revoked)
        ordinaryChat = await openOrdinaryChat(
          database,
          workspaceReview,
          (event, payload) => {
            const owner = chatOwner.getStore();
            if (!owner) throw new DevShellProtocolError('chat-owner');
            emit(event, payload, owner);
          },
          bootstrap.generation,
          bootstrap.runtimeProfileRoot,
          workspace.observeWorkspaceFeed.bind(workspace),
        );
    }
    if (bootstrap.fixtureChat) {
      if (!workspace) throw new DevShellProtocolError('fixture-chat-workspace');
      const phase = bootstrap.chatStreamSmoke;
      const mark = bootstrap.chatForkProof
        ? await chatBarrier(bootstrap, true)
        : undefined;
      chat = await DevShellChat.open(database, workspace, emit, {
        forkStream: bootstrap.chatForkStream,
        markForkAttempt: mark ? () => mark('attempt') : undefined,
        forkFault:
          phase === 'missing' || phase === 'echo' || phase === 'failure'
            ? phase
            : undefined,
        stream: bootstrap.chatStream,
        resume: bootstrap.chatResume,
        streamBarrier:
          bootstrap.chatStreamSmoke && bootstrap.chatStreamSmoke !== 'workflow'
            ? await chatBarrier(bootstrap)
            : undefined,
        holdStop: bootstrap.chatStreamSmoke === 'workflow' ? true : undefined,
        edit: bootstrap.fixtureChatEdit,
        actions: bootstrap.fixtureChatActions ? 'codex' : undefined,
        actionsBarrier: bootstrap.chatActionsSmoke
          ? await chatBarrier(bootstrap)
          : undefined,
        editBarrier: bootstrap.chatEditSmoke
          ? await chatBarrier(bootstrap)
          : undefined,
      });
    }
    if (bootstrap.fixtureRuns && workspace) {
      fixtureRuns = new DevShellFixtureRuns(
        workspace.withFixtureWorkspace.bind(workspace),
        async () => {
          const value = await runtimeSettings.invoke(
            'settings:getProject',
            { projectId: DEV_SHELL_PROJECT_ID },
            'main',
          );
          if (value.issues.length > 0)
            throw new AppError(
              'conflict',
              'Disposable project settings are unavailable.',
            );
          return value.settings.scripts.run_mode;
        },
      );
    }
    github =
      bootstrap.githubFixture === null
        ? undefined
        : await openDevShellGithubSession(bootstrap.githubFixture, {
            projects,
            workspaces,
          });
  } catch (error) {
    await Promise.allSettled([closeSettings(), workspace?.close()]);
    try {
      await database.destroy();
    } finally {
      await releaseOwnership();
    }
    throw error;
  }
  const routes = createReadModelRoutes({
    ping: () => 'ok',
    // If review was revoked on restart the ordinary grants are omitted.
    // Never reclassify a persisted registration as a Development project.
    projects:
      !registration && bootstrap.generation > 1
        ? {
            list: async () =>
              (await projects.list()).filter(
                (row) =>
                  !isRegistrationProjectId(row.id) &&
                  row.repoPath !==
                    join(bootstrap.destinationParent, 'onboarding-repository'),
              ),
          }
        : projects,
    workspaces,
    project: (value) =>
      registration?.owns(value)
        ? registration.project(value)
        : projectDevShellProject(value),
    workspace: (row) => {
      if (
        !bootstrap.projectRegistration &&
        isRegistrationProjectId(row.projectId)
      )
        throw new AppError('conflict', 'Registered workspace unavailable.');
      return projectDevShellWorkspace(row);
    },
  });
  const analytics =
    workspaceReview && !workspaceReview.combinedOnly
      ? new DevShellAnalytics(workspaceReview)
      : undefined;
  const offlineGithub =
    workspaceReview && !workspaceReview.combinedOnly
      ? new DevShellOfflineGithub(workspaceReview)
      : undefined;
  // The launch marker pins the independent user profile. Revocation of a
  // checkout seal cannot grant or remove access to this simulation.
  const root = dirname(bootstrap.repositoryRoot);
  const offlineAgents =
    workspaceReview &&
    !workspaceReview.combinedOnly &&
    bootstrap.workspaceReview &&
    bootstrap.runtimeProfileRoot === join(root, 'runtime-profile') &&
    workspace
      ? new DevShellOfflineAgents(
          root,
          bootstrap.workspaceReview,
          workspace.observeWorkspaceFeed.bind(workspace),
        )
      : undefined;
  const offlineEnvironment =
    workspaceReview &&
    !workspaceReview.combinedOnly &&
    bootstrap.workspaceReview &&
    bootstrap.runtimeProfileRoot === join(root, 'runtime-profile') &&
    workspace
      ? new DevShellOfflineEnvironment(
          root,
          bootstrap.workspaceReview,
          workspace.observeWorkspaceFeed.bind(workspace),
        )
      : undefined;
  const offlineIntegrations =
    workspaceReview &&
    !workspaceReview.combinedOnly &&
    bootstrap.workspaceReview &&
    bootstrap.runtimeProfileRoot === join(root, 'runtime-profile') &&
    workspace
      ? new DevShellOfflineIntegrations(
          root,
          bootstrap.workspaceReview,
          workspace.observeWorkspaceFeed.bind(workspace),
        )
      : undefined;
  let githubClosePromise: Promise<void> | undefined;
  let closePromise: Promise<void> | undefined;
  const cancelGithub = (): Promise<void> => {
    githubClosePromise ??= github?.close() ?? Promise.resolve();
    return githubClosePromise;
  };
  return {
    profileMode: 'synthetic',
    routes,
    github,
    workspace,
    workspaceReview,
    analytics,
    offlineGithub,
    offlineAgents,
    offlineEnvironment,
    offlineIntegrations,
    registration,
    agentRuntime,
    settings,
    fixtureRuns,
    chat,
    ordinaryChat,
    knowledge,
    exclusiveOwnership: true,
    cancelGithub,
    close() {
      closePromise ??= (async () => {
        try {
          workspaceReview?.close();
          offlineAgents?.close();
          offlineEnvironment?.close();
          offlineIntegrations?.close();
          const results = await Promise.allSettled([
            analytics?.close(),
            offlineGithub?.close(),
            cancelGithub(),
            workspace?.close(),
            closeSettings(),
            fixtureRuns?.close(),
          ]);
          const failure = results.find(
            (result) => result.status === 'rejected',
          );
          if (failure?.status === 'rejected') throw failure.reason;
        } finally {
          try {
            await database.destroy();
          } finally {
            await releaseOwnership();
          }
        }
      })();
      return closePromise;
    },
  };
}

/** Runs the app-owned Node runtime. Stdout is reserved exclusively for authenticated frames. */
export async function runDevShellSidecar(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<void> {
  let bootstrap: DevShellBootstrap | undefined;
  let decoder: DevShellFrameDecoder | undefined;
  let session: DevShellReadModelSession | undefined;
  let registry: DevShellPtyRegistry | undefined;
  let bootstrapBuffer = Buffer.alloc(0);
  let outgoingSequence = 1;
  let shuttingDown = false;
  const claimed = new Set<string>();
  const liveRequests = new Set<string>();
  const streams = new Map<string, LiveStream>();
  const completedAgentStreams = new Map<string, boolean>();
  const completedChatStreams = new Set<string>();
  // Bounded by the same per-generation request cap as claimed IDs.
  const completedWorkspaceStreams = new Map<string, string>();
  const completedFixtureRuns = new Set<string>();
  const activeCommands = new Set<Promise<void>>();
  const activeStreams = new Set<Promise<void>>();

  const write = (
    requestId: string,
    kind: DevShellFrameKind,
    payload: unknown,
    responseLimit = DEV_SHELL_MAX_RESPONSE_FRAME_BYTES,
  ): void => {
    if (!bootstrap) throw new DevShellProtocolError('not-ready');
    const encoded = encodeDevShellFrame(
      {
        version: DEV_SHELL_PROTOCOL_VERSION,
        generation: bootstrap.generation,
        sequence: outgoingSequence,
        requestId,
        kind,
        payload,
      },
      Buffer.from(bootstrap.keyBase64, 'base64'),
      kind === 'response' ? responseLimit : DEV_SHELL_MAX_FRAME_BYTES,
    );
    output.write(encoded);
    outgoingSequence += 1;
  };

  const claim = (requestId: string): void => {
    if (claimed.has(requestId) || claimed.size >= MAX_REQUESTS_PER_GENERATION) {
      throw new DevShellProtocolError('duplicate-id');
    }
    const limit =
      session?.review instanceof DevShellGitWorkbench ||
      session?.review instanceof DevShellGitStaging
        ? 8
        : DEV_SHELL_MAX_LIVE_REQUESTS;
    if (liveRequests.size >= limit) {
      if (session?.review instanceof DevShellGitStaging)
        session.review.revoke();
      throw new DevShellProtocolError('request-capacity');
    }
    claimed.add(requestId);
    liveRequests.add(requestId);
  };

  const retireWorkspaceFeed = (frame: DevShellFrame) => {
    if (
      !session?.workspaceReview ||
      !session.workspace ||
      frame.requestId !== 'workspace-retire'
    ) {
      throw new DevShellProtocolError('workspace-retire');
    }
    const { owner } = cancelEnvelope(frame.payload);
    session.workspace.retireWorkspaceFeed(owner);
    session.workspaceReview.retireCombined?.(owner);
    session.ordinaryChat?.retire(owner);
    session.offlineAgents?.retire(owner);
    session.offlineEnvironment?.retire(owner);
    session.offlineIntegrations?.retire(owner);
  };

  const handleCommand = async (frame: DevShellFrame): Promise<void> => {
    let didClaim = false;
    try {
      claim(frame.requestId);
      didClaim = true;
      const envelope = requestEnvelope(frame.payload);
      if (
        session?.workspaceReview?.combinedOnly &&
        !READ_MODEL_ROUTES.has(envelope.route) &&
        !combinedRoutes.has(envelope.route)
      )
        throw new AppError('conflict', 'Only combined review is available.');
      if (
        envelope.route === AUTHORIZE_REPOSITORY_PROJECT &&
        session?.authorizesRepositoryProject
      ) {
        // Reachable only on the authenticated Rust wire. The public branch
        // command is never handled by Node in either imported mode.
        const projectId = repositoryProjectSelector(
          envelope.request,
          envelope.owner,
        );
        const authorized = await session.authorizesRepositoryProject(projectId);
        write(frame.requestId, 'response', authorized);
        return;
      }
      if (
        session &&
        session.profileMode !== 'synthetic' &&
        !READ_MODEL_ROUTES.has(envelope.route)
      ) {
        write(frame.requestId, 'error', {
          __appError: true,
          code: 'conflict',
          message: 'Capability unavailable for imported profiles.',
        });
        return;
      }
      if (envelope.route === OFFLINE_ENVIRONMENT) {
        if (
          !session?.offlineEnvironment ||
          session.agentRuntime ||
          session.github
        )
          throw new AppError('conflict', 'Offline configuration unavailable.');
        await session.offlineEnvironment.request(
          envelope.owner,
          envelope.request,
          (result) => {
            if (shuttingDown) throw new DevShellProtocolError('shutting-down');
            write(
              frame.requestId,
              'response',
              result,
              OFFLINE_ENVIRONMENT_FRAME_BYTES - LENGTH_BYTES,
            );
          },
        );
        return;
      }
      if (envelope.route === OFFLINE_INTEGRATIONS) {
        if (
          !session?.offlineIntegrations ||
          session.agentRuntime ||
          session.github
        )
          throw new AppError('conflict', 'Offline integrations unavailable.');
        await session.offlineIntegrations.request(
          envelope.owner,
          envelope.request,
          (result) => {
            if (shuttingDown) throw new DevShellProtocolError('shutting-down');
            write(
              frame.requestId,
              'response',
              result,
              OFFLINE_INTEGRATIONS_FRAME_BYTES - LENGTH_BYTES,
            );
          },
        );
        return;
      }
      if (envelope.route === OFFLINE_AGENTS) {
        if (!session?.offlineAgents || session.agentRuntime || session.github)
          throw new AppError('conflict', 'Offline agents unavailable.');
        await session.offlineAgents.request(
          envelope.owner,
          envelope.request,
          (result) => {
            if (shuttingDown) throw new DevShellProtocolError('shutting-down');
            write(
              frame.requestId,
              'response',
              result,
              OFFLINE_AGENTS_FRAME_BYTES - LENGTH_BYTES,
            );
          },
        );
        return;
      }
      if (session?.workspaceReview && GITHUB_READ_ROUTES.has(envelope.route)) {
        if (
          envelope.owner !== 'main' ||
          !session.offlineGithub ||
          session.github
        )
          throw new DevShellProtocolError('offline-github');
        await session.offlineGithub.request(
          envelope.route,
          envelope.request,
          (result) => {
            if (shuttingDown) throw new DevShellProtocolError('shutting-down');
            write(
              frame.requestId,
              'response',
              result,
              OFFLINE_GITHUB_FRAME_BYTES - LENGTH_BYTES,
            );
          },
        );
        return;
      }
      if (envelope.route === 'observability:dashboard') {
        if (!session?.analytics || envelope.owner !== 'main')
          throw new AppError(
            'conflict',
            'Disposable analytics are unavailable.',
          );
        await session.analytics.request(envelope.request, (dashboard) => {
          if (shuttingDown) throw new DevShellProtocolError('shutting-down');
          write(
            frame.requestId,
            'response',
            dashboard,
            ANALYTICS_FRAME_BYTES - LENGTH_BYTES,
          );
        });
        return;
      }
      if (
        session?.workspaceReview &&
        workspaceReviewRoutes.has(envelope.route)
      ) {
        if (envelope.owner !== 'main')
          throw new DevShellProtocolError('workspace-review-owner');
        if (combinedRoutes.has(envelope.route)) {
          const workspace = session.workspace;
          if (!workspace)
            throw new DevShellProtocolError('workspace-review-owner');
          await session.workspaceReview.request(
            envelope.route,
            envelope.request,
            (result) => {
              if (shuttingDown)
                throw new DevShellProtocolError('shutting-down');
              write(frame.requestId, 'response', result);
            },
            workspace.observeWorkspaceFeed.bind(workspace),
          );
          return;
        }
        write(
          frame.requestId,
          'response',
          await session.workspaceReview.request(
            envelope.route,
            envelope.request,
          ),
        );
        return;
      }
      if (session?.review) {
        const { owner, route, request } = envelope;
        if (owner !== 'main')
          throw new DevShellProtocolError('fixture-diff-owner');
        if (!READ_MODEL_ROUTES.has(route)) {
          const value =
            session.review instanceof DevShellGitStaging
              ? await session.review.invoke(route, request, (scratch) =>
                  write(frame.requestId, 'staging_scratch', scratch),
                )
              : await session.review.invoke(route, request);
          write(frame.requestId, 'response', value);
          return;
        }
        if (
          (route === 'workspace:get' &&
            exactRecord(request, ['id'], 'workspace').id !==
              DEV_SHELL_INITIAL_WORKSPACE_ID) ||
          (route === 'workspace:list' &&
            (!request ||
              typeof request !== 'object' ||
              !('projectId' in request) ||
              request.projectId !== DEV_SHELL_PROJECT_ID))
        )
          throw new AppError('invalid_input', 'Invalid disposable workspace.');
        session.review.verify();
        const value = await invokeReadRoute(session, route, request);
        session.review.verify();
        write(frame.requestId, 'response', value);
        return;
      }
      if (session?.agentRuntime) {
        if (envelope.owner !== 'main') {
          throw new DevShellProtocolError('agent-owner');
        }
        if (envelope.route === LIST_AGENTS) {
          if (envelope.request !== null) {
            throw new DevShellProtocolError('agent-request');
          }
          write(frame.requestId, 'response', await session.agentRuntime.list());
          return;
        }
        if (envelope.route === DISCONNECT_AGENT) {
          const provider = agentProvider(
            envelope.request,
            envelope.owner,
            false,
          );
          await session.agentRuntime.disconnect(provider);
          write(frame.requestId, 'response', null);
          return;
        }
        if (
          !READ_MODEL_ROUTES.has(envelope.route) &&
          !SETTINGS_ROUTES.has(envelope.route)
        ) {
          throw new DevShellProtocolError('agent-route');
        }
      }
      const ordinary = session?.ordinaryChat;
      if (ordinary && envelope.route === 'chat:contexts:fork') {
        const result = await ordinary.fork(envelope.request, envelope.owner);
        write(frame.requestId, 'response', result);
        return;
      }
      if (
        ordinary &&
        envelope.route === 'chat:contexts:create' &&
        typeof envelope.request === 'object' &&
        envelope.request !== null &&
        Object.hasOwn(envelope.request, 'ordinaryExample')
      ) {
        // Only the authenticated broker can distinguish the fixed example
        // from a normal create. No grant or seed is accepted on this wire.
        const { workspaceId, ordinaryExample } = exactRecord(
          envelope.request,
          ['workspaceId', 'ordinaryExample'],
          'chat-example',
        );
        if (
          ordinaryExample !== true ||
          workspaceId !== DEV_SHELL_INITIAL_WORKSPACE_ID
        )
          throw new AppError('invalid_input', 'Invalid offline conversation.');
        const result = await ordinary.example({ workspaceId }, envelope.owner);
        write(frame.requestId, 'response', result);
        return;
      }
      if (
        ordinary &&
        (envelope.route === 'chat:clearContext' ||
          envelope.route === 'chat:clear')
      ) {
        await ordinary.clear(envelope.route, envelope.request, envelope.owner);
        write(frame.requestId, 'response', null);
        return;
      }
      if (ordinary && CHAT_EDITS.has(envelope.route)) {
        const result = await ordinary.edit(
          envelope.route,
          envelope.request,
          envelope.owner,
        );
        write(frame.requestId, 'response', result ?? null);
        return;
      }
      if (ordinary && CHAT_READS.has(envelope.route)) {
        const { workspaceId } = exactRecord(
          envelope.request,
          ['workspaceId'],
          'chat-workspace',
        );
        if (workspaceId !== DEV_SHELL_INITIAL_WORKSPACE_ID)
          throw new AppError('invalid_input', 'Invalid offline conversation.');
        const result = await chatOwner.run(frame.requestId, () =>
          ordinary.read(
            workspaceId,
            envelope.route === 'chat:contexts:list',
            envelope.owner,
            true,
          ),
        );
        write(frame.requestId, 'response', result);
        return;
      }
      if (
        ordinary &&
        (envelope.route === 'turn:interruptContext' ||
          envelope.route === 'turn:forceInterruptContext')
      ) {
        ordinary.interrupt(
          envelope.owner,
          envelope.request,
          envelope.route === 'turn:forceInterruptContext',
        );
        write(frame.requestId, 'response', null);
        return;
      }
      if (session?.chat) {
        const { route, request, owner } = envelope;
        if (
          session.chat.stream &&
          (route === 'turn:interruptContext' ||
            route === 'turn:forceInterruptContext')
        ) {
          session.chat.stream.interrupt(
            owner,
            request,
            route === 'turn:forceInterruptContext',
          );
          write(frame.requestId, 'response', null);
          return;
        }
        if (
          owner !== 'main' ||
          !(
            READ_MODEL_ROUTES.has(route) ||
            CHAT_READS.has(route) ||
            (session.chat.editable && CHAT_EDITS.has(route)) ||
            (session.chat.actions && CHAT_ACTIONS.has(route)) ||
            (session.chat.stream?.forkEnabled &&
              route === 'chat:contexts:fork') ||
            (route === 'settings:getEffective' && request === null)
          )
        )
          throw new AppError(
            'conflict',
            'Capability unavailable in disposable chat.',
          );
        if (
          (route === 'workspace:get' &&
            !isChatWorkspace(exactRecord(request, ['id'], 'workspace').id)) ||
          (route === 'workspace:list' &&
            (!request ||
              typeof request !== 'object' ||
              !('projectId' in request) ||
              request.projectId !== DEV_SHELL_PROJECT_ID))
        )
          throw new AppError(
            'invalid_input',
            'Invalid disposable chat selection.',
          );
      }
      if (!COMMAND_ROUTES.has(envelope.route)) {
        throw new DevShellProtocolError('unknown-route');
      }
      let result: unknown;
      if (READ_MODEL_ROUTES.has(envelope.route)) {
        if (!session) throw new DevShellProtocolError('not-ready');
        if (session.workspaceReview && envelope.route === 'project:list') {
          if (!session.registration || envelope.request !== null)
            throw new AppError(
              'invalid_input',
              'Invalid project list request.',
            );
          const rows = await session.registration.list(
            envelope.owner,
            projectDevShellProject,
          );
          session.registration.checkOwner(envelope.owner);
          write(frame.requestId, 'response', rows);
          return;
        }
        // Scoped renderer reads invalidate the previous registration before
        // waiting for SQLite. Unscoped native probes have no feed authority.
        if (
          session.workspaceReview &&
          envelope.owner !== 'main' &&
          (envelope.route === 'workspace:list' ||
            envelope.route === 'workspace:get')
        ) {
          if (!session.workspace) throw new DevShellProtocolError('not-ready');
          session.workspace.observeWorkspaceFeed(envelope.owner);
        }
        result = await invokeReadRoute(
          session,
          envelope.route,
          envelope.request,
        );
      } else if (
        CHAT_READS.has(envelope.route) ||
        CHAT_EDITS.has(envelope.route) ||
        CHAT_ACTIONS.has(envelope.route)
      ) {
        if (!session?.chat)
          throw new AppError('conflict', 'Disposable chat is unavailable.');
        result = await session.chat.invoke(
          envelope.route,
          envelope.request,
          envelope.owner,
        );
      } else if (
        KNOWLEDGE_READS.has(envelope.route) ||
        envelope.route === ACCEPT_PROPOSAL ||
        envelope.route === REJECT_PROPOSAL
      ) {
        if (!session?.knowledge)
          throw new AppError(
            'conflict',
            'Disposable Knowledge is unavailable.',
          );
        result = await session.knowledge.invoke(
          envelope.route,
          envelope.request,
          envelope.owner,
        );
      } else if (
        envelope.route === 'run:list' ||
        envelope.route === 'run:stop'
      ) {
        const runs = session?.fixtureRuns;
        if (!runs)
          throw new AppError(
            'conflict',
            'Disposable project actions are unavailable.',
          );
        result =
          envelope.route === 'run:list'
            ? await runs.list(envelope.owner, envelope.request)
            : await runs.stop(envelope.owner, envelope.request);
      } else if (
        envelope.route === 'project:add' ||
        envelope.route === 'project:remove'
      ) {
        if (!session?.registration) {
          throw new AppError(
            'conflict',
            'Project registration is unavailable in the Tauri development shell.',
          );
        }
        result = await session.registration.invoke(
          envelope.route,
          envelope.request,
          envelope.owner,
        );
      } else if (GITHUB_READ_ROUTES.has(envelope.route)) {
        if (!session?.github) {
          throw new AppError(
            'conflict',
            'GitHub reads are unavailable in the Tauri development shell',
          );
        }
        result = await session.github.routes[
          envelope.route as keyof typeof session.github.routes
        ](envelope.request as never);
      } else if (SETTINGS_ROUTES.has(envelope.route)) {
        if (!session?.settings) throw new DevShellProtocolError('not-ready');
        result = await session.settings.invoke(
          envelope.route as DevShellSettingsRoute,
          envelope.request,
          envelope.owner,
        );
      } else if (WORKSPACE_COMMAND_ROUTES.has(envelope.route)) {
        if (!session?.workspace) throw new DevShellProtocolError('not-ready');
        const workspace = session.workspace;
        if (
          envelope.route === 'workspace:archive' ||
          envelope.route === 'workspace:restore' ||
          envelope.route === 'workspace:update'
        )
          session.workspaceReview?.retireCombined?.();
        result = await lifecycleOperation.run(frame.requestId, () =>
          workspace.invoke(
            envelope.route as DevShellWorkspaceCommandRoute,
            envelope.request,
            envelope.owner,
          ),
        );
      } else {
        if (!registry) throw new DevShellProtocolError('not-ready');
        if (envelope.route === 'pty:write') {
          registry.write(envelope.owner, envelope.request);
          result = undefined;
        } else if (envelope.route === 'pty:resize') {
          registry.resize(envelope.owner, envelope.request);
          result = undefined;
        } else if (envelope.route === 'pty:requestClose') {
          result = await registry.requestClose(
            envelope.owner,
            envelope.request,
          );
        } else if (envelope.route === 'pty:close') {
          result = registry.close(envelope.owner, envelope.request);
        } else {
          throw new DevShellProtocolError('unsupported-route');
        }
      }
      write(frame.requestId, 'response', result ?? null);
    } catch (error) {
      write(frame.requestId, 'error', boundaryError(error));
    } finally {
      if (didClaim) liveRequests.delete(frame.requestId);
    }
  };

  const scheduleCommand = (frame: DevShellFrame): void => {
    const command = handleCommand(frame);
    activeCommands.add(command);
    void command.then(
      () => activeCommands.delete(command),
      () => activeCommands.delete(command),
    );
  };

  const handlePtyStreamStart = (
    frame: DevShellFrame,
    envelope: ReturnType<typeof requestEnvelope>,
  ): void => {
    if (!registry) throw new DevShellProtocolError('not-ready');
    let ptyId: string | undefined;
    const sink: DevShellPtySink = {
      started(id) {
        ptyId = id;
        streams.set(frame.requestId, {
          kind: 'pty',
          owner: envelope.owner,
          ptyId: id,
        });
        write(frame.requestId, 'stream_chunk', {
          kind: 'started',
          ptyId: id,
        });
      },
      data(data) {
        write(frame.requestId, 'stream_chunk', { kind: 'data', data });
      },
      end(exitCode) {
        streams.delete(frame.requestId);
        liveRequests.delete(frame.requestId);
        write(frame.requestId, 'stream_end', { exitCode });
      },
      error(category) {
        streams.delete(frame.requestId);
        liveRequests.delete(frame.requestId);
        write(frame.requestId, 'error', {
          __appError: true,
          code: 'internal',
          message: 'terminal stream failed',
          details: { category },
        });
      },
    };
    registry.open(envelope.owner, envelope.request, sink);
    if (!ptyId) throw new DevShellProtocolError('stream-start');
  };

  const handleOperationStreamStart = (
    frame: DevShellFrame,
    envelope: ReturnType<typeof requestEnvelope>,
  ): void => {
    if (!session?.workspace) throw new DevShellProtocolError('not-ready');
    const workspace = session.workspace;
    const runs = session.fixtureRuns;
    if (envelope.route === 'run:start' && !runs)
      throw new AppError(
        'conflict',
        'Disposable project actions are unavailable.',
      );
    const controller = new AbortController();
    streams.set(frame.requestId, {
      kind: 'workspace',
      owner: envelope.owner,
      controller,
    });
    const chunk = (value: unknown): void => {
      if (!controller.signal.aborted)
        write(frame.requestId, 'stream_chunk', value);
    };
    const fixtureRun = envelope.route === 'run:start';
    const operation =
      fixtureRun && runs
        ? runs.start(envelope.owner, envelope.request, controller.signal, chunk)
        : lifecycleOperation.run(frame.requestId, () =>
            workspace.runStream(
              envelope.route as DevShellWorkspaceStreamRoute,
              envelope.request,
              envelope.owner,
              controller.signal,
              { chunk, isCancelled: () => controller.signal.aborted },
            ),
          );
    const settled = operation
      .then(
        () => {
          if (!controller.signal.aborted) {
            write(frame.requestId, 'stream_end', {});
          }
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            write(frame.requestId, 'error', boundaryError(error));
          }
        },
      )
      .finally(() => {
        if (fixtureRun) completedFixtureRuns.add(frame.requestId);
        else if (session?.workspaceReview)
          completedWorkspaceStreams.set(frame.requestId, envelope.owner);
        streams.delete(frame.requestId);
        liveRequests.delete(frame.requestId);
      });
    activeStreams.add(settled);
    void settled.finally(() => activeStreams.delete(settled));
  };

  const handleStreamStart = (frame: DevShellFrame): void => {
    let didClaim = false;
    try {
      claim(frame.requestId);
      didClaim = true;
      const envelope = requestEnvelope(
        frame.payload,
        bootstrap?.profileMode === 'synthetic' &&
          (bootstrap.chatResume === true ||
            session?.ordinaryChat !== undefined),
        bootstrap?.profileMode === 'synthetic' &&
          bootstrap.chatForkStream === true,
        bootstrap?.profileMode === 'synthetic' &&
          session?.ordinaryChat !== undefined,
      );
      if (session?.review || session?.workspaceReview?.combinedOnly)
        throw new AppError(
          'conflict',
          'Streams unavailable in disposable review.',
        );
      const chatStream = session?.ordinaryChat ?? session?.chat?.stream;
      if (chatStream && envelope.route === 'turn:start') {
        const controller = new AbortController();
        const { requestId } = frame;
        streams.set(requestId, {
          kind: 'chat',
          owner: envelope.owner,
          controller,
        });
        const operation = chatOwner
          .run(requestId, () =>
            chatStream.start(
              envelope.owner,
              requestId,
              envelope.request,
              controller.signal,
              (value) => {
                if (!controller.signal.aborted)
                  write(requestId, 'stream_chunk', value);
              },
              envelope.resumeSourceTurnId,
              envelope.forkStream,
              ...(envelope.ordinaryStart !== undefined
                ? [undefined, envelope.ordinaryStart]
                : envelope.ordinaryChild === undefined
                  ? []
                  : [envelope.ordinaryChild]),
            ),
          )
          .then(
            () => {
              // A cancelled ordinary target is already detached in Rust.
              // The supervisor still needs its correlated settlement so it
              // can release exactly that run during a sibling readback.
              if (
                !controller.signal.aborted ||
                envelope.ordinaryStart !== undefined ||
                envelope.ordinaryChild !== undefined
              )
                write(requestId, 'stream_end', {});
            },
            (error: unknown) => {
              if (
                !controller.signal.aborted ||
                envelope.ordinaryStart !== undefined ||
                envelope.ordinaryChild !== undefined
              )
                write(requestId, 'error', boundaryError(error));
            },
          )
          .finally(() => {
            streams.delete(requestId);
            liveRequests.delete(requestId);
            if (envelope.owner === 'main') completedChatStreams.add(requestId);
          });
        activeStreams.add(operation);
        void operation.then(
          () => activeStreams.delete(operation),
          () => activeStreams.delete(operation),
        );
        return;
      }
      if (session?.chat)
        throw new AppError(
          'conflict',
          'Streams are unavailable in disposable chat.',
        );
      if (bootstrap && bootstrap.profileMode !== 'synthetic') {
        liveRequests.delete(frame.requestId);
        write(frame.requestId, 'error', {
          __appError: true,
          code: 'conflict',
          message: 'Streams are unavailable for imported profiles.',
        });
        return;
      }
      if (session?.agentRuntime) {
        if (envelope.route !== LOGIN_AGENT) {
          throw new DevShellProtocolError('agent-route');
        }
        const provider = agentProvider(envelope.request, envelope.owner, true);
        const controller = new AbortController();
        const target: LiveStream = {
          kind: 'agent',
          owner: envelope.owner,
          controller,
          cancelRequested: false,
        };
        streams.set(frame.requestId, target);
        let cancellationVerified = false;
        const operation = session.agentRuntime
          .connect(provider, controller.signal)
          .then(
            (authenticated) => {
              cancellationVerified = !authenticated;
              if (!controller.signal.aborted) {
                write(frame.requestId, 'stream_chunk', {
                  kind: 'finished',
                  provider,
                  authenticated,
                });
                write(frame.requestId, 'stream_end', {});
              }
            },
            (error: unknown) => {
              cancellationVerified =
                error instanceof AgentRuntimeError &&
                error.category === 'cancelled';
              if (!controller.signal.aborted) {
                write(frame.requestId, 'error', boundaryError(error));
              }
            },
          )
          .finally(() => {
            streams.delete(frame.requestId);
            liveRequests.delete(frame.requestId);
            completedAgentStreams.set(frame.requestId, cancellationVerified);
            if (target.cancelRequested) {
              write(frame.requestId, 'response', {
                cancelled: cancellationVerified,
              });
            }
          });
        activeStreams.add(operation);
        void operation.then(
          () => activeStreams.delete(operation),
          () => activeStreams.delete(operation),
        );
      } else if (envelope.route === 'pty:open') {
        handlePtyStreamStart(frame, envelope);
      } else if (
        WORKSPACE_STREAM_ROUTES.has(envelope.route) ||
        envelope.route === 'run:start'
      ) {
        if (WORKSPACE_STREAM_ROUTES.has(envelope.route))
          session?.workspaceReview?.retireCombined?.();
        handleOperationStreamStart(frame, envelope);
      } else {
        throw new DevShellProtocolError('unknown-route');
      }
    } catch (error) {
      if (didClaim) liveRequests.delete(frame.requestId);
      write(frame.requestId, 'error', boundaryError(error));
    }
  };

  try {
    for await (const rawChunk of input) {
      const chunk = Buffer.isBuffer(rawChunk)
        ? rawChunk
        : Buffer.from(rawChunk);
      if (!bootstrap) {
        if (
          bootstrapBuffer.length + chunk.length >
          DEV_SHELL_MAX_BUFFER_BYTES
        ) {
          throw new DevShellProtocolError('buffer-size');
        }
        bootstrapBuffer = Buffer.concat([bootstrapBuffer, chunk]);
        if (bootstrapBuffer.length < LENGTH_BYTES) continue;
        const length = bootstrapBuffer.readUInt32BE(0);
        if (length === 0 || length > DEV_SHELL_MAX_FRAME_BYTES) {
          throw new DevShellProtocolError('frame-size');
        }
        if (bootstrapBuffer.length < LENGTH_BYTES + length) continue;
        bootstrap = decodeDevShellBootstrap(
          bootstrapBuffer.subarray(LENGTH_BYTES, LENGTH_BYTES + length),
        );
        const trailing = bootstrapBuffer.subarray(LENGTH_BYTES + length);
        bootstrapBuffer = Buffer.alloc(0);
        decoder = new DevShellFrameDecoder(
          Buffer.from(bootstrap.keyBase64, 'base64'),
          bootstrap.generation,
        );
        // Paths persisted in SQLite and the transitional bootstrap map are data,
        // never authority. The lifecycle session independently rebuilds this map
        // from Git registrations beneath the fixed managed root.
        registry =
          bootstrap.profileMode === 'synthetic' &&
          !bootstrap.agentSignIn &&
          !bootstrap.fixtureGitStaging &&
          !bootstrap.fixtureGitWorkbench &&
          !bootstrap.fixtureDiff
            ? new DevShellPtyRegistry(new Map())
            : undefined;
        session = await openDevShellReadModelSession(
          bootstrap,
          registry,
          (event, payload, requestId = 'events', lifecycle) =>
            write(requestId, 'event', { event, payload, ...lifecycle }),
        );
        // Private authenticated receipts travel directly to the native
        // stream owner. They are never workspace event broadcasts.
        session.ordinaryChat?.bindOrdinaryCommits((requestId, receipt) =>
          write(requestId, 'event', receipt),
        );
        write('ready', 'ready', {
          exclusiveOwnership: session.exclusiveOwnership,
        });
        if (trailing.length === 0) continue;
        for (const frame of decoder.push(trailing)) {
          if (frame.kind === 'request') scheduleCommand(frame);
          else if (frame.kind === 'stream_start') handleStreamStart(frame);
          else if (frame.kind === 'workspace_retire')
            retireWorkspaceFeed(frame);
          else throw new DevShellProtocolError('kind');
        }
        continue;
      }

      if (!decoder) throw new DevShellProtocolError('not-ready');
      for (const frame of decoder.push(chunk)) {
        if (shuttingDown) throw new DevShellProtocolError('shutting-down');
        if (frame.kind === 'request') {
          scheduleCommand(frame);
        } else if (frame.kind === 'workspace_retire') {
          retireWorkspaceFeed(frame);
        } else if (frame.kind === 'stream_start') {
          handleStreamStart(frame);
        } else if (frame.kind === 'stream_credit') {
          if (session?.review)
            throw new DevShellProtocolError('fixture-diff-stream');
          if (session?.agentRuntime)
            throw new DevShellProtocolError('agent-route');
          const credit = creditEnvelope(frame.payload);
          registry?.grant(credit.owner, credit.ptyId, credit.count);
        } else if (frame.kind === 'stream_cancel') {
          const cancel = cancelEnvelope(frame.payload);
          const stream = streams.get(frame.requestId);
          // The user can cancel before Rust receives the terminal frame. An
          // already-completed request cannot regain authority or kill another stream.
          if (
            !stream &&
            completedWorkspaceStreams.get(frame.requestId) === cancel.owner
          ) {
            completedWorkspaceStreams.delete(frame.requestId);
            continue;
          }
          if (
            !stream &&
            cancel.owner === 'main' &&
            completedAgentStreams.has(frame.requestId)
          ) {
            write(frame.requestId, 'response', {
              cancelled: completedAgentStreams.get(frame.requestId) === true,
            });
            continue;
          }
          if (
            !stream &&
            cancel.owner === 'main' &&
            (completedFixtureRuns.has(frame.requestId) ||
              completedChatStreams.has(frame.requestId))
          ) {
            continue;
          }
          if (!stream || stream.owner !== cancel.owner) {
            throw new DevShellProtocolError('stream-owner');
          }
          if (stream.kind === 'pty') {
            registry?.close(cancel.owner, { ptyId: stream.ptyId });
          } else {
            if (stream.kind === 'agent') stream.cancelRequested = true;
            stream.controller.abort();
          }
        } else if (frame.kind === 'shutdown') {
          shuttingDown = true;
          if (session?.workspaceReview)
            session.workspace?.retireWorkspaceFeed();
          session?.ordinaryChat?.retire();
          session?.offlineAgents?.close();
          session?.offlineEnvironment?.close();
          session?.offlineIntegrations?.close();
          session?.review?.close();
          for (const stream of streams.values()) {
            if (stream.kind !== 'pty') stream.controller.abort();
          }
          await registry?.closeAllAndWait();
          await session?.cancelGithub();
          await Promise.all([...activeCommands]);
          await Promise.allSettled([...activeStreams]);
          await session?.close();
          session = undefined;
          write(frame.requestId, 'shutdown_ack', {});
          return;
        } else {
          throw new DevShellProtocolError('kind');
        }
      }
    }
    decoder?.finish();
  } finally {
    shuttingDown = true;
    if (session?.workspaceReview) session.workspace?.retireWorkspaceFeed();
    session?.ordinaryChat?.retire();
    session?.offlineAgents?.close();
    session?.offlineEnvironment?.close();
    session?.offlineIntegrations?.close();
    session?.review?.close();
    for (const stream of streams.values()) {
      if (stream.kind !== 'pty') stream.controller.abort();
    }
    await registry?.closeAllAndWait();
    await session?.cancelGithub();
    await Promise.allSettled([...activeCommands]);
    await Promise.allSettled([...activeStreams]);
    await session?.close();
  }
}

const invoked = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : undefined;
if (invoked === import.meta.url) {
  runDevShellSidecar().catch((error: unknown) => {
    const category =
      error instanceof DevShellProtocolError
        ? error.category
        : error instanceof AppError
          ? error.code
          : 'internal';
    process.stderr.write(`development shell sidecar failed (${category})\n`);
    process.exitCode = 1;
  });
}
