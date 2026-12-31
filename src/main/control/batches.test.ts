import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBatches, type BatchOptions, type BatchChild } from './batches';

const jira = (n: number, dependsOn: string[] = []) => ({
  id: 'job' + n,
  projectId: 'test',
  source: { jira: 'TEST-' + n },
  provider: 'codex',
  instructions: 'Inspect issue ' + n,
  dependsOn,
});
const result = (n: number) => ({
  turnId: 'turn' + n,
  chatId: 'chat' + n,
  costMicros: 200,
});
function hold({ signal }: Parameters<BatchChild>[0]) {
  return new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(new Error('cancelled')), {
      once: true,
    }),
  );
}
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) cleanup();
});
function fixture(cap = 2) {
  const dir = mkdtempSync(join(tmpdir(), 'harness-batch-'));
  const createWorkspace = vi.fn<BatchOptions['createWorkspace']>(
    async (item, check, save) => {
      check();
      const id = 'ws-' + item.id;
      save(id);
      return id;
    },
  );
  const child = vi.fn<BatchChild>(async ({ workspaceId }) =>
    result(Number(workspaceId.slice(6))),
  );
  const answered = vi.fn<BatchOptions['answered']>(async () => false);
  const recover = vi.fn<NonNullable<BatchOptions['recover']>>(async () => ({
    status: 'interrupted',
  }));
  const options = { dir, child, createWorkspace, answered, recover, cap };
  let engine = createBatches(options);
  cleanups.push(() => {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const check = vi.fn((_projectId: string) => {});
  const approve = vi.fn(async (_detail: string) => true);
  type Response = Awaited<ReturnType<typeof engine.dispatch>>;
  function call(
    op: 'plan',
    params: unknown,
    clientId?: string,
    requestId?: string,
  ): Promise<Extract<Response, { digest: string }>>;
  function call(
    op: 'start' | 'status' | 'wait' | 'retry' | 'cancel' | 'resume',
    params: unknown,
    clientId?: string,
    requestId?: string,
  ): Promise<Extract<Response, { runId: string }>>;
  function call(
    op: string,
    params: unknown,
    clientId = 'alice',
    requestId: string = randomUUID(),
  ) {
    return engine.dispatch('run.' + op, params, {
      clientId,
      requestId,
      check,
      approve,
    });
  }
  async function start(manifest: unknown, owner = 'alice') {
    const { planId } = await call('plan', { manifest }, owner);
    const { runId } = await call('start', { planId }, owner);
    return { runId };
  }
  return {
    call,
    start,
    check,
    approve,
    child,
    answered,
    recover,
    createWorkspace,
    restart() {
      engine.close();
      engine = createBatches(options);
    },
  };
}

describe('Desktop batch orchestration', () => {
  it.each([
    { items: [] },
    { items: [jira(1)], concurrency: 3 },
    { items: [jira(1)], timeoutSeconds: 9 },
    { items: [jira(1)], maxTurns: 65 },
    { items: [jira(1)], nested: true },
    { items: [jira(1, ['job2']), jira(2, ['job1'])] },
    { items: [jira(1, ['missing'])] },
    { items: [jira(1), { ...jira(2), id: 'job1' }] },
    { items: [jira(1), { ...jira(2), source: { jira: 'test-1' } }] },
    {
      items: [1, 2].map((n) => ({
        ...jira(n),
        source: { base: 'main', branch: 'same' },
      })),
    },
    { items: [{ ...jira(1), access: 'full' }] },
    { items: [{ ...jira(1), provider: 'shell' }] },
    { items: [{ ...jira(1), instructions: '/run child' }] },
    { items: [{ ...jira(1), run: { items: [jira(2)] } }] },
    {
      items: [
        jira(1),
        ...Array.from({ length: 9 }, (_, i) => jira(i + 2, ['job1'])),
      ],
    },
  ])('rejects invalid manifest %# before side effects', async (manifest) => {
    const f = fixture();
    await expect(f.call('plan', { manifest })).rejects.toThrow('invalid_input');
    expect(f.createWorkspace).not.toHaveBeenCalled();
    expect(f.approve).not.toHaveBeenCalled();
  });
  it('binds the dry plan to its owner, rechecks grants after approval and prevents duplicate starts', async () => {
    const f = fixture();
    const manifest = { items: [jira(1)] };
    const { planId, digest } = await f.call('plan', { manifest });
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(f.createWorkspace).not.toHaveBeenCalled();
    await expect(f.call('start', { planId }, 'bob')).rejects.toThrow('denied');
    f.approve.mockImplementationOnce(async () => {
      f.check.mockImplementation(() => {
        throw new Error('denied');
      });
      return true;
    });
    await expect(f.call('start', { planId })).rejects.toThrow('denied');
    expect(f.approve).toHaveBeenCalledWith(expect.stringContaining(digest), [
      'test',
    ]);
    expect(f.createWorkspace).not.toHaveBeenCalled();
    f.check.mockImplementation(() => {});
    const request = randomUUID();
    const { runId } = await f.call('start', { planId }, 'alice', request);
    await expect(
      f.call('start', { planId }, 'alice', request),
    ).resolves.toMatchObject({ runId });
    await expect(f.call('status', { runId }, 'bob')).rejects.toThrow('denied');
    expect(f.createWorkspace).toHaveBeenCalledTimes(1);
  });
  it('runs three Jira jobs in two slots, pauses for a question and retries only the failure', async () => {
    const f = fixture();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.child
      .mockImplementationOnce(async () => {
        await gate;
        return { ...result(1), questionId: 'q' };
      })
      .mockImplementationOnce(async () => {
        await gate;
        throw new Error('sensitive detail');
      });
    const run = await f.start({ items: [jira(1), jira(2), jira(3)] });
    await vi.waitFor(() => expect(f.child).toHaveBeenCalledTimes(2));
    expect(await f.call('status', run)).toMatchObject({
      items: [
        { status: 'running' },
        { status: 'running' },
        { status: 'pending' },
      ],
    });
    release();
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({ status: 'paused' }),
    );
    const paused = await f.call('wait', run);
    expect(paused.items).toMatchObject([
      { status: 'needs_input', questionId: 'q' },
      { status: 'failed', error: 'execution_failed' },
      {
        status: 'completed',
        costMicros: 200,
        costIsEstimate: true,
        workspaceUrl: 'harness://workspace/ws-job3',
      },
    ]);
    expect(JSON.stringify(paused)).not.toContain('sensitive detail');
    await expect(f.call('resume', run)).rejects.toThrow('conflict');
    f.answered.mockResolvedValue(true);
    await f.call('resume', run);
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({ status: 'failed' }),
    );
    await f.call('retry', run);
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({
        status: 'completed',
      }),
    );
    const done = await f.call('status', run);
    expect(done.items[1].attemptId).not.toBe(paused.items[1].attemptId);
    expect(done.items[1].workspaceId).toBe(paused.items[1].workspaceId);
    expect(done.items[2]).toEqual(paused.items[2]);
    expect(f.createWorkspace).toHaveBeenCalledTimes(3);
  });
  it('enforces the shared cap, cancelling only the owning client’s work', async () => {
    const f = fixture(1);
    f.child.mockImplementation(hold);
    const a = await f.start({ items: [jira(1)] });
    const b = await f.start({ items: [jira(2)] }, 'bob');
    expect(f.child).toHaveBeenCalledTimes(1);
    await expect(f.call('cancel', a, 'bob')).rejects.toThrow('denied');
    expect(f.child.mock.calls[0]![0].signal.aborted).toBe(false);
    await f.call('cancel', a);
    await vi.waitFor(() => expect(f.child).toHaveBeenCalledTimes(2));
    expect(f.child.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(f.child.mock.calls[1]![0].signal.aborted).toBe(false);
    expect(await f.call('status', a)).toMatchObject({
      status: 'cancelled',
      items: [{ workspaceId: 'ws-job1' }],
    });
    await f.call('cancel', b, 'bob');
  });
  it('keeps interrupted checkpoints without launching until explicit resume', async () => {
    const f = fixture();
    f.child.mockImplementationOnce((input) => {
      input.checkpoint({ chatId: 'chat1', turnId: 'old' });
      return hold(input);
    });
    const run = await f.start({ items: [jira(1)] });
    await vi.waitFor(() => expect(f.child).toHaveBeenCalledTimes(1));
    f.restart();
    expect(await f.call('status', run)).toMatchObject({
      status: 'interrupted',
      items: [{ chatId: 'chat1', turnId: 'old', workspaceId: 'ws-job1' }],
    });
    expect(f.child).toHaveBeenCalledTimes(1);
    await f.call('resume', run);
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({
        status: 'completed',
      }),
    );
    expect(f.createWorkspace).toHaveBeenCalledTimes(1);
    expect(f.child.mock.calls[1]![0]).toMatchObject({
      chatId: 'chat1',
      workspaceId: 'ws-job1',
    });
  });
  it('blocks transitive dependencies on failure and unblocks in dependency order on retry', async () => {
    const f = fixture();
    f.child.mockRejectedValueOnce(new Error('failed'));
    const run = await f.start({
      items: [jira(3, ['job2']), jira(2, ['job1']), jira(1)],
    });
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({
        status: 'failed',
        items: [
          { status: 'blocked' },
          { status: 'blocked' },
          { status: 'failed' },
        ],
      }),
    );
    await f.call('retry', run);
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({
        status: 'completed',
      }),
    );
    expect(f.createWorkspace.mock.calls.map(([i]) => i.id)).toEqual([
      'job1',
      'job2',
      'job3',
    ]);
  });
  it('reconciles a saved completed turn after restart without re-submitting it', async () => {
    const f = fixture();
    f.child.mockImplementationOnce((input) => {
      input.checkpoint({ chatId: 'chat1', turnId: 'turn1' });
      return hold(input);
    });
    const run = await f.start({ items: [jira(1)] });
    await vi.waitFor(() => expect(f.child).toHaveBeenCalledTimes(1));
    f.restart();
    f.recover.mockResolvedValueOnce({ status: 'completed', costMicros: 42 });
    await f.call('resume', run);
    expect(f.recover).toHaveBeenCalledWith('turn1', 'test');
    expect(await f.call('status', run)).toMatchObject({
      status: 'completed',
      items: [{ turnId: 'turn1', costMicros: 42 }],
    });
    expect(f.child).toHaveBeenCalledTimes(1);
    expect(f.createWorkspace).toHaveBeenCalledTimes(1);
  });

  it('stops active siblings and skips queued items on fail-fast', async () => {
    const f = fixture();
    let fail!: () => void;
    f.child
      .mockImplementationOnce(
        () =>
          new Promise<never>((_, reject) => {
            fail = () => reject(new Error('failed'));
          }),
      )
      .mockImplementation(hold);
    const run = await f.start({
      items: [jira(1), jira(2), jira(3)],
      failurePolicy: 'fail-fast',
    });
    await vi.waitFor(() => expect(f.child).toHaveBeenCalledTimes(2));
    fail();
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({ status: 'failed' }),
    );
    expect(f.child).toHaveBeenCalledTimes(2);
    expect(f.child.mock.calls[1]![0].signal.aborted).toBe(true);
    expect(f.createWorkspace).toHaveBeenCalledTimes(2);
  });

  it('limits retries to the approved turn budget', async () => {
    const f = fixture();
    f.child.mockRejectedValueOnce(new Error('failed'));
    const run = await f.start({ items: [jira(1)], maxTurns: 1 });
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({ status: 'failed' }),
    );
    await expect(f.call('retry', run)).rejects.toThrow('conflict');
    expect(f.child).toHaveBeenCalledTimes(1);
  });

  it('aborts an overdue child and never admits queued work', async () => {
    vi.useFakeTimers();
    const f = fixture(1);
    f.child.mockImplementation(hold);
    const run = await f.start({
      items: [jira(1), jira(2)],
      timeoutSeconds: 10,
    });
    await vi.advanceTimersByTimeAsync(10001);
    expect(f.child.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(f.createWorkspace).toHaveBeenCalledTimes(1);
    expect(await f.call('status', run)).toMatchObject({ status: 'failed' });
  });
});

