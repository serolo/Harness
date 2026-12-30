import { createHash } from 'node:crypto';
import fs, { constants, type BigIntStats } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { WikiProposal } from '@shared/knowledge';
import { AppError } from '../error';
import activity from './devShellKnowledgeActivity.json';
import type { KnowledgeRejectionPins } from './devShellSidecar';

const SLOT_BYTES = 2048;
const COMMIT_BYTE = 63;
// Pending is 0x00. A single flipped bit must never turn either state into the other.
const PUBLISHED = 0xff;
const PAYLOAD_START = COMMIT_BYTE + 1;
const CHECKSUM_START = SLOT_BYTES - 32;
// As in devShellSettings, use Darwin's O_NOFOLLOW_ANY for all path components.
const NO_LINKS =
  process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW;
const unavailable = () =>
  new AppError('conflict', 'Disposable proposal storage is unavailable.');
const invalid = () =>
  new AppError('invalid_input', 'Invalid disposable rejection.');
export const ACCEPTED_COMMIT = 'c23a000000000000000000000000000000000001';
const slotIds = activity.proposals.map(({ id }) => id);

export interface KnowledgeRejections {
  list(proposals: WikiProposal[]): WikiProposal[];
  accept?(proposals: WikiProposal[], proposalId: string): WikiProposal;
  reject(
    proposals: WikiProposal[],
    proposalId: string,
    reason?: string,
  ): WikiProposal;
  close(): void;
}

export function normalizeRejectionReason(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value) > 256 ||
    /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
  )
    throw invalid();
  return value.replace(/^ +| +$/gu, '') || undefined;
}

type Pin = KnowledgeRejectionPins['root'];
interface Slot {
  path: string;
  pin: Pin;
  fd: number;
  id: string;
  approval: boolean;
}

function matches(entry: BigIntStats, pin: Pin): boolean {
  return (
    entry.dev.toString() === pin.dev &&
    entry.ino.toString() === pin.ino &&
    Number(entry.uid) === process.getuid?.()
  );
}

function checkFile(entry: BigIntStats, pin: Pin): void {
  if (
    !matches(entry, pin) ||
    !entry.isFile() ||
    entry.nlink !== 1n ||
    (entry.mode & 0o7777n) !== 0o600n ||
    entry.size !== BigInt(SLOT_BYTES)
  )
    throw unavailable();
}

function checkRoot(root: string, pin: Pin): void {
  const stat = fs.lstatSync(root, { bigint: true });
  if (
    !stat.isDirectory() ||
    !matches(stat, pin) ||
    (stat.mode & 0o077n) !== 0n ||
    fs.realpathSync(root) !== root
  )
    throw unavailable();
}

function checkSlot(slot: Slot): void {
  checkFile(fs.lstatSync(slot.path, { bigint: true }), slot.pin);
  checkFile(fs.fstatSync(slot.fd, { bigint: true }), slot.pin);
}

// Hash the entire fixed header and padded body, excluding the publication byte.
function checksum(bytes: Buffer) {
  return createHash('sha256')
    .update(bytes.subarray(0, COMMIT_BYTE))
    .update(bytes.subarray(PAYLOAD_START, CHECKSUM_START))
    .digest();
}

const decisionSchema = z
  .object({
    reviewedAt: z.number().int().max(9_999_999_999_999),
    rejectionReason: z.string().optional(),
  })
  .strict();

// Never reinterpret a rejection-only record as approval-capable.
const v2Schema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('accepted'),
      reviewedAt: decisionSchema.shape.reviewedAt,
    })
    .strict(),
  z.object({ status: z.literal('rejected'), ...decisionSchema.shape }).strict(),
]);
type Decision = z.infer<typeof decisionSchema> | z.infer<typeof v2Schema>;

function applyDecision(
  proposal: WikiProposal,
  decision: Decision,
): WikiProposal {
  if ('status' in decision && decision.status === 'accepted') {
    return { ...proposal, ...decision, acceptedCommit: ACCEPTED_COMMIT };
  }
  return { ...proposal, ...decision, status: 'rejected' };
}

function header({ id, approval }: Slot) {
  const bytes = Buffer.alloc(COMMIT_BYTE);
  bytes.write(`v${approval ? 2 : 1}:dev-project:${id}\n`);
  return bytes;
}

function readDecision(slot: Slot, index: number): Decision | undefined {
  checkSlot(slot);
  const bytes = Buffer.alloc(SLOT_BYTES);
  for (let offset = 0; offset < bytes.length;) {
    const count = fs.readSync(
      slot.fd,
      bytes,
      offset,
      bytes.length - offset,
      offset,
    );
    if (count === 0) throw unavailable();
    offset += count;
  }
  if (!header(slot).equals(bytes.subarray(0, COMMIT_BYTE))) throw unavailable();
  // An interrupted payload has no authority until the commit byte is published.
  if (bytes[COMMIT_BYTE] === 0) return undefined;
  if (
    bytes[COMMIT_BYTE] !== PUBLISHED ||
    !checksum(bytes).equals(bytes.subarray(CHECKSUM_START))
  )
    throw unavailable();
  const end = bytes.indexOf(0, PAYLOAD_START);
  if (end <= PAYLOAD_START || end >= CHECKSUM_START) throw unavailable();
  const decision = (slot.approval ? v2Schema : decisionSchema).parse(
    JSON.parse(bytes.toString('utf8', PAYLOAD_START, end)),
  );
  if (
    decision.reviewedAt < activity.proposals[index].createdAt ||
    ('status' in decision && decision.status === 'accepted' && index !== 0) ||
    ('rejectionReason' in decision &&
      decision.rejectionReason !== undefined &&
      normalizeRejectionReason(decision.rejectionReason) !==
        decision.rejectionReason) ||
    !Buffer.from(JSON.stringify(decision)).equals(
      bytes.subarray(PAYLOAD_START, end),
    ) ||
    bytes.subarray(end, CHECKSUM_START).some((byte) => byte !== 0)
  )
    throw unavailable();
  return decision;
}

