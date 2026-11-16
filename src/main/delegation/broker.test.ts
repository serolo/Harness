import { readFile, stat, writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkerDelegationEvidence } from '@shared/delegation';
import type { DelegationSettings } from '@shared/settings';
import { callBroker } from '../meta-harness/proxy-client';
import { WorkerDelegationBroker } from './broker';
import type { TurnInstrumentation } from '../observability/turnInstrumentation';

function settings(bulkReader = true, codeWriter = true): DelegationSettings {
  return {
    bulkReader: { enabled: bulkReader, provider: 'gemini', minLines: 350 },
    codeWriter: { enabled: codeWriter, provider: 'kimi' },
  };
}

function evidence(
  operation: 'bulk_read' | 'code_write',
): WorkerDelegationEvidence {
  return {
    invocationId: `${operation}-1`,
    operation,
    provider: operation === 'bulk_read' ? 'gemini' : 'kimi',
    status: 'completed',
    ...(operation === 'bulk_read'
      ? { paths: ['src/large.ts'] }
      : { paths: ['src/reference.ts'], targetPath: 'src/generated.test.ts' }),
    inputBytes: 4_000,
    outputBytes: 120,
    estimatedCoordinatorTokensAvoided: 970,
    latencyMs: 12,
    createdAt: 1,
  };
}

