import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { markBatchChat } from './batchOwnership';
import { batchRemediation, isJiraError } from './batchDiagnostics';
import { digest, manifestSchema, type BatchItem } from './batchManifest';
export type { BatchItem } from './batchManifest';

export interface BatchAuth {
  clientId: string;
  requestId: string;
  check: (projectId: string) => void;
  approve: (detail: string, projectIds: readonly string[]) => Promise<boolean>;
}
export type BatchChild = (input: {
  projectId: string;
  attemptId: string;
  workspaceId: string;
  chatId?: string;
  instructions: string;
  access: BatchItem['access'];
  signal: AbortSignal;
  check: () => void;
  checkpoint: (ids: { chatId: string; turnId?: string }) => void;
}) => Promise<{
  turnId: string;
  chatId: string;
  questionId?: string;
  costMicros?: number;
}>;
export interface BatchOptions {
  dir: string;
  createWorkspace: (
    item: BatchItem,
    check: () => void,
    checkpoint: (id: string) => void,
    approve: (detail: string) => Promise<boolean>,
  ) => Promise<string>;
  child: BatchChild;
  answered: (
    turnId: string,
    projectId: string,
  ) => Promise<boolean | 'failed' | { turnId: string; questionId: string }>;
  warnings?: (items: readonly BatchItem[]) => Promise<string[]>;
  recover?: (
    turnId: string,
    projectId: string,
  ) => Promise<{
    status: string;
    turnId?: string;
    questionId?: string;
    costMicros?: number;
  }>;
  validateProjects?: (ids: string[]) => Promise<void>;
  hasGrant?: (clientId: string) => boolean;
  cap?: number;
}
const id = z.string().min(1).max(128);
const attempt = z.object({
  attemptId: id,
  workspaceId: id.optional(),
  chatId: id.optional(),
  turnId: id.optional(),
  costMicros: z.number().nonnegative().optional(),
});
const progress = attempt.partial().extend({
  id,
  projectId: id,
  status: z.enum([
    'pending',
    'running',
    'completed',
    'failed',
    'blocked',
    'needs_input',
    'cancelled',
    'interrupted',
  ]),
  questionId: z.string().max(180).optional(),
  error: z.string().max(128).optional(),
});
const runSchema = z.object({
  runId: id,
  planId: id,
  status: z.enum([
    'running',
    'paused',
    'completed',
    'failed',
    'cancelled',
    'interrupted',
  ]),
  items: z.array(progress).max(16),
});
type Run = z.infer<typeof runSchema>;
type Row = Run['items'][number];
const recordSchema = z.object({
  planId: id,
  clientId: id,
  manifest: manifestSchema,
  warnings: z.array(z.string().max(512)).max(16).default([]),
  digest: z.string(),
  run: runSchema.optional(),
  prepared: z.array(id).max(16).default([]),
  attempts: z.array(attempt).max(64),
  remainingMs: z.number(),
  deadline: z.number().optional(),
  requests: z.array(z.object({ id, method: z.string() })).max(160),
});
type RecordState = z.infer<typeof recordSchema>;
// Nested PR previews must use the complete reviewed manifest, even when only
// one child needs a checkout or a retry.
function projectIds(items: readonly BatchItem[]) {
  return [...new Set(items.map((item) => item.projectId))];
}
const storage = z.array(recordSchema).max(96);
const planParams = z.object({ manifest: manifestSchema }).strict();
const startParams = z.object({ planId: id }).strict();
const runParams = z.object({ runId: id }).strict();
function invalid(): never {
  throw new Error('invalid_input');
}
function conflict(): never {
  throw new Error('conflict');
}
function snapshot(run: Run) {
  return {
    ...run,
    items: run.items.map((i) => ({
      ...i,
      ...batchRemediation(i.error),
      ...(i.workspaceId
        ? { workspaceUrl: 'harness://workspace/' + i.workspaceId }
        : {}),
      ...(i.costMicros !== undefined ? { costIsEstimate: true } : {}),
    })),
  };
}
function preview(r: RecordState) {
  return {
    planId: r.planId,
    digest: r.digest,
    manifest: r.manifest,
    approvals: [
      ...r.warnings,
      'Desktop checks key permissions for each start, retry or resume. One retained worktree per item. No setup scripts.',
      'PR heads receive a separate permission check. No automatic answers or publishing.',
    ],
    setup: [],
  };
}