it('serializes checkout allocation while allowing concurrent children', async () => {
  const f = fixture();
  let release!: () => void;
  const pending = new Promise<void>((done) => {
    release = done;
  });
  f.createWorkspace.mockImplementationOnce(async () => {
    await pending;
    return 'ws-job1';
  });
  f.child.mockImplementation(hold);
  const run = await f.start({ items: [jira(1), jira(2)] });
  expect(f.createWorkspace).toHaveBeenCalledTimes(1);
  release();
  await vi.waitFor(() => expect(f.child).toHaveBeenCalledTimes(2));
  await f.call('cancel', run);
});

it('does not launch in a partial checkout or create a duplicate on retry', async () => {
  const f = fixture();
  f.createWorkspace.mockImplementationOnce(async (_item, _check, save) => {
    save('incomplete');
    throw new Error('checkout failed');
  });
  const run = await f.start({ items: [jira(1)] });
  await vi.waitFor(async () =>
    expect((await f.call('status', run)).status).toBe('failed'),
  );
  await f.call('retry', run);
  await vi.waitFor(async () =>
    expect((await f.call('status', run)).status).toBe('failed'),
  );
  expect(f.child).not.toHaveBeenCalled();
  expect(f.createWorkspace).toHaveBeenCalledTimes(1);
});

