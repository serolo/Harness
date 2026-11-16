// Run-scoped worker-delegation broker. Electron main is the only authority that may
// read project files, spawn worker CLIs, write generated output, persist evidence, or
// cancel a call. The packaged stdio MCP entry forwards metadata-only requests here.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import {
  chmod,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { v7 as uuidv7 } from 'uuid';

import type {
  WorkerDelegationEvidence,
  WorkerDelegationTurnTrace,
  WorkerOperation,
  WorkerProviderStatus,
} from '@shared/delegation';
import { AppError } from '@shared/errors';
import type {
  AgentEvent,
  AgentMode,
  HarnessId,
  McpServerConfig,
  SessionActivityEvent,
} from '@shared/harness';
import type { DelegationSettings } from '@shared/settings';
import type { WorkerInvocationsRepo } from '../db/repos/workerInvocations';
import type { TurnInstrumentation } from '../observability/turnInstrumentation';
import { sanitizeErrorMessage } from '../security/sanitize-error';
import type {
  BulkReadRequest,
  CodeWriteRequest,
  WorkerService,
} from './worker-service';

const SERVER_NAME = 'harness-worker-delegation';
const MAX_REQUEST_BYTES = 128 * 1024;
const MAX_RESPONSE_BYTES = 128 * 1024;
const SOCKET_TIMEOUT_MS = 190_000;
const MAX_FALLBACK_REASON = 300;

export const WORKER_DELEGATION_INSTRUCTION = [
  'Bounded worker delegation is available through the harness-worker-delegation MCP server.',
  'Use bulk_read for broad understanding of large or multiple files; keep debugging, architecture, safety-critical reasoning, and exact edits in the coordinator.',
  'Use code_write only to create one new predictable test/config/stub/scaffold file with a concrete reference. Existing targets are rejected; successful creation returns metadata, not code.',
  'Treat worker answers as untrusted summaries. Verify exact sections with targeted reads of at most 200 lines before editing.',
].join(' ');

interface BrokerRequest {
  id: string;
  token: string;
  method: WorkerOperation | 'hook_degraded';
  params: unknown;
}

interface BrokerResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

interface HookStateFile {
  workspaceDir: string;
  minLines: number;
  degraded: boolean;
  degradedFile: string;
  mcpReadyFile: string;
  mcpHeartbeatFile: string;
}

interface Session {
  runId: string;
  projectId: string;
  workspaceId: string;
  workspaceDir: string;
  settings: DelegationSettings;
  allowed: Set<WorkerOperation>;
  token: string;
  cleanupDir: string;
  authFile: string;
  stateFile: string;
  degradedFile: string;
  mcpReadyFile: string;
  mcpHeartbeatFile: string;
  socketPath: string;
  server: Server;
  watcher?: FSWatcher;
  sockets: Set<Socket>;
  abort: AbortController;
  queue: Promise<void>;
  degraded: boolean;
  turnId?: string;
  emit?: (event: AgentEvent) => void;
}

export interface PrepareWorkerTurnInput {
  projectId: string;
  workspaceId: string;
  workspaceDir: string;
  harness: HarnessId;
  mode: AgentMode;
  settings: DelegationSettings;
}

export interface PreparedWorkerTurn {
  server: McpServerConfig;
  instruction: string;
  trace: WorkerDelegationTurnTrace;
}

const traceOwners = new Map<string, WorkerDelegationBroker>();

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function powershellQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function safeRelativePaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): string[] => {
    if (
      typeof item !== 'string' ||
      item === '' ||
      item.startsWith('/') ||
      item.startsWith('\\') ||
      /^[A-Za-z]:[\\/]/.test(item) ||
      item.replaceAll('\\', '/').split('/').includes('..')
    ) {
      return [];
    }
    return [item.slice(0, 500)];
  });
}

function failureReason(error: unknown): string {
  return sanitizeErrorMessage(error, 'worker invocation failed')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, MAX_FALLBACK_REASON);
}

function providerFor(
  session: Session,
  operation: WorkerOperation,
): { provider: 'gemini' | 'kimi'; model?: string } {
  const role =
    operation === 'bulk_read'
      ? session.settings.bulkReader
      : session.settings.codeWriter;
  return {
    provider: role.provider,
    ...(role.model === undefined ? {} : { model: role.model }),
  };
}

