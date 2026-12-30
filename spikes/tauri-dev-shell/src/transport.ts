import { Channel, invoke as tauriInvoke } from '@tauri-apps/api/core';
import { CombinedDiffReads } from './combinedDiff';

import { RESUME_PROMPT } from '@shared/sessionRecovery';
import { AppError, isSerializedAppError } from '@shared/errors';
import type { SerializedAppError } from '@shared/errors';
import { LOCAL_ANALYTICS_SCHEMA_VERSION } from '@shared/observability';
import type {
  ChatHistory,
  CommandChannel,
  CommandReq,
  CommandRes,
  EventChannel,
  EventPayload,
  StreamArg,
  StreamChannel,
  StreamChunk,
} from '@shared/ipc';
import {
  offlineAgentReply,
  offlineAgentRequest,
  type OfflineAgentRequest,
  type OfflineAgentState,
  type OfflineAgentTransport,
} from '@renderer/ipc/offlineAgents';
import {
  offlineEnvironmentReply,
  offlineEnvironmentRequest,
  proposedEnvironment,
  sameEnvironment,
  type EnvironmentSnapshot,
  type OfflineEnvironmentRequest,
  type OfflineEnvironmentState,
  type OfflineEnvironmentTransport,
} from '@renderer/ipc/offlineEnvironment';
import {
  acceptsIntegrationAction,
  integrationPublication,
  offlineIntegrationsReply,
  offlineIntegrationsRequest,
  type OfflineIntegrationsRequest,
  type OfflineIntegrationsState,
  type OfflineIntegrationsTransport,
} from '@renderer/ipc/offlineIntegrations';
import {
  validOrdinaryAppend,
  validOrdinarySeeds,
  type OrdinaryAppend,
} from '@renderer/ipc/ordinaryChatFork';
import type {
  ChildIntent,
  ChildStart,
} from '@renderer/ipc/ordinaryChatForkExecution';
import type { OrdinaryTabEdit } from '@renderer/ipc/ordinaryChatTabs';
import type {
  OrdinaryClear,
  OrdinaryClearTarget,
} from '@renderer/ipc/ordinaryChatClear';
import type { OrdinaryChatTransport } from '@renderer/ipc/ordinaryChatResume';
import type {
  DisposableAgentProvider,
  FixtureForkStream,
  Unsubscribe,
} from '@renderer/ipc/transport';

export const DEV_SHELL_BRIDGE_COMMANDS = {
  invoke: 'dev_shell_invoke',
  streamStart: 'dev_shell_stream_start',
  streamCancel: 'dev_shell_stream_cancel',
} as const;

const SETTINGS_COMMANDS: readonly CommandChannel[] = [
  'settings:getEffective',
  'settings:getProvenance',
  'settings:getIssues',
  'settings:set',
  'settings:getProject',
  'settings:setProject',
  'settings:setProjectLayer',
];
const ALLOWED_COMMANDS: ReadonlySet<CommandChannel> = new Set([
  'notifications:previewSound',
  'app:ping',
  'project:list',
  'project:pickDirectory',
  'project:add',
  'project:remove',
  'project:listBranches',
  'project:getCurrentBranch',
  'workspace:list',
  'workspace:get',
  'workspace:suggestNames',
  'workspace:archivePreview',
  'workspace:archive',
  'workspace:restore',
  'workspace:update',
  'github:getWorkspacePr',
  'github:getPrWorkspace',
  'github:getPrActivityPage',
  'github:listPrs',
  'github:listIssues',
  'pty:write',
  'pty:resize',
  'pty:close',
  'pty:requestClose',
  ...SETTINGS_COMMANDS,
]);
const IMPORTED_READ_COMMANDS: ReadonlySet<CommandChannel> = new Set([
  'app:ping',
  'project:list',
  'workspace:list',
  'workspace:get',
]);
const FIXTURE_KNOWLEDGE_COMMANDS: ReadonlySet<CommandChannel> = new Set([
  'knowledge:config',
  'knowledge:listPages',
  'knowledge:search',
  'knowledge:getPage',
  'knowledge:history',
  'knowledge:listProposals',
]);
const AGENT_SIGN_IN_COMMANDS: ReadonlySet<CommandChannel> = new Set([
  ...IMPORTED_READ_COMMANDS,
  ...SETTINGS_COMMANDS,
  'harness:list',
]);

const ALLOWED_STREAMS: ReadonlySet<StreamChannel> = new Set([
  'pty:open',
  'workspace:create',
  'workspace:archiveStream',
]);
const DEV_SHELL_EVENTS = [
  'workspace:status',
  'workspace:created',
  'workspace:updated',
  'workspace:archived',
  'settings:changed',
  'knowledge:changed',
] as const satisfies readonly EventChannel[];
type DevShellEventChannel = (typeof DEV_SHELL_EVENTS)[number];
const ALLOWED_EVENTS: ReadonlySet<EventChannel> = new Set(DEV_SHELL_EVENTS);
const INTERNAL_EVENT_STREAM = '__harness:workspaceEvents';
const INTERNAL_RUNTIME_MODE = '__harness:runtimeMode';
const INTERNAL_GITHUB_READS = '__harness:fixtureGithubReadsEnabled';
const INTERNAL_AGENT_SIGN_IN = '__harness:agentSignInEnabled';
const INTERNAL_FIXTURE_RUNS = '__harness:fixtureRunsEnabled';
const INTERNAL_APPROVAL = '__harness:fixtureKnowledgeApprovalEnabled';
const INTERNAL_REJECTION = '__harness:fixtureKnowledgeRejectionEnabled';
const INTERNAL_FIXTURE_KNOWLEDGE = '__harness:fixtureKnowledgeEnabled';
const INTERNAL_AGENT_DISCONNECT = '__harness:disconnectDisposableAgent';
const INTERNAL_OFFLINE_AGENTS = '__harness:offlineAgents';
const INTERNAL_OFFLINE_ENVIRONMENT = '__harness:offlineEnvironment';
const INTERNAL_OFFLINE_INTEGRATIONS = '__harness:offlineIntegrations';
const INTEGRATIONS_REQUEST_MS = 4_000;
const INTEGRATIONS_PENDING_MS = 120_000;
// One supervised restart. Never evict an older lease to admit a new one.
const MAX_INTEGRATIONS_LEASES = 4_096 * 2;
const MAX_ERROR_BYTES = 4_096;
type RuntimeMode =
  'synthetic' | 'imported-read-only' | 'imported-repository-read-only';

type StreamFrame<T> =
  | { t: 'chunk'; chunk: T }
  | { t: 'end' }
  | { t: 'error'; error: SerializedAppError };

type DevShellEventFrame = {
  t: 'event';
  event: DevShellEventChannel;
  payload: EventPayload<DevShellEventChannel>;
};

function isDevShellEventFrame(value: unknown): value is DevShellEventFrame {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 3 ||
    record.t !== 'event' ||
    typeof record.event !== 'string' ||
    !ALLOWED_EVENTS.has(record.event as EventChannel) ||
    !Object.hasOwn(record, 'payload')
  ) {
    return false;
  }
  const payload = record.payload;
  if (record.event === 'knowledge:changed')
    return (
      typeof payload === 'object' &&
      payload !== null &&
      !Array.isArray(payload) &&
      Object.keys(payload).length === 1 &&
      Object.hasOwn(payload, 'projectId') &&
      (payload as Record<string, unknown>).projectId === 'dev-project'
    );
  return (
    record.event !== 'settings:changed' ||
    (typeof payload === 'object' &&
      payload !== null &&
      !Array.isArray(payload) &&
      Object.keys(payload).length === 0)
  );
}

// Literal public DTOs are copied before discovery yields. Rust and Node bind
// these requests to the live feed and the exact listing independently.
const REVIEW_FILE = 'README.md';
const REVIEW_WORKSPACE = 'dev-workspace';
const WORKSPACE_REVIEW_REQUESTS = {
  'workspace:listDirectory': { workspaceId: REVIEW_WORKSPACE, path: '' },
  'workspace:readFile': { workspaceId: REVIEW_WORKSPACE, path: REVIEW_FILE },
  'git:workingChanges': { workspaceId: REVIEW_WORKSPACE },
  'git:fileChange': {
    workspaceId: REVIEW_WORKSPACE,
    path: REVIEW_FILE,
    area: 'unstaged',
  },
} as const satisfies Partial<{ [C in CommandChannel]: CommandReq<C> }>;
type ReviewChannel = keyof typeof WORKSPACE_REVIEW_REQUESTS;

const OFFLINE_GITHUB_REQUESTS = {
  'github:getWorkspacePr': { workspaceId: REVIEW_WORKSPACE },
  'github:listPrs': { projectId: 'dev-project' },
  'github:listIssues': { projectId: 'dev-project' },
} as const satisfies Partial<{ [C in CommandChannel]: CommandReq<C> }>;
type OfflineGithubChannel = keyof typeof OFFLINE_GITHUB_REQUESTS;
const DISCONNECTED = {
  __appError: true,
  code: 'integration',
  message: 'no GitHub account connected',
} as const;

function exactFields(
  value: unknown,
  expected: Record<string, unknown>,
): boolean {
  if (
    !value ||
    typeof value !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== Object.keys(expected).length
  )
    return false;
  return Object.entries(expected).every(([key, wanted]) => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    return d?.enumerable && 'value' in d && d.value === wanted;
  });
}

const REGISTRATION_CALLS = new Set<CommandChannel>([
  'project:list',
  'project:pickDirectory',
  'project:add',
  'project:remove',
  'settings:getProject',
  'settings:setProject',
  'settings:setProjectLayer',
]);

// Capture selectors before discovery yields. Never dispatch a different
// project or a replacement picker token after waiting for the event feed.
function registrationRequest(channel: CommandChannel, value: unknown) {
  if (channel === 'project:list' || channel === 'project:pickDirectory')
    return value == null ? null : undefined;
  if (!value || typeof value !== 'object') return undefined;
  const field = (name: string): unknown =>
    Object.getOwnPropertyDescriptor(value, name)?.value;
  if (channel === 'project:add') {
    const localPath = field('localPath');
    if (
      typeof localPath !== 'string' ||
      !/^[A-Za-z0-9_-]{32}$/u.test(localPath)
    )
      return undefined;
    return exactFields(value, { localPath }) ? { localPath } : undefined;
  }
  const projectId = field('projectId');
  if (
    typeof projectId !== 'string' ||
    (channel === 'project:remove' && projectId === 'dev-project')
  )
    return undefined;
  const payload = {
    projectId,
    ...(channel === 'settings:setProject' ||
    channel === 'settings:setProjectLayer'
      ? { keyPath: field('keyPath'), value: field('value') }
      : {}),
    ...(channel === 'settings:setProjectLayer'
      ? { layer: field('layer') }
      : {}),
  };
  return exactFields(value, payload) ? structuredClone(payload) : undefined;
}

function reviewUnavailable(): AppError {
  return new AppError(
    'conflict',
    'Workspace review unavailable. Refresh or relaunch the development shell.',
  );
}

const OVERVIEW_CHANNEL = 'observability:dashboard';
const MAX_OVERVIEW_RANGE_MS = 366 * 86_400_000;
const OVERVIEW_WORKSPACE = {
  kind: 'workspace',
  workspaceId: REVIEW_WORKSPACE,
} as const;
type OverviewQuery = CommandReq<typeof OVERVIEW_CHANNEL>;
type Overview = CommandRes<typeof OVERVIEW_CHANNEL>;

// Read data descriptors only. Neither accessors nor a caller-owned nested
// object may influence the request after discovery or registration yields.
function snapshotOverview(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw unavailableCapability();
  const field = (key: string): unknown =>
    Object.getOwnPropertyDescriptor(value, key)?.value;
  const scope = field('scope');
  const startAt = field('startAt');
  const endAt = field('endAt');
  const comparison = field('comparison');
  if (
    !exactFields(value, { scope, startAt, endAt, comparison }) ||
    Array.isArray(scope) ||
    typeof startAt !== 'number' ||
    typeof endAt !== 'number' ||
    !Number.isSafeInteger(startAt) ||
    !Number.isSafeInteger(endAt) ||
    startAt < 0 ||
    endAt <= startAt ||
    endAt - startAt > MAX_OVERVIEW_RANGE_MS
  )
    throw unavailableCapability();
  if (comparison === 'previous_period' && exactFields(scope, { kind: 'all' }))
    return {
      scope: { kind: 'all' },
      startAt,
      endAt,
      comparison,
    } satisfies OverviewQuery;
  if (comparison === 'none' && exactFields(scope, OVERVIEW_WORKSPACE))
    return {
      scope: { ...OVERVIEW_WORKSPACE },
      startAt,
      endAt,
      comparison,
    } satisfies OverviewQuery;
  throw unavailableCapability();
}

// Rust checks the complete catalog and metric projection. Bind the public
// reply to this particular query again before handing it to the dashboard.
function matchesOverview(result: Overview, query: OverviewQuery): boolean {
  const { startAt, endAt, scope } = query;
  return (
    result.schemaVersion === LOCAL_ANALYTICS_SCHEMA_VERSION &&
    exactFields(result.scope, scope) &&
    exactFields(result.range, { startAt, endAt }) &&
    Array.isArray(result.metrics) &&
    result.metrics.length > 0 &&
    Array.isArray(result.catalog) &&
    result.catalog.length > 0 &&
    (scope.kind === 'all'
      ? exactFields(result.previousRange, {
          startAt: Math.max(0, startAt - (endAt - startAt)),
          endAt: startAt,
        }) &&
        Array.isArray(result.periodComparisons) &&
        result.periodComparisons.length === result.metrics.length
      : result.previousRange === null && result.periodComparisons === undefined)
  );
}

function boundedText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !value.includes('\0') &&
    new TextEncoder().encode(value).length <= 64 * 1024
  );
}

