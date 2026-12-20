import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { CommandChannel, CommandRes } from '@shared/ipc';
import type { HarnessId } from '@shared/harness';
import {
  CLAUDE_AUTO_COMPACT_WINDOWS,
  type ProjectSettingsSnapshot,
  type SettingsIssue,
  type WritableSettingLayer,
} from '@shared/settings';
import { sql } from 'kysely';
import type { AppDatabase } from '../db/openAtPath';
import { ProjectsRepo } from '../db/repos/projects';
import { ProjectSettingsRepo } from '../db/repos/projectSettings';
import { AppError } from '../error';
import { effectiveWithProvenance } from '../settings/provenance';
import { EffectiveSettingsSchema } from '../settings/schema';
import type { OfflineKnowledgeSettings } from './devShellKnowledge';
import {
  isRegistrationProjectId,
  type DevShellProjectRegistration,
} from './devShellProjectRegistration';
import { DEV_SHELL_PROJECT_ID } from './devShellWorkspace';

export const DEV_SHELL_SETTINGS_ROUTES = [
  'settings:getEffective',
  'settings:getProvenance',
  'settings:getIssues',
  'settings:set',
  'settings:getProject',
  'settings:setProject',
  'settings:setProjectLayer',
] as const satisfies readonly CommandChannel[];

export type DevShellSettingsRoute = (typeof DEV_SHELL_SETTINGS_ROUTES)[number];

const SLOT_FILES = {
  user: ['.tauri-settings-user-a', '.tauri-settings-user-b'],
  'project-local': ['.tauri-settings-local-a', '.tauri-settings-local-b'],
} as const;

export const DEV_SHELL_SETTINGS_FILES = [
  ...SLOT_FILES.user,
  ...SLOT_FILES['project-local'],
] as const;
export const DEV_SHELL_REGISTERED_SETTINGS_FILES = [
  '.tauri-settings-registered-local-a',
  '.tauri-settings-registered-local-b',
] as const;

type FileLayer = keyof typeof SLOT_FILES;
type LayerObject = Record<string, unknown>;

const ARCHIVE_POLICY = 'git.deleteWorktreeOnArchive';
const DELEGATION_FIELDS = [
  'delegation.bulkReader.minLines',
  'delegation.bulkReader.provider',
  'delegation.codeWriter.provider',
] as const;
const KNOWLEDGE_FIELDS = [
  'knowledge.enabled',
  'knowledge.search.enabled',
  'knowledge.search.provider',
] as const;
const KNOWLEDGE_LIMIT = 'knowledge.search.max_results';
const ALLOWED_FIELDS: Record<WritableSettingLayer, readonly string[]> = {
  user: [
    'appearance.theme',
    'notifications.enabled',
    'notifications.onTurnComplete',
    'notifications.onError',
    'notifications.onNeedsAttention',
    'notifications.completionSound',
    'agent.defaultHarness',
    'agent.mode',
    'agent.claudeAutoCompactWindow',
    'agent.idleWatchdogMinutes',
    'agent.claudeCodeIdleWatchdogMinutes',
    'agent.codexIdleWatchdogMinutes',
    'agent.planTurnWatchdogMinutes',
    'git.branchPrefix',
    'git.mergeStrategy',
    ARCHIVE_POLICY,
  ],
  'project-shared': [
    ...DELEGATION_FIELDS,
    'scripts.run_mode',
    'knowledge.inject_context',
    'knowledge.extract_after_turn',
    KNOWLEDGE_LIMIT,
    'jira.projectKeys',
    'jira.statusColors',
    'jira.customFields',
  ],
  'project-local': DELEGATION_FIELDS,
};

// The shared limit predates the fixture. Only the seed project in an
// authenticated Knowledge session gets the other keys and local overrides.
const KNOWLEDGE_PROJECT_FIELDS = {
  'project-shared': [...ALLOWED_FIELDS['project-shared'], ...KNOWLEDGE_FIELDS],
  'project-local': [
    ...ALLOWED_FIELDS['project-local'],
    ...KNOWLEDGE_FIELDS,
    KNOWLEDGE_LIMIT,
  ],
};