// Only main writes this private journal. Persist the attempt before touching Git
// and each allocated ID before continuing. A restart never launches a provider.
export function createBatches(options: BatchOptions) {
  const cap = options.cap ?? 2;
  if (!Number.isInteger(cap) || cap < 1 || cap > 2) invalid();
  const path = join(options.dir, 'batches.v1.json');
  const maxBytes = 16 * 1024 * 1024;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (
    stat &&
    (!stat.isFile() ||
      stat.size > maxBytes ||
      stat.uid !== process.getuid?.() ||
      stat.mode & 0o077)
  )
    throw new Error('unavailable');
  const records = stat
    ? storage.parse(JSON.parse(readFileSync(path, 'utf8')))
    : [];
  let closed = false;
  const active = new Map<string, AbortController>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const owners = new Map<string, BatchAuth>();
  const locked = new Set<string>();
  function persist() {
    const tmp = path + '.' + randomUUID();
    try {
      const body = JSON.stringify(records);
      if (Buffer.byteLength(body) > maxBytes) throw new Error();
      writeFileSync(tmp, body, { flag: 'wx', mode: 0o600, flush: true });
      renameSync(tmp, path);
    } catch {
      closed = true;
      for (const c of active.values()) c.abort();
      for (const timer of timers.values()) clearTimeout(timer);
      throw new Error('persistence_failed');
    }
  }
  function pauseClock(r: RecordState) {
    const key = r.planId;
    clearTimeout(timers.get(key));
    timers.delete(key);
    owners.delete(key);
    if (r.deadline !== undefined)
      r.remainingMs = Math.max(0, r.deadline - Date.now());
    delete r.deadline;
  }
  function halt(
    r: RecordState,
    status: 'interrupted' | 'cancelled' | 'failed',
    reason: string,
  ) {
    const run = r.run!;
    run.status = status;
    pauseClock(r);
    for (const row of run.items) {
      if (
        row.status === 'running' ||
        (status !== 'interrupted' &&
          (['pending', 'blocked'].includes(row.status) ||
            (status === 'cancelled' &&
              ['needs_input', 'interrupted'].includes(row.status))))
      ) {
        row.status = status === 'failed' ? 'blocked' : status;
        row.error = reason;
        if (row.attemptId) active.get(row.attemptId)?.abort();
      }
    }
  }
  for (const r of records) {
    if (r.digest !== digest(r.manifest)) throw new Error('unavailable');
    for (const row of [...r.attempts, ...(r.run?.items ?? [])])
      if (row.chatId) markBatchChat(options.dir, row.chatId);
    if (r.run?.status === 'running') halt(r, 'interrupted', 'restart');
  }
  if (stat) persist();
  function authorize(r: RecordState, auth: BatchAuth) {
    if (closed) throw new Error('unavailable');
    if (r.clientId !== auth.clientId) throw new Error('denied');
    for (const item of r.manifest.items) auth.check(item.projectId);
  }
  function finish(r: RecordState) {
    const run = r.run!;
    if (run.items.some((i) => i.status === 'running' || i.status === 'pending'))
      return;
    run.status = run.items.some((i) => i.status === 'needs_input')
      ? 'paused'
      : run.items.every((i) => i.status === 'completed')
        ? 'completed'
        : 'failed';
    pauseClock(r);
  }
  // Name and port allocation must finish before another batch checkout starts.
  let checkouts = Promise.resolve();
  function launch(r: RecordState, row: Row, item: BatchItem, auth: BatchAuth) {
    const attemptId = randomUUID();
    const controller = new AbortController();
    const { signal } = controller;
    const entry: z.infer<typeof attempt> = { attemptId };
    r.attempts.push(entry);
    row.attemptId = attemptId;
    row.status = 'running';
    delete row.error;
    delete row.questionId;
    delete row.turnId;
    active.set(attemptId, controller);
    persist();
    function check() {
      if (
        signal.aborted ||
        r.run?.status !== 'running' ||
        row.attemptId !== attemptId ||
        Date.now() >= (r.deadline ?? 0)
      )
        conflict();
      authorize(r, auth);
    }
    function checkpoint(
      ids: Partial<Pick<Row, 'workspaceId' | 'chatId' | 'turnId'>>,
    ) {
      if (closed || row.attemptId !== attemptId) return;
      for (const key of ['workspaceId', 'chatId', 'turnId'] as const) {
        const value = ids[key];
        if (value) {
          if (row[key] && row[key] !== value) conflict();
          if (key === 'chatId' && !row.chatId)
            markBatchChat(options.dir, value);
          row[key] = entry[key] = value;
        }
      }
      persist();
    }
    async function execute() {
      try {
        check();
        if (row.workspaceId && !r.prepared.includes(row.workspaceId))
          conflict();
        let workspaceId = row.workspaceId;
        if (!workspaceId) {
          const checkout = checkouts.then(() => {
            check();
            return options.createWorkspace(
              item,
              check,
              (id) => checkpoint({ workspaceId: id }),
              async (detail) => {
                check();
                const accepted = await auth.approve(
                  detail,
                  projectIds(r.manifest.items),
                );
                check();
                return accepted;
              },
            );
          });
          checkouts = checkout.then(
            () => {},
            () => {},
          );
          workspaceId = await checkout;
        }
        if (!r.prepared.includes(workspaceId)) r.prepared.push(workspaceId);
        checkpoint({ workspaceId });
        check();
        const result = await options.child({
          projectId: item.projectId,
          workspaceId,
          attemptId,
          chatId: row.chatId,
          instructions: item.instructions,
          access: item.access,
          check,
          signal,
          checkpoint,
        });
        checkpoint({ turnId: result.turnId, chatId: result.chatId });
        check();
        if (result.costMicros !== undefined) {
          entry.costMicros = result.costMicros;
          row.costMicros = (row.costMicros ?? 0) + result.costMicros;
        }
        row.status = result.questionId ? 'needs_input' : 'completed';
        row.questionId = result.questionId;
      } catch (error) {
        if (!signal.aborted && r.run?.status === 'running') {
          row.status = 'failed';
          row.error =
            error instanceof Error &&
            (isJiraError(error.message) ||
              [
                'denied',
                'conflict',
                'unsupported_capability',
                'codex_project_config',
                'checkout_unverified',
                'not_found',
                'outcome_unknown',
              ].includes(error.message))
              ? error.message
              : 'execution_failed';
          if (r.manifest.failurePolicy === 'fail-fast')
            halt(r, 'failed', 'fail_fast');
        }
      } finally {
        active.delete(attemptId);
        if (!closed) {
          persist();
          pump();
        }
      }
    }
    void execute().catch(() => {
      /* A failed journal write already stopped admission. */
    });
  }
  function pump() {
    if (closed) return;
    for (const r of records) {
      const run = r.run;
      if (run?.status !== 'running') continue;
      const auth = owners.get(r.planId)!;
      try {
        authorize(r, auth);
      } catch {
        halt(r, 'interrupted', 'denied');
        continue;
      }
      const { items, concurrency, maxTurns } = r.manifest;
      // Iterate to a fixed point so dependency order in the manifest is irrelevant.
      let changed = true;
      while (changed) {
        changed = false;
        for (const [index, row] of run.items.entries()) {
          if (row.status !== 'pending') continue;
          const item = items[index]!;
          const deps = item.dependsOn.map((id) =>
            run.items.find((i) => i.id === id)!,
          );
          if (
            deps.some((i) =>
              [
                'failed',
                'blocked',
                'cancelled',
                'interrupted',
                'needs_input',
              ].includes(i.status),
            )
          ) {
            row.status = 'blocked';
            changed = true;
            continue;
          }
          if (!deps.every((i) => i.status === 'completed')) continue;
          if (r.attempts.length >= maxTurns) {
            row.status = 'failed';
            row.error = 'turn_limit';
            changed = true;
            continue;
          }
          if (
            active.size >= cap ||
            run.items.filter((i) => i.status === 'running').length >=
              concurrency
          )
            continue;
          launch(r, row, item, auth);
        }
      }
      finish(r);
    }
    persist();
  }
  const pending = new Set<string>();
  async function dispatch(
    method: string,
    params: unknown,
    auth: BatchAuth,
  ): Promise<Run | ReturnType<typeof preview>> {
    if (closed) throw new Error('unavailable');
    const key = JSON.stringify([auth.clientId, auth.requestId]);
    if (pending.has(key)) conflict();
    const prior = records.find(
      (r) =>
        r.clientId === auth.clientId &&
        r.requests.some((q) => q.id === auth.requestId),
    );
    const request = { id: auth.requestId, method };
    if (method === 'run.plan') {
      const parsed = planParams.safeParse(params);
      if (
        !parsed.success ||
        Buffer.byteLength(JSON.stringify(parsed.data.manifest)) > 131072
      )
        invalid();
      const { manifest } = parsed.data;
      const hash = digest(manifest);
      for (const item of manifest.items) auth.check(item.projectId);
      if (prior) {
        if (
          prior.digest !== hash ||
          !prior.requests.some(
            (q) => q.id === auth.requestId && q.method === method,
          )
        )
          conflict();
        return preview(prior);
      }
      let warnings: string[] = [];
      if (options.validateProjects || options.warnings) {
        pending.add(key);
        try {
          await options.validateProjects?.(projectIds(manifest.items));
          for (const item of manifest.items) auth.check(item.projectId);
          warnings = (await options.warnings?.(manifest.items)) ?? [];
          if (closed) throw new Error('unavailable');
          for (const item of manifest.items) auth.check(item.projectId);
        } finally {
          pending.delete(key);
        }
      }
      if (records.length >= 96) {
        const index = records.findIndex(
          (r) =>
            !locked.has(r.planId) &&
            !r.attempts.some((a) => active.has(a.attemptId)) &&
            (!r.run ||
              ['completed', 'cancelled'].includes(r.run.status) ||
              (r.run.status !== 'running' &&
                options.hasGrant?.(r.clientId) === false)),
        );
        if (index < 0) conflict();
        records.splice(index, 1);
      }
      const r = {
        planId: randomUUID(),
        manifest,
        digest: hash,
        warnings,
        clientId: auth.clientId,
        prepared: [],
        attempts: [],
        remainingMs: manifest.timeoutSeconds * 1000,
        requests: [request],
      };
      records.push(r);
      persist();
      return preview(r);
    }
    const start = method === 'run.start';
    const parsed = (start ? startParams : runParams).safeParse(params);
    if (!parsed.success) invalid();
    const p = parsed.data;
    const r = records.find((r) =>
      'planId' in p ? r.planId === p.planId : r.run?.runId === p.runId,
    );
    if (!r) throw new Error('not_found');
    authorize(r, auth);
    if (method === 'run.status' || method === 'run.wait')
      return snapshot(r.run!);
    if (prior) {
      if (
        prior !== r ||
        !prior.requests.some(
          (q) => q.id === auth.requestId && q.method === method,
        )
      )
        conflict();
      return snapshot(r.run!);
    }
    if (locked.has(r.planId) || r.requests.length >= 160) conflict();
    const cancel = method === 'run.cancel',
      retry = method === 'run.retry',
      resume = method === 'run.resume';
    const run = r.run;
    if (
      start
        ? !!run
        : !run ||
          !(cancel
            ? ['running', 'interrupted', 'paused'].includes(run.status)
            : retry
              ? run.status === 'failed' ||
                (run.status === 'paused' &&
                  run.items.some((i) => i.status === 'failed'))
              : resume && ['paused', 'interrupted'].includes(run.status))
    )
      conflict();
    locked.add(r.planId);
    pending.add(key);
    try {
      const items: Row[] = run
        ? structuredClone(run.items)
        : r.manifest.items.map(({ id, projectId }) => ({
            id,
            projectId,
            status: 'pending',
          }));
      if (!cancel) {
        await options.validateProjects?.(projectIds(r.manifest.items));
        authorize(r, auth);
        if (r.remainingMs <= 0) conflict();
        let progressed = run?.status !== 'paused' || retry;
        for (const row of items) {
          if (row.attemptId && active.has(row.attemptId)) conflict();
          if (row.status === 'needs_input') {
            if (!row.turnId) conflict();
            const answer = await options.answered(row.turnId, row.projectId);
            authorize(r, auth);
            if (!answer) continue;
            progressed = true;
            if (typeof answer === 'object') {
              row.turnId = answer.turnId;
              row.questionId = answer.questionId;
              continue;
            }
            delete row.questionId;
            if (answer === 'failed') {
              row.status = 'failed';
              row.error = 'answer_failed';
            } else row.status = 'completed';
          } else if (row.status === 'interrupted') {
            if (row.turnId && options.recover) {
              const saved = await options.recover(row.turnId, row.projectId);
              authorize(r, auth);
              if (saved.status === 'failed') {
                row.status = 'failed';
                row.error = 'answer_failed';
                delete row.questionId;
                continue;
              }
              if (saved.status === 'completed') {
                row.status = 'completed';
                row.costMicros =
                  (row.costMicros ?? 0) + (saved.costMicros ?? 0);
              } else if (saved.questionId) {
                row.status = 'needs_input';
                row.questionId = saved.questionId;
                row.turnId = saved.turnId ?? row.turnId;
              } else if (
                ['cancelled', 'interrupted', 'error', 'aborted'].includes(
                  saved.status,
                )
              )
                row.status = 'pending';
              else conflict();
            } else row.status = 'pending';
            delete row.error;
          } else if (
            row.status === 'blocked' ||
            (retry && row.status === 'failed')
          )
            row.status = 'pending';
        }
        if (!progressed) conflict();
        if (
          items.some((i) => i.status === 'pending') &&
          r.attempts.length >= r.manifest.maxTurns
        )
          conflict();
      }
      authorize(r, auth);
      const status = run?.status;
      if (
        !(await auth.approve(
          method +
            ' ' +
            (run?.runId ?? r.planId) +
            '\nPlan SHA-256 ' +
            r.digest +
            '\n' +
            JSON.stringify(preview(r)),
          projectIds(r.manifest.items),
        ))
      )
        throw new Error('denied');
      authorize(r, auth);
      if (status !== run?.status) conflict();
      r.requests.push(request);
      if (cancel) {
        halt(r, 'cancelled', 'cancelled');
        persist();
      } else {
        r.run = {
          runId: run?.runId ?? randomUUID(),
          planId: r.planId,
          status: 'running',
          items,
        };
        r.deadline = Date.now() + r.remainingMs;
        owners.set(r.planId, auth);
        const tick = () => {
          if (closed || r.run?.status !== 'running') return;
          const left = r.deadline! - Date.now();
          try {
            authorize(r, auth);
          } catch {
            halt(r, 'interrupted', 'denied');
            persist();
            return;
          }
          if (left <= 0) {
            halt(r, 'failed', 'timeout');
            persist();
            return;
          }
          timers.set(
            r.planId,
            setTimeout(
              () => {
                try {
                  tick();
                } catch {
                  /* persist already closed admission and aborted all children */
                }
              },
              Math.min(left, 1000),
            ),
          );
        };
        tick();
        pump();
      }
      return snapshot(r.run!);
    } finally {
      pending.delete(key);
      locked.delete(r.planId);
    }
  }
  function revoke(clientId?: string) {
    if (closed) return;
    for (const r of records)
      if ((!clientId || r.clientId === clientId) && r.run?.status === 'running')
        halt(r, 'interrupted', 'revoked');
    if (records.length) persist();
  }
  return {
    dispatch,
    revoke,
    close() {
      revoke();
      closed = true;
    },
  };
}