// The broker validates the full Git DTOs against the sealed checkout. Never
// infer an empty tree or authorize a selection from a missing or partial list.
function reviewSelection(channel: ReviewChannel, value: unknown): boolean {
  switch (channel) {
    case 'workspace:listDirectory':
      if (
        Array.isArray(value) &&
        value.length === 1 &&
        exactFields(value[0], {
          name: REVIEW_FILE,
          path: REVIEW_FILE,
          kind: 'file',
        })
      )
        return true;
      break;
    case 'workspace:readFile':
      if (
        value &&
        typeof value === 'object' &&
        'content' in value &&
        boundedText(value.content) &&
        exactFields(value, { path: REVIEW_FILE, content: value.content })
      )
        return true;
      break;
    case 'git:workingChanges':
      if (
        value &&
        typeof value === 'object' &&
        'unstaged' in value &&
        Array.isArray(value.unstaged) &&
        'staged' in value &&
        Array.isArray(value.staged) &&
        !value.staged.length &&
        exactFields(value, {
          branch: 'feature/tauri-dev-shell',
          upstream: null,
          ahead: 0,
          behind: 0,
          baseRef: null,
          baseBehind: 0,
          publishRef: null,
          publishAhead: 0,
          publishBehind: 0,
          staged: value.staged,
          unstaged: value.unstaged,
        })
      ) {
        if (!value.unstaged.length) return false;
        if (
          value.unstaged.length === 1 &&
          exactFields(value.unstaged[0], {
            path: REVIEW_FILE,
            oldPath: null,
            change: 'modified',
            additions: 2,
            deletions: 0,
          })
        )
          return true;
      }
      break;
    case 'git:fileChange':
      if (
        value &&
        typeof value === 'object' &&
        'oldContent' in value &&
        'newContent' in value &&
        'hunks' in value &&
        Array.isArray(value.hunks) &&
        value.hunks.length === 1 &&
        boundedText(value.oldContent) &&
        boundedText(value.newContent) &&
        exactFields(value, {
          path: REVIEW_FILE,
          oldContent: value.oldContent,
          newContent: value.newContent,
          hunks: value.hunks,
        })
      )
        return true;
  }
  throw reviewUnavailable();
}

interface ReviewDomain {
  current?: symbol;
  listed: boolean;
}

function workbenchRequest(channel: string, req: unknown): boolean {
  if (
    !req ||
    typeof req !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(req))
  )
    return false;
  const field = (name: string): unknown => {
    const property = Object.getOwnPropertyDescriptor(req, name);
    return property?.enumerable ? property.value : undefined;
  };
  if (field('workspaceId') !== 'dev-workspace') return false;
  const keys = Reflect.ownKeys(req);
  if (channel === 'git:workingChanges') return keys.length === 1;
  const path = field('path');
  const area = field('area');
  return (
    channel === 'git:fileChange' &&
    keys.length === 3 &&
    (area === 'staged' || area === 'unstaged') &&
    typeof path === 'string' &&
    path.length > 0 &&
    new TextEncoder().encode(path).length <= 512
  );
}

// Keep the private ticket outside the renderer's frozen Git DTOs. Snapshot
// requests before discovery/registration can yield to another selection.
function stagingRequest(
  channel: string,
  req: unknown,
  authorized: boolean,
): Record<string, unknown> {
  if (
    !req ||
    typeof req !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(req))
  )
    throw unavailableCapability();
  const read = (key: string) => {
    const field = Object.getOwnPropertyDescriptor(req, key);
    if (!field?.enumerable || !('value' in field))
      throw unavailableCapability();
    return field.value as unknown;
  };
  const workspaceId = read('workspaceId');
  if (workspaceId !== 'dev-workspace') throw unavailableCapability();
  const keys = Reflect.ownKeys(req);
  if (channel === 'git:fileChange') {
    if (!workbenchRequest(channel, req)) throw unavailableCapability();
    return { workspaceId, area: read('area'), path: read('path') };
  }
  if (keys.length === 1) return { workspaceId };
  if (channel === 'git:workingChanges' || keys.length !== 2)
    throw unavailableCapability();
  const paths = read('paths');
  const invalid = () =>
    authorized
      ? new AppError('invalid_input', 'Invalid Git paths.')
      : unavailableCapability();
  if (
    !Array.isArray(paths) ||
    paths.length < 1 ||
    paths.length > 64 ||
    Reflect.ownKeys(paths).length !== paths.length + 1
  )
    throw invalid();
  const copy: string[] = [];
  for (let i = 0; i < paths.length; i++) {
    const entry = Object.getOwnPropertyDescriptor(paths, String(i));
    const name: unknown = entry?.value;
    if (
      !entry?.enumerable ||
      typeof name !== 'string' ||
      !name ||
      new TextEncoder().encode(name).length > 512 ||
      name.startsWith('-') ||
      /[\\:*?[\]\p{Cc}]/u.test(name) ||
      name
        .split('/')
        .some(
          (part) =>
            !part ||
            part === '.' ||
            part === '..' ||
            /^\.git[. ]*$/iu.test(part),
        )
    )
      throw invalid();
    copy.push(name);
  }
  return { workspaceId, paths: copy };
}

function stagingEvent(
  frame: unknown,
  list: number | undefined,
): frame is {
  event: 'diff:changed';
  payload: { workspaceId: 'dev-workspace' };
} {
  if (!list || !frame || typeof frame !== 'object' || Array.isArray(frame))
    return false;
  const f = frame as Record<string, unknown>;
  return (
    Reflect.ownKeys(f).length === 4 &&
    f.t === 'event' &&
    f.event === 'diff:changed' &&
    f.list === list &&
    !!f.payload &&
    typeof f.payload === 'object' &&
    !Array.isArray(f.payload) &&
    Reflect.ownKeys(f.payload).length === 1 &&
    Object.hasOwn(f.payload, 'workspaceId') &&
    (f.payload as Record<string, unknown>).workspaceId === 'dev-workspace'
  );
}

function chatUuid(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(
      id,
    )
  );
}

function chatStreamRequest(
  payload: unknown,
  start: boolean,
  resume = false,
  fork?: FixtureForkStream,
): boolean {
  if (
    !payload ||
    typeof payload !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(payload))
  )
    return false;
  const keys = start
    ? ['workspaceId', 'contextId', 'attachments', 'sessionId', 'prompt']
    : ['workspaceId', 'contextId'];
  const field = (k: string): unknown =>
    Object.getOwnPropertyDescriptor(payload, k)?.value;
  const id = field('contextId');
  if (
    Reflect.ownKeys(payload).length !== keys.length ||
    !keys.every(
      (k) =>
        Object.prototype.propertyIsEnumerable.call(payload, k) &&
        field(k) !== undefined,
    ) ||
    (field('workspaceId') !== 'dev-workspace' &&
      field('workspaceId') !== 'dev-empty') ||
    !chatUuid(id)
  )
    return false;
  if (!start) return true;
  const text = field('prompt'),
    files = field('attachments');
  return (
    (!(resume || fork?.intent === 'resume') || text === RESUME_PROMPT) &&
    (!fork ||
      (field('workspaceId') === 'dev-workspace' &&
        Object.getPrototypeOf(payload) === Object.prototype)) &&
    (field('sessionId') === null ||
      (resume && field('sessionId') === 'fixture-only-codex') ||
      (fork !== undefined &&
        fork.expectedLatestTurnId !== null &&
        (field('sessionId') === 'fixture-only-codex' ||
          field('sessionId') === 'fixture-child-' + id))) &&
    Array.isArray(files) &&
    (!fork || Object.getPrototypeOf(files) === Array.prototype) &&
    files.length === 0 &&
    Reflect.ownKeys(files).length === 1 &&
    typeof text === 'string' &&
    text.length <= 1024 &&
    !!text.trim() &&
    !/[\p{Cc}\p{Cs}]/u.test(text.replaceAll('\n', '')) &&
    new TextEncoder().encode(text).length <= 1024
  );
}

function readForkIntent(value: unknown): FixtureForkStream | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Reflect.ownKeys(value).length !== 2
  )
    return;
  const field = (key: string): unknown => {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    return desc?.enumerable ? desc.value : undefined;
  };
  const intent = field('intent');
  const expectedLatestTurnId = field('expectedLatestTurnId');
  if (intent !== 'first' && intent !== 'send' && intent !== 'resume') return;
  if (expectedLatestTurnId !== null && !chatUuid(expectedLatestTurnId)) return;
  if (intent === 'first' && expectedLatestTurnId !== null) return;
  if (intent === 'resume' && expectedLatestTurnId === null) return;
  return { intent, expectedLatestTurnId };
}

function chatEditRequest(channel: CommandChannel, payload: unknown): boolean {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(payload))
  )
    return false;
  const keys = Reflect.ownKeys(payload);
  const field = (key: string): unknown =>
    Object.getOwnPropertyDescriptor(payload, key)?.value;
  const exact = (allowed: string[]) =>
    keys.every(
      (k) =>
        typeof k === 'string' &&
        allowed.includes(k) &&
        Object.prototype.propertyIsEnumerable.call(payload, k) &&
        field(k) !== undefined,
    );
  const label = field('label');
  if (
    label !== undefined &&
    (typeof label !== 'string' ||
      label.length > 256 ||
      /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(label) ||
      new TextEncoder().encode(label).length > 256)
  )
    return false;
  if (channel === 'chat:contexts:create')
    return (
      exact(['workspaceId', 'label', 'initialSessionId']) &&
      (field('workspaceId') === 'dev-workspace' ||
        field('workspaceId') === 'dev-empty') &&
      field('initialSessionId') == null
    );
  const action =
    channel === 'chat:contexts:fork' ||
    channel === 'chat:clearContext' ||
    channel === 'chat:clear';
  if (
    action &&
    field('workspaceId') !== 'dev-workspace' &&
    field('workspaceId') !== 'dev-empty'
  )
    return false;
  if (channel === 'chat:clear') return exact(['workspaceId']);
  const key = channel === 'chat:contexts:fork' ? 'turnId' : 'contextId';
  const id = field(key);
  if (
    typeof id !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(
      id,
    )
  )
    return false;
  if (action) return exact(['workspaceId', key]);
  return channel === 'chat:contexts:close'
    ? exact(['contextId'])
    : channel === 'chat:contexts:rename' &&
        exact(['contextId', 'label']) &&
        typeof label === 'string' &&
        label.trim() !== '';
}

function unavailableCapability(): AppError {
  return new AppError(
    'conflict',
    'Capability unavailable in the Tauri development shell.',
  );
}

// Bound the native DTO before reading fields. Reject getters, symbols,
// inherited data, sparse arrays and unrecognized keys, including in events.
function ordinaryArray(value: unknown, limit: number): value is unknown[] {
  return (
    Array.isArray(value) &&
    Object.getPrototypeOf(value) === Array.prototype &&
    value.length <= limit &&
    Reflect.ownKeys(value).length === value.length + 1 &&
    Array.from({ length: value.length }, (_, i) =>
      Object.getOwnPropertyDescriptor(value, i),
    ).every((d) => d?.enumerable && 'value' in d)
  );
}
function ordinaryFields(value: unknown, keys: string[]) {
  return (
    !!value &&
    typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).every((key) => {
      const d = Object.getOwnPropertyDescriptor(value, key);
      return (
        typeof key === 'string' &&
        keys.includes(key) &&
        d?.enumerable &&
        'value' in d
      );
    })
  );
}
type OrdinaryTabs = CommandRes<'chat:contexts:list'>;
function ordinaryTab(tab: OrdinaryTabs[number]) {
  return (
    ordinaryFields(tab, [
      'id',
      'workspaceId',
      'label',
      'position',
      'createdAt',
      'initialSessionId',
      'initialHarness',
      'initialModel',
      'forkSession',
    ]) &&
    chatUuid(tab.id) &&
    tab.workspaceId === REVIEW_WORKSPACE &&
    typeof tab.label === 'string' &&
    Number.isSafeInteger(tab.createdAt) &&
    Number.isSafeInteger(tab.position) &&
    tab.position >= 0
  );
}
function ordinaryTurns(turns: ChatHistory['turns']) {
  return (
    ordinaryArray(turns, 32) &&
    turns.every(
      (t) =>
        ordinaryFields(t, [
          'workspaceId',
          'id',
          'contextId',
          'idx',
          'status',
          'sessionId',
          'mode',
          'startedAt',
          'endedAt',
          'inputTokens',
          'outputTokens',
          'cachedInputTokens',
          'costMicros',
          'pricingKey',
          'model',
          'harness',
          'events',
        ]) &&
        chatUuid(t.id) &&
        ordinaryArray(t.events, 6) &&
        t.events.every(
          (e) =>
            ordinaryFields(e, ['id', 'turnId', 'kind', 'event', 'ts']) &&
            chatUuid(e.id) &&
            e.turnId === t.id &&
            ordinaryFields(e.event, [
              'kind',
              e.kind === 'text'
                ? 'delta'
                : e.kind === 'user_message'
                  ? 'text'
                  : 'message',
            ]),
        ),
    )
  );
}

function ordinaryToken(key: unknown): key is string {
  return typeof key === 'string' && /^[a-f0-9]{32}$/u.test(key);
}

// Rust projects one grant per populated tab in list order, then a separate
// workspace grant. Closed history can make the latter the only grant.
function readClearBindings(
  bindings: unknown,
  ids: Set<string> | undefined,
  turns: ChatHistory['turns'],
  reserved: unknown[],
) {
  const grants = new Map<string | null, string>();
  if (
    !ids?.size ||
    ids.size > 8 ||
    ![...ids].every(chatUuid) ||
    !ordinaryArray(bindings, ids.size + 1) ||
    !reserved.every(ordinaryToken) ||
    new Set(reserved).size !== reserved.length ||
    turns.length > 32 ||
    turns.some(
      (t) =>
        t.workspaceId !== REVIEW_WORKSPACE ||
        !t.contextId ||
        !ids.has(t.contextId) ||
        t.status === 'streaming',
    )
  )
    throw unavailableCapability();
  const used = new Set(reserved);
  const expected: (string | null)[] = [...ids].filter((id) =>
    turns.some((t) => t.contextId === id),
  );
  if (turns.length || bindings.length) expected.push(null);
  if (bindings.length !== expected.length) throw unavailableCapability();
  expected.forEach((contextId, index) => {
    const entry = Object.getOwnPropertyDescriptor(bindings, index);
    const binding = entry?.value;
    const token: unknown =
      binding && Object.getOwnPropertyDescriptor(binding, 'token')?.value;
    if (
      !entry?.enumerable ||
      !ordinaryToken(token) ||
      used.has(token) ||
      !exactFields(binding, { contextId, token })
    )
      throw unavailableCapability();
    grants.set(contextId, token);
    used.add(token);
  });
  return grants;
}

const childPermissions = [
  'paired',
  'ordinaryOnly',
  'firstWithEstablished',
  'firstWithFirst',
  'firstWithFirstAndEstablished',
] as const;
interface ChildBinding {
  token: string;
  source?: string;
  paired: boolean;
  ordinaryOnly: boolean;
  firstWithEstablished: boolean;
  firstWithFirst: boolean;
  firstWithFirstAndEstablished: boolean;
}
type ChildActions = Map<ChildIntent, ChildBinding>;
type ChildBindings = Map<string, ChildActions>;

function permitsFirst(peer?: ChildBinding) {
  return !!(peer?.firstWithFirst || peer?.firstWithFirstAndEstablished);
}
function permitsEstablished(peer?: ChildBinding) {
  return !!(peer?.firstWithEstablished || peer?.firstWithFirstAndEstablished);
}

