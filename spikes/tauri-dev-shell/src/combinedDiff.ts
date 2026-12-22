import type { DiffQuery, DiffSet, FileDiff } from '@shared/review';

const MAX_SIDE = 64 * 1024;
const MAX_PATCH = 128 * 1024;
const MAX_RESPONSE = 1024 * 1024 - 4096;
const encoder = new TextEncoder();
const destinations = new Set([
  'README.md',
  'alpha.txt',
  'bravo.txt',
  'renamed.txt',
  'new.txt',
  'binary.bin',
]);

function fields(
  value: unknown,
  ...keys: string[]
): value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== keys.length
  )
    return false;
  return keys.every((key) => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    return d?.enumerable && 'value' in d;
  });
}

function boundedArray(value: unknown, max: number): value is unknown[] {
  if (
    !Array.isArray(value) ||
    value.length > max ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    return false;
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    if (!d?.enumerable || !('value' in d)) return false;
  }
  return true;
}

function count(n: unknown): n is number {
  return (
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= MAX_SIDE
  );
}

function listing(value: unknown): value is DiffSet {
  if (
    !fields(value, 'baseRef', 'headRef', 'files') ||
    value.baseRef !== 'HEAD' ||
    value.headRef !== 'HEAD' ||
    !boundedArray(value.files, 64)
  )
    return false;
  const seen = new Set<string>();
  for (const row of value.files) {
    if (
      !fields(row, 'path', 'oldPath', 'change', 'additions', 'deletions') ||
      typeof row.path !== 'string' ||
      !destinations.has(row.path) ||
      seen.has(row.path) ||
      !count(row.additions) ||
      !count(row.deletions) ||
      (row.change === 'renamed'
        ? row.oldPath !== 'alpha.txt' || row.path !== 'renamed.txt'
        : row.oldPath !== null ||
          !['added', 'modified', 'deleted'].some((kind) => row.change === kind))
    )
      return false;
    seen.add(row.path);
  }
  return true;
}

function textSide(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_SIDE &&
    !value.includes('\0') &&
    encoder.encode(value).length <= MAX_SIDE
  );
}

function preview(value: unknown, path: string): value is FileDiff {
  if (
    !fields(value, 'path', 'oldContent', 'newContent', 'hunks') ||
    value.path !== path ||
    path === 'binary.bin' ||
    !textSide(value.oldContent) ||
    !textSide(value.newContent) ||
    !boundedArray(value.hunks, 256)
  )
    return false;
  let remaining = MAX_PATCH;
  for (const hunk of value.hunks) {
    if (
      !fields(hunk, 'oldStart', 'oldLines', 'newStart', 'newLines', 'lines') ||
      !count(hunk.oldStart) ||
      !count(hunk.newStart) ||
      !count(hunk.oldLines) ||
      !count(hunk.newLines) ||
      !boundedArray(hunk.lines, remaining)
    )
      return false;
    let oldLines = 0;
    let newLines = 0;
    for (const line of hunk.lines) {
      if (
        typeof line !== 'string' ||
        line.length > remaining ||
        !/^[ +-]/u.test(line) ||
        /[\0\n]/u.test(line)
      )
        return false;
      remaining -= encoder.encode(line).length + 1;
      if (remaining < 0) return false;
      if (line[0] !== '+') oldLines++;
      if (line[0] !== '-') newLines++;
    }
    if (oldLines !== hunk.oldLines || newLines !== hunk.newLines) return false;
  }
  return encoder.encode(JSON.stringify(value)).length <= MAX_RESPONSE;
}

type Ticket =
  | {
      channel: 'diff:query';
      payload: DiffQuery;
    }
  | {
      channel: 'diff:fileQuery';
      payload: { list: number; arg: DiffQuery & { path: string } };
    };

// A local ticket invalidates asynchronous work before reaching the bridge.
// The native listing ID separately binds file selection to an accepted list.
export class CombinedDiffReads {
  private current?: Ticket;
  private lastList = 0;
  private published = false;
  private readonly paths = new Set<string>();

  clear() {
    this.current = undefined;
    this.published = false;
    this.paths.clear();
  }

  retire(frame: unknown): boolean {
    if (!fields(frame, 'retiredCombinedList')) return false;
    const list: unknown = Object.getOwnPropertyDescriptor(
      frame,
      'retiredCombinedList',
    )?.value;
    if (
      typeof list !== 'number' ||
      !Number.isSafeInteger(list) ||
      list < 1 ||
      list < this.lastList
    )
      return false;
    // A private cancellation may overtake its invoke response. Reject all
    // replies through that list, but keep a pending Refresh for a later ID.
    this.lastList = list;
    if (!this.published) return false;
    this.clear();
    return true;
  }

  reserve(channel: Ticket['channel'], req: unknown): Ticket | undefined {
    const list = channel === 'diff:query';
    if (list) this.clear();
    else if (!this.paths.size) return;
    else this.current = undefined;

    if (
      !fields(
        req,
        'workspaceId',
        'targetRef',
        'scope',
        ...(list ? [] : ['path']),
      )
    )
      return;
    // Never invoke a caller's property getter, including through a proxy.
    const workspaceId: unknown = Object.getOwnPropertyDescriptor(
      req,
      'workspaceId',
    )?.value;
    const targetRef: unknown = Object.getOwnPropertyDescriptor(
      req,
      'targetRef',
    )?.value;
    const scope: unknown = Object.getOwnPropertyDescriptor(req, 'scope')?.value;
    if (
      workspaceId !== 'dev-workspace' ||
      targetRef !== 'main' ||
      !fields(scope, 'kind') ||
      Object.getOwnPropertyDescriptor(scope, 'kind')?.value !== 'uncommitted'
    )
      return;
    const query: DiffQuery = {
      workspaceId,
      targetRef,
      scope: { kind: 'uncommitted' },
    };
    if (channel === 'diff:query') {
      this.current = { channel, payload: query };
    } else {
      const path: unknown = Object.getOwnPropertyDescriptor(req, 'path')?.value;
      if (typeof path !== 'string' || !this.paths.has(path)) return;
      this.current = {
        channel,
        payload: { list: this.lastList, arg: { ...query, path } },
      };
    }
    return this.current;
  }

  owns(ticket: Ticket) {
    return this.current === ticket;
  }

  accept(ticket: Ticket, reply: unknown): DiffSet | FileDiff | undefined {
    if (
      !this.owns(ticket) ||
      !fields(reply, 'list', 'value') ||
      typeof reply.list !== 'number' ||
      !Number.isSafeInteger(reply.list)
    )
      return;
    if (ticket.channel === 'diff:query') {
      if (reply.list <= this.lastList || !listing(reply.value)) return;
      this.lastList = reply.list;
      this.published = true;
      for (const row of reply.value.files) this.paths.add(row.path);
    } else if (
      reply.list !== ticket.payload.list ||
      !preview(reply.value, ticket.payload.arg.path)
    )
      return;
    this.current = undefined;
    return reply.value;
  }
}