function writeAt(fd: number, bytes: Buffer, position: number): void {
  for (let offset = 0; offset < bytes.length;) {
    const count = fs.writeSync(
      fd,
      bytes,
      offset,
      bytes.length - offset,
      position + offset,
    );
    if (count === 0) throw unavailable();
    offset += count;
  }
}

function publish(slot: Slot, decision: Decision, verify: () => void) {
  const bytes = Buffer.alloc(SLOT_BYTES);
  header(slot).copy(bytes);
  const payload = Buffer.from(JSON.stringify(decision));
  if (payload.length >= CHECKSUM_START - PAYLOAD_START) throw unavailable();
  payload.copy(bytes, PAYLOAD_START);
  checksum(bytes).copy(bytes, CHECKSUM_START);
  verify();
  writeAt(slot.fd, bytes.subarray(PAYLOAD_START), PAYLOAD_START);
  fs.fsyncSync(slot.fd);
  verify();
  writeAt(slot.fd, Buffer.from([PUBLISHED]), COMMIT_BYTE);
  fs.fsyncSync(slot.fd);
  verify();
}

// A bounded synchronous operation keeps the Settings queue held from
// authorization through publication. No filesystem errors leave this boundary.
function guarded<T>(operation: () => T): T {
  try {
    return operation();
  } catch {
    throw unavailable();
  }
}

export function openKnowledgeRejections(
  root: string,
  pins: KnowledgeRejectionPins,
  approval = false,
): KnowledgeRejections {
  const slots: Slot[] = [];
  const close = () => {
    let failed = false;
    for (const { fd } of slots.splice(0)) {
      try {
        fs.closeSync(fd);
      } catch {
        failed = true;
      }
    }
    if (failed) throw unavailable();
  };
  const verify = () => {
    if (slots.length !== 2) throw unavailable();
    checkRoot(root, pins.root);
    for (const slot of slots) checkSlot(slot);
  };
  const snapshot = () => {
    verify();
    const values = slots.map(readDecision);
    verify();
    return values;
  };
  guarded(() => {
    try {
      checkRoot(root, pins.root);
      for (const [index, id] of slotIds.entries()) {
        const path = join(root, `.knowledge-rejection-${index}`);
        const pin = pins.slots[index];
        checkFile(fs.lstatSync(path, { bigint: true }), pin);
        const fd = fs.openSync(
          path,
          constants.O_RDWR | constants.O_NONBLOCK | NO_LINKS,
        );
        slots.push({ path, pin, fd, id, approval });
      }
      snapshot();
    } catch (error) {
      close();
      throw error;
    }
  });

  const commit = (
    proposals: WikiProposal[],
    index: number,
    decision: Decision,
  ): WikiProposal => {
    const proposal = proposals[index];
    // The read and publication share the Settings queue. Reread even after
    // an uncertain sync so a committed decision can never be overwritten.
    if (guarded(snapshot)[index] || proposal.status !== 'pending_review')
      throw new AppError('conflict', 'Proposal is no longer pending.');
    if (
      !Number.isSafeInteger(decision.reviewedAt) ||
      decision.reviewedAt < proposal.createdAt ||
      decision.reviewedAt > 9_999_999_999_999
    )
      throw unavailable();
    guarded(() => {
      publish(slots[index], decision, verify);
      if (JSON.stringify(snapshot()[index]) !== JSON.stringify(decision))
        throw unavailable();
    });
    return applyDecision(structuredClone(proposal), decision);
  };
  const accept = (proposals: WikiProposal[], id: string): WikiProposal => {
    const queue = proposals[0];
    if (id !== 'sample-queue' || queue?.id !== id) throw invalid();
    // While slot zero is pending the only possible HEAD is the seed.
    if (queue.baseWikiCommit !== activity.history[0].commit)
      throw new AppError('conflict', 'Proposal base changed.');
    return commit(proposals, 0, { status: 'accepted', reviewedAt: Date.now() });
  };

  return {
    close,
    ...(approval ? { accept } : {}),
    list(proposals) {
      const values = guarded(snapshot);
      return structuredClone(proposals).map((proposal, index) => {
        const decision = values[index];
        return decision ? applyDecision(proposal, decision) : proposal;
      });
    },
    reject(proposals, id, reason) {
      const index = slotIds.indexOf(id);
      if (index < 0 || proposals[index]?.id !== id) throw invalid();
      const normalized =
        reason === undefined ? undefined : normalizeRejectionReason(reason);
      const rejected = {
        reviewedAt: Date.now(),
        ...(normalized ? { rejectionReason: normalized } : {}),
      };
      return commit(
        proposals,
        index,
        approval ? { status: 'rejected', ...rejected } : rejected,
      );
    },
  };
}
