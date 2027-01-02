import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Events } from '@shared/ipc';
import type { existingSetup } from './existingSetup';
import { AppError } from '../error';
import { cliControlDir } from '../paths';
import { listen, privateDirectory } from './socket';

import {
  chatMethods,
  chatResponses,
  chatResult,
  accepted,
} from './chatProtocol';

import {
  setupStatus,
  setupSteps,
  actionMethods,
  actionResponses,
  taskResult,
  watchMethods,
  Monitor,
  type Snapshot,
} from './monitor';
import { questionMethods, questionResponses } from './questionsProtocol';
import { createBatches, type BatchOptions } from './batches';
import { isJiraError, jiraGuidance } from './batchDiagnostics';
import { batchMethods } from './batchManifest';
import {
  type ApprovalEffects,
  decideApproval,
  grantScope,
  defaultPolicy,
  grantDeadline,
  isGrantActive,
  lifetimeChoice,
  lifetimeSchema,
  methodScope,
  policySchema,
  rememberableAction,
  revisionSchema,
  timestampSchema,
  withinScopes,
} from './grantPolicy';
const operations = { ...chatMethods, ...actionMethods, ...questionMethods };
const responses = {
  ...chatResponses,
  ...actionResponses,
  ...questionResponses,
};
const text = z
  .string()
  .min(1)
  .max(4096)
  .refine((s) => s.trim() !== '' && !/[\p{Cc}\p{Cf}]/u.test(s));
const projectId = text.refine((s) => s.length <= 128);
const id = z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/);
const scopes = z.array(grantScope).min(1).max(grantScope.options.length);
export const grantEdit = z
  .object({
    clientId: id,
    expectedRevision: revisionSchema,
    policy: policySchema.optional(),
    lifetime: lifetimeChoice.optional(),
  })
  .strict()
  .refine((e) => e.policy !== undefined || e.lifetime !== undefined);
const label = text.refine((s) => Array.from(s).length <= 80);
const pair = z
  .object({
    label,
    code: z.string().regex(/^\d{6}$/),
    scopes,
    projectIds: z.array(projectId).max(50),
    expiresIn: z.number().int().min(60).max(2592000),
  })
  .strict();
const methods = {
  'project.list': z.object({}).strict(),
  'project.get': z.object({ projectId }).strict(),
  'project.remove': z.object({ projectId }).strict(),
  'project.add': z.object({ path: text }).strict(),
  'project.clone': z.object({ path: text, url: text }).strict(),
};
const selected = z.object({ projectId, workspaceId: projectId }).strict();
const setupRequest = selected
  .extend({
    setup: z
      .array(projectId)
      .min(1)
      .max(12)
      .refine((names) => new Set(names).size === names.length)
      .optional(),
    readyPort: z.number().int().min(1024).max(65535).optional(),
    default: z.literal(true).optional(),
  })
  .refine((p) => (!p.readyPort || !!p.setup) && !(p.default && p.setup));
const workspaceMethods = {
  'workspace.list': z.object({ projectId }).strict(),
  'workspace.get': selected,
  'workspace.open': selected,
  'workspace.archive': selected,
  'workspace.create': z
    .object({
      projectId,
      base: text.optional(),
      branch: text.optional(),
      jira: text.optional(),
      pr: z.number().int().positive().max(2147483647).optional(),
      current: z.literal(true).optional(),
      name: text.optional(),
      setup: z.array(projectId).max(12).optional(),
      readyPort: z.number().int().min(1024).max(65535).optional(),
    })
    .strict()
    .refine(
      (p) =>
        [p.base, p.jira, p.pr, p.current].filter((v) => v !== undefined)
          .length === 1 &&
        (!p.branch || p.base !== undefined) &&
        (p.readyPort === undefined || Boolean(p.setup?.length)),
    ),
};
// Newly exposed operations must explicitly declare a grant scope.
type RestrictedMethod =
  | 'workspace.setup'
  | keyof typeof methods
  | keyof typeof workspaceMethods
  | keyof typeof operations
  | keyof typeof watchMethods
  | (typeof batchMethods)[number];
const operationScopes = methodScope satisfies Record<
  RestrictedMethod,
  z.infer<typeof grantScope>
>;
const coreFeatures = ['doctor', 'pair', ...Object.keys(methods)];
const envelope = z
  .object({
    version: z.literal(1),
    requestId: id,
    method: z.string(),
    params: z.unknown(),
    token: z.string().min(1).max(256).optional(),
  })
  .strict();