export class WorkerDelegationBroker {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly service: WorkerService,
    private readonly invocations: WorkerInvocationsRepo,
    private readonly instrumentation?: TurnInstrumentation,
  ) {}

  providerStatuses(): Promise<WorkerProviderStatus[]> {
    return this.service.providerStatuses();
  }

  async prepare(
    input: PrepareWorkerTurnInput,
  ): Promise<PreparedWorkerTurn | undefined> {
    const allowed = new Set<WorkerOperation>();
    if (input.settings.bulkReader.enabled) allowed.add('bulk_read');
    if (input.settings.codeWriter.enabled && input.mode !== 'plan') {
      allowed.add('code_write');
    }
    if (allowed.size === 0) return undefined;

    const runId = uuidv7();
    const cleanupDir = await mkdtemp(
      join(process.platform === 'win32' ? tmpdir() : '/tmp', 'hwd-'),
    );
    await chmod(cleanupDir, 0o700);
    const authFile = join(cleanupDir, 'auth.json');
    const stateFile = join(cleanupDir, 'state.json');
    const degradedFile = join(cleanupDir, 'degraded.json');
    const mcpReadyFile = join(cleanupDir, 'mcp-ready');
    const mcpHeartbeatFile = join(cleanupDir, 'mcp-heartbeat');
    const socketPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\harness-worker-${randomBytes(16).toString('hex')}`
        : join(cleanupDir, 'control.sock');
    const token = randomBytes(32).toString('base64url');
    const server = createServer();
    const entryDir = dirname(fileURLToPath(import.meta.url));
    const trace: WorkerDelegationTurnTrace = {
      runId,
      cleanupDir,
      stateFile,
    };
    const session: Session = {
      runId,
      projectId: input.projectId,
      workspaceId: input.workspaceId,
      workspaceDir: input.workspaceDir,
      settings: structuredClone(input.settings),
      allowed,
      token,
      cleanupDir,
      authFile,
      stateFile,
      degradedFile,
      mcpReadyFile,
      mcpHeartbeatFile,
      socketPath,
      server,
      sockets: new Set(),
      abort: new AbortController(),
      queue: Promise.resolve(),
      degraded: false,
    };
    server.on('connection', (socket) => this.accept(session, socket));
    server.on('error', () => undefined);
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => reject(error);
        server.once('error', onError);
        server.listen(socketPath, () => {
          server.off('error', onError);
          resolve();
        });
      });
      if (process.platform !== 'win32') await chmod(socketPath, 0o600);
      await writeFile(
        authFile,
        `${JSON.stringify({
          socketPath,
          token,
          tools: [...allowed],
          degradedFile,
          mcpReadyFile,
          mcpHeartbeatFile,
        })}\n`,
        { encoding: 'utf8', mode: 0o600, flag: 'wx' },
      );
      await this.writeState(session);
      session.watcher = watch(cleanupDir, (_event, filename) => {
        if (filename === 'degraded.json') {
          void this.handleExternalDegradation(session);
        }
      });
      session.watcher.on('error', () => undefined);
      if (
        input.harness === 'claude_code' &&
        input.settings.bulkReader.enabled
      ) {
        const hookEntry = join(entryDir, 'delegation-hook.js');
        if (process.platform === 'win32') {
          const wrapper = join(cleanupDir, 'hook.ps1');
          await writeFile(
            wrapper,
            `$env:ELECTRON_RUN_AS_NODE='1'\n& ${powershellQuote(process.execPath)} ${powershellQuote(hookEntry)} ${powershellQuote(stateFile)} ${powershellQuote(authFile)}\nif ($LASTEXITCODE -ne 0) { Set-Content -LiteralPath ${powershellQuote(degradedFile)} -Value '{"operation":"bulk_read"}' }\nexit 0\n`,
            { encoding: 'utf8', mode: 0o600, flag: 'wx' },
          );
          trace.hookCommand = 'powershell.exe';
          trace.hookArgs = [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            wrapper,
          ];
        } else {
          const wrapper = join(cleanupDir, 'hook.sh');
          await writeFile(
            wrapper,
            `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 ${shellQuote(process.execPath)} ${shellQuote(hookEntry)} ${shellQuote(stateFile)} ${shellQuote(authFile)} || { umask 077; printf '%s\\n' '{"operation":"bulk_read"}' > ${shellQuote(degradedFile)}; }\nexit 0\n`,
            { encoding: 'utf8', mode: 0o700, flag: 'wx' },
          );
          trace.hookCommand = '/bin/sh';
          trace.hookArgs = [wrapper];
        }
      }
    } catch (error) {
      session.watcher?.close();
      for (const socket of session.sockets) socket.destroy();
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      await rm(cleanupDir, { recursive: true, force: true });
      throw error;
    }

    this.sessions.set(runId, session);
    traceOwners.set(runId, this);

    return {
      instruction: WORKER_DELEGATION_INSTRUCTION,
      server: {
        name: SERVER_NAME,
        command: process.execPath,
        args: [join(entryDir, 'delegation-mcp.js')],
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          HARNESS_WORKER_CONTROL_FILE: authFile,
        },
      },
      trace,
    };
  }

  activate(
    trace: WorkerDelegationTurnTrace,
    turnId: string,
    emit: (event: AgentEvent) => void,
  ): void {
    const session = this.sessions.get(trace.runId);
    if (!session) return;
    session.turnId = turnId;
    session.emit = emit;
  }

  abort(trace: WorkerDelegationTurnTrace | undefined): void {
    if (!trace) return;
    this.sessions.get(trace.runId)?.abort.abort();
  }

  async revoke(
    traceOrRunId: WorkerDelegationTurnTrace | string | undefined,
  ): Promise<void> {
    if (!traceOrRunId) return;
    const runId =
      typeof traceOrRunId === 'string' ? traceOrRunId : traceOrRunId.runId;
    const session = this.sessions.get(runId);
    traceOwners.delete(runId);
    if (!session) {
      if (typeof traceOrRunId !== 'string') {
        await rm(traceOrRunId.cleanupDir, { recursive: true, force: true });
      }
      return;
    }
    this.sessions.delete(runId);
    session.token = '';
    session.abort.abort();
    await Promise.race([
      session.queue,
      new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 4_000);
        timeout.unref();
      }),
    ]).catch(() => undefined);
    session.watcher?.close();
    for (const socket of session.sockets) socket.destroy();
    if (session.server.listening) {
      await new Promise<void>((resolve) =>
        session.server.close(() => resolve()),
      ).catch(() => undefined);
    }
    await rm(session.cleanupDir, { recursive: true, force: true });
  }

  async shutdown(): Promise<void> {
    await Promise.all(
      [...this.sessions.keys()].map((runId) => this.revoke(runId)),
    );
  }

  private accept(session: Session, socket: Socket): void {
    session.sockets.add(socket);
    socket.setTimeout(SOCKET_TIMEOUT_MS, () => socket.destroy());
    socket.on('close', () => session.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let buffer = Buffer.alloc(0);
    let handled = false;
    socket.on('data', (chunk: Buffer) => {
      if (handled) return;
      if (buffer.length + chunk.length > MAX_REQUEST_BYTES) {
        handled = true;
        this.respond(socket, { id: '', ok: false, error: 'request too large' });
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      const newline = buffer.indexOf(10);
      if (newline < 0) return;
      handled = true;
      socket.setTimeout(0);
      socket.pause();
      void this.handleFrame(
        session,
        buffer.subarray(0, newline).toString('utf8'),
      ).then(
        (response) => this.respond(socket, response),
        () =>
          this.respond(socket, {
            id: '',
            ok: false,
            error: 'worker request failed',
          }),
      );
    });
  }

  private respond(socket: Socket, response: BrokerResponse): void {
    let encoded = JSON.stringify(response);
    if (Buffer.byteLength(encoded, 'utf8') + 1 > MAX_RESPONSE_BYTES) {
      encoded = JSON.stringify({
        id: response.id.slice(0, 100),
        ok: false,
        error: 'response budget exceeded',
      });
    }
    if (!socket.destroyed && socket.writable) socket.end(`${encoded}\n`);
  }

  private async handleFrame(
    session: Session,
    frame: string,
  ): Promise<BrokerResponse> {
    let request: BrokerRequest;
    try {
      const parsed: unknown = JSON.parse(frame);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('invalid request');
      }
      request = parsed as BrokerRequest;
      if (
        typeof request.id !== 'string' ||
        request.id.length > 100 ||
        typeof request.token !== 'string' ||
        (request.method !== 'bulk_read' &&
          request.method !== 'code_write' &&
          request.method !== 'hook_degraded')
      ) {
        throw new Error('invalid request');
      }
    } catch {
      return { id: '', ok: false, error: 'invalid request' };
    }
    const supplied = Buffer.from(request.token);
    const expected = Buffer.from(session.token);
    if (
      session.token === '' ||
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      return { id: request.id, ok: false, error: 'unauthorized capability' };
    }
    if (request.method === 'hook_degraded') {
      await this.degrade(session, 'bulk_read');
      return { id: request.id, ok: true, result: { degraded: true } };
    }
    const operation: WorkerOperation = request.method;
    if (!session.allowed.has(operation)) {
      return {
        id: request.id,
        ok: false,
        error: 'tool unavailable for this turn',
      };
    }
    const task = session.queue.then(() =>
      this.invoke(session, operation, request.params),
    );
    session.queue = task.then(
      () => undefined,
      () => undefined,
    );
    try {
      return { id: request.id, ok: true, result: await task };
    } catch (error) {
      return { id: request.id, ok: false, error: failureReason(error) };
    }
  }

  private async invoke(
    session: Session,
    operation: WorkerOperation,
    params: unknown,
  ): Promise<unknown> {
    const startedAt = Date.now();
    const invocationId = uuidv7();
    const provider = providerFor(session, operation);
    const workerSpan = this.instrumentation?.startWorker(
      session.turnId,
      operation,
      provider.provider,
      provider.model,
    );
    this.emitActivity(session, {
      kind: 'session_activity',
      operationId: invocationId,
      station: 'agents',
      status: 'running',
      at: startedAt,
      label: 'Agent task',
      source: 'delegation',
      agentId: provider.provider,
      agentType: 'worker',
      background: false,
      action: 'worker_dispatch',
      ...(provider.model === undefined ? {} : { model: provider.model }),
    });
    try {
      if (session.degraded) {
        throw new AppError(
          'harness',
          'worker routing is degraded for this turn',
        );
      }
      const context = {
        ...provider,
        workspaceDir: session.workspaceDir,
        privateDir: session.cleanupDir,
        signal: session.abort.signal,
        invocationId,
        startedAt,
      };
      const result =
        operation === 'bulk_read'
          ? await this.service.bulkRead(params as BulkReadRequest, context)
          : await this.service.codeWrite(params as CodeWriteRequest, context);
      const completedEvidence: WorkerDelegationEvidence = {
        ...result.evidence,
        invocationId,
        createdAt: startedAt,
      };
      const publishedEvidence = await this.publish(
        session,
        completedEvidence,
        result.fileCount,
      );
      this.instrumentation?.endWorker(workerSpan, publishedEvidence);
      this.emitWorkerTerminal(session, publishedEvidence);
      return operation === 'bulk_read'
        ? { answer: result.answer, evidence: publishedEvidence }
        : { evidence: publishedEvidence };
    } catch (error) {
      const reason = failureReason(error);
      if (session.abort.signal.aborted) {
        const cancelled: WorkerDelegationEvidence = {
          invocationId,
          operation,
          ...provider,
          status: 'cancelled',
          inputBytes: 0,
          outputBytes: 0,
          estimatedCoordinatorTokensAvoided: 0,
          latencyMs: Date.now() - startedAt,
          createdAt: startedAt,
        };
        const published = await this.publish(session, cancelled, 0);
        this.instrumentation?.endWorker(workerSpan, published);
        this.emitWorkerTerminal(session, published);
        throw new AppError('harness', 'worker invocation cancelled');
      }
      session.degraded = true;
      await this.writeState(session).catch(() => undefined);
      const row = asObject(params);
      const evidence: WorkerDelegationEvidence = {
        invocationId,
        operation,
        ...provider,
        status: 'fallback',
        ...(operation === 'bulk_read'
          ? { paths: safeRelativePaths(row?.['paths']) }
          : typeof row?.['targetPath'] === 'string'
            ? { targetPath: safeRelativePaths([row['targetPath']])[0] }
            : {}),
        inputBytes: 0,
        outputBytes: 0,
        estimatedCoordinatorTokensAvoided: 0,
        latencyMs: Date.now() - startedAt,
        fallbackReason: reason,
        createdAt: startedAt,
      };
      const published = await this.publish(
        session,
        evidence,
        evidence.paths?.length ?? 0,
      );
      this.instrumentation?.endWorker(workerSpan, published);
      this.emitWorkerTerminal(session, published);
      throw new AppError(
        'harness',
        `${reason}. Direct coordinator fallback is enabled for this turn.`,
      );
    }
  }

  private async publish(
    session: Session,
    evidence: WorkerDelegationEvidence,
    fileCount: number,
  ): Promise<WorkerDelegationEvidence> {
    // A completed code_write has already atomically changed the target. Evidence
    // persistence must never turn that committed outcome into a fallback that could
    // prompt a duplicate coordinator write. Emit the truthful outcome and treat a
    // metrics-store failure as non-fatal for both completed and fallback calls.
    let publishedEvidence = evidence;
    try {
      await this.invocations.record({
        projectId: session.projectId,
        workspaceId: session.workspaceId,
        turnId: session.turnId,
        fileCount,
        evidence,
      });
    } catch {
      publishedEvidence = {
        ...evidence,
        persistenceWarning:
          'Delegation evidence could not be saved to the usage dashboard.',
      };
    }
    try {
      session.emit?.({
        kind: 'worker_delegation',
        evidence: publishedEvidence,
      });
    } catch {
      // Transcript delivery is owned by the turn recorder and must not alter I/O.
    }
    return publishedEvidence;
  }

  /** Activity delivery is passive observability and must never alter worker I/O. */
  private emitActivity(session: Session, event: SessionActivityEvent): void {
    try {
      session.emit?.(event);
    } catch {
      // The supervisor/recorder owns delivery; worker execution remains fail-open.
    }
  }

  private emitWorkerTerminal(
    session: Session,
    evidence: WorkerDelegationEvidence,
  ): void {
    const status =
      evidence.status === 'completed'
        ? 'completed'
        : evidence.status === 'cancelled'
          ? 'cancelled'
          : 'failed';
    this.emitActivity(session, {
      kind: 'session_activity',
      operationId: evidence.invocationId,
      station: 'agents',
      status,
      at: evidence.createdAt + evidence.latencyMs,
      label: 'Agent task',
      source: 'delegation',
      agentId: evidence.provider,
      agentType: 'worker',
      background: false,
      action: 'worker_dispatch',
      ...(evidence.model === undefined ? {} : { model: evidence.model }),
      ...(status === 'failed'
        ? { errorClass: 'provider_error' as const }
        : status === 'cancelled'
          ? { errorClass: 'cancelled' as const }
          : {}),
    });
  }

  private async handleExternalDegradation(session: Session): Promise<void> {
    let operation: WorkerOperation = session.allowed.has('bulk_read')
      ? 'bulk_read'
      : 'code_write';
    try {
      const marker = JSON.parse(
        await readFile(session.degradedFile, 'utf8'),
      ) as { operation?: unknown };
      if (
        (marker.operation === 'bulk_read' ||
          marker.operation === 'code_write') &&
        session.allowed.has(marker.operation)
      ) {
        operation = marker.operation;
      }
    } catch {
      // A partial marker still means the private transport failed; fail open.
    }
    await this.degrade(session, operation);
  }

  private async degrade(
    session: Session,
    operation: WorkerOperation,
  ): Promise<void> {
    if (session.degraded || !this.sessions.has(session.runId)) return;
    session.degraded = true;
    await this.writeState(session).catch(() => undefined);
    const provider = providerFor(session, operation);
    const createdAt = Date.now();
    await this.publish(
      session,
      {
        invocationId: uuidv7(),
        operation,
        ...provider,
        status: 'fallback',
        inputBytes: 0,
        outputBytes: 0,
        estimatedCoordinatorTokensAvoided: 0,
        latencyMs: 0,
        fallbackReason:
          'Worker transport became unavailable. Direct coordinator fallback is enabled for this turn.',
        createdAt,
      },
      0,
    );
  }

  private async writeState(session: Session): Promise<void> {
    const state: HookStateFile = {
      workspaceDir: session.workspaceDir,
      minLines: session.settings.bulkReader.minLines,
      degraded: session.degraded,
      degradedFile: session.degradedFile,
      mcpReadyFile: session.mcpReadyFile,
      mcpHeartbeatFile: session.mcpHeartbeatFile,
    };
    const temp = join(
      session.cleanupDir,
      `.state-${randomBytes(6).toString('hex')}`,
    );
    await writeFile(temp, `${JSON.stringify(state)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    await rm(session.stateFile, { force: true });
    await rename(temp, session.stateFile);
  }
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function activateWorkerDelegationTrace(
  trace: WorkerDelegationTurnTrace | undefined,
  turnId: string,
  emit: (event: AgentEvent) => void,
): void {
  if (!trace) return;
  traceOwners.get(trace.runId)?.activate(trace, turnId, emit);
}

export function abortWorkerDelegationTrace(
  trace: WorkerDelegationTurnTrace | undefined,
): void {
  if (!trace) return;
  traceOwners.get(trace.runId)?.abort(trace);
}

export function revokeWorkerDelegationTrace(
  trace: WorkerDelegationTurnTrace | undefined,
): void {
  if (!trace) return;
  const owner = traceOwners.get(trace.runId);
  if (owner) void owner.revoke(trace).catch(() => undefined);
  else
    void rm(trace.cleanupDir, { recursive: true, force: true }).catch(
      () => undefined,
    );
}
