import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import {
  createServer,
  createConnection,
  type Server,
  type Socket,
} from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  AgentEvent,
  SessionActivityEvent,
  SessionActivityStation,
  SessionActivityStatus,
} from '@shared/harness';
import type { StreamSink } from '@shared/ipc';
import {
  helperRuntimeEnvEntries,
  resolveHelperRuntime,
  type HelperRuntime,
} from '../process/helperRuntime';
import { sanitizeSessionActivityObservation } from './sessionActivity';

const MAX_REQUEST_BYTES = 16 * 1024;
const MAX_HOOK_INPUT_BYTES = 64 * 1024;
const SOCKET_TIMEOUT_MS = 1_000;
const MAX_REPLAY_NONCES = 512;

const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionDenied',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'PreCompact',
  'PostCompact',
  'PreModelSwitch',
  'PostModelSwitch',
  'SessionEnd',
] as const;

export type ClaudeHookEventName = (typeof HOOK_EVENTS)[number];

export interface ClaudeActivityHookTrace {
  command: string;
  args: string[];
}

interface ObserverSession {
  cleanupDir: string;
  socketPath: string;
  token: string;
  server: Server;
  sockets: Set<Socket>;
  nonces: Set<string>;
  revoked: boolean;
}

interface HookFrame {
  token: string;
  nonce: string;
  eventName: ClaudeHookEventName;
  sessionId?: string;
  toolUseId?: string;
  toolName?: string;
  command?: string;
  agentId?: string;
  agentType?: string;
  trigger?: string;
  fromModel?: string;
  toModel?: string;
}

/**
 * Run-scoped receiver for Claude lifecycle hooks. It has no decision channel: accepted frames are
 * reduced to content-free activity records, and every transport/parser failure is ignored.
 */
export class ClaudeActivityObserver {
  private constructor(
    private readonly session: ObserverSession,
    private readonly sink: StreamSink<AgentEvent>,
    readonly hook: ClaudeActivityHookTrace,
  ) {}

