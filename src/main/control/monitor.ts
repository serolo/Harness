import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const id = z.string().min(1).max(128);
const cursor = z.string().min(1).max(80).optional();
const turn = z.object({ turnId: id }).strict();
const task = z.object({ taskId: id }).strict();
export const taskResult = task.extend({
  workspaceId: id,
  status: id,
  turnId: id.optional(),
  runId: id.optional(),
});
export const actionMethods = {
  'session.stop': turn,
  'session.finish': turn,
  'task.list': z.object({ workspaceId: id }).strict(),
  'task.status': task,
  'task.run': task,
};
export const actionResponses = {
  'session.stop': turn,
  'session.finish': turn,
  'task.list': z.object({ tasks: z.array(taskResult) }).strict(),
  'task.status': taskResult,
  'task.run': taskResult,
};
export const watchMethods = {
  'session.wait': turn.extend({ cursor }),
  'session.watch': turn.extend({ cursor }),
  'workspace.watch': z.object({ workspaceId: id, cursor }).strict(),
  'operation.watch': z.object({ operationId: id, cursor }).strict(),
};
const count = z.number().int().nonnegative();
// Only fixed metadata may enter the journal or observation ring.
export const setupOutcome = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('running') }),
  z.object({ status: z.literal('not_configured') }),
  z.object({
    status: z.literal('skipped'),
    reason: z.literal('explicit_opt_out'),
  }),
  z.object({ status: z.literal('succeeded') }),
  z.object({
    status: z.literal('failed'),
    reason: z.enum(['project_setup', 'startup']),
  }),
  z.object({ status: z.literal('unknown'), reason: z.literal('unconfirmed') }),
]);
export type SetupOutcome = z.infer<typeof setupOutcome>;
export const unconfirmed = {
  status: 'unknown',
  reason: 'unconfirmed',
} as const;
export const optedOut = {
  status: 'skipped',
  reason: 'explicit_opt_out',
} as const;
const payload = z.object({
  setupOutcome: setupOutcome.optional(),
  workspaceId: id.optional(),
  turnId: id.optional(),
  chatId: id.optional(),
  operationId: id.optional(),
  status: id.optional(),
  stage: z.string().max(160).optional(),
  questionId: z.string().max(180).optional(),
  usage: z
    .object({
      inputTokens: count.optional(),
      outputTokens: count.optional(),
      cachedInputTokens: count.optional(),
      cacheWriteInputTokens: count.optional(),
      costMicros: count.optional(),
    })
    .optional(),
});
export type Snapshot = z.infer<typeof payload>;
type Scope = 'workspace' | 'session' | 'operation';
type Change = Snapshot & { type: string };
type Entry = { sequence: number; change: Change };
type Channel = {
  epoch: string;
  sequence: number;
  entries: Entry[];
  last?: string;
  terminal?: Snapshot;
};
const WINDOW = 128;
const CHANNELS = 256;

// Independent cursors share a bounded metadata ring. Producers never retain
// sockets, and subscribers do not hold up the agent's write chain.
export class Monitor {
  private channels = new Map<string, Channel>();
  clear() {
    this.channels.clear();
  }
  // A retry after a stale preview must not inherit another attempt's cursors.
  resetOperation(key: string) {
    this.channels.delete('operation/' + key);
  }
  private channel(key: string): Channel {
    const stream = this.channels.get(key) ?? {
      epoch: randomUUID(),
      sequence: 1,
      entries: [],
    };
    this.channels.delete(key);
    this.channels.set(key, stream);
    if (this.channels.size > CHANNELS)
      this.channels.delete(this.channels.keys().next().value!);
    return stream;
  }
  publish(scope: Scope, key: string, change: Change) {
    const stream = this.channels.get(scope + '/' + key);
    if (!stream) return;
    const safe = payload.safeParse(change);
    if (!safe.success) return;
    stream.entries.push({
      sequence: ++stream.sequence,
      change: { ...safe.data, type: change.type },
    });
    if (stream.entries.length > WINDOW) stream.entries.shift();
  }
  async page(
    instanceId: string,
    scope: Scope,
    key: string,
    after: string | undefined,
    read: () => Promise<Snapshot>,
  ) {
    const stream = this.channel(scope + '/' + key);
    const baseline = stream.sequence;
    const fresh = payload.parse(await read());
    // Concurrent readers can finish out of order. A stale running read
    // cannot supersede a durable terminal result.
    const snapshot =
      fresh.status === 'running' && stream.terminal ? stream.terminal : fresh;
    const pos = (n: number) => stream.epoch + ':' + n;
    const seq = Number(after?.split(':')[1]);
    const done =
      scope !== 'workspace' &&
      snapshot.status !== 'running' &&
      snapshot.status !== 'accepted';
    const fingerprint = JSON.stringify(snapshot);
    const state = { ...snapshot, type: done ? 'terminal' : 'snapshot' };
    // Detect durable transitions even when a transport exit was lost.
    if (done) stream.terminal = snapshot;
    if (stream.last === undefined) stream.last = fingerprint;
    else if (
      stream.last !== fingerprint ||
      (done && stream.entries.at(-1)?.change.type === 'activity')
    ) {
      stream.last = fingerprint;
      this.publish(scope, key, state);
    }
    const valid =
      Number.isSafeInteger(seq) &&
      seq >= 1 &&
      seq <= baseline &&
      pos(seq) === after &&
      seq >= stream.sequence - stream.entries.length;
    const encode = (sequence: number, change: Change) => ({
      version: 1,
      instanceId,
      sequence,
      cursor: pos(sequence),
      ...change,
    });
    let events = stream.entries
      .filter((e) => e.sequence > (valid ? seq : baseline))
      .map((e) => encode(e.sequence, e.change));
    if (!valid) {
      if (after !== undefined || events.length >= WINDOW) {
        events = [
          encode(stream.sequence - 1, { ...snapshot, type: 'resync_required' }),
          encode(stream.sequence, state),
        ];
      } else if (
        done ||
        (events.length === 1 && events[0]?.type === 'snapshot')
      ) {
        events = [encode(stream.sequence, state)];
      } else {
        events.unshift(encode(baseline, state));
      }
    }
    return { events, cursor: pos(stream.sequence), done };
  }
}