function allowedFields(layer: WritableSettingLayer, knowledge: boolean) {
  return knowledge && layer !== 'user'
    ? KNOWLEDGE_PROJECT_FIELDS[layer]
    : ALLOWED_FIELDS[layer];
}

const OPTIONAL_USER_FIELDS = [
  'agent.claudeCodeIdleWatchdogMinutes',
  'agent.codexIdleWatchdogMinutes',
] as const;
const MAX_LAYER_BYTES = 48 * 1024;
const MAX_SLOT_BYTES = MAX_LAYER_BYTES + 256;
const INVALID_LAYER = 'The disposable settings layer is invalid.';
const ISSUE_SOURCE: Record<WritableSettingLayer, string> = {
  user: '/synthetic/settings/User',
  'project-shared': '/synthetic/settings/Project shared',
  'project-local': '/synthetic/settings/Project local',
};

// Darwin exports O_NOFOLLOW_ANY in <sys/fcntl.h>, but Node does not expose it.
// The supported macOS runtime uses it to pin the slot without following any
// symbolic link in the path at open time.
const OPEN_WITHOUT_SYMLINKS =
  process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;

interface Pin {
  path: string;
  identity: BigIntStats;
}

interface Slot extends Pin {
  file: FileHandle;
}

type SlotPair = readonly [Slot, Slot];

interface FileLayerScope {
  layer: FileLayer;
  slots: SlotPair;
  projectId?: string;
}

type SettingsSlots = Record<FileLayer, SlotPair> & {
  registeredLocal?: SlotPair;
};

interface StoredLayer {
  value: LayerObject;
  issue?: SettingsIssue;
}

interface SlotRecord {
  sequence: number;
  contents: LayerObject;
  projectId?: string;
}

type LoadedFileLayer = StoredLayer & { sequence: number; index: 0 | 1 };

interface SettingsOptions {
  runtimeProfileRoot: string;
  database: AppDatabase;
  fixtureKnowledge?: true;
  generation?: number;
  registration?: Pick<
    DevShellProjectRegistration,
    'owns' | 'withActiveProject' | 'checkOwner'
  >;
  emitChanged(): void;
}

function invalidRequest(): AppError {
  return new AppError('invalid_input', 'Invalid disposable settings request.');
}

function unavailable(): AppError {
  return new AppError('conflict', 'Disposable settings are unavailable.');
}

function invalidLayer(layer: WritableSettingLayer): StoredLayer {
  return {
    value: {},
    issue: { file: ISSUE_SOURCE[layer], message: INVALID_LAYER },
  };
}