  static async create(
    sink: StreamSink<AgentEvent>,
    runtime?: HelperRuntime,
  ): Promise<ClaudeActivityObserver> {
    const cleanupDir = await mkdtemp(
      join(tmpdir(), 'harness-claude-activity-'),
    );
    const socketPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\harness-claude-activity-${randomBytes(16).toString('hex')}`
        : join(cleanupDir, 'observer.sock');
    const token = randomBytes(32).toString('base64url');
    const authFile = join(cleanupDir, 'auth.json');
    const server = createServer();
    const session: ObserverSession = {
      cleanupDir,
      socketPath,
      token,
      server,
      sockets: new Set(),
      nonces: new Set(),
      revoked: false,
    };

    let observer: ClaudeActivityObserver | undefined;
    try {
      const entry = resolveHookEntry(fileURLToPath(import.meta.url));
      const hook = await writeHookLauncher(
        cleanupDir,
        entry,
        authFile,
        runtime,
      );
      observer = new ClaudeActivityObserver(session, sink, hook);
      server.on('connection', (socket) => observer?.accept(socket));
      server.on('error', () => undefined);
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => reject(error);
        server.once('error', onError);
        server.listen(socketPath, () => {
          server.off('error', onError);
          resolve();
        });
      });
      if (process.platform !== 'win32') await chmod(socketPath, 0o600);
      await writeFile(authFile, `${JSON.stringify({ socketPath, token })}\n`, {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
      return observer;
    } catch (error) {
      for (const socket of session.sockets) socket.destroy();
      if (server.listening) server.close();
      await rm(cleanupDir, { recursive: true, force: true });
      throw error;
    }
  }

  revoke(): void {
    if (this.session.revoked) return;
    this.session.revoked = true;
    this.session.token = '';
    for (const socket of this.session.sockets) socket.destroy();
    if (this.session.server.listening) this.session.server.close();
    void rm(this.session.cleanupDir, { recursive: true, force: true }).catch(
      () => undefined,
    );
  }

  /** Let already-launched async hooks finish without holding the provider process open. */
  drainAndRevoke(delayMs = 250): void {
    if (this.session.revoked) return;
    const timer = setTimeout(() => this.revoke(), Math.max(0, delayMs));
    timer.unref?.();
  }

  private accept(socket: Socket): void {
    if (this.session.revoked) {
      socket.destroy();
      return;
    }
    this.session.sockets.add(socket);
    socket.setTimeout(SOCKET_TIMEOUT_MS, () => socket.destroy());
    socket.on('close', () => this.session.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let buffer = Buffer.alloc(0);
    let handled = false;
    socket.on('data', (chunk: Buffer) => {
      if (handled) return;
      if (buffer.length + chunk.length > MAX_REQUEST_BYTES) {
        handled = true;
        socket.end('{"ok":false}\n');
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      const newline = buffer.indexOf(10);
      if (newline < 0) return;
      handled = true;
      this.handleFrame(buffer.subarray(0, newline).toString('utf8'));
      socket.end('{"ok":true}\n');
    });
  }

  private handleFrame(raw: string): void {
    try {
      const frame = parseHookFrame(raw);
      if (frame === null || !authorized(this.session.token, frame.token))
        return;
      if (this.session.nonces.has(frame.nonce)) return;
      this.session.nonces.add(frame.nonce);
      while (this.session.nonces.size > MAX_REPLAY_NONCES) {
        const oldest = this.session.nonces.values().next().value as
          string | undefined;
        if (oldest === undefined) break;
        this.session.nonces.delete(oldest);
      }
      const event = activityFromHook(frame);
      if (event !== null) this.sink.push(event);
    } catch {
      // Observability is fail-open and must never affect Claude execution.
    }
  }
}

function authorized(expectedToken: string, suppliedToken: string): boolean {
  if (expectedToken === '') return false;
  const expected = Buffer.from(expectedToken);
  const supplied = Buffer.from(suppliedToken);
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}

function parseHookFrame(raw: string): HookFrame | null {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value)) return null;
  const eventName = boundedString(value.eventName, 40);
  if (!HOOK_EVENTS.includes(eventName as ClaudeHookEventName)) return null;
  const token = boundedString(value.token, 128);
  const nonce = boundedIdentifier(value.nonce);
  if (!token || !nonce) return null;
  return {
    token,
    nonce,
    eventName: eventName as ClaudeHookEventName,
    ...optionalString(value, 'sessionId', boundedIdentifier),
    ...optionalString(value, 'toolUseId', boundedIdentifier),
    ...optionalString(value, 'toolName', (input) => boundedString(input, 96)),
    ...optionalString(value, 'command', (input) => boundedString(input, 4_096)),
    ...optionalString(value, 'agentId', boundedIdentifier),
    ...optionalString(value, 'agentType', (input) => boundedString(input, 64)),
    ...optionalString(value, 'trigger', (input) => boundedString(input, 24)),
    ...optionalString(value, 'fromModel', (input) => boundedString(input, 80)),
    ...optionalString(value, 'toModel', (input) => boundedString(input, 80)),
  };
}

function activityFromHook(frame: HookFrame): SessionActivityEvent | null {
  const sessionId = frame.sessionId ?? 'turn';
  let station: SessionActivityStation = 'model';
  let status: SessionActivityStatus = 'running';
  let operationId = `claude:model:${sessionId}`;
  let label = 'Model response';
  let action: SessionActivityEvent['action'] = 'model_response';
  let mark: SessionActivityEvent['mark'];
  let errorClass: SessionActivityEvent['errorClass'];

  switch (frame.eventName) {
    case 'SessionStart':
    case 'UserPromptSubmit':
      break;
    case 'Stop':
      operationId = `claude:answer:${sessionId}`;
      label = 'Answer ready';
      mark = 'answer_ready';
      action = 'answer_ready';
      status = 'completed';
      break;
    case 'SessionEnd':
      status = 'completed';
      break;
    case 'StopFailure':
      status = 'failed';
      errorClass = 'provider_error';
      break;
    case 'PreToolUse':
    case 'PermissionRequest':
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'PermissionDenied': {
      if (!frame.toolUseId || !frame.toolName) return null;
      station = stationForTool(frame.toolName);
      operationId = `claude:tool:${frame.toolUseId}`;
      label = labelForStation(station);
      action = actionForTool(frame.toolName);
      status =
        frame.eventName === 'PostToolUse'
          ? 'completed'
          : frame.eventName === 'PostToolUseFailure'
            ? 'failed'
            : frame.eventName === 'PermissionDenied'
              ? 'blocked'
              : frame.eventName === 'PermissionRequest'
                ? 'waiting'
                : 'running';
      if (frame.eventName === 'PermissionDenied')
        errorClass = 'permission_denied';
      if (frame.eventName === 'PostToolUseFailure')
        errorClass = 'provider_error';
      break;
    }
    case 'SubagentStart':
    case 'SubagentStop':
      if (!frame.agentId) return null;
      station = 'agents';
      operationId = `claude:agent:${frame.agentId}`;
      label = 'Agent task';
      action =
        frame.eventName === 'SubagentStart'
          ? 'agent_dispatch'
          : 'subagent_activity';
      status = frame.eventName === 'SubagentStop' ? 'completed' : 'running';
      break;
    case 'PreCompact':
    case 'PostCompact':
      station = 'memory';
      operationId = `claude:compact:${sessionId}`;
      label = 'Context compaction';
      mark = 'context_compaction';
      action = 'context_compaction';
      status = frame.eventName === 'PostCompact' ? 'completed' : 'running';
      break;
    case 'PreModelSwitch':
    case 'PostModelSwitch':
      operationId = `claude:model-switch:${sessionId}`;
      label = 'Model switch';
      mark = 'model_switch';
      action = 'model_switch';
      status = frame.eventName === 'PostModelSwitch' ? 'completed' : 'running';
      break;
  }

  return sanitizeSessionActivityObservation({
    operationId,
    station,
    status,
    label,
    source: 'claude',
    agentId: frame.agentId,
    agentType: frame.agentId ? 'subagent' : 'coordinator',
    agentLabel: frame.agentType,
    model: frame.toModel ?? frame.fromModel,
    errorClass,
    mark,
    action,
    command: action === 'shell_command' ? frame.command : undefined,
  });
}

function actionForTool(toolName: string): SessionActivityEvent['action'] {
  const normalized = toolName.toLowerCase();
  if (normalized.startsWith('mcp__')) return 'mcp_tool';
  if (normalized === 'agent' || normalized.includes('task'))
    return 'subagent_activity';
  if (normalized.includes('skill')) return 'skill_invocation';
  if (normalized.includes('hook')) return 'hook_invocation';
  if (normalized.includes('memory') || normalized.includes('todo'))
    return 'memory_lookup';
  if (normalized.includes('chrome') || normalized.includes('browser'))
    return 'browser_action';
  if (normalized.includes('web') || normalized.includes('http'))
    return 'web_search';
  if (normalized.includes('read')) return 'file_read';
  if (normalized.includes('write')) return 'file_write';
  if (normalized.includes('edit')) return 'file_edit';
  if (normalized.includes('glob') || normalized.includes('grep'))
    return 'file_search';
  if (normalized.includes('file')) return 'file_edit';
  if (normalized.includes('bash') || normalized.includes('shell'))
    return 'shell_command';
  return 'model_response';
}

export function stationForTool(toolName: string): SessionActivityStation {
  const normalized = toolName.toLowerCase();
  if (normalized.startsWith('mcp__')) return 'mcp';
  if (normalized === 'agent' || normalized.includes('task')) return 'agents';
  if (normalized.includes('skill')) return 'skills';
  if (normalized.includes('hook')) return 'hooks';
  if (normalized.includes('memory')) return 'memory';
  if (normalized.includes('chrome') || normalized.includes('browser'))
    return 'browser';
  if (normalized.includes('web') || normalized.includes('http'))
    return 'network';
  if (
    normalized.includes('read') ||
    normalized.includes('write') ||
    normalized.includes('edit') ||
    normalized.includes('file') ||
    normalized.includes('glob') ||
    normalized.includes('grep')
  ) {
    return 'files';
  }
  if (normalized.includes('bash') || normalized.includes('shell'))
    return 'shell';
  return 'model';
}

function labelForStation(station: SessionActivityStation): string {
  return {
    you: 'User input',
    model: 'Model response',
    memory: 'Memory access',
    files: 'File operation',
    shell: 'Shell operation',
    network: 'Network request',
    browser: 'Browser action',
    agents: 'Agent task',
    skills: 'Skill invocation',
    hooks: 'Hook invocation',
    mcp: 'MCP call',
  }[station];
}

async function writeHookLauncher(
  cleanupDir: string,
  entry: string,
  authFile: string,
  runtimeInput?: HelperRuntime,
): Promise<ClaudeActivityHookTrace> {
  const runtime = resolveHelperRuntime(runtimeInput);
  const electronNode =
    helperRuntimeEnvEntries(runtime).ELECTRON_RUN_AS_NODE === '1';
  if (process.platform === 'win32') {
    const wrapper = join(cleanupDir, 'hook.ps1');
    const nodeMode = electronNode ? `$env:ELECTRON_RUN_AS_NODE='1'\n` : '';
    await writeFile(
      wrapper,
      `${nodeMode}& ${powershellQuote(runtime.executable)} ${powershellQuote(entry)} ${powershellQuote(authFile)}\nexit 0\n`,
      { encoding: 'utf8', mode: 0o600, flag: 'wx' },
    );
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', wrapper],
    };
  }
  const wrapper = join(cleanupDir, 'hook.sh');
  const nodeMode = electronNode ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
  await writeFile(
    wrapper,
    `#!/bin/sh\n${nodeMode}${shellQuote(runtime.executable)} ${shellQuote(entry)} ${shellQuote(authFile)}\nexit 0\n`,
    { encoding: 'utf8', mode: 0o700, flag: 'wx' },
  );
  return { command: '/bin/sh', args: [wrapper] };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function powershellQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function resolveHookEntry(observerModulePath: string): string {
  const moduleDir = dirname(observerModulePath);
  const mainOutputDir =
    basename(moduleDir) === 'chunks' ? dirname(moduleDir) : moduleDir;
  return join(mainOutputDir, 'claude-activity-hook.js');
}

function boundedIdentifier(value: unknown): string | undefined {
  const string = boundedString(value, 96);
  if (!string) return undefined;
  const sanitized = string.replace(/[^a-zA-Z0-9._:-]/g, '_');
  return sanitized || undefined;
}

function boundedString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > max)
    return undefined;
  return value;
}