it('keeps pending questions when a later failure triggers fail-fast', async () => {
  const f = fixture(1);
  f.child
    .mockResolvedValueOnce({ ...result(1), questionId: 'q' })
    .mockRejectedValueOnce(new Error('failed'));
  const run = await f.start({
    items: [jira(1), jira(2)],
    failurePolicy: 'fail-fast',
  });
  await vi.waitFor(async () =>
    expect(await f.call('status', run)).toMatchObject({
      status: 'failed',
      items: [{ status: 'needs_input' }, { status: 'failed' }],
    }),
  );
  await f.call('retry', run);
  await vi.waitFor(async () =>
    expect(await f.call('status', run)).toMatchObject({
      status: 'paused',
      items: [
        { status: 'needs_input', questionId: 'q' },
        { status: 'completed' },
      ],
    }),
  );
  f.answered.mockResolvedValueOnce(true);
  await f.call('resume', run);
  await vi.waitFor(async () =>
    expect((await f.call('status', run)).status).toBe('completed'),
  );
  expect(f.child.mock.calls.map(([i]) => i.workspaceId)).toEqual([
    'ws-job1',
    'ws-job2',
    'ws-job2',
  ]);
});

describe('batch question recovery', () => {
  it('marks a failed answer and waits for an approved retry in the same sandboxed chat', async () => {
    const f = fixture();
    f.child.mockResolvedValueOnce({ ...result(1), questionId: 'q1' });
    const run = await f.start({ items: [jira(1), jira(2, ['job1'])] });
    await vi.waitFor(async () =>
      expect((await f.call('status', run)).status).toBe('paused'),
    );
    const before = (await f.call('status', run)).items[0]!;
    f.answered.mockResolvedValueOnce('failed');
    await f.call('resume', run);
    const failed = await f.call('status', run);
    expect(failed).toMatchObject({
      status: 'failed',
      items: [{ status: 'failed' }, { status: 'blocked' }],
    });
    expect(failed.items[0]?.questionId).toBeUndefined();
    expect(f.child).toHaveBeenCalledTimes(1);
    f.restart();
    f.approve.mockResolvedValueOnce(false);
    await expect(f.call('retry', run)).rejects.toThrow('denied');
    expect(f.child).toHaveBeenCalledTimes(1);
    f.child.mockResolvedValueOnce({ ...result(1), turnId: 'retry' });
    await f.call('retry', run);
    await vi.waitFor(async () =>
      expect((await f.call('status', run)).status).toBe('completed'),
    );
    const retried = f.child.mock.calls[1]![0];
    expect(retried).toMatchObject({
      workspaceId: before.workspaceId,
      chatId: before.chatId,
      access: 'read-only',
      instructions: jira(1).instructions,
    });
    expect(retried.attemptId).not.toBe(before.attemptId);
    expect(f.createWorkspace.mock.calls.map(([item]) => item.id)).toEqual([
      'job1',
      'job2',
    ]);
  });

  it('does not resubmit a failed follow-up when recovering an interrupted run', async () => {
    const f = fixture();
    f.child.mockImplementationOnce((input) => {
      input.checkpoint({ turnId: 'source', chatId: 'chat1' });
      return hold(input);
    });
    const run = await f.start({ items: [jira(1), jira(2, ['job1'])] });
    await vi.waitFor(() => expect(f.child).toHaveBeenCalledTimes(1));
    f.restart();
    f.recover.mockResolvedValueOnce({ status: 'failed' });
    await f.call('resume', run);
    expect(await f.call('status', run)).toMatchObject({
      status: 'failed',
      items: [{ status: 'failed' }, { status: 'blocked' }],
    });
    expect(f.child).toHaveBeenCalledTimes(1);
    await f.call('retry', run);
    await vi.waitFor(async () =>
      expect((await f.call('status', run)).status).toBe('completed'),
    );
    expect(f.child.mock.calls[1]![0]).toMatchObject({
      workspaceId: 'ws-job1',
      chatId: 'chat1',
      access: 'read-only',
    });
  });

  it('resumes an answered branch independently and retries only failures while another question is pending', async () => {
    const f = fixture();
    f.child
      .mockResolvedValueOnce({ ...result(1), questionId: 'q1' })
      .mockResolvedValueOnce({ ...result(2), questionId: 'q2' })
      .mockRejectedValueOnce(new Error('failure'));
    const run = await f.start({
      items: [jira(1), jira(2), jira(3), jira(4, ['job1']), jira(5, ['job2'])],
    });
    await vi.waitFor(async () =>
      expect((await f.call('status', run)).status).toBe('paused'),
    );
    f.answered.mockImplementation(async (id) => id === 'turn2');
    await f.call('resume', run);
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({
        status: 'paused',
        items: [
          { status: 'needs_input', questionId: 'q1' },
          { status: 'completed' },
          { status: 'failed' },
          { status: 'blocked' },
          { status: 'completed' },
        ],
      }),
    );
    await f.call('retry', run);
    await vi.waitFor(async () =>
      expect(await f.call('status', run)).toMatchObject({
        status: 'paused',
        items: [
          { status: 'needs_input', questionId: 'q1' },
          { status: 'completed' },
          { status: 'completed' },
          { status: 'blocked' },
          { status: 'completed' },
        ],
      }),
    );
    await expect(f.call('resume', run)).rejects.toThrow('conflict');
    f.answered.mockResolvedValue(true);
    await f.call('resume', run);
    await vi.waitFor(async () =>
      expect((await f.call('status', run)).status).toBe('completed'),
    );
    expect(f.child.mock.calls.map(([i]) => i.workspaceId)).toEqual([
      'ws-job1',
      'ws-job2',
      'ws-job3',
      'ws-job5',
      'ws-job3',
      'ws-job4',
    ]);
  });

  it('tracks the latest outstanding question without launching a dependent', async () => {
    const f = fixture();
    f.child.mockResolvedValueOnce({ ...result(1), questionId: 'q1' });
    const run = await f.start({ items: [jira(1), jira(2, ['job1'])] });
    await vi.waitFor(async () =>
      expect((await f.call('status', run)).status).toBe('paused'),
    );
    f.answered.mockResolvedValueOnce({ turnId: 'followup', questionId: 'q2' });
    await f.call('resume', run);
    expect(await f.call('status', run)).toMatchObject({
      status: 'paused',
      items: [
        { status: 'needs_input', questionId: 'q2', turnId: 'followup' },
        { status: 'blocked' },
      ],
    });
    expect(f.child).toHaveBeenCalledTimes(1);
    f.answered.mockResolvedValueOnce(true);
    await f.call('resume', run);
    expect(f.answered).toHaveBeenLastCalledWith('followup', 'test');
    await vi.waitFor(async () =>
      expect((await f.call('status', run)).status).toBe('completed'),
    );
  });
});

it('preserves safe Jira remediation without starting an agent', async () => {
  const f = fixture();
  f.createWorkspace.mockRejectedValueOnce(new Error('jira_cli_missing'));
  const run = await f.start({ items: [jira(1)] });
  await vi.waitFor(async () =>
    expect(await f.call('status', run)).toMatchObject({
      items: [
        {
          status: 'failed',
          error: 'jira_cli_missing',
          remediation: expect.stringContaining('Install Atlassian CLI'),
        },
      ],
    }),
  );
  expect(f.child).not.toHaveBeenCalled();
});