const project = z.object({ projectId, name: z.string().max(4096) });
const workspace = project.extend({
  workspaceId: projectId,
  status: text,
  remediation: text.optional(),
  progress: z.array(text).max(32).optional(),
});
type Project = z.infer<typeof project>;
const stateSchema = z.object({
  enabled: z.boolean(),
  grants: z.array(
    z
      .object({
        clientId: id,
        label,
        scopes,
        projectIds: z.array(projectId),
        expiresAt: timestampSchema,
        lifetime: lifetimeSchema.default('finite'),
        revision: revisionSchema.default(0),
        policy: policySchema.default(defaultPolicy),
        hash: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .refine((g) => withinScopes(g.scopes, g.policy.actions)),
  ),
  ledger: z.array(
    z.object({
      key: z.string(),
      fingerprint: z.string(),
      setup: z
        .object({
          operationId: id,
          projectId,
          workspaceId: projectId,
          status: setupStatus,
          steps: setupSteps,
        })
        .optional(),
      creationProjectId: projectId.optional(),
      creationFailed: z.boolean().optional(),
      chatProjectId: projectId.optional(),
      at: z.number(),
      result: z
        .union([workspace, project.strict(), chatResult, accepted, taskResult])
        .optional(),
    }),
  ),
  audit: z.array(
    z.object({
      clientId: z.string(),
      method: z.string(),
      projectId: projectId.optional(),
      outcome: z.string(),
      revision: revisionSchema.optional(),
      start: z.number(),
      duration: z.number(),
    }),
  ),
});
type State = z.infer<typeof stateSchema>;
const auditLimit = 256;
function recordAudit(state: State, event: State['audit'][number]) {
  state.audit = [...state.audit, event].slice(-auditLimit);
}

type Grant = State['grants'][number];
// Return detached, explicitly selected fields so callers cannot mutate a grant
// or obtain the authentication digest.
function details({
  clientId,
  label,
  scopes,
  projectIds,
  policy,
  expiresAt,
  lifetime,
  revision,
}: Grant) {
  return structuredClone({
    clientId,
    label,
    scopes,
    projectIds,
    policy,
    expiresAt,
    lifetime,
    revision,
  });
}
export const pairingChoice = z
  .object({
    policy: policySchema,
    lifetime: lifetimeChoice.optional(),
  })
  .strict();

export type ApprovalContext =
  | {
      kind: 'pair';
      code: string;
      label: string;
      scopes: string[];
      projectIds: string[];
      expiresAt: number;
      active: () => boolean;
    }
  | {
      kind: 'operation';
      grant: ReturnType<typeof details>;
      method: string;
      canRemember: boolean;
    };
export type ApprovalResult = boolean | 'always' | z.infer<typeof pairingChoice>;

interface Options {
  dir?: string;
  approve: (
    message: string,
    context?: ApprovalContext,
  ) => Promise<ApprovalResult>;
  chats?: (
    method: string,
    params: Record<string, unknown>,
    projectIds: string[],
    approve: (detail: string) => Promise<boolean>,
    check: (projectId?: string) => void,
  ) => Promise<unknown>;
  batches?: Omit<BatchOptions, 'dir'>;
  actions?: Options['chats'];
  questions?: Options['chats'];
  monitor?: Monitor;
  snapshot?: (
    scope: 'session' | 'workspace',
    key: string,
    ids: string[],
    check: (owner?: string) => void,
  ) => Promise<Snapshot>;
  setup?: ReturnType<typeof existingSetup>;
  workspaces?: (
    method: string,
    params: Record<string, unknown>,
    check: () => void,
    approve: (
      detail: string,
      effects?: { archiveScript: boolean },
    ) => Promise<void>,
    progress: (stage: string) => void,
    allowSetup: boolean,
    checkpoint?: (id: string, name: string) => void,
    beginMutation?: () => void,
  ) => Promise<unknown>;
  onStage?: (event: Events['control:workspaceProgress']) => void;
  projects: (
    method: string,
    params: Record<string, string>,
    projectIds: string[],
    checkActive: () => void,
  ) => Promise<Project | { projects: Project[] }>;
}

function hash(token: string) {
  return createHash('sha256').update(token).digest();
}
class Rejection extends Error {}
function reject(code: string): never {
  throw new Rejection(code);
}

export function createControlServer(options: Options) {
  const monitor = options.monitor ?? new Monitor();
  // Approved lookups are observable before checkout is durably reserved.
  const creating = new Map<
    string,
    { projectId: string; runId: string; stage?: string }
  >();
  let batches: ReturnType<typeof createBatches> | undefined;
  const features = [
    ...(options.batches ? batchMethods : []),
    ...coreFeatures,
    ...(options.actions ? Object.keys(actionMethods) : []),
    ...(options.questions ? Object.keys(questionMethods) : []),
    ...(options.snapshot ? Object.keys(watchMethods) : []),
    ...(options.setup ? ['workspace.setup'] : []),
    ...(options.workspaces ? Object.keys(workspaceMethods) : []),
    ...(options.chats ? Object.keys(chatMethods) : []),
  ];
  const dir = options.dir ?? cliControlDir();
  const file = join(dir, 'default.electron.json');
  const instanceId = randomUUID();
  function load(): State {
    if (privateDirectory(dir, false)) {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (stat) {
        if (
          !stat.isFile() ||
          stat.uid !== process.getuid?.() ||
          (stat.mode & 0o077) !== 0 ||
          stat.size > 16 * 1024 * 1024
        )
          throw new Error('Unsafe CLI state');
        return stateSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
      }
    }
    return { enabled: false, grants: [], ledger: [], audit: [] };
  }
  const activeSetups = new Set<string>();
  let state: State;
  // Corrupt or unsafe profiles leave the optional listener offline. Explicit
  // enable retries validation before binding and never overwrites corrupt state.
  try {
    state = load();
  } catch {
    state = { enabled: false, grants: [], ledger: [], audit: [] };
  }
  let stop: (() => void) | undefined;
  let starting: Promise<void> | undefined;
  let generation = 0;
  function close() {
    generation++;
    monitor.clear();
    creating.clear();
    activeSetups.clear();
    stop?.();
    stop = undefined;
    const engine = batches;
    batches = undefined;
    engine?.close();
  }
  function save(candidate: State = state) {
    const tmp = file + '.' + randomUUID();
    try {
      if (!privateDirectory(dir, false)) reject('unavailable');
      const json = JSON.stringify(candidate);
      if (Buffer.byteLength(json) > 16 * 1024 * 1024) reject('unavailable');
      writeFileSync(tmp, json, { flag: 'wx', mode: 0o600, flush: true });
      renameSync(tmp, file);
    } catch {
      close();
      state.enabled = false;
      reject('unavailable');
    }
  }
  let prompting = false;
  // Pairing is reachable before authentication. Bound prompts even when the
  // caller opens a new connection for every request.
  let prompts: number[] = [];
  async function confirm(message: string, context: ApprovalContext) {
    const now = Date.now();
    prompts = prompts.filter((at) => now - at < 60_000);
    if (prompting || prompts.length >= 12) reject('conflict');
    prompts.push(now);
    prompting = true;
    try {
      const result = await options.approve(message, context);
      if (!result) reject('denied');
      return result;
    } finally {
      prompting = false;
    }
  }
  function authorized(token?: string) {
    if (!token) return;
    const digest = hash(token);
    return state.grants.find(
      (g) =>
        isGrantActive(g) && timingSafeEqual(digest, Buffer.from(g.hash, 'hex')),
    );
  }
  async function handle(
    raw: unknown,
    active: () => boolean,
    sendProgress: (frame: unknown) => void,
  ) {
    const start = Date.now();
    const parsed = envelope.safeParse(raw);
    const requestId = parsed.success ? parsed.data.requestId : '';
    const base = { version: 1, requestId };
    const ok = (data: unknown) => ({ ...base, ok: true, data });
    let grant: Grant | undefined;
    let method = '';
    let revision = 0;
    let target: string | undefined;
    function audit(outcome: string) {
      if (!grant || !state.enabled || !stop) return;
      recordAudit(state, {
        revision,
        start,
        duration: Date.now() - start,
        method,
        outcome,
        clientId: grant.clientId,
        // Do not persist arbitrary caller-supplied IDs on rejected requests.
        projectId:
          target && grant.projectIds.includes(target) ? target : undefined,
      });
      save();
    }
    try {
      if (!parsed.success) reject('invalid_request');
      if (!state.enabled || !stop) reject('unavailable');
      const request = parsed.data;
      method = request.method;
      if (!features.includes(method)) reject('invalid_request');
      grant = authorized(request.token);
      revision = grant?.revision ?? 0;
      if (method === 'doctor') {
        // Older v1 clients reject unknown response fields. Only return the
        // authenticated client's own grants on explicit discovery.
        const { includeScopes } = z
          .object({ includeScopes: z.literal(true).optional() })
          .strict()
          .parse(request.params);
        return ok({
          version: '1',
          host: 'electron',
          instanceId,
          features,
          paired: Boolean(grant),
          ...(includeScopes && grant ? { scopes: grant.scopes } : {}),
        });
      }
      if (method === 'pair') {
        if (request.token) reject('invalid_request');
        const p = pair.parse(request.params);
        state.grants = state.grants.filter((g) => isGrantActive(g));
        if (state.grants.length >= 64) reject('conflict');
        const expiresAt = start + p.expiresIn * 1000;
        const epoch = generation;
        const pairingActive = () =>
          epoch === generation &&
          !!stop &&
          state.enabled &&
          active() &&
          isGrantActive({ expiresAt });
        const decision = await confirm(
          `Only approve if the CLI shows ${p.code}.\nClient: ${p.label}\nScopes: ${p.scopes.join(', ')}\nExpires: ${new Date(expiresAt).toISOString()}\nProject IDs: ${p.projectIds.join(', ') || 'none'}`,
          {
            kind: 'pair',
            code: p.code,
            label: p.label,
            scopes: [...p.scopes],
            projectIds: [...p.projectIds],
            expiresAt,
            active: pairingActive,
          },
        );
        if (!pairingActive()) reject('denied');
        const choice = pairingChoice.safeParse(
          decision === true ? { policy: defaultPolicy() } : decision,
        );
        if (
          !choice.success ||
          !withinScopes(p.scopes, choice.data.policy.actions)
        )
          reject('denied');
        const { policy, lifetime } = choice.data;
        const token = randomBytes(32).toString('hex');
        grant = {
          clientId: randomUUID(),
          label: p.label,
          scopes: p.scopes,
          projectIds: p.projectIds,
          ...(lifetime === undefined
            ? { expiresAt, lifetime: 'finite' as const }
            : grantDeadline(lifetime, Date.now())),
          revision: 0,
          policy,
          hash: hash(token).toString('hex'),
        };
        state.grants.push(grant);
        audit('paired');
        return ok({ token, clientId: grant.clientId });
      }
      if (!grant || !request.token) reject('denied');
      let client = grant;
      // Replacing a grant invalidates outstanding requests. Membership edits
      // also change the revision in place, even for a key with the same token.
      const checkGrant = () => {
        if (
          !stop ||
          !state.enabled ||
          client.revision !== revision ||
          !state.grants.includes(client) ||
          !isGrantActive(client)
        )
          reject('denied');
      };
      const approveMutation = async (
        effects: ApprovalEffects,
        message: string,
      ) => {
        checkGrant();
        const decision = decideApproval(client, method, effects);
        // Only human decisions enter the shared dialog queue and rate limit.
        // A read reaching this mutation boundary is an adapter error.
        audit(decision);
        if (decision === 'deny' || decision === 'read') reject('denied');
        if (decision === 'ask') {
          const action = rememberableAction(method, effects, client.policy);
          const result = await confirm(message, {
            kind: 'operation',
            grant: details(client),
            method,
            canRemember: action !== undefined,
          });
          checkGrant();
          if (result === true) return;
          if (result !== 'always' || !action || !active()) reject('denied');
          // Only this request follows its own policy edit to the next revision.
          // Other outstanding approvals must still fail their old identity check.
          client = updateGrant({
            clientId: client.clientId,
            expectedRevision: revision,
            policy: {
              version: 1,
              mode: 'custom',
              actions: [...client.policy.actions, action],
            },
          });
          grant = client;
          revision = client.revision;
        }
        checkGrant();
      };
      if (options.batches && method.startsWith('run.')) {
        if (!grant.scopes.includes('orchestrate')) reject('denied');
        if (
          ['run.start', 'run.retry', 'run.resume'].includes(method) &&
          (!client.scopes.includes('workspace') ||
            !client.scopes.includes('chat') ||
            !client.scopes.includes('submit'))
        )
          reject('denied');
        if (!privateDirectory(dir, false)) reject('unavailable');
        batches ??= createBatches({
          ...options.batches,
          dir,
          hasGrant: (id) =>
            state.grants.some((g) => g.clientId === id && isGrantActive(g)),
        });
        let accepted = false;
        const check = (projectId: string) => {
          checkGrant();
          if (
            !client.projectIds.includes(projectId) ||
            (!accepted && !active())
          )
            reject('denied');
        };
        const value = await batches.dispatch(method, request.params, {
          clientId: client.clientId,
          requestId,
          check,
          approve: async (detail, projectIds) => {
            projectIds.forEach(check);
            await approveMutation(
              { projectIds },
              'Client ' + client.label + ' requests batch access.\n' + detail,
            );
            projectIds.forEach(check);
            accepted = true;
            return true;
          },
        });
        audit('ok');
        return ok(value);
      }
      const watch = Object.hasOwn(watchMethods, method)
        ? watchMethods[method as keyof typeof watchMethods].parse(
            request.params,
          )
        : undefined;
      const ws =
        method === 'workspace.setup'
          ? setupRequest.parse(request.params)
          : !watch && method.startsWith('workspace.')
            ? workspaceMethods[method as keyof typeof workspaceMethods].parse(
                request.params,
              )
            : undefined;
      const chatKey = method as keyof typeof operations;
      const chat = Object.hasOwn(operations, method)
        ? operations[chatKey].parse(request.params)
        : undefined;
      const params: Record<string, string> =
        ws || chat || watch
          ? {}
          : methods[method as keyof typeof methods].parse(request.params);
      let reserved = false;
      const changesMembership =
        method === 'project.add' ||
        method === 'project.clone' ||
        method === 'project.remove';
      const checkActive = () => {
        checkGrant();
        if (changesMembership && client.revision >= Number.MAX_SAFE_INTEGER)
          reject('conflict');
        if (
          (!reserved && !active()) ||
          (target && !client.projectIds.includes(target))
        )
          reject('denied');
      };
      target = ws?.projectId ?? params.projectId;
      const checkOwner = (owner?: string) => {
        if (owner) {
          if (target && target !== owner) reject('denied');
          target = owner;
        }
        checkActive();
      };
      // Both public operation IDs share the same per-grant watch namespace.
      const setupOperation = (operationId: string) =>
        state.ledger.find(
          (row) =>
            row.key.startsWith(client.clientId + '/workspace.setup/') &&
            row.setup?.operationId === operationId,
        );
      const creationKey = (operationId: string) =>
        [client.clientId, 'workspace.create', operationId].join('/');
      const creationTaken = (operationId: string) => {
        const key = creationKey(operationId);
        return creating.has(key) || state.ledger.some((row) => row.key === key);
      };
      const operationTaken = (id: string) =>
        creationTaken(id) || !!setupOperation(id);
      if (watch) {
        if (!client.scopes.includes('observe') || !options.snapshot)
          reject('denied');
        const setupRow =
          'operationId' in watch
            ? setupOperation(watch.operationId)
            : undefined;
        if (setupRow?.setup && creationTaken(setupRow.setup.operationId))
          reject('conflict');
        const scope =
          'turnId' in watch
            ? 'session'
            : 'workspaceId' in watch
              ? 'workspace'
              : 'operation';
        const key =
          'turnId' in watch
            ? watch.turnId
            : 'workspaceId' in watch
              ? watch.workspaceId
              : (setupRow?.key ?? creationKey(watch.operationId));
        const result = await monitor.page(
          instanceId,
          scope,
          key,
          watch.cursor,
          async () => {
            checkActive();
            if ('operationId' in watch) {
              if (setupRow?.setup) {
                const { operationId, workspaceId, projectId, status, steps } =
                  setupRow.setup;
                checkOwner(projectId);
                const lost =
                  !activeSetups.has(key) &&
                  (status === 'pending' || status === 'running');
                return {
                  operationId,
                  workspaceId,
                  status: lost ? 'unknown' : status,
                  steps: lost
                    ? steps.map(() => ({ status: 'unknown' as const }))
                    : steps,
                };
              }
              const entry = state.ledger.find((row) => row.key === key);
              const live = creating.get(key);
              const owner = entry?.creationProjectId ?? live?.projectId;
              if (!owner) reject('not_found');
              checkOwner(owner);
              const saved =
                entry?.result &&
                'workspaceId' in entry.result &&
                'projectId' in entry.result
                  ? entry.result
                  : undefined;
              return {
                operationId: watch.operationId,
                workspaceId: saved?.workspaceId,
                stage: entry ? undefined : live?.stage,
                status: live
                  ? 'running'
                  : entry?.creationFailed
                    ? 'error'
                    : (saved?.status ?? 'outcome_unknown'),
              };
            }
            return options.snapshot!(
              scope === 'session' ? 'session' : 'workspace',
              key,
              [...client.projectIds],
              checkOwner,
            );
          },
        );
        checkActive();
        if (!target) reject('denied');
        if (!watch.cursor) audit('ok');
        return ok(result);
      }
      const runId = randomUUID();
      const key = [client.clientId, method, requestId].join('/');
      const stages: string[] = [];
      const allowSetup = client.scopes.includes('setup');
      const create = method === 'workspace.create';
      const archive = method === 'workspace.archive';
      // Only an explicit skip can be approved without resolving project settings.
      const setup =
        ws && 'setup' in ws && Array.isArray(ws.setup) ? ws.setup : undefined;
      const skipSetup = setup?.length === 0;
      const needsPreview =
        archive || (create && (!skipSetup || (ws && 'pr' in ws)));
      if (ws) {
        checkActive();
        if (create && !allowSetup && !skipSetup) reject('denied');
      }
      const workspaceEffects = { projectId: ws?.projectId, setup };
      const startCreation = () => {
        if (!create || !ws) return;
        // Recheck after async confirmation. Another request can win this ID.
        if (operationTaken(requestId)) reject('conflict');
        monitor.resetOperation(key);
        creating.set(key, { projectId: ws.projectId, runId });
      };
      const dispatchWorkspace = async (
        reservation?: State['ledger'][number],
        reserveAfterPreview?: () => void,
      ) => {
        if (!ws || !options.workspaces) reject('unavailable');
        let approved = false;
        const rawResult = await options.workspaces(
          method,
          ws,
          checkActive,
          async (detail, effects) => {
            checkActive();
            if (!active()) reject('denied');
            await approveMutation(
              { ...workspaceEffects, archiveScript: effects?.archiveScript },
              `Allow ${method} for ${client.label}?\n${detail}`,
            );
            if (!active()) reject('denied');
            checkActive();
            startCreation();
            approved = true;
          },
          (stage) => {
            if (
              !create ||
              stages.length >= 32 ||
              !text.safeParse(stage).success
            )
              return;
            checkActive();
            const message = stage.slice(0, 160);
            if (stages.at(-1) === message) return;
            stages.push(message);
            const live = creating.get(key);
            if (live?.runId === runId) {
              live.stage = message;
              monitor.publish('operation', key, {
                type: 'progress',
                operationId: requestId,
                status: 'running',
                stage: message,
              });
            }
            sendProgress({ ...base, progress: message });
            options.onStage?.({ runId, message });
          },
          allowSetup,
          (workspaceId, name) => {
            if (!reservation || !create || !reserved) reject('invalid_request');
            checkActive();
            // Persist identity before setup. A lost completion must not run scripts twice.
            reservation.result = workspace.parse({
              workspaceId,
              projectId: ws.projectId,
              name,
              status: 'needs_attention',
              remediation:
                'Setup completion is unconfirmed. Inspect this workspace before running any scripts.',
            });
            save();
          },
          () => {
            if (!approved || !reserveAfterPreview || reserved) reject('denied');
            reserveAfterPreview();
            reserved = true;
          },
        );
        if (needsPreview && !reserved) reject('denied');
        checkActive();
        if (method === 'workspace.list') {
          const data = z
            .object({ workspaces: z.array(workspace) })
            .parse(rawResult);
          return {
            workspaces: data.workspaces.filter(
              (w) => w.projectId === ws.projectId,
            ),
          };
        }
        const result = workspace.parse(rawResult);
        if (
          result.projectId !== ws.projectId ||
          ('workspaceId' in ws && result.workspaceId !== ws.workspaceId)
        )
          reject('denied');
        if (stages.length) result.progress = stages;
        return result;
      };
      const scope = operationScopes[method as RestrictedMethod];
      if (!client.scopes.includes(scope)) reject('denied');
      const ids = client.projectIds;
      const dispatchChat = async () => {
        const dispatch = Object.hasOwn(actionMethods, method)
          ? options.actions
          : Object.hasOwn(questionMethods, method)
            ? options.questions
            : options.chats;
        if (!chat || !dispatch) reject('unavailable');
        checkActive();
        const value = await dispatch(
          method,
          chat,
          [...ids],
          async (detail) => {
            checkActive();
            await approveMutation(
              { projectId: target },
              'Client ' + client.label + ' — ' + method + '\n' + detail,
            );
            checkActive();
            reserved = true;
            return true;
          },
          checkOwner,
        );
        checkActive();
        if (!target) reject('denied');
        return responses[chatKey].parse(value);
      };
      if (
        chat &&
        ['metadata', 'history', 'tasks', 'questions'].includes(scope)
      ) {
        const data = await dispatchChat();
        audit('ok');
        return ok(data);
      }
      if (scope === 'metadata') {
        if (ws) {
          const result = await dispatchWorkspace();
          audit('ok');
          return ok(result);
        }
        if (target && !ids.includes(target)) reject('denied');
        const result = await options.projects(
          method,
          params,
          [...ids],
          checkActive,
        );
        checkActive();
        const data =
          'projects' in result
            ? {
                projects: result.projects
                  .filter((p) => ids.includes(p.projectId))
                  .map((p) => project.parse(p)),
              }
            : project.parse(result);
        if ('projectId' in data && data.projectId !== target) reject('denied');
        audit('ok');
        return ok(data);
      }
      const fingerprint = createHmac('sha256', request.token)
        .update(JSON.stringify(chat ?? ws ?? params))
        .digest('hex');
      state.ledger = state.ledger.filter((entry) =>
        entry.setup
          ? state.grants.some(
              (g) => isGrantActive(g) && entry.key.startsWith(g.clientId + '/'),
            )
          : start - entry.at < 7 * 86400000,
      );
      const previous = state.ledger.find((entry) => entry.key === key);
      if (previous) {
        if (previous.fingerprint !== fingerprint) reject('conflict');
        if (previous.setup)
          return ok({ operationId: previous.setup.operationId });
        if (!previous.result) reject('outcome_unknown');
        if (
          chat &&
          (!previous.chatProjectId ||
            !client.projectIds.includes(previous.chatProjectId))
        )
          reject('denied');
        return ok(previous.result);
      }
      if (create && operationTaken(requestId)) reject('conflict');
      if (target && !ids.includes(target)) reject('denied');
      if (state.ledger.length >= 1024) reject('unavailable');
      if (
        params.url &&
        !/^https:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9._/-]+$/.test(params.url)
      )
        reject('invalid_request');
      if (method === 'workspace.setup' && options.setup) {
        const input = setupRequest.parse(request.params);

        const operationId = randomUUID();
        let approved = false;
        const { completion } = await options.setup(
          input,
          checkActive,
          async (detail) => {
            checkActive();
            await approveMutation(
              { projectId: input.projectId },
              'Allow workspace.setup for ' + client.label + '?\n' + detail,
            );
            checkActive();
            approved = true;
          },
          (steps) => {
            checkActive();
            if (!approved || reserved) reject('denied');
            if (
              operationTaken(operationId) ||
              state.ledger.length >= 1024 ||
              state.ledger.some((row) => row.key === key)
            )
              reject('conflict');
            const setup = {
              operationId,
              workspaceId: input.workspaceId,
              projectId: input.projectId,
              status: setupStatus.parse('pending'),
              steps: setupSteps.parse(steps),
            };
            state.ledger.push({ key, fingerprint, at: start, setup });
            save();
            reserved = true;
            activeSetups.add(key);
            return (status, evidence) => {
              if (!activeSetups.has(key)) return;
              setup.status = status;
              setup.steps = setupSteps.parse(evidence);
              if (status !== 'running' && status !== 'pending') save();
            };
          },
        );
        void completion.catch(() => {}).finally(() => activeSetups.delete(key));
        if (!reserved) reject('denied');
        audit('ok');
        return ok({ operationId });
      }
      if (!needsPreview && !chat) {
        checkActive();
        const expansion = create
          ? '\nSetup: disabled'
          : scope === 'register'
            ? '\nThis project will be added to this key and inherit its permissions and automatic approvals.'
            : '';
        await approveMutation(
          ws ? workspaceEffects : { projectId: target },
          `Allow ${method} for ${client.label}?${expansion}\n${JSON.stringify(ws ?? params, null, 2)}`,
        );
      }
      const entry: State['ledger'][number] = { key, fingerprint, at: start };
      const reserve = () => {
        checkActive();
        if (state.ledger.some((item) => item.key === key)) reject('conflict');
        if (state.ledger.length >= 1024) reject('unavailable');
        if (target && !client.projectIds.includes(target)) reject('denied');
        if (create) {
          if (!needsPreview) startCreation();
          if (creating.get(key)?.runId !== runId) reject('conflict');
          entry.creationProjectId = ws?.projectId;
        }
        state.ledger.push(entry);
        save();
      };
      // A declined or stale preview must leave no durable reservation, even
      // across restart. Reserve synchronously just before the first mutation.
      if (!needsPreview) reserve();
      // Once approved, the operation belongs to Desktop even if its observer leaves.
      if (chat) {
        try {
          const result = await dispatchChat();
          entry.chatProjectId = target;
          entry.result =
            method === 'task.run'
              ? taskResult.parse(result)
              : ['submit', 'answer', 'stop', 'finish'].includes(scope)
                ? accepted.parse(result)
                : chatResult.parse(result);
          audit('ok');
          return ok(entry.result);
        } catch (error) {
          // Before approval no mutation is possible. Allow a safe retry.
          if (!reserved) state.ledger = state.ledger.filter((e) => e !== entry);
          throw error;
        }
      }
      reserved = !needsPreview;
      let result: Project | z.infer<typeof workspace>;
      if (ws) {
        try {
          const value = await dispatchWorkspace(
            entry,
            needsPreview ? reserve : undefined,
          );
          if ('workspaces' in value) reject('invalid_request');
          result = value;
        } catch (error) {
          if (create && reserved) entry.creationFailed = true;
          throw error;
        } finally {
          if (creating.get(key)?.runId === runId) creating.delete(key);
          if (create) options.onStage?.({ runId, message: null });
        }
      } else {
        result = project.parse(
          await options.projects(method, params, [...ids], checkActive),
        );
      }
      checkActive();
      target = result.projectId;
      // Consent is for the reviewed project set. Invalidate open policy editors
      // when registration or removal changes that set.
      if (scope === 'register' && !client.projectIds.includes(target)) {
        client.projectIds.push(target);
        client.revision++;
      }
      if (scope === 'remove' && client.projectIds.includes(target)) {
        client.projectIds = client.projectIds.filter((x) => x !== target);
        client.revision++;
      }
      // Keep transient progress out of the durable idempotency ledger.
      entry.result =
        'workspaceId' in result ? { ...result, progress: undefined } : result;
      audit('ok');
      return ok(result);
    } catch (error) {
      const code =
        error instanceof AppError &&
        ['not_found', 'conflict'].includes(error.code)
          ? error.code
          : error instanceof Rejection
            ? error.message
            : error instanceof z.ZodError ||
                (error instanceof AppError && error.code === 'invalid_input') ||
                (error instanceof Error && error.message === 'invalid_input')
              ? 'invalid_request'
              : error instanceof Error &&
                  (isJiraError(error.message) ||
                    [
                      'not_found',
                      'conflict',
                      'denied',
                      'unsupported_capability',
                      'persistence_failed',
                      'outcome_unknown',
                      'unavailable',
                    ].includes(error.message))
                ? error.message
                : 'execution_failed';
      if (features.includes(method)) audit(code);
      return {
        ...base,
        ok: false,
        error: {
          code,
          ...(code === 'conflict' &&
          error instanceof Error &&
          'activeTurnId' in error &&
          id.safeParse(error.activeTurnId).success
            ? { activeTurnId: error.activeTurnId }
            : {}),
          message: isJiraError(code)
            ? jiraGuidance[code]
            : code.replaceAll('_', ' '),
          retryable: code === 'unavailable',
        },
      };
    }
  }
  function enable(): Promise<void> {
    if (starting) return starting;
    if (stop) return Promise.resolve();
    const epoch = ++generation;
    starting = listen(dir, handle)
      .then((shutdown) => {
        if (epoch !== generation) {
          shutdown();
          return;
        }
        stop = shutdown;
        try {
          state = load();
          state.enabled = true;
          save();
        } catch (error) {
          close();
          throw error;
        }
      })
      .finally(() => {
        starting = undefined;
      });
    return starting;
  }
  function updateGrant(input: unknown): Grant {
    const parsed = grantEdit.safeParse(input);
    if (!parsed.success) reject('invalid_request');
    const edit = parsed.data;
    const now = Date.now();
    const current = state.grants.find((g) => g.clientId === edit.clientId);
    if (!stop || !state.enabled || !current || !isGrantActive(current, now))
      reject('denied');
    if (
      current.revision !== edit.expectedRevision ||
      current.revision >= Number.MAX_SAFE_INTEGER
    )
      reject('conflict');
    const policy = edit.policy ?? current.policy;
    if (!withinScopes(current.scopes, policy.actions)) reject('denied');
    const next: Grant = {
      ...current,
      policy,
      revision: current.revision + 1,
      ...(edit.lifetime === undefined ? {} : grantDeadline(edit.lifetime, now)),
    };
    // Replacing the grant object invalidates outstanding identity checks. Only
    // publish the revision after the private file was atomically replaced.
    const candidate = {
      ...state,
      grants: state.grants.map((g) => (g === current ? next : g)),
    };
    recordAudit(candidate, {
      clientId: next.clientId,
      method: 'grant.update',
      outcome: 'updated',
      revision: next.revision,
      start: now,
      duration: Date.now() - now,
    });
    save(candidate);
    state = candidate;
    return next;
  }
  const auditRevocation = (
    client: Grant,
    method: 'grant.revoke' | 'grant.disable',
  ) => {
    recordAudit(state, {
      clientId: client.clientId,
      revision: client.revision,
      method,
      outcome: 'revoked',
      start: Date.now(),
      duration: 0,
    });
  };
  return {
    enable,
    close,
    disable() {
      close();
      if (!state.enabled) return;
      state.enabled = false;
      for (const client of state.grants)
        auditRevocation(client, 'grant.disable');
      state.grants = [];
      save();
    },
    revoke(clientId: string) {
      batches?.revoke(clientId);
      const client = state.grants.find((g) => g.clientId === clientId);
      if (client) auditRevocation(client, 'grant.revoke');
      state.grants = state.grants.filter((g) => g.clientId !== clientId);
      if (state.enabled) save();
    },
    // Internal Desktop operations only. Pairing and the v1 socket cannot edit policy.
    grantDetails() {
      return state.enabled
        ? state.grants.filter((g) => isGrantActive(g)).map(details)
        : [];
    },
    updateGrant(input: unknown) {
      return details(updateGrant(input));
    },
    status() {
      return {
        enabled: state.enabled,
        clients: state.grants
          .filter((g) => isGrantActive(g))
          .map(({ clientId, label, expiresAt }) => ({
            clientId,
            label,
            expiresAt,
          })),
      };
    },
  };
}
