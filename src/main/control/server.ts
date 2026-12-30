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
import { AppError } from '../error';
import { cliControlDir } from '../paths';
import { listen, privateDirectory } from './socket';

const text = z
  .string()
  .min(1)
  .max(4096)
  .refine((s) => s.trim() !== '' && !/[\p{Cc}\p{Cf}]/u.test(s));
const projectId = text.refine((s) => s.length <= 128);
const id = z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/);
const scopes = z
  .array(
    z.enum(['metadata', 'register', 'remove', 'workspace', 'setup', 'archive']),
  )
  .min(1)
  .max(6);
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
    z.object({
      clientId: id,
      label,
      scopes,
      projectIds: z.array(projectId),
      expiresAt: z.number(),
      hash: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  ),
  ledger: z.array(
    z.object({
      key: z.string(),
      fingerprint: z.string(),
      at: z.number(),
      result: z.union([workspace, project.strict()]).optional(),
    }),
  ),
  audit: z.array(
    z.object({
      clientId: z.string(),
      method: z.string(),
      projectId: projectId.optional(),
      outcome: z.string(),
      start: z.number(),
      duration: z.number(),
    }),
  ),
});
type State = z.infer<typeof stateSchema>;
type Grant = State['grants'][number];
interface Options {
  dir?: string;
  approve: (message: string) => Promise<boolean>;
  workspaces?: (
    method: string,
    params: Record<string, unknown>,
    check: () => void,
    approve: (detail: string) => Promise<void>,
    progress: (stage: string) => void,
    allowSetup: boolean,
    checkpoint?: (id: string, name: string) => void,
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
  const features = options.workspaces
    ? [...coreFeatures, ...Object.keys(workspaceMethods)]
    : coreFeatures;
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
    stop?.();
    stop = undefined;
  }
  function save() {
    const tmp = file + '.' + randomUUID();
    try {
      if (!privateDirectory(dir, false)) reject('unavailable');
      const json = JSON.stringify(state);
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
  async function confirm(message: string) {
    const now = Date.now();
    prompts = prompts.filter((at) => now - at < 60_000);
    if (prompting || prompts.length >= 12) reject('conflict');
    prompts.push(now);
    prompting = true;
    try {
      if (!(await options.approve(message))) reject('denied');
    } finally {
      prompting = false;
    }
  }
  function authorized(token?: string) {
    if (!token) return;
    const digest = hash(token);
    return state.grants.find(
      (g) =>
        g.expiresAt > Date.now() &&
        timingSafeEqual(digest, Buffer.from(g.hash, 'hex')),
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
    let target: string | undefined;
    function audit(outcome: string) {
      if (!grant || !state.enabled || !stop) return;
      state.audit.push({
        start,
        duration: Date.now() - start,
        method,
        outcome,
        clientId: grant.clientId,
        projectId: target,
      });
      state.audit = state.audit.slice(-256);
      save();
    }
    try {
      if (!parsed.success) reject('invalid_request');
      if (!state.enabled || !stop) reject('unavailable');
      const request = parsed.data;
      method = request.method;
      if (!features.includes(method)) reject('invalid_request');
      grant = authorized(request.token);
      if (method === 'doctor') {
        methods['project.list'].parse(request.params);
        return ok({
          version: '1',
          host: 'electron',
          instanceId,
          features,
          paired: Boolean(grant),
        });
      }
      if (method === 'pair') {
        if (request.token) reject('invalid_request');
        const p = pair.parse(request.params);
        state.grants = state.grants.filter((g) => g.expiresAt > Date.now());
        if (state.grants.length >= 64) reject('conflict');
        const expiresAt = start + p.expiresIn * 1000;
        await confirm(
          `Only approve if the CLI shows ${p.code}.\nClient: ${p.label}\nScopes: ${p.scopes.join(', ')}\nExpires: ${new Date(expiresAt).toISOString()}\nProject IDs: ${p.projectIds.join(', ') || 'none'}`,
        );
        if (!active() || expiresAt <= Date.now()) reject('denied');
        const token = randomBytes(32).toString('hex');
        grant = {
          clientId: randomUUID(),
          label: p.label,
          scopes: p.scopes,
          projectIds: p.projectIds,
          expiresAt,
          hash: hash(token).toString('hex'),
        };
        state.grants.push(grant);
        audit('paired');
        return ok({ token, clientId: grant.clientId });
      }
      const ws = method.startsWith('workspace.')
        ? workspaceMethods[method as keyof typeof workspaceMethods].parse(
            request.params,
          )
        : undefined;
      const params: Record<string, string> = ws
        ? {}
        : methods[method as keyof typeof methods].parse(request.params);
      if (!grant || !request.token) reject('denied');
      const client = grant;
      let reserved = false;
      const checkActive = () => {
        if (
          (!reserved && !active()) ||
          !stop ||
          !state.enabled ||
          (ws && !client.projectIds.includes(ws.projectId)) ||
          authorized(request.token) !== client
        )
          reject('denied');
      };
      target = ws?.projectId ?? params.projectId;
      const runId = randomUUID();
      const stages: string[] = [];
      const allowSetup = client.scopes.includes('setup');
      const create = method === 'workspace.create';
      const archive = method === 'workspace.archive';
      if (ws) {
        checkActive();
        if (
          create &&
          !allowSetup &&
          (!('setup' in ws) ||
            !Array.isArray(ws.setup) ||
            ws.setup.length !== 0)
        )
          reject('denied');
      }
      const dispatchWorkspace = async (
        reservation?: State['ledger'][number],
      ) => {
        if (!ws || !options.workspaces) reject('unavailable');
        const rawResult = await options.workspaces(
          method,
          ws,
          checkActive,
          async (detail) => {
            checkActive();
            if (!active()) reject('denied');
            await confirm(detail);
            if (!active()) reject('denied');
            checkActive();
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
            sendProgress({ ...base, progress: message });
            options.onStage?.({ runId, message });
          },
          allowSetup,
          (workspaceId, name) => {
            if (!reservation || !create) reject('invalid_request');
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
        );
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
      const scope = archive
        ? 'archive'
        : create || method === 'workspace.open'
          ? 'workspace'
          : method === 'project.remove'
            ? 'remove'
            : params.path
              ? 'register'
              : 'metadata';
      if (!client.scopes.includes(scope)) reject('denied');
      const ids = client.projectIds;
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
      const key = [client.clientId, method, requestId].join('/');
      const fingerprint = createHmac('sha256', request.token)
        .update(JSON.stringify(ws ?? params))
        .digest('hex');
      state.ledger = state.ledger.filter(
        (entry) => start - entry.at < 7 * 86400000,
      );
      const previous = state.ledger.find((entry) => entry.key === key);
      if (previous) {
        if (previous.fingerprint !== fingerprint) reject('conflict');
        if (!previous.result) reject('outcome_unknown');
        return ok(previous.result);
      }
      if (target && !ids.includes(target)) reject('denied');
      if (state.ledger.length >= 1024) reject('unavailable');
      if (
        params.url &&
        !/^https:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9._/-]+$/.test(params.url)
      )
        reject('invalid_request');
      if (!archive)
        await confirm(
          `Allow ${method} for ${client.label}?\n${JSON.stringify(ws ?? params, null, 2)}`,
        );
      checkActive();
      if (state.ledger.some((entry) => entry.key === key)) reject('conflict');
      if (target && !client.projectIds.includes(target)) reject('denied');
      // Reserve before the first external side effect. A crash retains an
      // unknown outcome, so retrying cannot silently repeat the mutation.
      const entry: State['ledger'][number] = { key, fingerprint, at: start };
      state.ledger.push(entry);
      save();
      // Once approved, the operation belongs to Desktop even if its observer leaves.
      reserved = true;
      let result: Project | z.infer<typeof workspace>;
      if (ws) {
        try {
          const value = await dispatchWorkspace(entry);
          if ('workspaces' in value) reject('invalid_request');
          result = value;
        } finally {
          if (create) options.onStage?.({ runId, message: null });
        }
      } else {
        result = project.parse(
          await options.projects(method, params, [...ids], checkActive),
        );
      }
      checkActive();
      target = result.projectId;
      if (scope === 'register' && !client.projectIds.includes(target))
        client.projectIds.push(target);
      if (scope === 'remove')
        client.projectIds = client.projectIds.filter((x) => x !== target);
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
                  [
                    'not_found',
                    'conflict',
                    'denied',
                    'unsupported_capability',
                  ].includes(error.message)
                ? error.message
                : 'execution_failed';
      if (features.includes(method)) audit(code);
      return {
        ...base,
        ok: false,
        error: {
          code,
          message: code.replaceAll('_', ' '),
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
  return {
    enable,
    close,
    disable() {
      close();
      if (!state.enabled) return;
      state.enabled = false;
      state.grants = [];
      save();
    },
    revoke(clientId: string) {
      state.grants = state.grants.filter((g) => g.clientId !== clientId);
      if (state.enabled) save();
    },
    status() {
      return {
        enabled: state.enabled,
        clients: state.grants
          .filter((g) => g.expiresAt > Date.now())
          .map(({ clientId, label, expiresAt }) => ({
            clientId,
            label,
            expiresAt,
          })),
      };
    },
  };
}