// Extend the older grant rotation without treating ordinaryOnly or
// firstWithEstablished as permission to spend another first action.
function retainFirstPeers(
  children: ChildBindings,
  original: ChildBindings,
  context: string,
  child?: ChildBinding,
) {
  if (child?.firstWithFirst) children.clear();
  for (const [id, grants] of original) {
    const first = grants.get('first');
    if (id === context || !first) continue;
    if (
      (first.firstWithFirstAndEstablished &&
        (!child ||
          child.paired ||
          child.firstWithFirst ||
          child.firstWithFirstAndEstablished)) ||
      (first.firstWithFirst &&
        (!child || child.firstWithFirst || child.firstWithFirstAndEstablished))
    )
      children.set(id, grants);
  }
}

// Derive first-message and Resume eligibility from this exact read. Once a
// child is running on its own session its public turns are deliberately
// indistinguishable from ordinary turns. Only the native binding identifies it.
function readChildBindings(
  bindings: unknown,
  tabs: OrdinaryTabs,
  turns: ChatHistory['turns'],
  resumes: Map<string, { token: string; source: string }>,
  reserved: unknown[],
  scoped: boolean,
  live: boolean,
): ChildBindings {
  if (!ordinaryArray(bindings, 14) || bindings.length === 0)
    throw unavailableCapability();
  const used = new Set(reserved);
  const result: ChildBindings = new Map();
  const source = turns.find((turn) => turn.sessionId !== null);
  for (const item of bindings) {
    if (
      !ordinaryFields(item, [
        'contextId',
        'intent',
        'expectedLatestTurnId',
        'token',
        ...childPermissions,
      ]) ||
      !['contextId', 'intent', 'expectedLatestTurnId', 'token'].every((key) =>
        Object.hasOwn(item as object, key),
      )
    )
      throw unavailableCapability();
    const { contextId, intent, expectedLatestTurnId, token } = item as Record<
      string,
      unknown
    >;
    // ordinaryFields accepted only own enumerable data properties. Exactly
    // one positive permission can qualify this action for a shared slot.
    const permission = childPermissions.find((key) =>
      Object.hasOwn(item as object, key),
    );
    const tab = tabs.find((t) => t.id === contextId);
    const latest = turns.filter((t) => t.contextId === contextId).at(-1);
    if (
      !tab ||
      Object.keys(item as object).length !== (permission ? 5 : 4) ||
      (permission &&
        (!scoped ||
          Object.getOwnPropertyDescriptor(item, permission)?.value !== true ||
          (intent === 'first') === (permission === 'paired'))) ||
      (live && !permission) ||
      !chatUuid(contextId) ||
      resumes.has(contextId) ||
      !ordinaryToken(token) ||
      used.has(token) ||
      (intent !== 'first' && intent !== 'send' && intent !== 'resume') ||
      (intent === 'first'
        ? !source || !tab.forkSession || latest || expectedLatestTurnId !== null
        : tab.forkSession ||
          !latest ||
          latest.sessionId !== null ||
          latest.harness != null ||
          latest.model != null ||
          latest.mode !== 'default' ||
          latest.id !== expectedLatestTurnId ||
          !['completed', 'interrupted', 'error'].includes(latest.status) ||
          (intent === 'resume' && latest.status !== 'interrupted'))
    )
      throw unavailableCapability();
    const grants: ChildActions = result.get(contextId) ?? new Map();
    if (grants.has(intent)) throw unavailableCapability();
    grants.set(intent, {
      token,
      paired: permission === 'paired',
      ordinaryOnly: permission === 'ordinaryOnly',
      firstWithEstablished: permission === 'firstWithEstablished',
      firstWithFirst: permission === 'firstWithFirst',
      firstWithFirstAndEstablished:
        permission === 'firstWithFirstAndEstablished',
      source: intent === 'resume' ? latest?.id : undefined,
    });
    result.set(contextId, grants);
    used.add(token);
  }
  // A running peer need not have an unspent grant in this read. When
  // idle, the paired sibling must be independently eligible on the same read.
  const pairedSibling = [...result.values()].some(
    (actions) => actions.get('send')?.paired,
  );
  const firstSiblings = [...result.values()].filter((actions) =>
    permitsFirst(actions.get('first')),
  );
  for (const tab of tabs) {
    const grants = result.get(tab.id);
    if (tab.forkSession) {
      const permission = grants?.get('first');
      if (!live && permitsEstablished(permission) && !pairedSibling)
        throw unavailableCapability();
      if (!live && permitsFirst(permission) && firstSiblings.length < 2)
        throw unavailableCapability();
      if (!live && !!source !== !!grants?.has('first'))
        throw unavailableCapability();
    } else if (grants) {
      const latest = turns.filter((t) => t.contextId === tab.id).at(-1);
      if (
        !grants.has('send') ||
        (grants.has('resume') &&
          grants.get('resume')?.paired !== grants.get('send')?.paired) ||
        grants.has('resume') !== (latest?.status === 'interrupted')
      )
        throw unavailableCapability();
    }
  }
  return result;
}

function isDisposableProvider(
  value: unknown,
): value is DisposableAgentProvider {
  return value === 'claude' || value === 'codex';
}

function loginProvider(arg: unknown): DisposableAgentProvider | undefined {
  if (typeof arg !== 'object' || arg === null || Array.isArray(arg)) return;
  const record = arg as Record<string, unknown>;
  return Object.keys(record).length === 2 &&
    Object.hasOwn(record, 'method') &&
    Object.hasOwn(record, 'provider') &&
    record.method === 'cli' &&
    isDisposableProvider(record.provider)
    ? record.provider
    : undefined;
}

function isLoginOutcome(
  value: unknown,
  provider: DisposableAgentProvider,
): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 3 &&
    Object.hasOwn(record, 'kind') &&
    Object.hasOwn(record, 'provider') &&
    Object.hasOwn(record, 'authenticated') &&
    record.kind === 'finished' &&
    record.provider === provider &&
    typeof record.authenticated === 'boolean'
  );
}

function isLoginFrame(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const record = value as Record<string, unknown>;
  const fields = Object.keys(record).length;
  return (
    Object.hasOwn(record, 't') &&
    ((record.t === 'end' && fields === 1) ||
      (record.t === 'chunk' &&
        fields === 2 &&
        Object.hasOwn(record, 'chunk')) ||
      (record.t === 'error' && fields === 2 && Object.hasOwn(record, 'error')))
  );
}

function loginStatusUnavailable(): AppError {
  return new AppError('internal', 'Agent sign-in status is unavailable.');
}

function reviveTauriError(reason: unknown): AppError {
  if (isSerializedAppError(reason)) return AppError.fromJSON(reason);
  if (reason instanceof AppError) return reason;
  if (typeof reason === 'string' && reason.length <= MAX_ERROR_BYTES) {
    try {
      const parsed: unknown = JSON.parse(reason);
      if (isSerializedAppError(parsed)) return AppError.fromJSON(parsed);
    } catch {
      // Transport diagnostics are intentionally collapsed below.
    }
  }
  return new AppError('internal', 'Tauri development-shell call failed.');
}