function optionalString<K extends keyof HookFrame>(
  value: Record<string, unknown>,
  key: K,
  parse: (input: unknown) => string | undefined,
): Partial<Pick<HookFrame, K>> {
  const parsed = parse(value[key]);
  return parsed === undefined
    ? {}
    : ({ [key]: parsed } as Partial<Pick<HookFrame, K>>);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Hook-entry implementation exported for isolated tests; the executable footer is below. */
export async function forwardClaudeHookInput(
  authFile: string,
  input: string,
): Promise<void> {
  if (Buffer.byteLength(input, 'utf8') > MAX_HOOK_INPUT_BYTES) return;
  const raw: unknown = JSON.parse(input);
  if (!isRecord(raw)) return;
  const eventName = boundedString(raw.hook_event_name, 40);
  if (!HOOK_EVENTS.includes(eventName as ClaudeHookEventName)) return;
  const authRaw: unknown = JSON.parse(await readFile(authFile, 'utf8'));
  if (!isRecord(authRaw)) return;
  const socketPath = boundedString(authRaw.socketPath, 512);
  const token = boundedString(authRaw.token, 128);
  if (!socketPath || !token) return;

  const frame: HookFrame = {
    token,
    nonce: randomBytes(16).toString('hex'),
    eventName: eventName as ClaudeHookEventName,
    ...optionalString(raw, 'sessionId', () =>
      boundedIdentifier(raw.session_id),
    ),
    ...optionalString(raw, 'toolUseId', () =>
      boundedIdentifier(raw.tool_use_id),
    ),
    ...optionalString(raw, 'toolName', () => boundedString(raw.tool_name, 96)),
    ...optionalString(raw, 'command', () => {
      const toolInput = isRecord(raw.tool_input) ? raw.tool_input : undefined;
      return boundedString(toolInput?.command, 4_096);
    }),
    ...optionalString(raw, 'agentId', () => boundedIdentifier(raw.agent_id)),
    ...optionalString(raw, 'agentType', () =>
      boundedString(raw.agent_type, 64),
    ),
    ...optionalString(raw, 'trigger', () => boundedString(raw.trigger, 24)),
    ...optionalString(raw, 'fromModel', () =>
      boundedString(raw.from_model, 80),
    ),
    ...optionalString(raw, 'toModel', () => boundedString(raw.to_model, 80)),
  };
  await new Promise<void>((resolve) => {
    const socket = createConnection(socketPath);
    const finish = (): void => {
      socket.destroy();
      resolve();
    };
    socket.setTimeout(SOCKET_TIMEOUT_MS, finish);
    socket.once('error', finish);
    socket.once('connect', () => socket.end(`${JSON.stringify(frame)}\n`));
    socket.once('close', resolve);
  });
}

/** Narrow pure seams for protocol/security contract tests; never used by provider execution. */
export const claudeActivityObserverTest = {
  authorized,
  parseHookFrame,
  activityFromHook,
  resolveHookEntry,
};