describe('WorkerDelegationBroker', () => {
  const brokers: WorkerDelegationBroker[] = [];

  afterEach(async () => {
    await Promise.all(brokers.splice(0).map((broker) => broker.shutdown()));
  });

  function brokerWith(serviceOverrides: Record<string, unknown> = {}) {
    const service = {
      providerStatuses: vi.fn(async () => []),
      bulkRead: vi.fn(async () => ({
        answer: 'Concise worker answer',
        fileCount: 1,
        evidence: evidence('bulk_read'),
      })),
      codeWrite: vi.fn(async () => ({
        fileCount: 1,
        evidence: evidence('code_write'),
      })),
      ...serviceOverrides,
    };
    const repo = { record: vi.fn(async (_input: unknown) => 'invocation-id') };
    const workerHandle = { span: {}, ended: false };
    const instrumentation = {
      startWorker: vi.fn(() => workerHandle),
      endWorker: vi.fn(),
    };
    const broker = new WorkerDelegationBroker(
      service as never,
      repo as never,
      instrumentation as unknown as TurnInstrumentation,
    );
    brokers.push(broker);
    return { broker, service, repo, instrumentation, workerHandle };
  }

  it('creates no run-scoped capability when both roles are disabled', async () => {
    const { broker, service } = brokerWith();

    await expect(
      broker.prepare({
        projectId: 'project-1',
        workspaceId: 'workspace-1',
        workspaceDir: process.cwd(),
        harness: 'codex',
        mode: 'default',
        settings: settings(false, false),
      }),
    ).resolves.toBeUndefined();
    expect(service.bulkRead).not.toHaveBeenCalled();
    expect(service.codeWrite).not.toHaveBeenCalled();
  });

  it('uses private 0600 state/auth/socket files and revokes the complete capability', async () => {
    const { broker } = brokerWith();
    const prepared = await broker.prepare({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      workspaceDir: process.cwd(),
      harness: 'claude_code',
      mode: 'default',
      settings: settings(),
    });
    expect(prepared).toBeDefined();
    const authPath = prepared!.server.env?.['HARNESS_WORKER_CONTROL_FILE'];
    expect(authPath).toBeDefined();
    const auth = JSON.parse(await readFile(authPath!, 'utf8')) as {
      socketPath: string;
      token: string;
      tools: string[];
      degradedFile: string;
      mcpReadyFile: string;
      mcpHeartbeatFile: string;
    };

    if (process.platform !== 'win32') {
      expect((await stat(prepared!.trace.cleanupDir)).mode & 0o777).toBe(0o700);
      expect((await stat(authPath!)).mode & 0o777).toBe(0o600);
      expect((await stat(prepared!.trace.stateFile)).mode & 0o777).toBe(0o600);
      expect((await stat(auth.socketPath)).mode & 0o777).toBe(0o600);
    }
    expect(auth.tools.sort()).toEqual(['bulk_read', 'code_write']);
    expect(auth.mcpReadyFile).toContain(prepared!.trace.cleanupDir);
    expect(auth.mcpHeartbeatFile).toContain(prepared!.trace.cleanupDir);
    expect(prepared!.trace.hookCommand).toBeDefined();
    const wrapperPath = prepared!.trace.hookArgs?.at(-1);
    expect(wrapperPath).toBeDefined();
    expect(await readFile(wrapperPath!, 'utf8')).toContain(auth.degradedFile);

    await broker.revoke(prepared!.trace);
    await expect(stat(prepared!.trace.cleanupDir)).rejects.toThrow();
    await expect(
      callBroker(
        auth,
        'bulk_read',
        { question: 'what?', paths: ['x.ts'] },
        {
          timeoutMs: 100,
        },
      ),
    ).rejects.toThrow('control service unavailable');
  });

  it('returns metadata, persists evidence, and emits the transcript event after activation', async () => {
    const { broker, repo, instrumentation, workerHandle } = brokerWith();
    const emit = vi.fn();
    const prepared = await broker.prepare({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      workspaceDir: process.cwd(),
      harness: 'codex',
      mode: 'default',
      settings: settings(),
    });
    const authPath = prepared!.server.env?.['HARNESS_WORKER_CONTROL_FILE'];
    const auth = JSON.parse(await readFile(authPath!, 'utf8')) as {
      socketPath: string;
      token: string;
    };
    broker.activate(prepared!.trace, 'turn-1', emit);

    const result = (await callBroker(auth, 'bulk_read', {
      question: 'Summarize it',
      paths: ['src/large.ts'],
    })) as { answer: string; evidence: WorkerDelegationEvidence };
    expect(result).toMatchObject({
      answer: 'Concise worker answer',
      evidence: {
        operation: 'bulk_read',
        provider: 'gemini',
        status: 'completed',
        paths: ['src/large.ts'],
      },
    });
    const correlatedEvidence = result.evidence as WorkerDelegationEvidence;
    expect(correlatedEvidence.invocationId).not.toBe('bulk_read-1');
    expect(correlatedEvidence.createdAt).toBeGreaterThan(1);
    expect(repo.record).toHaveBeenCalledWith({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      turnId: 'turn-1',
      fileCount: 1,
      evidence: correlatedEvidence,
    });
    expect(emit).toHaveBeenCalledWith({
      kind: 'worker_delegation',
      evidence: correlatedEvidence,
    });
    expect(instrumentation.startWorker).toHaveBeenCalledWith(
      'turn-1',
      'bulk_read',
      'gemini',
      undefined,
    );
    expect(instrumentation.endWorker).toHaveBeenCalledOnce();
    expect(instrumentation.endWorker).toHaveBeenCalledWith(
      workerHandle,
      correlatedEvidence,
    );
    const activity = emit.mock.calls
      .map(([event]) => event)
      .filter((event) => event.kind === 'session_activity');
    expect(activity).toEqual([
      expect.objectContaining({
        operationId: correlatedEvidence.invocationId,
        station: 'agents',
        status: 'running',
        label: 'Agent task',
        source: 'delegation',
        agentId: 'gemini',
        agentType: 'worker',
        background: false,
      }),
      expect.objectContaining({
        operationId: correlatedEvidence.invocationId,
        station: 'agents',
        status: 'completed',
      }),
    ]);
  });

  it('keeps a completed code write truthful when metrics persistence fails', async () => {
    const { broker, service, repo } = brokerWith();
    repo.record.mockRejectedValue(new Error('database unavailable'));
    const emit = vi.fn();
    const prepared = await broker.prepare({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      workspaceDir: process.cwd(),
      harness: 'codex',
      mode: 'default',
      settings: settings(),
    });
    const authPath = prepared!.server.env?.['HARNESS_WORKER_CONTROL_FILE'];
    const auth = JSON.parse(await readFile(authPath!, 'utf8')) as {
      socketPath: string;
      token: string;
    };
    broker.activate(prepared!.trace, 'turn-1', emit);

    const result = (await callBroker(auth, 'code_write', {
      spec: 'write test',
      referencePath: 'src/ref.test.ts',
      targetPath: 'src/generated.test.ts',
    })) as { evidence: WorkerDelegationEvidence };
    expect(result).toMatchObject({
      evidence: {
        operation: 'code_write',
        provider: 'kimi',
        status: 'completed',
        targetPath: 'src/generated.test.ts',
        persistenceWarning:
          'Delegation evidence could not be saved to the usage dashboard.',
      },
    });
    const published = result.evidence as WorkerDelegationEvidence;
    expect(emit).toHaveBeenCalledWith({
      kind: 'worker_delegation',
      evidence: published,
    });
    expect(
      emit.mock.calls
        .map(([event]) => event)
        .filter((event) => event.kind === 'session_activity'),
    ).toEqual([
      expect.objectContaining({
        operationId: published.invocationId,
        status: 'running',
      }),
      expect.objectContaining({
        operationId: published.invocationId,
        status: 'completed',
      }),
    ]);

    await expect(
      callBroker(auth, 'bulk_read', {
        question: 'Still available?',
        paths: ['src/large.ts'],
      }),
    ).resolves.toMatchObject({ answer: 'Concise worker answer' });
    expect(service.bulkRead).toHaveBeenCalledOnce();
  });

  it('keeps worker execution fail-open when activity delivery throws', async () => {
    const { broker, repo } = brokerWith();
    const prepared = await broker.prepare({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      workspaceDir: process.cwd(),
      harness: 'codex',
      mode: 'default',
      settings: settings(),
    });
    const authPath = prepared!.server.env?.['HARNESS_WORKER_CONTROL_FILE'];
    const auth = JSON.parse(await readFile(authPath!, 'utf8')) as {
      socketPath: string;
      token: string;
    };
    broker.activate(prepared!.trace, 'turn-1', () => {
      throw new Error('activity sink unavailable');
    });

    await expect(
      callBroker(auth, 'bulk_read', {
        question: 'Summarize it',
        paths: ['src/large.ts'],
      }),
    ).resolves.toMatchObject({
      answer: 'Concise worker answer',
      evidence: { status: 'completed' },
    });
    expect(repo.record).toHaveBeenCalledOnce();
  });

  it('records turn teardown as cancellation without degrading routing', async () => {
    const { broker, service, repo } = brokerWith({
      bulkRead: vi.fn(
        async (_params: unknown, context: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            context.signal.addEventListener(
              'abort',
              () => reject(new Error('aborted')),
              { once: true },
            );
          }),
      ),
    });
    const prepared = await broker.prepare({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      workspaceDir: process.cwd(),
      harness: 'codex',
      mode: 'default',
      settings: settings(),
    });
    const authPath = prepared!.server.env?.['HARNESS_WORKER_CONTROL_FILE'];
    const auth = JSON.parse(await readFile(authPath!, 'utf8')) as {
      socketPath: string;
      token: string;
    };
    const emit = vi.fn();
    broker.activate(prepared!.trace, 'turn-1', emit);
    const invocation = callBroker(auth, 'bulk_read', {
      question: 'Wait for teardown',
      paths: ['src/large.ts'],
    }).catch((error: unknown) => error);
    await vi.waitFor(() => expect(service.bulkRead).toHaveBeenCalledOnce());

    await broker.revoke(prepared!.trace);
    expect(await invocation).toBeInstanceOf(Error);
    await vi.waitFor(() =>
      expect(repo.record).toHaveBeenCalledWith(
        expect.objectContaining({
          evidence: expect.objectContaining({ status: 'cancelled' }),
        }),
      ),
    );
    const activity = emit.mock.calls
      .map(([event]) => event)
      .filter((event) => event.kind === 'session_activity');
    expect(activity).toHaveLength(2);
    expect(activity[0]).toMatchObject({ status: 'running' });
    expect(activity[1]).toMatchObject({
      operationId: activity[0].operationId,
      status: 'cancelled',
      errorClass: 'cancelled',
    });
  });

  it('waits for bounded provider cleanup before deleting run state', async () => {
    let releaseCleanup: (() => void) | undefined;
    const cleanup = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const { broker, service } = brokerWith({
      bulkRead: vi.fn(
        async (_params: unknown, context: { signal: AbortSignal }) => {
          await new Promise<void>((resolve) =>
            context.signal.addEventListener('abort', () => resolve(), {
              once: true,
            }),
          );
          await cleanup;
          throw new Error('cancelled after cleanup');
        },
      ),
    });
    const prepared = await broker.prepare({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      workspaceDir: process.cwd(),
      harness: 'codex',
      mode: 'default',
      settings: settings(),
    });
    const authPath = prepared!.server.env?.['HARNESS_WORKER_CONTROL_FILE'];
    const auth = JSON.parse(await readFile(authPath!, 'utf8')) as {
      socketPath: string;
      token: string;
    };
    const invocation = callBroker(auth, 'bulk_read', {
      question: 'Wait for cleanup',
      paths: ['src/large.ts'],
    }).catch((error: unknown) => error);
    await vi.waitFor(() => expect(service.bulkRead).toHaveBeenCalledOnce());

    let revoked = false;
    const revocation = broker.revoke(prepared!.trace).then(() => {
      revoked = true;
    });
    await Promise.resolve();
    expect(revoked).toBe(false);
    releaseCleanup?.();
    await revocation;
    expect(await invocation).toBeInstanceOf(Error);
    await expect(stat(prepared!.trace.cleanupDir)).rejects.toThrow();
  });

  it('makes an external hook/proxy failure visible and restores direct reads', async () => {
    const { broker } = brokerWith();
    const emit = vi.fn();
    const prepared = await broker.prepare({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      workspaceDir: process.cwd(),
      harness: 'claude_code',
      mode: 'default',
      settings: settings(),
    });
    const authPath = prepared!.server.env?.['HARNESS_WORKER_CONTROL_FILE'];
    const auth = JSON.parse(await readFile(authPath!, 'utf8')) as {
      socketPath: string;
      token: string;
      degradedFile: string;
    };
    broker.activate(prepared!.trace, 'turn-1', emit);

    await writeFile(
      auth.degradedFile,
      `${JSON.stringify({ operation: 'bulk_read' })}\n`,
      { mode: 0o600 },
    );
    await vi.waitFor(() =>
      expect(emit).toHaveBeenCalledWith({
        kind: 'worker_delegation',
        evidence: expect.objectContaining({
          operation: 'bulk_read',
          status: 'fallback',
        }),
      }),
    );
    const state = JSON.parse(
      await readFile(prepared!.trace.stateFile, 'utf8'),
    ) as { degraded: boolean };
    expect(state.degraded).toBe(true);
  });

  it('omits code_write in plan mode and degrades to visible direct fallback after a worker failure', async () => {
    const { broker, service, repo } = brokerWith({
      bulkRead: vi.fn(async () => {
        throw new Error('token=secret at /Users/alice/repo/source.ts');
      }),
    });
    const emit = vi.fn();
    const prepared = await broker.prepare({
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      workspaceDir: process.cwd(),
      harness: 'codex',
      mode: 'plan',
      settings: settings(),
    });
    const authPath = prepared!.server.env?.['HARNESS_WORKER_CONTROL_FILE'];
    const auth = JSON.parse(await readFile(authPath!, 'utf8')) as {
      socketPath: string;
      token: string;
      tools: string[];
    };
    broker.activate(prepared!.trace, 'turn-1', emit);

    expect(auth.tools).toEqual(['bulk_read']);
    await expect(
      callBroker(auth, 'code_write', {
        spec: 'write test',
        referencePath: 'src/ref.ts',
        targetPath: 'src/ref.ts',
      }),
    ).rejects.toThrow('tool unavailable for this turn');
    await expect(
      callBroker(auth, 'bulk_read', {
        question: 'Summarize',
        paths: ['src/large.ts'],
      }),
    ).rejects.toThrow('Direct coordinator fallback is enabled');

    const recorded = repo.record.mock.calls.at(-1)?.[0] as
      { evidence: WorkerDelegationEvidence } | undefined;
    const fallback = recorded?.evidence;
    expect(fallback).toMatchObject({
      operation: 'bulk_read',
      status: 'fallback',
      paths: ['src/large.ts'],
    });
    expect(JSON.stringify(fallback)).not.toContain('secret');
    expect(JSON.stringify(fallback)).not.toContain('/Users/alice');
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'worker_delegation',
        evidence: expect.objectContaining({ status: 'fallback' }),
      }),
    );
    const activity = emit.mock.calls
      .map(([event]) => event)
      .filter((event) => event.kind === 'session_activity');
    expect(activity).toHaveLength(2);
    expect(activity[0]).toMatchObject({ status: 'running' });
    expect(activity[1]).toMatchObject({
      operationId: activity[0].operationId,
      status: 'failed',
      errorClass: 'provider_error',
    });
    expect(service.codeWrite).not.toHaveBeenCalled();

    const state = JSON.parse(
      await readFile(prepared!.trace.stateFile, 'utf8'),
    ) as { degraded: boolean };
    expect(state.degraded).toBe(true);
  });
});