function isRecord(value: unknown): value is LayerObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactRecord(
  value: unknown,
  fields: readonly string[],
): value is LayerObject {
  return (
    isRecord(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

function validLeaf(key: string, value: unknown): boolean {
  switch (key) {
    case 'git.branchPrefix':
      return (
        typeof value === 'string' &&
        value.trim() === value &&
        /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/u.test(value)
      );
    case 'agent.mode':
      return value === 'plan' || value === 'default';
    case 'agent.claudeAutoCompactWindow':
      return CLAUDE_AUTO_COMPACT_WINDOWS.some((preset) => preset === value);
    case ARCHIVE_POLICY:
    case 'knowledge.enabled':
    case 'knowledge.search.enabled':
      return typeof value === 'boolean';
    case 'knowledge.search.provider':
      return value === 'basic' || value === 'none';
    case KNOWLEDGE_LIMIT:
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= 100
      );
    case 'jira.projectKeys':
      return (
        Array.isArray(value) &&
        value.length <= 20 &&
        value.every(
          (entry: unknown) =>
            typeof entry === 'string' && entry.trim() === entry,
        )
      );
    case 'jira.statusColors':
      return (
        Array.isArray(value) &&
        value.length <= 50 &&
        value.every(
          (entry: unknown) =>
            exactRecord(entry, ['status', 'color']) &&
            typeof entry.status === 'string' &&
            !/\p{Cc}/u.test(entry.status),
        )
      );
    case 'jira.customFields':
      return (
        Array.isArray(value) &&
        value.length <= 40 &&
        value.every(
          (entry: unknown) =>
            exactRecord(entry, ['fieldId', 'label', 'section']) &&
            typeof entry.fieldId === 'string' &&
            entry.fieldId.trim() === entry.fieldId &&
            typeof entry.label === 'string' &&
            !/\p{Cc}/u.test(entry.label),
        )
      );
    default:
      return (
        typeof value === 'boolean' ||
        typeof value === 'number' ||
        typeof value === 'string'
      );
  }
}

function recognizedLeaves(
  value: unknown,
  allowed: readonly string[],
  prefix = '',
): value is LayerObject {
  return (
    isRecord(value) &&
    Object.entries(value).every(([key, child]) => {
      if (!/^[a-z][a-zA-Z0-9_]*$/u.test(key)) return false;
      const path = prefix === '' ? key : `${prefix}.${key}`;
      if (allowed.includes(path)) return validLeaf(path, child);
      return (
        allowed.some((candidate) => candidate.startsWith(`${path}.`)) &&
        recognizedLeaves(child, allowed, path)
      );
    })
  );
}

function validLayer(
  value: unknown,
  layer: WritableSettingLayer,
  knowledge: boolean,
): value is LayerObject {
  return (
    recognizedLeaves(value, allowedFields(layer, knowledge)) &&
    EffectiveSettingsSchema.safeParse(value).success &&
    Buffer.byteLength(JSON.stringify(value)) <= MAX_LAYER_BYTES
  );
}

function withLeaf(
  contents: LayerObject,
  keys: readonly string[],
  value: unknown,
): LayerObject {
  const [key, ...remaining] = keys;
  if (key === undefined) throw invalidRequest();
  const updated = { ...contents };
  if (remaining.length === 0) {
    if (value === undefined) delete updated[key];
    else updated[key] = value;
  } else {
    const current = contents[key];
    const child = withLeaf(isRecord(current) ? current : {}, remaining, value);
    if (Object.keys(child).length === 0) delete updated[key];
    else updated[key] = child;
  }
  return updated;
}

function updateLayer(
  contents: LayerObject,
  layer: WritableSettingLayer,
  key: string,
  value: unknown,
  knowledge: boolean,
): LayerObject {
  const path = key.split('.');
  const updated = withLeaf(contents, path, value);
  if (!validLayer(updated, layer, knowledge)) throw invalidRequest();
  if (value === undefined) return updated;
  // Keep only the changed, normalized leaf. Storing the effective object would
  // flatten provenance and introduce defaults into layers that never set them.
  const cooked = EffectiveSettingsSchema.parse(updated);
  const normalized = path.reduce<unknown>((object, field) => {
    return isRecord(object) ? object[field] : undefined;
  }, cooked);
  return withLeaf(updated, path, normalized);
}

function sameIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function isPrivate(entry: BigIntStats): boolean {
  const uid = process.getuid?.();
  return (
    uid !== undefined &&
    entry.uid === BigInt(uid) &&
    (entry.mode & 0o077n) === 0n
  );
}

async function inspectRoot(path: string): Promise<BigIntStats> {
  const entry = await lstat(path, { bigint: true });
  if (
    !entry.isDirectory() ||
    !isPrivate(entry) ||
    (await realpath(path)) !== path
  ) {
    throw unavailable();
  }
  return entry;
}

function isSlot(entry: BigIntStats): boolean {
  return entry.isFile() && isPrivate(entry) && entry.nlink === 1n;
}

async function openSlot(path: string): Promise<Slot> {
  const entry = await lstat(path, { bigint: true });
  if (!isSlot(entry)) throw unavailable();
  const file = await open(
    path,
    constants.O_RDWR | constants.O_NONBLOCK | OPEN_WITHOUT_SYMLINKS,
  );
  try {
    const identity = await file.stat({ bigint: true });
    if (!isSlot(identity) || !sameIdentity(entry, identity))
      throw unavailable();
    return { path, identity, file };
  } catch (error) {
    await file.close();
    throw error;
  }
}

function checksum(value: LayerObject): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** A torn record has no commit authority. A complete invalid layer is reported by the caller. */
async function readSlot(
  slot: Slot,
  scope: FileLayerScope,
): Promise<SlotRecord | undefined> {
  const before = await slot.file.stat({ bigint: true });
  if (!isSlot(before) || !sameIdentity(slot.identity, before))
    throw unavailable();
  if (before.size === 0n) return { sequence: 0, contents: {} };
  if (before.size > BigInt(MAX_SLOT_BYTES)) return undefined;
  const bytes = Buffer.alloc(Number(before.size));
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesRead } = await slot.file.read(
      bytes,
      offset,
      bytes.length - offset,
      offset,
    );
    if (bytesRead === 0) return undefined;
    offset += bytesRead;
  }
  const after = await slot.file.stat({ bigint: true });
  if (after.ctimeNs !== before.ctimeNs || !isSlot(after)) throw unavailable();
  let record: unknown;
  try {
    record = JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
  const registered = scope.projectId !== undefined;
  if (
    !exactRecord(record, [
      'version',
      'sequence',
      'layer',
      'contents',
      ...(registered ? ['projectId'] : []),
      'checksum',
    ]) ||
    record.version !== (registered ? 2 : 1) ||
    record.layer !== scope.layer ||
    typeof record.sequence !== 'number' ||
    !Number.isSafeInteger(record.sequence) ||
    record.sequence < 1 ||
    !isRecord(record.contents) ||
    (registered && !isRegistrationProjectId(record.projectId)) ||
    typeof record.checksum !== 'string'
  ) {
    return undefined;
  }
  const { version, sequence, layer, contents } = record;
  const owner = isRegistrationProjectId(record.projectId)
    ? { projectId: record.projectId }
    : {};
  if (
    record.checksum !==
    checksum({ version, sequence, layer, contents, ...owner })
  )
    return undefined;
  return { sequence, contents, ...owner };
}

type WriteRequest = {
  layer: WritableSettingLayer;
  key: string;
  value: unknown;
};
type ProjectRequest = { scope: 'project'; projectId: string } & (
  WriteRequest | Record<never, never>
);
type Request =
  ProjectRequest | ({ scope: 'user' } & (WriteRequest | Record<never, never>));

function parseRequest(
  route: DevShellSettingsRoute,
  request: unknown,
  fixtureKnowledge: boolean,
): Request {
  switch (route) {
    case 'settings:getEffective':
    case 'settings:getProvenance':
    case 'settings:getIssues':
      if (request !== null) throw invalidRequest();
      return { scope: 'user' };
    case 'settings:getProject':
      if (!exactRecord(request, ['projectId'])) throw invalidRequest();
      return { scope: 'project', projectId: parseProjectId(request.projectId) };
    case 'settings:set': {
      const full = exactRecord(request, ['layer', 'keyPath', 'value']);
      if (!full && !exactRecord(request, ['layer', 'keyPath']))
        throw invalidRequest();
      if (request.layer !== 'user') throw invalidRequest();
      const value = full ? request.value : undefined;
      const key = checkedKey('user', request.keyPath, value, !full);
      return { scope: 'user', layer: 'user', key, value };
    }
    case 'settings:setProject':
    case 'settings:setProjectLayer': {
      const fields = ['projectId', 'keyPath', 'value'];
      if (route === 'settings:setProjectLayer') fields.push('layer');
      if (!exactRecord(request, fields)) throw invalidRequest();
      const projectId = parseProjectId(request.projectId);
      const layer =
        route === 'settings:setProject' ? 'project-shared' : request.layer;
      if (layer !== 'project-shared' && layer !== 'project-local')
        throw invalidRequest();
      const key = checkedKey(
        layer,
        request.keyPath,
        request.value,
        false,
        fixtureKnowledge && projectId === DEV_SHELL_PROJECT_ID,
      );
      return { scope: 'project', projectId, layer, key, value: request.value };
    }
  }
}

function checkedKey(
  layer: WritableSettingLayer,
  key: unknown,
  value: unknown,
  omitted: boolean,
  knowledge = false,
): string {
  if (typeof key !== 'string' || !allowedFields(layer, knowledge).includes(key))
    throw invalidRequest();
  if (omitted) {
    if (
      layer !== 'user' ||
      !OPTIONAL_USER_FIELDS.some((field) => field === key)
    )
      throw invalidRequest();
  } else if (!validLeaf(key, value)) {
    throw invalidRequest();
  }
  return key;
}

function parseProjectId(projectId: unknown): string {
  if (projectId === DEV_SHELL_PROJECT_ID || isRegistrationProjectId(projectId))
    return projectId;
  throw projectUnavailable();
}

function projectUnavailable(): AppError {
  return new AppError(
    'not_found',
    'Synthetic settings project is unavailable.',
  );
}

function editedLayer(
  current: StoredLayer,
  edit: WriteRequest,
  knowledge = false,
): StoredLayer {
  if (current.issue !== undefined)
    throw new AppError('settings', INVALID_LAYER);
  const { layer, key, value } = edit;
  const next = updateLayer(current.value, layer, key, value, knowledge);
  return isDeepStrictEqual(next, current.value) ? current : { value: next };
}

function snapshot(
  layers: readonly { tag: WritableSettingLayer; stored: StoredLayer }[],
): ProjectSettingsSnapshot {
  const merged = effectiveWithProvenance(
    layers.map(({ tag, stored }) => ({ tag, obj: stored.value })),
  );
  return {
    settings: merged.value,
    provenance: merged.provenance,
    issues: layers.flatMap(({ stored }) =>
      stored.issue === undefined ? [] : [stored.issue],
    ),
  };
}

/** Preferences for exactly one launcher-owned, synthetic runtime profile. */
export class DevShellSettings {
  private tail = Promise.resolve();
  private closing?: Promise<void>;
  private archivePolicyRevision = 0;

  private constructor(
    private readonly root: Pin,
    private readonly slots: SettingsSlots,
    private readonly options: SettingsOptions,
  ) {}

  static async open(options: SettingsOptions): Promise<DevShellSettings> {
    const path = options.runtimeProfileRoot;
    if (!isAbsolute(path) || resolve(path) !== path) throw unavailable();
    const opened: Slot[] = [];
    async function pinSlot(name: string): Promise<Slot> {
      const slot = await openSlot(join(path, name));
      opened.push(slot);
      return slot;
    }
    async function pinPair([first, second]: readonly [
      string,
      string,
    ]): Promise<SlotPair> {
      return [await pinSlot(first), await pinSlot(second)];
    }
    try {
      const identity = await inspectRoot(path);
      const slots = {
        user: await pinPair(SLOT_FILES.user),
        'project-local': await pinPair(SLOT_FILES['project-local']),
        ...(options.registration === undefined
          ? {}
          : {
              registeredLocal: await pinPair(
                DEV_SHELL_REGISTERED_SETTINGS_FILES,
              ),
            }),
      };
      const session = new DevShellSettings({ path, identity }, slots, options);
      await session.assertPins();
      if (options.fixtureKnowledge === true) {
        if (
          options.registration ||
          !Number.isSafeInteger(options.generation) ||
          options.generation === undefined ||
          options.generation < 1
        )
          throw unavailable();
        if (options.generation === 1) await session.seedKnowledge();
      }
      return session;
    } catch {
      await Promise.allSettled(opened.map(({ file }) => file.close()));
      throw unavailable();
    }
  }

  private async seedKnowledge(): Promise<void> {
    // This happens only on the owned runtime copy before ready. Neither a
    // restart nor a read may turn missing or invalid preferences back on.
    await this.options.database.transaction().execute(async (database) => {
      const projectId = DEV_SHELL_PROJECT_ID;
      if (!(await new ProjectsRepo(database).getById(projectId)))
        throw projectUnavailable();
      const existing = await database
        .selectFrom('project_settings')
        .select('project_id')
        .where('project_id', '=', projectId)
        .executeTakeFirst();
      if (existing) return;
      await this.assertPins();
      await new ProjectSettingsRepo(database).save(projectId, {
        knowledge: { enabled: true },
      });
    });
  }

  async invoke<C extends DevShellSettingsRoute>(
    route: C,
    request: unknown,
    owner: string,
  ): Promise<CommandRes<C>>;
  async invoke(
    route: DevShellSettingsRoute,
    request: unknown,
    owner: string,
  ): Promise<CommandRes<DevShellSettingsRoute>> {
    const parsed = parseRequest(
      route,
      request,
      this.options.fixtureKnowledge === true,
    );
    if (
      parsed.scope === 'project' &&
      parsed.projectId !== DEV_SHELL_PROJECT_ID
    ) {
      if (!this.options.registration) throw projectUnavailable();
      // Advance the ordinary document before waiting for the Settings queue.
      this.options.registration.checkOwner(owner);
    } else if (owner !== 'main') throw unavailable();
    return this.serial(async () => {
      await this.assertPins();
      if (parsed.scope === 'project')
        return this.projectSettings(parsed, owner);
      const scope = { layer: 'user', slots: this.slots.user } as const;
      const user = await this.readFileLayer(scope);
      const next = 'layer' in parsed ? editedLayer(user, parsed) : user;
      const result = snapshot([{ tag: 'user', stored: next }]);
      if (next !== user) {
        await this.commitFileLayer(scope, user, next.value);
        if (
          'key' in parsed &&
          parsed.key === ARCHIVE_POLICY &&
          result.settings.git.deleteWorktreeOnArchive !==
            snapshot([{ tag: 'user', stored: user }]).settings.git
              .deleteWorktreeOnArchive
        )
          this.archivePolicyRevision++;
        this.options.emitChanged();
      }
      if (route === 'settings:getProvenance') return result.provenance;
      if (route === 'settings:getIssues') return result.issues;
      return result.settings;
    });
  }

  async getBranchPrefix(): Promise<string> {
    const result = await this.invoke('settings:getEffective', null, 'main');
    return result.git.branchPrefix;
  }

  async getDefaultHarness(): Promise<HarnessId> {
    const result = await this.invoke('settings:getEffective', null, 'main');
    return result.agent.defaultHarness;
  }

  withKnowledgeSettings<T>(
    read: (value: OfflineKnowledgeSettings) => T,
  ): Promise<T> {
    // Hold the same queue as edits through the synchronous read/kernel call.
    // Calling invoke here would enqueue the read behind itself.
    return this.serial(async () => {
      if (this.options.fixtureKnowledge !== true) throw unavailable();
      await this.assertPins();
      const { settings, issues } = await this.projectSettings({
        scope: 'project',
        projectId: DEV_SHELL_PROJECT_ID,
      });
      if (issues.length) throw unavailable();
      const { enabled, search } = settings.knowledge;
      return read({
        enabled,
        search: {
          enabled: search.enabled,
          provider: search.provider,
          max_results: search.max_results,
        },
      });
    });
  }

  getArchivePolicy(): Promise<{
    willDeleteWorktree: boolean;
    revision: number;
  }> {
    return this.serial(async () => {
      await this.assertPins();
      const user = await this.readFileLayer({
        layer: 'user',
        slots: this.slots.user,
      });
      if (user.issue) throw unavailable();
      return {
        willDeleteWorktree: snapshot([{ tag: 'user', stored: user }]).settings
          .git.deleteWorktreeOnArchive,
        revision: this.archivePolicyRevision,
      };
    });
  }

  close(): Promise<void> {
    this.closing ??= this.tail.then(async () => {
      const results = await Promise.allSettled(
        Object.values(this.slots)
          .flat()
          .map(({ file }) => file.close()),
      );
      if (results.some((result) => result.status === 'rejected'))
        throw unavailable();
    });
    return this.closing;
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(unavailable());
    const result = this.tail.then(operation).catch((error: unknown) => {
      if (error instanceof AppError) throw error;
      throw new AppError('internal', 'Disposable settings operation failed.');
    });
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async assertPins(): Promise<void> {
    try {
      if (!sameIdentity(this.root.identity, await inspectRoot(this.root.path)))
        throw unavailable();
      for (const slot of Object.values(this.slots).flat()) {
        const entry = await lstat(slot.path, { bigint: true });
        if (!isSlot(entry) || !sameIdentity(slot.identity, entry))
          throw unavailable();
      }
    } catch {
      throw unavailable();
    }
  }

  private async readFileLayer(scope: FileLayerScope): Promise<LoadedFileLayer> {
    const [slotA, slotB] = scope.slots;
    const [a, b] = await Promise.all([
      readSlot(slotA, scope),
      readSlot(slotB, scope),
    ]);
    const index =
      b !== undefined && (a === undefined || b.sequence > a.sequence) ? 1 : 0;
    const latest = index === 0 ? a : b;
    if (
      latest === undefined ||
      (a !== undefined &&
        b !== undefined &&
        a.sequence > 0 &&
        a.sequence === b.sequence) ||
      !validLayer(
        latest.contents,
        scope.layer,
        this.options.fixtureKnowledge === true && scope.projectId === undefined,
      )
    ) {
      return { ...invalidLayer(scope.layer), sequence: 0, index: 1 };
    }
    return {
      // A new registration starts with no local overrides. Keep the previous
      // sequence so that a new write supersedes all records for the old ID.
      value: latest.projectId === scope.projectId ? latest.contents : {},
      sequence: latest.sequence,
      index: latest.sequence === 0 ? 1 : index,
    };
  }

  private async commitFileLayer(
    scope: FileLayerScope,
    current: LoadedFileLayer,
    contents: LayerObject,
    verifyFixture?: () => Promise<void>,
  ): Promise<void> {
    const sequence = current.sequence + 1;
    if (!Number.isSafeInteger(sequence)) throw unavailable();

    await this.assertPins();
    const destination = scope.slots[current.index === 0 ? 1 : 0];
    const body = {
      version: scope.projectId === undefined ? 1 : 2,
      sequence,
      layer: scope.layer,
      contents,
      ...(scope.projectId === undefined ? {} : { projectId: scope.projectId }),
    };
    const bytes = Buffer.from(
      JSON.stringify({ ...body, checksum: checksum(body) }),
    );
    // Publish in the inactive pinned file. The prior complete record remains
    // readable if the process exits before this record is fully written. Holding
    // these descriptors also prevents a parent rename from redirecting a write.
    await verifyFixture?.();
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesWritten } = await destination.file.write(
          bytes,
          offset,
          bytes.length - offset,
          offset,
        );
        if (bytesWritten === 0) throw unavailable();
        offset += bytesWritten;
      }
      await destination.file.truncate(bytes.length);
      await destination.file.sync();
      await verifyFixture?.();
    } catch (error) {
      // Once the operating system reports a failure, discard the inactive
      // record when possible so a later read cannot mistake it for a success.
      await destination.file.truncate(0).then(() => destination.file.sync());
      throw error;
    }
    await this.assertPins();
  }

  private async projectSettings(
    request: ProjectRequest,
    owner = 'main',
  ): Promise<ProjectSettingsSnapshot> {
    if (request.projectId === DEV_SHELL_PROJECT_ID) {
      return this.project(request, {
        layer: 'project-local',
        slots: this.slots['project-local'],
      });
    }
    const registration = this.options.registration;
    const slots = this.slots.registeredLocal;
    if (!registration || !slots) throw projectUnavailable();
    // Settings takes its queue before the registration queue. Add and remove
    // only publish an invalidation and never take the Settings queue in return.
    try {
      const result = await registration.withActiveProject(
        request.projectId,
        (verifyFixture) =>
          this.project(
            request,
            { layer: 'project-local', slots, projectId: request.projectId },
            verifyFixture,
          ),
        owner,
      );
      if (result === null) throw projectUnavailable();
      return result;
    } catch (error) {
      if (error instanceof AppError && error.code === 'conflict')
        throw unavailable();
      throw error;
    }
  }

  private async project(
    request: ProjectRequest,
    scope: FileLayerScope,
    verifyFixture?: () => Promise<void>,
  ): Promise<ProjectSettingsSnapshot> {
    const { projectId } = request;
    const knowledge =
      this.options.fixtureKnowledge === true &&
      projectId === DEV_SHELL_PROJECT_ID;
    const { result, sharedChanged, local, nextLocal } =
      await this.options.database.transaction().execute(async (database) => {
        const active = await new ProjectsRepo(database).getById(projectId);
        if (
          !active ||
          (scope.projectId !== undefined &&
            !this.options.registration?.owns(active))
        )
          throw projectUnavailable();
        await verifyFixture?.();
        await this.assertPins();
        const user = await this.readFileLayer({
          layer: 'user',
          slots: this.slots.user,
        });
        const local = await this.readFileLayer(scope);
        const shared = await this.readProjectShared(
          database,
          projectId,
          knowledge,
        );
        const nextShared =
          'layer' in request && request.layer === 'project-shared'
            ? editedLayer(shared, request, knowledge)
            : shared;
        const nextLocal =
          'layer' in request && request.layer === 'project-local'
            ? editedLayer(local, request, knowledge)
            : local;
        const result = snapshot([
          { tag: 'user', stored: user },
          { tag: 'project-shared', stored: nextShared },
          { tag: 'project-local', stored: nextLocal },
        ]);
        await verifyFixture?.();
        if (nextShared !== shared) {
          await this.assertPins();
          await new ProjectSettingsRepo(database).save(
            projectId,
            nextShared.value,
          );
          await verifyFixture?.();
        }
        return {
          result,
          sharedChanged: nextShared !== shared,
          local,
          nextLocal,
        };
      });
    if (nextLocal !== local) {
      // Filesystem writes cannot roll back with SQLite. Validate the active row
      // in a successful transaction before committing to the local slot.
      await this.commitFileLayer(scope, local, nextLocal.value, verifyFixture);
    }
    if (sharedChanged || nextLocal !== local) this.options.emitChanged();
    return result;
  }

  private async readProjectShared(
    database: AppDatabase,
    projectId: string,
    knowledge: boolean,
  ): Promise<StoredLayer> {
    const size = await database
      .selectFrom('project_settings')
      .select(sql<number>`length(cast(settings_json as blob))`.as('bytes'))
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (size === undefined)
      return knowledge ? invalidLayer('project-shared') : { value: {} };
    if (size.bytes > MAX_LAYER_BYTES) return invalidLayer('project-shared');
    let value: LayerObject | null;
    try {
      value = await new ProjectSettingsRepo(database).get(projectId);
    } catch {
      return invalidLayer('project-shared');
    }
    return validLayer(value, 'project-shared', knowledge)
      ? { value }
      : invalidLayer('project-shared');
  }
}
