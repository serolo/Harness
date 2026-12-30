// A dedicated batch chat outlives the run journal. Mark it before launch so
// pruning, revocation and disabling the listener cannot relax its permissions.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { cliControlDir } from '../paths';
import { privateDirectory } from './socket';

const chat = z.object({ chatId: z.string().min(1).max(128).optional() });
const journal = z
  .array(
    z.object({
      attempts: z.array(chat).max(64),
      run: z.object({ items: z.array(chat).max(16) }).optional(),
    }),
  )
  .max(96);
const migrated = new Set<string>();

function privateFile(path: string, maxBytes: number) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (
    !stat.isFile() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0 ||
    stat.size > maxBytes
  )
    throw new Error('Unsafe batch ownership state');
  return true;
}

function marker(dir: string, chatId: string) {
  return join(
    dir,
    'batch-chats',
    createHash('sha256').update(chatId).digest('hex'),
  );
}

export function markBatchChat(dir: string, chatId: string): void {
  privateDirectory(join(dir, 'batch-chats'), true);
  const path = marker(dir, chatId);
  if (!privateFile(path, 0))
    writeFileSync(path, '', { mode: 0o600, flag: 'wx', flush: true });
}

function checkedControlDir() {
  // Desktop can answer before the socket listener has vetted this profile.
  const dir = cliControlDir();
  return privateDirectory(dir, false) ? dir : undefined;
}

export function batchOwnsChat(
  chatId: string,
  dir = checkedControlDir(),
): boolean {
  if (!dir) return false;
  const ready = privateDirectory(join(dir, 'batch-chats'), false);
  const path = marker(dir, chatId);
  if (ready && privateFile(path, 0)) return true;
  // The listener is lazy. A Desktop question can arrive before any CLI
  // operation, including immediately after an upgrade with an old journal.
  if (migrated.has(dir)) return false;
  const file = join(dir, 'batches.v1.json');
  if (!privateFile(file, 16 * 1024 * 1024)) return false;
  let records: z.infer<typeof journal>;
  try {
    records = journal.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    // Native parse diagnostics may quote private instructions from the journal.
    throw new Error('Could not verify batch chat ownership.');
  }
  for (const record of records) {
    for (const row of [...record.attempts, ...(record.run?.items ?? [])]) {
      if (row.chatId) markBatchChat(dir, row.chatId);
    }
  }
  migrated.add(dir);
  return privateFile(path, 0);
}
