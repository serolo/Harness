import { expect, it, vi } from 'vitest';
import type { AppContext } from '../context';
import { desktopBatches } from './desktopBatches';
const snapshot = vi.hoisted(() => vi.fn());
vi.mock('./sessionOps', () => ({ sessionSnapshot: snapshot }));
vi.mock('./batchChild', () => ({ createBatchChild: () => vi.fn() }));
vi.mock('./workspaces', () => ({ controlWorkspaces: () => vi.fn() }));

function fixture(links: Map<string, string | null>, status = 'completed') {
  const isContextActive = vi.fn(() => false);
  const questionTurns = new Set<string>();
  const db = {
    selectFrom: (table: string) =>
      table === 'events'
        ? {
            select: () => ({
              where: (_field: string, _eq: string, id: string) => ({
                where: () => ({
                  executeTakeFirst: async () =>
                    questionTurns.has(id) ? { id: 'event' } : undefined,
                }),
              }),
            }),
          }
        : {
            select: () => ({
              where: (_key: string, _op: string, id: string) => ({
                executeTakeFirst: async () =>
                  links.has(id)
                    ? { follow_up_turn_id: links.get(id) }
                    : undefined,
              }),
            }),
          },
  };
  const options = desktopBatches({
    db,
    harness: { isContextActive },
  } as unknown as AppContext);
  snapshot.mockImplementation(async (_ctx, id) => ({
    turnId: id,
    workspaceId: 'ws',
    chatId: 'chat',
    status: id === 'two' ? status : 'completed',
    ...(id === 'two' && status === 'needs_input' ? { questionId: 'next' } : {}),
  }));
  return {
    questionTurns,
    isContextActive,
    answer: () => options.answered('initial', 'project'),
    recover: () => options.recover!('initial', 'project'),
  };
}

it.each([
  'running',
  'error',
  'interrupted',
  'failed',
  'needs_input',
  'completed',
])('checks the final answer in a chain ending in %s', async (status) => {
  const f = fixture(
    new Map([
      ['initial', 'one'],
      ['one', 'two'],
    ]),
    status,
  );
  const answer = await f.answer();
  if (status === 'running') {
    expect(answer).toBe(false);
    await expect(f.recover()).rejects.toThrow('conflict');
  } else if (status === 'needs_input') {
    expect(answer).toEqual({ turnId: 'two', questionId: 'next' });
  } else if (status === 'completed') {
    expect(answer).toBe(true);
  } else {
    expect(answer).toBe('failed');
    await expect(f.recover()).resolves.toMatchObject({ status: 'failed' });
  }
});

it.each(['chatId', 'workspaceId'])(
  'rejects an answer that changes %s',
  async (key) => {
    const f = fixture(new Map([['initial', 'one']]));
    snapshot.mockImplementation(async (_ctx, id) => ({
      turnId: id,
      workspaceId: 'ws',
      chatId: 'chat',
      status: 'completed',
      [key]: id,
    }));
    await expect(f.answer()).rejects.toThrow('conflict');
  },
);

it('distinguishes an active answer claim from a stranded claim without a follow-up', async () => {
  const f = fixture(new Map([['initial', null]]));
  f.isContextActive.mockReturnValue(true);
  expect(await f.answer()).toBe(false);
  expect(f.isContextActive).toHaveBeenCalledWith('ws', 'chat');
  f.isContextActive.mockReturnValue(false);
  expect(await f.answer()).toBe('failed');
});

it('treats a superseded question as retryable once the manual turn stops', async () => {
  const f = fixture(new Map());
  f.isContextActive.mockReturnValue(true);
  expect(await f.answer()).toBe(false);
  f.isContextActive.mockReturnValue(false);
  expect(await f.answer()).toBe('failed');
  snapshot.mockResolvedValueOnce({
    turnId: 'initial',
    workspaceId: 'ws',
    chatId: 'chat',
    status: 'needs_input',
    questionId: 'still-current',
  });
  expect(await f.answer()).toBe(false);
});

it('never counts an unclaimed nested question displaced before first resume as success', async () => {
  const f = fixture(new Map([['initial', 'one']]));
  f.questionTurns.add('one');
  f.isContextActive.mockReturnValue(true);
  expect(await f.answer()).toBe(false);
  f.isContextActive.mockReturnValue(false);
  expect(await f.answer()).toBe('failed');
  expect(await f.recover()).toMatchObject({ status: 'failed' });
});