class TauriRendererTransport
  implements
    OrdinaryChatTransport,
    OfflineAgentTransport,
    OfflineEnvironmentTransport,
    OfflineIntegrationsTransport
{
  readonly confirmProjectRemovalInApp = true;
  readonly confirmWorkspaceArchiveInApp = true;

  get disposableSettings(): true | undefined {
    return this.mode === 'synthetic' && !this.reviewMode ? true : undefined;
  }

  get disposableAgentConnections(): true | undefined {
    return this.agentSignInEnabled ? true : undefined;
  }

  private workspaceReviewEnabled = false;
  private chatReadTicket?: symbol;
  private ordinaryTabs?: OrdinaryTabs;
  // Only history identity carries continuity across an intervening stream.
  // Keep the scope private and independent of the one-use edit key.
  private readonly ordinaryScopes = new WeakMap<ChatHistory, string>();
  // A refresh can grant a different pending child only if this owner's
  // original read authorized it. Keep identities private through capture.
  private readonly firstOwners = new Map<
    string,
    {
      binding: ChildBinding;
      members: ReadonlyMap<string, string>;
    }
  >();
  private readonly scopedStreams = new Set<string>();
  private ordinaryRead?: {
    history: ChatHistory;
    firstMembers: ReadonlyMap<string, string>;
    ids: Set<string>;
    editToken?: string;
    draftOnly: Set<string>;
    children: ChildBindings;
    sends?: Map<string, string>;
    closes?: Map<string, { turnId: string; token: string }>;
    occupied: number;
    append?: {
      tabs: OrdinaryTabs;
      token: string;
      source?: ChatHistory['turns'][number];
    };
    clears: Map<string | null, string>;
    resumes: Map<string, { token: string; source: string }>;
  };
  private offlineLease?: OfflineAgentState;
  private offlineRequest?: OfflineAgentRequest;
  // Per invocation only. The supervised process has at most one restart.
  private readonly retiredEnvironment = new Set<string>();
  private environmentAbort = new AbortController();
  get environmentLifetime(): AbortSignal {
    return this.environmentAbort.signal;
  }
  private environmentLease?: OfflineEnvironmentState;
  private environmentRequest?: OfflineEnvironmentRequest;
  private environmentProposal?: EnvironmentSnapshot;
  private readonly retiredIntegrations = new Set<string>();
  // A fresh read after loss must not revive a token accepted by this document.
  private readonly acceptedIntegrations = new Set<string>();
  private integrationsAbort = new AbortController();
  get integrationsLifetime(): AbortSignal {
    return this.integrationsAbort.signal;
  }
  private integrationsLease?: OfflineIntegrationsState;
  private integrationsRequest?: OfflineIntegrationsRequest;
  private integrationsExpiry?: ReturnType<typeof setTimeout>;
  // Keep the last acknowledged projection across loss, without retaining a
  // usable lease. A lost acknowledgement may hide exactly one publication.
  private integrationsSnapshot?: OfflineIntegrationsState;
  private integrationsSuccessor?: OfflineIntegrationsState['status'];
  private readonly reviewFiles: ReviewDomain = { listed: false };
  private readonly reviewGit: ReviewDomain = { listed: false };
  private readonly combined = new CombinedDiffReads();
  private combinedInvalidated?: () => void;
  private readonly overviewTickets = new Map<'all' | 'workspace', symbol>();
  private readonly githubTickets = new Map<OfflineGithubChannel, symbol>();

  get disposableWorkspaceReview(): true | undefined {
    return this.workspaceReviewEnabled && !this.eventDisposed
      ? true
      : undefined;
  }

  // Local view teardown can only discard a selection. It creates no new
  // event feed or IPC method, and cannot grant a listing to another pane.
  bindCombinedReview(invalidate: () => void): Unsubscribe {
    this.combined.clear();
    this.combinedInvalidated = invalidate;
    return () => {
      if (this.combinedInvalidated === invalidate) {
        this.combinedInvalidated = undefined;
        this.combined.clear();
      }
    };
  }

  private invalidateReview(): void {
    this.combined.clear();
    this.overviewTickets.clear();
    this.githubTickets.clear();
    for (const domain of [this.reviewFiles, this.reviewGit]) {
      domain.current = undefined;
      domain.listed = false;
    }
    this.notifyCombinedInvalidation();
  }

  private notifyCombinedInvalidation(): void {
    try {
      this.combinedInvalidated?.();
    } catch {
      // View teardown must not interrupt feed disposal or other listeners.
    }
  }

  private async invokeOfflineGithub(
    channel: OfflineGithubChannel,
  ): Promise<unknown> {
    const ticket = Symbol();
    this.githubTickets.set(channel, ticket);
    const current = () =>
      this.disposableWorkspaceReview &&
      this.feedRegistered &&
      this.githubTickets.get(channel) === ticket;
    try {
      await this.requireEventRegistration();
      if (!current()) throw unavailableCapability();
      // The broker validates the full ordered projection. Status can only
      // arrive as its exact typed rejection, never as null or a linked PR.
      const result = await tauriInvoke<unknown>(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: {
            channel,
            payload: { ...OFFLINE_GITHUB_REQUESTS[channel] },
          },
        },
      );
      if (
        !current() ||
        channel === 'github:getWorkspacePr' ||
        !Array.isArray(result) ||
        result.length !== 2
      )
        throw unavailableCapability();
      return result;
    } catch (reason) {
      if (
        current() &&
        channel === 'github:getWorkspacePr' &&
        exactFields(reason, DISCONNECTED)
      )
        throw AppError.fromJSON(DISCONNECTED);
      throw new AppError('conflict', 'Offline GitHub preview unavailable.');
    } finally {
      if (this.githubTickets.get(channel) === ticket)
        this.githubTickets.delete(channel);
    }
  }

  private async invokeOverview(req: unknown): Promise<Overview> {
    let query: ReturnType<typeof snapshotOverview>;
    try {
      query = snapshotOverview(req);
    } catch {
      throw unavailableCapability();
    }
    const scope = query.scope.kind;
    const ticket = Symbol();
    this.overviewTickets.set(scope, ticket);
    const current = () =>
      this.disposableWorkspaceReview &&
      this.feedRegistered &&
      this.overviewTickets.get(scope) === ticket;
    try {
      await this.getRuntimeMode();
      await this.requireEventRegistration();
      if (!current()) throw unavailableCapability();
      const result = await tauriInvoke<Overview>(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: { channel: OVERVIEW_CHANNEL, payload: query },
        },
      );
      if (!current() || !matchesOverview(result, query))
        throw unavailableCapability();
      return result;
    } catch {
      // Preserve a missing grant as a denial. Once admitted, a lost reply
      // is a failed read even if the broker rejected it with a conflict.
      if (!this.workspaceReviewEnabled) throw unavailableCapability();
      throw new AppError('conflict', 'Analytics could not be loaded.');
    } finally {
      if (this.overviewTickets.get(scope) === ticket)
        this.overviewTickets.delete(scope);
    }
  }

  private async invokeWorkspaceReview(
    channel: ReviewChannel,
    req: unknown,
  ): Promise<unknown> {
    const domain = channel.startsWith('git:')
      ? this.reviewGit
      : this.reviewFiles;
    const refresh =
      channel === 'workspace:listDirectory' || channel === 'git:workingChanges';
    const owner = Symbol();
    domain.current = owner;
    if (refresh) domain.listed = false;
    const arg = WORKSPACE_REVIEW_REQUESTS[channel];
    if (!exactFields(req, arg) || (!refresh && !domain.listed))
      throw reviewUnavailable();
    try {
      await this.requireEventRegistration();
      if (domain.current !== owner || !this.feedRegistered)
        throw reviewUnavailable();
      const value = await tauriInvoke<unknown>(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: { channel, payload: { ...arg } },
        },
      );
      this.requireActive();
      if (domain.current !== owner) throw reviewUnavailable();
      domain.listed = reviewSelection(channel, value);
      return value;
    } catch {
      if (domain.current === owner) domain.listed = false;
      throw reviewUnavailable();
    }
  }

  private reviewMode?: 'diff' | 'workbench' | 'staging';
  private stagingList?: number;
  private stagingSequence = 0;
  private stagingEventList?: number;
  private stagingBusy = false;

  get disposableFixtureGitStaging(): true | undefined {
    return this.reviewMode === 'staging' && !this.eventDisposed
      ? true
      : undefined;
  }

  private async invokeStaging<C extends CommandChannel>(
    channel: C,
    arg: Record<string, unknown>,
    list: number | undefined,
  ): Promise<CommandRes<C>> {
    const refresh = channel === 'git:workingChanges';
    const write = channel === 'git:stage' || channel === 'git:unstage';
    if (this.stagingBusy || (!refresh && (!list || list !== this.stagingList)))
      throw unavailableCapability();
    const sequence = ++this.stagingSequence;
    if (refresh || write) {
      this.stagingList = undefined;
      this.stagingEventList = write ? list : undefined;
    }
    if (write) this.stagingBusy = true;
    try {
      const result = await tauriInvoke<unknown>(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: { channel, payload: refresh ? arg : { arg, list } },
        },
      );
      this.requireActive();
      if (sequence !== this.stagingSequence) throw unavailableCapability();
      if (refresh) {
        if (
          !result ||
          typeof result !== 'object' ||
          Reflect.ownKeys(result).length !== 2 ||
          !('value' in result) ||
          !('list' in result) ||
          typeof result.list !== 'number' ||
          !Number.isSafeInteger(result.list) ||
          result.list < 1 ||
          !result.value ||
          typeof result.value !== 'object' ||
          !('staged' in result.value) ||
          !Array.isArray(result.value.staged) ||
          !('unstaged' in result.value) ||
          !Array.isArray(result.value.unstaged)
        )
          throw unavailableCapability();
        this.stagingList = result.list;
        return result.value as CommandRes<C>;
      }
      if (write && result !== null) throw unavailableCapability();
      return (write ? undefined : result) as CommandRes<C>;
    } catch (error) {
      if (write) this.stagingEventList = undefined;
      if (sequence !== this.stagingSequence) throw unavailableCapability();
      throw error;
    } finally {
      if (write) this.stagingBusy = false;
    }
  }

  get disposableFixtureGitWorkbench(): true | undefined {
    return this.reviewMode === 'workbench' && !this.eventDisposed
      ? true
      : undefined;
  }
  get disposableFixtureDiff(): true | undefined {
    return this.reviewMode === 'diff' && !this.eventDisposed ? true : undefined;
  }
  private chatEnabled = false;
  private chatForkStreamEnabled = false;
  get disposableFixtureChatForkStream(): true | undefined {
    return this.disposableFixtureChatStream &&
      this.chatForkStreamEnabled &&
      !this.chatResumeEnabled
      ? true
      : undefined;
  }
  private chatResumeEnabled = false;
  get disposableFixtureChatResume(): true | undefined {
    return this.disposableFixtureChatStream && this.chatResumeEnabled
      ? true
      : undefined;
  }
  private chatStreamEnabled = false;
  get disposableFixtureChatStream(): true | undefined {
    return this.disposableFixtureChat &&
      !this.chatEditEnabled &&
      this.chatStreamEnabled
      ? true
      : undefined;
  }
  private chatEditEnabled = false;
  private chatActionsEnabled = false;
  get disposableFixtureChatActions(): true | undefined {
    return this.disposableFixtureChatEdit && this.chatActionsEnabled
      ? true
      : undefined;
  }
  get disposableFixtureChatEdit(): true | undefined {
    return this.chatEnabled && this.chatEditEnabled && !this.eventDisposed
      ? true
      : undefined;
  }
  private fixtureDiscoveryFailed = false;
  get disposableFixtureChat(): true | undefined {
    return this.chatEnabled && !this.eventDisposed ? true : undefined;
  }
  get disposableFixtureRuns(): true | undefined {
    return this.fixtureRunsEnabled ? true : undefined;
  }

  get disposableGithubReads(): true | undefined {
    return this.githubReadsEnabled && !this.eventDisposed ? true : undefined;
  }

  get disposableFixtureKnowledge(): true | undefined {
    return this.fixtureKnowledgeEnabled ? true : undefined;
  }

  get disposableFixtureKnowledgeApproval(): true | undefined {
    return this.approvalEnabled && this.disposableFixtureKnowledgeRejection
      ? true
      : undefined;
  }

  get disposableFixtureKnowledgeRejection(): true | undefined {
    return this.rejectionEnabled &&
      !this.eventDisposed &&
      !this.eventRegistrationError
      ? true
      : undefined;
  }

  private readonly eventListeners = new Map<
    DevShellEventChannel | 'diff:changed',
    Set<(payload: never) => void>
  >();
  private readonly eventStreamId = globalThis.crypto.randomUUID();
  private readonly eventChannel: Channel<unknown>;
  private readonly eventReady: Promise<void>;
  private readonly modeReady: Promise<RuntimeMode>;
  private readonly agentSignInReady: Promise<void>;
  private readonly fixturesReady: Promise<void>;
  private mode: RuntimeMode | undefined;
  private agentSignInEnabled = false;
  private fixtureRunsEnabled = false;
  private githubReadsEnabled = false;
  private fixtureKnowledgeEnabled = false;
  private rejectionEnabled = false;
  private approvalEnabled = false;
  private feedRegistered = false;
  private cancelAgentLogin: (() => void) | undefined;
  private readonly cancelFixtureStreams = new Set<() => void>();
  private eventRegistrationError: AppError | undefined;
  private eventDisposed = false;

  private readonly handlePageExit = (event: Event): void => {
    // A persisted pagehide enters the back-forward cache and may resume the same
    // JavaScript realm. A real navigation/reload cannot, so release its Rust-owned feed.
    if (
      event.type === 'pagehide' &&
      event instanceof PageTransitionEvent &&
      event.persisted
    ) {
      return;
    }
    this.disposeEventFeed();
  };

  constructor() {
    // Tauri Channels preserve ordering and live until Rust drops them. Register the one
    // window-owned event feed before lifecycle work can commit so the first event cannot race
    // backend registration. Rust owns this reserved route and never forwards it to Node.
    this.eventChannel = new Channel<unknown>((frame) => {
      if (this.eventDisposed || this.mode !== 'synthetic') return;
      if (
        this.workspaceReviewEnabled &&
        this.feedRegistered &&
        typeof frame === 'object' &&
        frame !== null &&
        Object.hasOwn(frame, 'retiredCombinedList')
      ) {
        if (this.combined.retire(frame)) this.notifyCombinedInvalidation();
        return;
      }
      if (
        this.workspaceReviewEnabled &&
        this.feedRegistered &&
        typeof frame === 'object' &&
        frame !== null &&
        Reflect.ownKeys(frame).length === 1 &&
        Object.hasOwn(frame, 'retiredIntegrationsLease')
      ) {
        const field = Object.getOwnPropertyDescriptor(
          frame,
          'retiredIntegrationsLease',
        );
        const token: unknown = field?.value;
        if (
          !field?.enumerable ||
          typeof token !== 'string' ||
          !/^[a-f0-9]{32}$/u.test(token)
        )
          return;
        if (token !== this.integrationsLease?.token) {
          // The original feed can retire an as-yet unacknowledged lease.
          if (!this.integrationsRequest) return;
          this.retiredIntegrations.add(token);
          if (this.retiredIntegrations.size <= 2) return;
        }
        this.retireIntegrations();
        return;
      }
      // This transport cancellation cannot dispatch a public event or carry
      // sample data. Delayed retirement must never affect a successor lease.
      if (
        this.workspaceReviewEnabled &&
        this.feedRegistered &&
        typeof frame === 'object' &&
        frame !== null &&
        Reflect.ownKeys(frame).length === 1 &&
        Object.hasOwn(frame, 'retiredEnvironmentLease')
      ) {
        const token: unknown = Object.getOwnPropertyDescriptor(
          frame,
          'retiredEnvironmentLease',
        )?.value;
        if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return;
        if (token !== this.environmentLease?.token) {
          // A feed cancellation can overtake the invoke that issued its lease.
          if (!this.environmentRequest) return;
          this.retiredEnvironment.add(token);
          if (this.retiredEnvironment.size <= 2) return;
        }
        this.retiredEnvironment.clear();
        this.environmentLease = undefined;
        this.environmentRequest = undefined;
        this.environmentProposal = undefined;
        const retired = this.environmentAbort;
        this.environmentAbort = new AbortController();
        retired.abort();
        return;
      }
      if (this.reviewMode === 'staging') {
        if (!this.feedRegistered || !stagingEvent(frame, this.stagingEventList))
          return;
        this.stagingEventList = undefined;
      } else if (this.reviewMode || !isDevShellEventFrame(frame)) return;
      if (this.chatEnabled && frame.event !== 'workspace:status') return;
      if (this.agentSignInEnabled && frame.event !== 'settings:changed') return;
      if (
        frame.event === 'knowledge:changed' &&
        (!this.disposableFixtureKnowledgeRejection || !this.feedRegistered)
      )
        return;
      if (
        this.workspaceReviewEnabled &&
        (frame.event === 'workspace:archived' ||
          frame.event === 'workspace:updated')
      )
        this.invalidateReview();
      const listeners = this.eventListeners.get(frame.event);
      if (listeners === undefined) return;
      for (const listener of [...listeners]) {
        try {
          listener(frame.payload as never);
        } catch {
          // One feature listener cannot disrupt delivery to the remaining consumers.
        }
      }
    });
    window.addEventListener('pagehide', this.handlePageExit);
    window.addEventListener('beforeunload', this.handlePageExit);
    this.modeReady = tauriInvoke<unknown>(DEV_SHELL_BRIDGE_COMMANDS.invoke, {
      request: { channel: INTERNAL_RUNTIME_MODE, payload: null },
    }).then((value) => {
      if (
        value !== 'synthetic' &&
        value !== 'imported-read-only' &&
        value !== 'imported-repository-read-only'
      ) {
        throw new AppError('internal', 'Tauri development-shell mode failed.');
      }
      this.mode = value;
      if (value !== 'synthetic') this.eventListeners.clear();
      return value;
    });
    this.agentSignInReady = this.modeReady.then(async (mode) => {
      if (mode !== 'synthetic' || this.eventDisposed) return;
      const enabled = await Promise.resolve(
        tauriInvoke<unknown>(DEV_SHELL_BRIDGE_COMMANDS.invoke, {
          request: { channel: INTERNAL_AGENT_SIGN_IN, payload: null },
        }),
      ).catch(() => undefined);
      if (typeof enabled !== 'boolean') {
        throw new AppError(
          'internal',
          'Tauri development-shell sign-in mode failed.',
        );
      }
      this.agentSignInEnabled = enabled;
    });
    // Explicit callers still await and observe errors. The bootstrap may never run after unload.
    void this.agentSignInReady.catch(() => undefined);
    this.fixturesReady = this.agentSignInReady
      .then(async () => {
        if (
          this.mode !== 'synthetic' ||
          this.agentSignInEnabled ||
          this.eventDisposed
        )
          return;
        this.fixtureDiscoveryFailed = true;
        const [diff, workbench, staging, review] = await Promise.all(
          [
            '__harness:fixtureDiffEnabled',
            '__harness:fixtureGitWorkbenchEnabled',
            '__harness:fixtureGitStagingEnabled',
            '__harness:workspaceReviewEnabled',
          ].map((channel) =>
            tauriInvoke<unknown>(DEV_SHELL_BRIDGE_COMMANDS.invoke, {
              request: { channel, payload: null },
            }),
          ),
        );
        if (
          this.eventDisposed ||
          typeof diff !== 'boolean' ||
          typeof workbench !== 'boolean' ||
          typeof staging !== 'boolean' ||
          typeof review !== 'boolean' ||
          [diff, workbench, staging, review].filter(Boolean).length > 1
        )
          return;
        // Keep the ordinary grant pending until every exclusive probe denies.
        this.fixtureDiscoveryFailed = review;
        if (diff || workbench || staging) {
          this.reviewMode = staging ? 'staging' : diff ? 'diff' : 'workbench';
          return;
        }
        const enabled = await tauriInvoke<unknown>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          {
            request: { channel: INTERNAL_FIXTURE_RUNS, payload: null },
          },
        );
        this.fixtureRunsEnabled = enabled === true;
        if (enabled !== false || this.eventDisposed) return;
        const knowledge = await tauriInvoke<unknown>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          {
            request: { channel: INTERNAL_FIXTURE_KNOWLEDGE, payload: null },
          },
        );
        this.fixtureKnowledgeEnabled = knowledge === true;
        if (knowledge === false && !this.eventDisposed) {
          // Keep synthetic tools unavailable if the chat grant cannot be resolved.
          this.fixtureDiscoveryFailed = true;
          const chat = await tauriInvoke<unknown>(
            DEV_SHELL_BRIDGE_COMMANDS.invoke,
            {
              request: {
                channel: '__harness:fixtureChatEnabled',
                payload: null,
              },
            },
          );
          if (typeof chat !== 'boolean') return;
          this.fixtureDiscoveryFailed = review;
          if (chat === true && !this.eventDisposed) {
            this.chatEnabled = true;
            const edit = await tauriInvoke<unknown>(
              DEV_SHELL_BRIDGE_COMMANDS.invoke,
              {
                request: {
                  channel: '__harness:fixtureChatEditEnabled',
                  payload: null,
                },
              },
            );
            this.chatEditEnabled = edit === true && !this.eventDisposed;
            if (this.chatEditEnabled) {
              const actions = await tauriInvoke<unknown>(
                DEV_SHELL_BRIDGE_COMMANDS.invoke,
                {
                  request: {
                    channel: '__harness:fixtureChatActionsEnabled',
                    payload: null,
                  },
                },
              );
              this.chatActionsEnabled = actions === true && !this.eventDisposed;
            } else if (edit === false && !this.eventDisposed) {
              const stream = await tauriInvoke<unknown>(
                DEV_SHELL_BRIDGE_COMMANDS.invoke,
                {
                  request: {
                    channel: '__harness:fixtureChatStreamEnabled',
                    payload: null,
                  },
                },
              );
              this.chatStreamEnabled = stream === true && !this.eventDisposed;
              if (this.chatStreamEnabled) {
                const resume = await tauriInvoke<unknown>(
                  DEV_SHELL_BRIDGE_COMMANDS.invoke,
                  {
                    request: {
                      channel: '__harness:fixtureChatResumeEnabled',
                      payload: null,
                    },
                  },
                );
                this.chatResumeEnabled = resume === true && !this.eventDisposed;
                if (resume === false && !this.eventDisposed) {
                  const fork = await tauriInvoke<unknown>(
                    DEV_SHELL_BRIDGE_COMMANDS.invoke,
                    {
                      request: {
                        channel: '__harness:fixtureChatForkStreamEnabled',
                        payload: null,
                      },
                    },
                  );
                  this.chatForkStreamEnabled =
                    fork === true && !this.eventDisposed;
                }
              }
            }
          }
          if (chat !== false || this.eventDisposed) return;
          const reads = await tauriInvoke<unknown>(
            DEV_SHELL_BRIDGE_COMMANDS.invoke,
            { request: { channel: INTERNAL_GITHUB_READS, payload: null } },
          );
          if (review) {
            if (reads !== false || this.eventDisposed) return;
            this.workspaceReviewEnabled = true;
            this.fixtureDiscoveryFailed = false;
          }
          this.githubReadsEnabled = reads === true && !this.eventDisposed;
          return;
        }
        if (knowledge !== true || this.eventDisposed) return;
        const rejection = await tauriInvoke<unknown>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          {
            request: { channel: INTERNAL_REJECTION, payload: null },
          },
        );
        this.rejectionEnabled = rejection === true && !this.eventDisposed;
        if (!this.rejectionEnabled) return;
        const approval = await tauriInvoke<unknown>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          {
            request: { channel: INTERNAL_APPROVAL, payload: null },
          },
        );
        this.approvalEnabled = approval === true && !this.eventDisposed;
      })
      .catch(() => undefined);
    this.eventReady = this.modeReady
      .then(async (mode) => {
        if (mode !== 'synthetic' || this.eventDisposed) return;
        await tauriInvoke<void>(DEV_SHELL_BRIDGE_COMMANDS.streamStart, {
          request: {
            id: this.eventStreamId,
            channel: INTERNAL_EVENT_STREAM,
            arg: null,
          },
          onEvent: this.eventChannel,
        });
        this.feedRegistered = true;
      })
      .catch((reason: unknown) => {
        this.eventRegistrationError = reviveTauriError(reason);
      });
  }

  private disposeEventFeed(): void {
    if (this.eventDisposed) return;
    this.ordinaryRead = undefined;
    this.ordinaryTabs = undefined;
    this.chatReadTicket = undefined;
    this.eventDisposed = true;
    this.invalidateReview();
    this.stagingList = undefined;
    this.stagingEventList = undefined;
    this.stagingSequence++;
    this.offlineRequest = undefined;
    this.offlineLease = undefined;
    this.environmentLease = undefined;
    this.environmentRequest = undefined;
    this.environmentProposal = undefined;
    this.retiredEnvironment.clear();
    this.environmentAbort.abort();
    this.retireIntegrations();
    this.acceptedIntegrations.clear();
    this.integrationsSnapshot = undefined;
    this.integrationsSuccessor = undefined;
    window.removeEventListener('pagehide', this.handlePageExit);
    window.removeEventListener('beforeunload', this.handlePageExit);
    this.eventListeners.clear();
    this.cancelAgentLogin?.();
    for (const cancel of this.cancelFixtureStreams) cancel();
    // Rust dropping the Channel releases Tauri's callback. Detaching locally first
    // also prevents a late frame from reaching stale React/query-cache consumers.
    this.eventChannel.onmessage = () => undefined;
    // Only synthetic mode can have requested a feed. Disposing before the mode
    // resolves also prevents its registration.
    if (this.mode !== 'synthetic') return;
    void tauriInvoke<void>(DEV_SHELL_BRIDGE_COMMANDS.streamCancel, {
      request: { id: this.eventStreamId },
    }).catch(() => undefined);
  }

  async getRuntimeMode(): Promise<RuntimeMode> {
    const mode = await this.modeReady;
    await this.agentSignInReady;
    await this.fixturesReady;
    if (this.fixtureDiscoveryFailed) throw unavailableCapability();
    return mode;
  }

  private requireActive(): void {
    if (this.eventDisposed) {
      throw new AppError(
        'conflict',
        'Tauri development-shell renderer transport is closed.',
      );
    }
  }

  private async requireEventRegistration(): Promise<void> {
    this.requireActive();
    await this.eventReady;
    this.requireActive();
    if (this.eventRegistrationError !== undefined) {
      throw this.eventRegistrationError;
    }
  }

  async invoke<C extends CommandChannel>(
    channel: C,
    req: CommandReq<C>,
  ): Promise<CommandRes<C>> {
    this.requireActive();
    if (channel === OVERVIEW_CHANNEL)
      return this.invokeOverview(req) as Promise<CommandRes<C>>;
    try {
      // Snapshot the selection before discovery or feed registration can
      // yield. Standalone fixtures keep their own scope and ticket rules.
      const combined =
        !this.reviewMode &&
        (channel === 'diff:query' || channel === 'diff:fileQuery')
          ? this.combined.reserve(channel, req)
          : undefined;
      const registrationCall = REGISTRATION_CALLS.has(channel);
      const registration = registrationCall
        ? registrationRequest(channel, req)
        : undefined;
      const chatRead =
        channel === 'chat:history' || channel === 'chat:contexts:list';
      const readTicket = chatRead ? Symbol() : undefined;
      const listed = this.ordinaryTabs;
      if (readTicket) {
        this.chatReadTicket = readTicket;
        this.ordinaryRead = undefined;
        this.ordinaryTabs = undefined;
      }
      const interrupt =
        channel === 'turn:interruptContext' ||
        channel === 'turn:forceInterruptContext';
      const chatSelector = chatRead
        ? exactFields(req, { workspaceId: REVIEW_WORKSPACE }) && {
            workspaceId: REVIEW_WORKSPACE,
          }
        : interrupt &&
          chatStreamRequest(req, false) &&
          Object.getOwnPropertyDescriptor(req, 'workspaceId')?.value ===
            REVIEW_WORKSPACE && {
            workspaceId: REVIEW_WORKSPACE,
            contextId: Object.getOwnPropertyDescriptor(req, 'contextId')?.value,
          };
      // Snapshot before awaiting discovery. The opt-in GitHub fixture uses
      // different identities and keeps its existing dispatch path.
      const offlineChannel =
        typeof channel === 'string' &&
        Object.hasOwn(OFFLINE_GITHUB_REQUESTS, channel)
          ? (channel as OfflineGithubChannel)
          : undefined;
      const validOfflineRequest =
        offlineChannel &&
        exactFields(req, OFFLINE_GITHUB_REQUESTS[offlineChannel]);
      const reviewChannel =
        typeof channel === 'string' &&
        Object.hasOwn(WORKSPACE_REVIEW_REQUESTS, channel)
          ? (channel as ReviewChannel)
          : undefined;
      if (this.disposableWorkspaceReview && reviewChannel) {
        return (await this.invokeWorkspaceReview(
          reviewChannel,
          req,
        )) as CommandRes<C>;
      }
      const snapshot =
        reviewChannel &&
        exactFields(req, WORKSPACE_REVIEW_REQUESTS[reviewChannel])
          ? WORKSPACE_REVIEW_REQUESTS[reviewChannel]
          : undefined;
      const list = this.stagingList;
      const stagingArgs =
        channel === 'git:stage' ||
        channel === 'git:unstage' ||
        channel === 'git:workingChanges' ||
        channel === 'git:fileChange'
          ? stagingRequest(
              channel,
              req,
              this.reviewMode === 'staging' && !!list,
            )
          : undefined;
      const mode = await this.getRuntimeMode();
      this.requireActive();
      if (
        this.disposableWorkspaceReview &&
        (channel === 'diff:query' || channel === 'diff:fileQuery')
      ) {
        if (!combined) throw reviewUnavailable();
        try {
          await this.requireEventRegistration();
          if (!this.combined.owns(combined) || !this.feedRegistered)
            throw reviewUnavailable();
          const reply = await tauriInvoke<unknown>(
            DEV_SHELL_BRIDGE_COMMANDS.invoke,
            {
              request: combined,
            },
          );
          this.requireActive();
          const value = this.combined.accept(combined, reply);
          if (!value) throw reviewUnavailable();
          return value as CommandRes<C>;
        } catch {
          if (this.combined.owns(combined)) this.combined.clear();
          throw reviewUnavailable();
        }
      }
      if (this.disposableWorkspaceReview && registrationCall) {
        if (registration === undefined) throw unavailableCapability();
        await this.requireEventRegistration();
        const result = await tauriInvoke<CommandRes<C>>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          { request: { channel, payload: registration } },
        );
        this.requireActive();
        return result;
      }
      if (this.disposableWorkspaceReview && channel.startsWith('github:')) {
        if (!offlineChannel || !validOfflineRequest)
          throw unavailableCapability();
        return (await this.invokeOfflineGithub(
          offlineChannel,
        )) as CommandRes<C>;
      }
      if (this.disposableWorkspaceReview && reviewChannel) {
        return (await this.invokeWorkspaceReview(
          reviewChannel,
          snapshot,
        )) as CommandRes<C>;
      }
      if (this.reviewMode === 'staging' && stagingArgs) {
        await this.requireEventRegistration();
        return await this.invokeStaging(channel, stagingArgs, list);
      }
      if (this.disposableWorkspaceReview && (chatRead || interrupt)) {
        if (!chatSelector) throw unavailableCapability();
        await this.requireEventRegistration();
        if (chatRead && readTicket !== this.chatReadTicket)
          throw unavailableCapability();
        const result = await tauriInvoke<CommandRes<C>>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          { request: { channel, payload: chatSelector } },
        );
        this.requireActive();
        if (chatRead && readTicket !== this.chatReadTicket)
          throw unavailableCapability();
        if (channel === 'chat:history')
          return this.readOrdinaryHistory(
            result as ChatHistory,
            listed,
          ) as CommandRes<C>;
        if (channel === 'chat:contexts:list' && Array.isArray(result)) {
          const tabs = result as CommandRes<'chat:contexts:list'>;
          if (
            !ordinaryArray(tabs, 8) ||
            !tabs.every(ordinaryTab) ||
            new Set(tabs.map((t) => t.id)).size !== tabs.length
          )
            throw unavailableCapability();
          // Never use caller-mutable rows to decide which IDs may execute.
          this.ordinaryTabs = structuredClone(tabs);
        }
        return result;
      }
      const stop =
        this.disposableFixtureChatStream &&
        interrupt &&
        chatStreamRequest(req, false);
      const chatWrite =
        this.chatEditEnabled &&
        (channel === 'chat:contexts:create' ||
          channel === 'chat:contexts:rename' ||
          channel === 'chat:contexts:close' ||
          (this.chatActionsEnabled &&
            (channel === 'chat:contexts:fork' ||
              channel === 'chat:clearContext' ||
              channel === 'chat:clear')));
      const allowed = this.reviewMode
        ? IMPORTED_READ_COMMANDS.has(channel) ||
          (this.reviewMode === 'diff'
            ? channel === 'diff:menu' ||
              channel === 'diff:query' ||
              channel === 'diff:fileQuery'
            : workbenchRequest(channel, req))
        : this.chatEnabled
          ? stop ||
            (this.disposableFixtureChatForkStream &&
              channel === 'chat:contexts:fork' &&
              chatEditRequest(channel, req) &&
              Object.getOwnPropertyDescriptor(req, 'workspaceId')?.value ===
                'dev-workspace') ||
            (chatWrite && chatEditRequest(channel, req)) ||
            IMPORTED_READ_COMMANDS.has(channel) ||
            (channel === 'settings:getEffective' && req == null) ||
            (chatRead &&
              !!req &&
              typeof req === 'object' &&
              Object.keys(req).length === 1 &&
              'workspaceId' in req &&
              Object.hasOwn(req, 'workspaceId') &&
              (req.workspaceId === 'dev-workspace' ||
                req.workspaceId === 'dev-empty'))
          : mode === 'synthetic'
            ? (this.agentSignInEnabled
                ? AGENT_SIGN_IN_COMMANDS
                : ALLOWED_COMMANDS
              ).has(channel) ||
              (this.fixtureRunsEnabled &&
                (channel === 'run:list' || channel === 'run:stop')) ||
              (this.disposableGithubReads === true &&
                (channel === 'github:findOpenPr' ||
                  channel === 'github:listWorkspacePrs')) ||
              (this.disposableFixtureKnowledgeApproval === true &&
                channel === 'knowledge:acceptProposal') ||
              (this.disposableFixtureKnowledgeRejection === true &&
                channel === 'knowledge:rejectProposal') ||
              (this.fixtureKnowledgeEnabled &&
                FIXTURE_KNOWLEDGE_COMMANDS.has(channel))
            : IMPORTED_READ_COMMANDS.has(channel) ||
              (mode === 'imported-repository-read-only' &&
                channel === 'project:getCurrentBranch');
      if (!allowed) throw unavailableCapability();
      if (
        channel === 'pty:requestClose' &&
        (!req ||
          typeof req !== 'object' ||
          Object.keys(req).length !== 1 ||
          !('ptyId' in req) ||
          typeof req.ptyId !== 'string' ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
            req.ptyId,
          ))
      ) {
        throw unavailableCapability();
      }
      if (channel === 'harness:list' && req != null)
        throw unavailableCapability();
      if (
        mode === 'synthetic' &&
        (this.reviewMode ||
          stop ||
          chatRead ||
          chatWrite ||
          channel.startsWith('workspace:') ||
          channel.startsWith('settings:') ||
          channel === 'knowledge:acceptProposal' ||
          channel === 'knowledge:rejectProposal' ||
          FIXTURE_KNOWLEDGE_COMMANDS.has(channel))
      ) {
        await this.requireEventRegistration();
      }
      const result = await tauriInvoke<CommandRes<C>>(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: { channel, payload: req ?? null },
        },
      );
      if (this.reviewMode || stop || chatRead || chatWrite)
        this.requireActive();
      return result;
    } catch (reason) {
      if (this.workspaceReviewEnabled && REGISTRATION_CALLS.has(channel))
        this.requireActive();
      throw reviveTauriError(reason);
    }
  }

  async offlineAgents(input: OfflineAgentRequest): Promise<OfflineAgentState> {
    let request: OfflineAgentRequest | undefined;
    try {
      request = offlineAgentRequest(input);
      if (!request) throw unavailableCapability();
      const previous = this.offlineLease;
      const { action } = request;
      // A new panel read supersedes its predecessor. Only cancellation can
      // interrupt an in-flight confirmation on the same pending operation.
      if (
        action !== 'read' &&
        (!previous ||
          previous.provider !== request.provider ||
          previous.revision !== request.revision ||
          previous.token !== request.token ||
          previous.pending !== (action === 'complete' || action === 'cancel') ||
          (this.offlineRequest &&
            !(
              this.offlineRequest.action === 'complete' && action === 'cancel'
            )))
      )
        throw unavailableCapability();
      this.offlineRequest = request;
      if (action === 'read') this.offlineLease = undefined;
      if (
        (await this.getRuntimeMode()) !== 'synthetic' ||
        !this.disposableWorkspaceReview ||
        this.agentSignInEnabled
      )
        throw unavailableCapability();
      await this.requireEventRegistration();
      if (this.offlineRequest !== request) throw unavailableCapability();
      const result = await tauriInvoke<unknown>(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: { channel: INTERNAL_OFFLINE_AGENTS, payload: request },
        },
      );
      this.requireActive();
      const reply = offlineAgentReply(request, result);
      if (
        this.offlineRequest !== request ||
        !reply ||
        reply.token === previous?.token ||
        ((action === 'configure' || action === 'remove') &&
          previous?.cli !== reply.cli) ||
        (action === 'disconnect' && previous?.configured !== reply.configured)
      )
        throw unavailableCapability();
      this.offlineLease = { ...reply };
      this.offlineRequest = undefined;
      return reply;
    } catch {
      if (request && this.offlineRequest === request) {
        this.offlineRequest = undefined;
        this.offlineLease = undefined;
      }
      throw unavailableCapability();
    }
  }

  async offlineEnvironment(
    input: OfflineEnvironmentRequest,
  ): Promise<OfflineEnvironmentState> {
    const request = offlineEnvironmentRequest(input);
    if (!request) throw unavailableCapability();
    const previous = this.environmentLease;
    const { action } = request;
    // A new read retires the old panel. Only Cancel can interrupt an
    // outstanding publication and it must identify that exact proposal.
    if (
      action !== 'read' &&
      (!previous ||
        previous.revision !== request.revision ||
        previous.token !== request.token ||
        previous.pending !== (action !== 'prepare') ||
        (this.environmentRequest &&
          !(
            this.environmentRequest.action === 'commit' && action === 'cancel'
          )))
    )
      throw unavailableCapability();

    const proposal =
      request.action === 'prepare' && previous
        ? proposedEnvironment(previous, request)
        : this.environmentProposal;
    if (
      action === 'prepare' &&
      previous &&
      proposal &&
      sameEnvironment(proposal, previous)
    )
      throw unavailableCapability();
    this.retiredEnvironment.clear();
    this.environmentRequest = request;
    if (action === 'read') this.environmentLease = undefined;
    try {
      if (
        (await this.getRuntimeMode()) !== 'synthetic' ||
        !this.disposableWorkspaceReview ||
        this.agentSignInEnabled ||
        this.fixtureDiscoveryFailed
      )
        throw unavailableCapability();
      await this.requireEventRegistration();
      if (this.environmentRequest !== request) throw unavailableCapability();
      const result = await tauriInvoke<unknown>(
        DEV_SHELL_BRIDGE_COMMANDS.invoke,
        {
          request: { channel: INTERNAL_OFFLINE_ENVIRONMENT, payload: request },
        },
      );
      this.requireActive();
      const reply = offlineEnvironmentReply(request, result);
      const expected = action === 'commit' ? proposal : previous;
      if (
        this.environmentRequest !== request ||
        !reply ||
        this.retiredEnvironment.has(reply.token) ||
        reply.token === previous?.token ||
        (action === 'read'
          ? previous &&
            (reply.revision < previous.revision ||
              (reply.revision === previous.revision &&
                !sameEnvironment(previous, reply)))
          : !expected || !sameEnvironment(expected, reply))
      )
        throw unavailableCapability();
      // The caller owns the returned nested arrays. Never retain a mutable
      // reference to them as evidence for a later Commit or Cancel.
      this.environmentLease = structuredClone(reply);
      this.environmentProposal = action === 'prepare' ? proposal : undefined;
      this.retiredEnvironment.clear();
      this.environmentRequest = undefined;
      return reply;
    } catch {
      if (this.environmentRequest === request) {
        this.retiredEnvironment.clear();
        this.environmentRequest = undefined;
        this.environmentLease = undefined;
        this.environmentProposal = undefined;
      }
      throw unavailableCapability();
    }
  }

  private retireIntegrations(): void {
    clearTimeout(this.integrationsExpiry);
    this.retiredIntegrations.clear();
    this.integrationsRequest = undefined;
    this.integrationsLease = undefined;
    const retired = this.integrationsAbort;
    if (!this.eventDisposed) this.integrationsAbort = new AbortController();
    retired.abort();
  }

  async offlineIntegrations(
    input: OfflineIntegrationsRequest,
  ): Promise<OfflineIntegrationsState> {
    const request = offlineIntegrationsRequest(input);
    const previous = this.integrationsLease;
    if (
      !request ||
      !acceptsIntegrationAction(previous, request) ||
      this.acceptedIntegrations.size >= MAX_INTEGRATIONS_LEASES ||
      (this.integrationsRequest &&
        request.action !== 'read' &&
        !(
          this.integrationsRequest.action === 'complete' &&
          request.action === 'cancel'
        ))
    )
      throw unavailableCapability();

    // A replacement read owns the new panel. Only Cancel can supersede a
    // publication on the same pending lease.
    if (request.action === 'read') {
      clearTimeout(this.integrationsExpiry);
      this.integrationsLease = undefined;
    }
    this.integrationsRequest = request;
    this.retiredIntegrations.clear();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      if (
        (await this.getRuntimeMode()) !== 'synthetic' ||
        !this.disposableWorkspaceReview ||
        this.agentSignInEnabled ||
        this.fixtureDiscoveryFailed
      )
        throw unavailableCapability();
      await this.requireEventRegistration();
      if (this.integrationsRequest !== request) throw unavailableCapability();
      const publication = integrationPublication(request);
      if (publication !== undefined) this.integrationsSuccessor = publication;
      const result = await Promise.race([
        tauriInvoke<unknown>(DEV_SHELL_BRIDGE_COMMANDS.invoke, {
          request: { channel: INTERNAL_OFFLINE_INTEGRATIONS, payload: request },
        }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(unavailableCapability()),
            INTEGRATIONS_REQUEST_MS,
          );
        }),
      ]);
      this.requireActive();
      const before = this.integrationsSnapshot;
      const reply = offlineIntegrationsReply(request, result, before);
      if (
        this.integrationsRequest !== request ||
        !reply ||
        this.retiredIntegrations.has(reply.token) ||
        this.acceptedIntegrations.has(reply.token) ||
        (request.action === 'read' &&
          before &&
          reply.revision !== before.revision &&
          (reply.revision !== before.revision + 1 ||
            reply.status !== this.integrationsSuccessor))
      )
        throw unavailableCapability();

      clearTimeout(this.integrationsExpiry);
      if (reply.pending)
        this.integrationsExpiry = setTimeout(
          () => this.retireIntegrations(),
          INTEGRATIONS_PENDING_MS,
        );
      this.acceptedIntegrations.add(reply.token);
      this.integrationsSnapshot = this.integrationsLease = { ...reply };
      this.integrationsSuccessor = undefined;
      this.retiredIntegrations.clear();
      this.integrationsRequest = undefined;
      return reply;
    } catch {
      if (this.integrationsRequest === request) this.retireIntegrations();
      throw unavailableCapability();
    } finally {
      clearTimeout(timeout);
    }
  }

  async disconnectDisposableAgent(
    provider: DisposableAgentProvider,
  ): Promise<void> {
    this.requireActive();
    try {
      await this.getRuntimeMode();
      this.requireActive();
      if (!this.agentSignInEnabled || !isDisposableProvider(provider)) {
        throw unavailableCapability();
      }
      await tauriInvoke<void>(DEV_SHELL_BRIDGE_COMMANDS.invoke, {
        request: { channel: INTERNAL_AGENT_DISCONNECT, payload: { provider } },
      });
    } catch (reason) {
      throw reviveTauriError(reason);
    }
  }

  onEvent<K extends EventChannel>(
    event: K,
    cb: (payload: EventPayload<K>) => void,
  ): Unsubscribe {
    if (
      this.eventDisposed ||
      (this.mode !== undefined && this.mode !== 'synthetic') ||
      (this.reviewMode === 'staging'
        ? event !== 'diff:changed'
        : !!this.reviewMode || !ALLOWED_EVENTS.has(event)) ||
      (this.chatEnabled && event !== 'workspace:status') ||
      (this.agentSignInEnabled && event !== 'settings:changed') ||
      (event === 'knowledge:changed' &&
        !this.disposableFixtureKnowledgeRejection)
    ) {
      return () => undefined;
    }
    const devShellEvent = event as DevShellEventChannel | 'diff:changed';
    const listeners =
      this.eventListeners.get(devShellEvent) ??
      new Set<(payload: never) => void>();
    const listener = cb as (payload: never) => void;
    listeners.add(listener);
    this.eventListeners.set(devShellEvent, listeners);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(listener);
      if (listeners.size === 0) this.eventListeners.delete(devShellEvent);
    };
  }

  subscribeStream<S extends StreamChannel>(
    channel: S,
    arg: StreamArg<S>,
    onChunk: (chunk: StreamChunk<S>) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void> {
    try {
      this.requireActive();
    } catch (error) {
      return Promise.reject(error);
    }
    if (
      !ALLOWED_STREAMS.has(channel) &&
      channel !== 'onboarding:login' &&
      channel !== 'turn:start' &&
      channel !== 'run:start'
    ) {
      return Promise.reject(unavailableCapability());
    }

    const signal = opts?.signal;
    if (signal?.aborted) {
      return Promise.reject(new DOMException('stream aborted', 'AbortError'));
    }

    return this.startStreamAfterEventBarrier(channel, arg, onChunk, signal);
  }

  async startFixtureForkStream(
    arg: StreamArg<'turn:start'>,
    selector: FixtureForkStream,
    onChunk: (chunk: StreamChunk<'turn:start'>) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void> {
    this.requireActive();
    const fork = readForkIntent(selector);
    if (
      !this.disposableFixtureChatForkStream ||
      !fork ||
      !chatStreamRequest(arg, true, false, fork)
    )
      throw unavailableCapability();
    return this.startStreamAfterEventBarrier(
      'turn:start',
      { ...arg, attachments: [] },
      onChunk,
      opts?.signal,
      undefined,
      fork,
    );
  }

  private readOrdinaryHistory(
    result: ChatHistory & {
      ordinaryEditToken?: unknown;
      ordinaryScopeToken?: unknown;
      ordinaryClearTokens?: unknown;
      ordinaryResumeToken?: unknown;
      ordinaryResumeTokens?: unknown;
      ordinaryExampleToken?: unknown;
      ordinaryForkToken?: unknown;
      ordinaryChildTokens?: unknown;
      ordinarySendTokens?: unknown;
      ordinaryCloseTokens?: unknown;
    },
    tabs?: OrdinaryTabs,
  ): ChatHistory {
    const ids = tabs && new Set(tabs.map((tab) => tab.id));
    const allowed = new Set([
      'turns',
      'ordinaryEditToken',
      'ordinaryScopeToken',
      'ordinaryClearTokens',
      'ordinaryResumeToken',
      'ordinaryResumeTokens',
      'ordinaryExampleToken',
      'ordinaryForkToken',
      'ordinaryChildTokens',
      'ordinarySendTokens',
      'ordinaryCloseTokens',
    ]);
    if (
      !result ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(result)) ||
      !Object.hasOwn(result, 'turns') ||
      Reflect.ownKeys(result).some((k) => {
        const field = Object.getOwnPropertyDescriptor(result, k);
        return (
          typeof k !== 'string' ||
          !allowed.has(k) ||
          !field?.enumerable ||
          !('value' in field)
        );
      })
    )
      throw unavailableCapability();
    const {
      turns,
      ordinaryEditToken: editToken,
      ordinaryScopeToken: scopeToken,
      ordinaryResumeTokens: bindings,
    } = result;
    if (!ordinaryTurns(turns) || !validOrdinarySeeds(tabs ?? [], turns))
      throw unavailableCapability();
    const source = turns.find((t) => t.sessionId !== null);
    const draftOnly = new Set(
      tabs?.filter((tab) => tab.forkSession).map((tab) => tab.id),
    );
    if (source?.contextId) draftOnly.add(source.contextId);
    const example = Object.hasOwn(result, 'ordinaryExampleToken');
    const fork = Object.hasOwn(result, 'ordinaryForkToken');
    const token = example
      ? result.ordinaryExampleToken
      : fork
        ? result.ordinaryForkToken
        : undefined;
    if (
      (example || fork) &&
      (!tabs?.length ||
        !ordinaryToken(token) ||
        !Object.hasOwn(result, 'ordinaryEditToken') ||
        !Object.hasOwn(result, 'ordinaryScopeToken') ||
        !Object.hasOwn(result, 'ordinaryClearTokens') ||
        (example && (fork || tabs.length > 6 || draftOnly.size)) ||
        (fork && (!source || tabs.length >= 8)))
    )
      throw unavailableCapability();
    const history = { turns };
    if (
      Object.hasOwn(result, 'ordinaryEditToken') &&
      (!ordinaryToken(editToken) || !ordinaryToken(scopeToken))
    )
      throw unavailableCapability();
    const resumes = new Map<string, { token: string; source: string }>();
    const remember = (context: unknown, source: unknown, token: unknown) => {
      const last = turns.filter((row) => row.contextId === context).at(-1);
      if (
        !chatUuid(context) ||
        !ids?.has(context) ||
        resumes.has(context) ||
        !ordinaryToken(token) ||
        last?.workspaceId !== REVIEW_WORKSPACE ||
        last.status !== 'interrupted' ||
        !chatUuid(source) ||
        last.id !== source ||
        last.sessionId !== null ||
        last.mode !== 'default' ||
        last.model != null ||
        last.harness != null
      )
        throw unavailableCapability();
      resumes.set(context, { token, source });
    };
    if (Object.hasOwn(result, 'ordinaryResumeToken')) {
      if (ids?.size !== 1) throw unavailableCapability();
      const last = turns.at(-1);
      remember(last?.contextId, last?.id, result.ordinaryResumeToken);
    }
    if (Object.hasOwn(result, 'ordinaryResumeTokens')) {
      if (
        !ids ||
        (ids.size <= 1 &&
          !(
            Object.hasOwn(result, 'ordinarySendTokens') &&
            !Object.hasOwn(result, 'ordinaryEditToken')
          )) ||
        !ordinaryArray(bindings, 8) ||
        bindings.length > ids.size
      )
        throw unavailableCapability();
      for (const binding of bindings) {
        if (!ordinaryFields(binding, ['contextId', 'sourceTurnId', 'token']))
          throw unavailableCapability();
        const { contextId, sourceTurnId, token } = binding as Record<
          string,
          unknown
        >;
        remember(contextId, sourceTurnId, token);
      }
    }
    const scoped = Object.hasOwn(result, 'ordinarySendTokens');
    const live = scoped && !Object.hasOwn(result, 'ordinaryEditToken');
    const active = turns.filter((t) => t.status === 'streaming');
    if (
      scoped &&
      (!ids?.size ||
        !ordinaryToken(scopeToken) ||
        !Object.hasOwn(result, 'ordinaryClearTokens') ||
        active.length > 2 ||
        (!live && active.length) ||
        turns.some(
          (t) =>
            !t.contextId ||
            !ids.has(t.contextId) ||
            t.workspaceId !== REVIEW_WORKSPACE,
        ) ||
        active.some(
          (t) =>
            turns.filter((row) => row.contextId === t.contextId).at(-1) !== t,
        ) ||
        (live &&
          (!ordinaryArray(result.ordinaryClearTokens, 0) ||
            (active.length === 2 &&
              Object.hasOwn(result, 'ordinaryChildTokens')))))
    )
      throw unavailableCapability();
    const reserved = [
      ...(live ? [] : [editToken]),
      scopeToken,
      ...Array.from(resumes.values(), (r) => r.token),
      ...(example || fork ? [token] : []),
    ];
    const clears =
      !live && Object.hasOwn(result, 'ordinaryClearTokens')
        ? readClearBindings(result.ordinaryClearTokens, ids, turns, reserved)
        : new Map<string | null, string>();
    let children: ChildBindings = new Map();
    if (Object.hasOwn(result, 'ordinaryChildTokens')) {
      if (!tabs || example || !Object.hasOwn(result, 'ordinaryClearTokens'))
        throw unavailableCapability();
      children = readChildBindings(
        result.ordinaryChildTokens,
        tabs,
        turns,
        resumes,
        [...reserved, ...clears.values()],
        scoped,
        live,
      );
    }
    const occupied = live ? Math.max(1, active.length) : 0;
    const sends = scoped ? new Map<string, string>() : undefined;
    const closes = new Map<string, { turnId: string; token: string }>();
    const used = new Set([...reserved, ...clears.values()]);
    for (const actions of children.values())
      for (const grant of actions.values()) used.add(grant.token);
    if (
      scoped &&
      (new Set(reserved).size !== reserved.length ||
        !reserved.every(ordinaryToken))
    )
      throw unavailableCapability();
    const grantFor = (item: unknown, close: boolean) => {
      if (
        !ordinaryFields(
          item,
          close ? ['contextId', 'token', 'turnId'] : ['contextId', 'token'],
        )
      )
        throw unavailableCapability();
      const { contextId, token, turnId } = item as Record<string, unknown>;
      const last = turns.filter((t) => t.contextId === contextId).at(-1);
      if (
        !chatUuid(contextId) ||
        !ids?.has(contextId) ||
        draftOnly.has(contextId) ||
        (!close && children.has(contextId)) ||
        last?.status === 'streaming' ||
        !ordinaryToken(token) ||
        used.has(token)
      )
        throw unavailableCapability();
      used.add(token);
      if (close) {
        if (!chatUuid(turnId) || last?.id !== turnId || closes.has(contextId))
          throw unavailableCapability();
        closes.set(contextId, { turnId, token });
      } else {
        if (!sends || sends.has(contextId)) throw unavailableCapability();
        sends.set(contextId, token);
      }
    };
    if (scoped) {
      if (!ordinaryArray(result.ordinarySendTokens, occupied === 2 ? 0 : 8))
        throw unavailableCapability();
      for (const binding of result.ordinarySendTokens) grantFor(binding, false);
      for (const id of resumes.keys())
        if (!sends?.has(id)) throw unavailableCapability();
    }
    if (Object.hasOwn(result, 'ordinaryCloseTokens')) {
      if (!live || !ordinaryArray(result.ordinaryCloseTokens, 1))
        throw unavailableCapability();
      for (const binding of result.ordinaryCloseTokens) grantFor(binding, true);
    }
    if (ids?.size && ids.size <= 8 && [...ids].every(chatUuid)) {
      if (ordinaryToken(scopeToken) && (live || ordinaryToken(editToken)))
        this.ordinaryScopes.set(history, scopeToken);
      // The running peer may have spent its seed, so compare its stable
      // membership against its original grant rather than projected handles.
      const firstMembers = new Map<string, string>();
      if (scoped && source && tabs) {
        for (const tab of tabs) {
          if (
            permitsFirst(children.get(tab.id)?.get('first')) ||
            (live && this.firstOwners.has(tab.id))
          ) {
            firstMembers.set(
              tab.id,
              JSON.stringify([
                scopeToken,
                source.id,
                source.contextId,
                source.sessionId,
                tab.workspaceId,
                tab.id,
                tab.position,
                tab.createdAt,
              ]),
            );
          }
        }
      }
      this.ordinaryRead = {
        history,
        firstMembers,
        ids,
        clears,
        resumes,
        draftOnly,
        children,
        sends,
        closes,
        occupied,
        append:
          tabs && ordinaryToken(token)
            ? { tabs, token, source: source && structuredClone(source) }
            : undefined,
        editToken: typeof editToken === 'string' ? editToken : undefined,
      };
    }
    return history;
  }

  ordinaryExampleFor(history: ChatHistory): OrdinaryAppend | undefined {
    return this.bindOrdinaryAppend(history);
  }

  ordinaryForkFor(
    history: ChatHistory,
    contextId: string,
    turnId: string,
  ): OrdinaryAppend | undefined {
    if (!chatUuid(contextId) || !chatUuid(turnId)) return;
    return this.bindOrdinaryAppend(history, { contextId, turnId });
  }

  private bindOrdinaryAppend(
    history: ChatHistory,
    target?: { contextId: string; turnId: string },
  ): OrdinaryAppend | undefined {
    const read = this.ordinaryRead;
    if (
      !read?.append ||
      history !== read.history ||
      !this.disposableWorkspaceReview
    )
      return;
    const { tabs, token, source } = read.append;
    if (
      target?.contextId !== source?.contextId ||
      target?.turnId !== source?.id
    )
      return;
    const workspaceId = REVIEW_WORKSPACE;
    const request = source
      ? {
          channel: 'chat:contexts:fork',
          payload: { workspaceId, turnId: source.id },
          ordinaryForkToken: token,
        }
      : {
          channel: 'chat:contexts:create',
          payload: { workspaceId },
          ordinaryExampleToken: token,
        };
    return async (...args: unknown[]) => {
      this.requireActive();
      if (
        args.length ||
        this.ordinaryRead !== read ||
        !this.disposableWorkspaceReview
      )
        throw unavailableCapability();
      this.ordinaryRead = undefined;
      const ticket = this.chatReadTicket;
      try {
        await this.requireEventRegistration();
        this.requireActive();
        if (
          !ticket ||
          ticket !== this.chatReadTicket ||
          !this.disposableWorkspaceReview
        )
          throw unavailableCapability();
        const created = await tauriInvoke<OrdinaryTabs[number]>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          { request },
        );
        this.requireActive();
        if (
          ticket !== this.chatReadTicket ||
          !this.disposableWorkspaceReview ||
          !ordinaryTab(created) ||
          !validOrdinaryAppend(created, tabs, source)
        )
          throw unavailableCapability();
        return created;
      } catch (reason) {
        throw reviveTauriError(reason);
      }
    };
  }

  ordinaryClearFor(
    history: ChatHistory,
    target: OrdinaryClearTarget,
  ): OrdinaryClear | undefined {
    const read = this.ordinaryRead;
    if (
      !read ||
      read.history !== history ||
      !this.disposableWorkspaceReview ||
      !target
    )
      return;
    let contextId: string | null = null;
    if (!exactFields(target, { scope: 'workspace' })) {
      const id: unknown = Object.getOwnPropertyDescriptor(
        target,
        'contextId',
      )?.value;
      if (
        !chatUuid(id) ||
        !exactFields(target, { scope: 'context', contextId: id })
      )
        return;
      contextId = id;
    }
    const ordinaryClearToken = read.clears.get(contextId);
    if (!ordinaryClearToken) return;
    const channel = contextId === null ? 'chat:clear' : 'chat:clearContext';
    const payload =
      contextId === null
        ? { workspaceId: REVIEW_WORKSPACE }
        : { workspaceId: REVIEW_WORKSPACE, contextId };
    return async (...args: unknown[]) => {
      this.requireActive();
      if (
        args.length ||
        read !== this.ordinaryRead ||
        !this.disposableWorkspaceReview
      )
        throw unavailableCapability();
      // Spend every action on this read before registering the event feed.
      this.ordinaryRead = undefined;
      const ticket = this.chatReadTicket;
      try {
        await this.requireEventRegistration();
        this.requireActive();
        if (
          !ticket ||
          ticket !== this.chatReadTicket ||
          !this.disposableWorkspaceReview
        )
          throw unavailableCapability();
        const result = await tauriInvoke<unknown>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          { request: { channel, payload, ordinaryClearToken } },
        );
        this.requireActive();
        if (ticket !== this.chatReadTicket || result != null)
          throw unavailableCapability();
      } catch (reason) {
        throw reviveTauriError(reason);
      }
    };
  }

  ordinaryScopeChanged(history: ChatHistory, previous: ChatHistory) {
    return (
      !this.disposableWorkspaceReview ||
      this.ordinaryRead?.history !== history ||
      !this.ordinaryScopes.has(history) ||
      this.ordinaryScopes.get(previous) !== this.ordinaryScopes.get(history)
    );
  }

  ordinaryCloseFor(
    history: ChatHistory,
    previous: ChatHistory,
    contextId: string,
    turnId: string,
  ): OrdinaryTabEdit | undefined {
    const read = this.ordinaryRead;
    const grant = read?.closes?.get(contextId);
    if (
      !read ||
      history !== read.history ||
      !grant ||
      grant.turnId !== turnId ||
      this.ordinaryScopeChanged(history, previous)
    )
      return;
    return this.bindEdit(grant.token, contextId);
  }

  ordinaryEditFor(
    history: ChatHistory,
    previous?: ChatHistory,
  ): OrdinaryTabEdit | undefined {
    const read = this.ordinaryRead;
    if (
      !read?.editToken ||
      history !== read.history ||
      !this.ordinaryScopes.has(history) ||
      (previous !== undefined &&
        this.ordinaryScopes.get(history) !==
          this.ordinaryScopes.get(previous)) ||
      !this.disposableWorkspaceReview
    )
      return undefined;
    return this.bindEdit(read.editToken);
  }

  private bindEdit(
    token: string,
    closeTarget?: string,
  ): OrdinaryTabEdit | undefined {
    const read = this.ordinaryRead;
    if (!read) return;
    return async (channel, arg) => {
      this.requireActive();
      if (
        this.ordinaryRead !== read ||
        !this.disposableWorkspaceReview ||
        (channel !== 'chat:contexts:create' &&
          channel !== 'chat:contexts:rename' &&
          channel !== 'chat:contexts:close') ||
        !chatEditRequest(channel, arg) ||
        (closeTarget !== undefined &&
          (channel !== 'chat:contexts:close' ||
            !('contextId' in arg) ||
            arg.contextId !== closeTarget))
      )
        throw unavailableCapability();
      const payload = { ...arg };
      if (
        'workspaceId' in payload
          ? payload.workspaceId !== REVIEW_WORKSPACE || read.ids.size >= 8
          : !read.ids.has(payload.contextId)
      )
        throw unavailableCapability();
      // Reserve synchronously before the event barrier. A new read supersedes
      // this request, even if it returned exactly the same tabs.
      this.ordinaryRead = undefined;
      const ticket = this.chatReadTicket;
      try {
        await this.requireEventRegistration();
        this.requireActive();
        if (
          !ticket ||
          ticket !== this.chatReadTicket ||
          !this.disposableWorkspaceReview
        )
          throw unavailableCapability();
        const result = await tauriInvoke<CommandRes<typeof channel>>(
          DEV_SHELL_BRIDGE_COMMANDS.invoke,
          { request: { channel, payload, ordinaryEditToken: token } },
        );
        this.requireActive();
        if (ticket !== this.chatReadTicket) throw unavailableCapability();
        return result;
      } catch (reason) {
        throw reviveTauriError(reason);
      }
    };
  }

  private childAction(contextId: string, intent: ChildIntent) {
    const read = this.ordinaryRead;
    const action = read?.children.get(contextId)?.get(intent);
    if (!read || !action || this.firstOwners.size >= 2) return undefined;
    for (const [peer, owner] of this.firstOwners) {
      if (peer === contextId || action.token === owner.binding.token)
        return undefined;
      if (intent !== 'first') {
        if (!action.paired || !permitsEstablished(owner.binding))
          return undefined;
        continue;
      }
      // Both the original and current permissions must include these
      // same two contexts on the same feed and example, in either order.
      if (
        !permitsFirst(action) ||
        !permitsFirst(owner.binding) ||
        ![peer, contextId].every(
          (id) =>
            owner.members.has(id) &&
            owner.members.get(id) === read.firstMembers.get(id),
        )
      )
        return undefined;
    }
    return action;
  }

  private childPermission(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ) {
    const read = this.ordinaryRead;
    if (
      this.disposableWorkspaceReview &&
      !this.disposableFixtureChat &&
      read?.sends &&
      read.history === history &&
      read.occupied < 2
    )
      return this.childAction(contextId, intent);
    return undefined;
  }

  ordinaryChildOrdinaryOnlyFor(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean {
    return (
      this.childPermission(history, contextId, intent)?.ordinaryOnly === true
    );
  }

  ordinaryChildFirstWithEstablishedFor(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean {
    return (
      this.childPermission(history, contextId, intent)?.firstWithEstablished ===
      true
    );
  }

  ordinaryChildFirstWithFirstFor(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean {
    return (
      this.childPermission(history, contextId, intent)?.firstWithFirst === true
    );
  }

  ordinaryChildFirstWithFirstAndEstablishedFor(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean {
    return (
      this.childPermission(history, contextId, intent)
        ?.firstWithFirstAndEstablished === true
    );
  }

  ordinaryChildPairedFor(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): boolean {
    return this.childPermission(history, contextId, intent)?.paired === true;
  }

  ordinaryChildFor(
    history: ChatHistory,
    contextId: string,
    intent: ChildIntent,
  ): ChildStart | undefined {
    const read = this.ordinaryRead;
    if (
      !read ||
      read.history !== history ||
      !this.disposableWorkspaceReview ||
      this.disposableFixtureChat
    )
      return undefined;
    const binding = this.childAction(contextId, intent);
    if (!binding) return undefined;
    return async (arg, onChunk, opts) => {
      this.requireActive();
      if (
        this.ordinaryRead?.history !== history ||
        this.childAction(contextId, intent) !== binding ||
        !this.disposableWorkspaceReview ||
        !chatStreamRequest(arg, true, intent === 'resume') ||
        arg.workspaceId !== REVIEW_WORKSPACE ||
        arg.contextId !== contextId ||
        arg.sessionId !== null ||
        !ordinaryArray(arg.attachments, 0)
      )
        throw unavailableCapability();
      if (intent === 'first')
        this.firstOwners.set(contextId, {
          binding,
          members: read.firstMembers,
        });
      try {
        await this.startStreamAfterEventBarrier(
          'turn:start',
          {
            workspaceId: REVIEW_WORKSPACE,
            contextId,
            sessionId: null,
            attachments: [],
            prompt: arg.prompt,
          },
          onChunk,
          opts?.signal,
          binding.source,
          undefined,
          undefined,
          binding.token,
        );
      } finally {
        if (this.firstOwners.get(contextId)?.binding === binding)
          this.firstOwners.delete(contextId);
        // A live read during the stream can carry new sibling grants.
        // Retire those starts on release too, leaving any in-flight
        // confirmation able to check its scope and exact close binding.
        const current = this.ordinaryRead;
        if (current?.history === history) this.ordinaryRead = undefined;
        else if (
          intent === 'first' &&
          current?.occupied &&
          current.firstMembers.has(contextId)
        ) {
          current.children.clear();
          current.sends?.clear();
          current.resumes.clear();
        }
      }
    };
  }

  ordinarySendFor(
    history: ChatHistory,
    contextId: string,
  ): ChildStart | undefined {
    const read = this.ordinaryRead;
    const token = read?.sends?.get(contextId);
    if (
      !read ||
      !token ||
      history !== read.history ||
      !this.disposableWorkspaceReview ||
      this.disposableFixtureChat
    )
      return;
    return async (arg, push, opts) => {
      this.requireActive();
      if (
        this.ordinaryRead?.history !== history ||
        this.ordinaryRead.sends?.get(contextId) !== token ||
        !this.disposableWorkspaceReview ||
        !chatStreamRequest(arg, true) ||
        arg.workspaceId !== REVIEW_WORKSPACE ||
        arg.contextId !== contextId ||
        arg.sessionId !== null ||
        !ordinaryArray(arg.attachments, 0)
      )
        throw unavailableCapability();
      return this.startStreamAfterEventBarrier(
        'turn:start',
        {
          workspaceId: REVIEW_WORKSPACE,
          contextId,
          sessionId: null,
          prompt: arg.prompt,
          attachments: [],
        },
        push,
        opts?.signal,
        undefined,
        undefined,
        undefined,
        undefined,
        token,
      ).catch((failure: unknown) => {
        // An uncertain delivery retires unspent grants from this read only.
        if (this.ordinaryRead?.history === history)
          this.ordinaryRead = undefined;
        throw failure;
      });
    };
  }

  ordinaryResumeFor(
    history: ChatHistory,
    contextId?: string,
  ): NonNullable<OrdinaryChatTransport['resumeFixtureChat']> | undefined {
    const read = this.ordinaryRead;
    if (!read || history !== read.history || !this.disposableWorkspaceReview)
      return undefined;
    const context =
      contextId ??
      (read.ids.size === 1 ? history.turns.at(-1)?.contextId : undefined);
    if (!context) return undefined;
    const binding = read.resumes.get(context);
    if (!binding) return undefined;
    return async (arg, source, onChunk, opts) => {
      this.requireActive();
      if (
        this.ordinaryRead?.history !== history ||
        this.ordinaryRead.resumes.get(context) !== binding ||
        !this.disposableWorkspaceReview ||
        source !== binding.source ||
        !chatStreamRequest(arg, true, true) ||
        arg.workspaceId !== REVIEW_WORKSPACE ||
        arg.contextId !== context ||
        arg.sessionId !== null
      )
        throw unavailableCapability();
      return this.startStreamAfterEventBarrier(
        'turn:start',
        {
          workspaceId: REVIEW_WORKSPACE,
          contextId: context,
          sessionId: null,
          prompt: RESUME_PROMPT,
          attachments: [],
        },
        onChunk,
        opts?.signal,
        source,
        undefined,
        binding.token,
      ).catch((failure: unknown) => {
        // An uncertain delivery retires unspent grants from this read only.
        if (this.ordinaryRead?.history === history)
          this.ordinaryRead = undefined;
        throw failure;
      });
    };
  }

  async resumeFixtureChat(
    arg: StreamArg<'turn:start'>,
    resumeSourceTurnId: string,
    onChunk: (chunk: StreamChunk<'turn:start'>) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void> {
    this.requireActive();
    if (
      !this.disposableFixtureChatResume ||
      !chatUuid(resumeSourceTurnId) ||
      !chatStreamRequest(arg, true, true)
    )
      throw unavailableCapability();
    // Snapshot scalar fields before waiting for feed registration.
    return this.startStreamAfterEventBarrier(
      'turn:start',
      { ...arg, attachments: [] },
      onChunk,
      opts?.signal,
      resumeSourceTurnId,
    );
  }

  private async startStreamAfterEventBarrier<S extends StreamChannel>(
    channel: S,
    arg: StreamArg<S>,
    onChunk: (chunk: StreamChunk<S>) => void,
    signal?: AbortSignal,
    resumeSourceTurnId?: string,
    forkStream?: FixtureForkStream,
    ordinaryResumeToken?: string,
    ordinaryChildToken?: string,
    ordinarySendToken?: string,
  ): Promise<void> {
    const read = this.ordinaryRead;
    const ticket = this.chatReadTicket;
    let scoped = false;
    if (channel === 'turn:start') {
      if (
        !chatStreamRequest(
          arg,
          true,
          resumeSourceTurnId !== undefined,
          forkStream,
        )
      )
        throw unavailableCapability();
      // Snapshot only validated scalars and recreate the empty array. The
      // native stream receives no references retained by the caller.
      arg = { ...arg, attachments: [] };
      this.ordinaryTabs = undefined;
      const context = 'contextId' in arg && arg.contextId;
      // A paired key is meaningful only for this exact child action. No
      // caller-supplied intent, session or public projection can qualify it.
      const actions =
        context && ordinaryChildToken !== undefined
          ? read?.children.get(context)
          : undefined;
      const child = resumeSourceTurnId
        ? actions?.get('resume')
        : (actions?.get('send') ?? actions?.get('first'));
      const shared =
        child &&
        (child.paired ||
          child.ordinaryOnly ||
          permitsEstablished(child) ||
          permitsFirst(child));
      scoped = !!read?.sends && (ordinaryChildToken === undefined || !!shared);
      if (scoped && read?.sends) {
        if (
          !context ||
          read.occupied >= 2 ||
          (shared
            ? child.token !== ordinaryChildToken
            : !read.sends.has(context) ||
              (ordinaryResumeToken !== undefined
                ? read.resumes.get(context)?.token !== ordinaryResumeToken
                : read.sends.get(context) !== ordinarySendToken))
        )
          throw unavailableCapability();
        // Rotate the read object to expire all exclusive callbacks immediately.
        // A distinct tab can still spend its own one-use grant before the first delta.
        read.sends.delete(context);
        read.resumes.delete(context);
        this.ordinaryRead =
          read.occupied === 0
            ? {
                ...read,
                occupied: 1,
                append: undefined,
                editToken: undefined,
                clears: new Map(),
                // Keep the initiating read intact for dispatch below. Only
                // unspent siblings retain their exact paired callbacks.
                children: new Map(
                  [...read.children].filter(
                    ([id, actions]) =>
                      id !== context && actions.get('send')?.paired,
                  ),
                ),
                closes: undefined,
              }
            : undefined;
        // The established-child rotation above is shared with T52. Only
        // a plain Send/Resume can retain an unspent first grant. Starting
        // a first message retires every child action until fresh readback.
        if (this.ordinaryRead) {
          if (child?.ordinaryOnly) this.ordinaryRead.children.clear();
          else if (ordinaryChildToken === undefined) {
            for (const [id, grants] of read.children) {
              if (id !== context && grants.get('first')?.ordinaryOnly)
                this.ordinaryRead.children.set(id, grants);
            }
          }
        }
        // The preceding steps rotate established and legacy grants. Restore
        // only explicitly compatible first actions after an ordinary or
        // paired continuation. A first job never retains another first.
        if (
          this.ordinaryRead &&
          (ordinaryChildToken === undefined || child?.paired)
        ) {
          for (const [id, grants] of read.children) {
            if (id !== context && grants.get('first')?.firstWithEstablished)
              this.ordinaryRead.children.set(id, grants);
          }
        }
        // The pinned T52–54 rotations above decide all legacy actions.
        // Apply only the additional permission held on this exact read.
        if (this.ordinaryRead)
          retainFirstPeers(
            this.ordinaryRead.children,
            read.children,
            context,
            child,
          );
      } else {
        this.ordinaryRead = undefined;
        this.chatReadTicket = undefined;
      }
    }
    const mode = await this.getRuntimeMode();
    if (
      channel === 'turn:start' &&
      this.disposableWorkspaceReview &&
      (!read ||
        !('contextId' in arg) ||
        !arg.contextId ||
        !read.ids.has(arg.contextId) ||
        (ordinaryChildToken === undefined
          ? read.draftOnly.has(arg.contextId) ||
            read.children.has(arg.contextId)
          : !read.children.has(arg.contextId) ||
            ordinaryResumeToken !== undefined ||
            forkStream !== undefined))
    )
      throw unavailableCapability();
    const chat =
      channel === 'turn:start' &&
      (this.disposableFixtureChatStream ||
        (this.disposableWorkspaceReview &&
          'workspaceId' in arg &&
          arg.workspaceId === REVIEW_WORKSPACE)) &&
      (resumeSourceTurnId === undefined ||
        this.disposableFixtureChatResume ||
        (this.disposableWorkspaceReview &&
          (ordinaryResumeToken !== undefined ||
            ordinaryChildToken !== undefined))) &&
      (forkStream !== undefined) ===
        (this.disposableFixtureChatForkStream === true);
    if (
      mode !== 'synthetic' ||
      this.reviewMode ||
      (this.chatEnabled && !chat)
    ) {
      throw unavailableCapability();
    }
    this.requireActive();
    const provider =
      channel === 'onboarding:login' ? loginProvider(arg) : undefined;
    if (
      (this.agentSignInEnabled &&
        (provider === undefined || this.cancelAgentLogin !== undefined)) ||
      (!this.agentSignInEnabled &&
        !ALLOWED_STREAMS.has(channel) &&
        !chat &&
        !(this.fixtureRunsEnabled && channel === 'run:start'))
    ) {
      throw unavailableCapability();
    }
    if (chat || channel.startsWith('workspace:')) {
      await this.requireEventRegistration();
    }
    if (
      (ordinaryResumeToken !== undefined ||
        ordinaryChildToken !== undefined ||
        ordinarySendToken !== undefined) &&
      (!this.disposableWorkspaceReview ||
        (scoped
          ? !ticket || this.chatReadTicket !== ticket
          : this.chatReadTicket))
    )
      throw unavailableCapability();
    if (signal?.aborted) {
      throw new DOMException('stream aborted', 'AbortError');
    }
    const id = globalThis.crypto.randomUUID();
    // An ID collision must never allow one cancellation to reach its peer.
    if (scoped) {
      if (this.scopedStreams.has(id)) throw unavailableCapability();
      this.scopedStreams.add(id);
    }

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let cancelled = false;
      let receivedOutcome = false;
      let startAcknowledged = false;

      const settle = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        if (this.cancelAgentLogin === onAbort)
          this.cancelAgentLogin = undefined;
        this.cancelFixtureStreams.delete(onAbort);
        signal?.removeEventListener('abort', onAbort);
        if (error === undefined) resolve();
        else reject(error);
      };

      const cancelProducer = (): Promise<unknown> =>
        tauriInvoke<unknown>(DEV_SHELL_BRIDGE_COMMANDS.streamCancel, {
          request: { id },
        });

      const close = (reason: Error): void => {
        if (settled || cancelled) return;
        cancelled = true;
        if (provider !== undefined) {
          // Dispatch during pagehide when possible. If start is still in flight,
          // retry that exact stream ID after native acknowledges registration.
          const firstCancel = cancelProducer();
          const cancellation = startAcknowledged
            ? firstCancel
            : Promise.all([
                firstCancel,
                Promise.resolve().then(() => started),
              ]).then(([cancelled]) =>
                cancelled === true ? true : cancelProducer(),
              );
          void cancellation.then(
            (cancelled) =>
              settle(cancelled === true ? reason : loginStatusUnavailable()),
            () => settle(loginStatusUnavailable()),
          );
        } else if (chat) {
          void cancelProducer().catch(() => undefined);
          settle(reason);
        } else if (channel === 'run:start') {
          const firstCancel = cancelProducer();
          const cancellation = startAcknowledged
            ? firstCancel
            : Promise.all([firstCancel, started]).then(([removed]) =>
                removed === true ? true : cancelProducer(),
              );
          void cancellation.then(
            () => settle(reason),
            () => settle(reason),
          );
        } else {
          void cancelProducer().catch(() => undefined);
          settle(reason);
        }
      };
      const onAbort = (): void =>
        close(new DOMException('stream aborted', 'AbortError'));

      const frames = new Channel<StreamFrame<StreamChunk<S>>>((frame) => {
        if (settled || cancelled) return;
        if (provider !== undefined && !isLoginFrame(frame)) {
          close(loginStatusUnavailable());
          return;
        }
        if (frame.t === 'end') {
          settle(
            provider !== undefined && !receivedOutcome
              ? loginStatusUnavailable()
              : undefined,
          );
          return;
        }
        if (frame.t === 'error') {
          settle(
            provider === undefined
              ? reviveTauriError(frame.error)
              : loginStatusUnavailable(),
          );
          return;
        }
        try {
          if (provider !== undefined) {
            if (receivedOutcome || !isLoginOutcome(frame.chunk, provider)) {
              throw new Error('Invalid agent sign-in result.');
            }
            receivedOutcome = true;
          }
          onChunk(frame.chunk);
        } catch {
          close(
            provider === undefined
              ? new AppError('internal', 'stream consumer failed')
              : loginStatusUnavailable(),
          );
        }
      });

      signal?.addEventListener('abort', onAbort, { once: true });
      if (provider !== undefined) this.cancelAgentLogin = onAbort;
      if (chat || channel === 'run:start')
        this.cancelFixtureStreams.add(onAbort);
      const started = tauriInvoke<void>(DEV_SHELL_BRIDGE_COMMANDS.streamStart, {
        request: {
          id,
          channel,
          arg,
          ...(forkStream ? { forkStream } : {}),
          ...(resumeSourceTurnId === undefined ? {} : { resumeSourceTurnId }),
          ...(ordinaryResumeToken === undefined ? {} : { ordinaryResumeToken }),
          ...(ordinaryChildToken === undefined ? {} : { ordinaryChildToken }),
          ...(ordinarySendToken === undefined ? {} : { ordinarySendToken }),
        },
        onEvent: frames,
      });
      void started.then(
        () => {
          startAcknowledged = true;
          if (chat && cancelled) void cancelProducer().catch(() => undefined);
        },
        (reason: unknown) => {
          if (!cancelled)
            settle(
              provider === undefined
                ? reviveTauriError(reason)
                : loginStatusUnavailable(),
            );
        },
      );
    }).finally(() => {
      if (scoped) this.scopedStreams.delete(id);
    });
  }

  getPathForFile(_file: File): string {
    throw new AppError(
      'conflict',
      'File paths are unavailable in the Tauri development shell.',
    );
  }
}

export function createTauriRendererTransport(): TauriRendererTransport {
  return new TauriRendererTransport();
}
