import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { batchOwnsChat, markBatchChat } from './batchOwnership';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'batch-ownership-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('keeps ordinary Desktop lookups read-only and private chat markers idempotent', () => {
  expect(batchOwnsChat('manual', dir)).toBe(false);
  expect(readdirSync(dir)).toEqual([]);
  markBatchChat(dir, '../chat');
  markBatchChat(dir, '../chat');
  const markers = join(dir, 'batch-chats');
  const files = readdirSync(markers);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/^[a-f0-9]{64}$/);
  expect(statSync(join(markers, files[0]!)).mode & 0o777).toBe(0o600);
  expect(batchOwnsChat('../chat', dir)).toBe(true);
  expect(batchOwnsChat('manual', dir)).toBe(false);
});

it('recovers legacy chats before a client connects and retains them after journal pruning', () => {
  const file = join(dir, 'batches.v1.json');
  writeFileSync(
    file,
    JSON.stringify([
      {
        attempts: [{ chatId: 'first' }],
        run: { items: [{ chatId: 'second' }] },
      },
    ]),
    { mode: 0o600 },
  );
  expect(batchOwnsChat('first', dir)).toBe(true);
  unlinkSync(file);
  expect(batchOwnsChat('second', dir)).toBe(true);
  expect(batchOwnsChat('unrelated', dir)).toBe(false);
});

it('refuses unsafe ownership directories, marker files and corrupt legacy data', () => {
  const markers = join(dir, 'batch-chats');
  symlinkSync(dir, markers);
  expect(() => batchOwnsChat('chat', dir)).toThrow();
  expect(() => markBatchChat(dir, 'chat')).toThrow();
  unlinkSync(markers);
  markBatchChat(dir, 'chat');
  chmodSync(join(markers, readdirSync(markers)[0]!), 0o644);
  expect(() => batchOwnsChat('chat', dir)).toThrow();
  const file = join(dir, 'batches.v1.json');
  writeFileSync(file, '[{}]', { mode: 0o600 });
  expect(() => batchOwnsChat('other', dir)).toThrow();
  writeFileSync(file, 'private instruction');
  expect(() => batchOwnsChat('other', dir)).toThrow(
    'Could not verify batch chat ownership.',
  );
});
