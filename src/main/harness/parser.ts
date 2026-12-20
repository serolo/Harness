// Claude Code stream-JSON parser — a PURE transform from the CLI's
// `--output-format stream-json --verbose` stdout into the frozen `AgentEvent`
// stream (spec §4.2 / phase-doc §3.1; README §9 CLI-drift risk).
//
// This module is deliberately dependency-free: no `child_process`, no
// `electron`, no `node-pty`, no DOM. It imports only pure `@shared/*` types.
// That purity is the whole point — it is unit/contract-tested from recorded
// fixtures with ZERO process spawn, so it is the primary tripwire for CLI
// output drift. The adapter (`claude-code.ts`, Task 3) composes it around a
// real spawned process.
//
// Two responsibilities, kept separate:
//   1. `createJsonLineSplitter()` — split a byte-stream into complete JSON
//      lines, holding a partial trailing line across chunk boundaries (large
//      tool outputs routinely exceed one stdout chunk — phase-doc §8).
//   2. `normalize()` — map ONE parsed stream-JSON object to zero-or-more
//      `AgentEvent`s (or a captured session id). Unknown shapes are ignored
//      for forward-compat.
//
// Coalescing of adjacent text deltas is NOT done here — that is the recorder's
// job (Task 4). The parser emits one result per source construct.

import type {
  AgentEvent,
  SessionActivityAction,
  SessionActivityStation,
  Todo,
  Usage,
} from '@shared/harness';
import {
  asRecord,
  normalizeInteractionTool,
  stringField,
} from './interactions';
import { BROWSER_RESULT_PREFIX, isBrowserTool } from '../browser/protocol';
import { sanitizeSessionActivityObservation } from './sessionActivity';

// ---------------------------------------------------------------------------
// (1) Line splitter with partial-line buffering
// ---------------------------------------------------------------------------

export interface JsonLineSplitter {
  /**
   * Feed a stdout chunk; returns the fully-parsed JSON object for each COMPLETE
   * line seen so far. A partial trailing line (no terminating `\n` yet) is held
   * in an internal buffer and completed by a later `push`/`flush`. Malformed
   * lines are skipped (reported via `onWarn`), never thrown — a single garbled
   * line must not tear down the whole turn.
   */
  push(chunk: string): unknown[];
  /**
   * Flush any buffered trailing line at stream end. Parses and returns it when
   * non-empty; a lone trailing newline or trailing whitespace yields nothing.
   */
  flush(): unknown[];
}

/**
 * Create a stateful newline-delimited-JSON splitter. `onWarn`, if supplied, is
 * called with a human-readable message for each unparseable line (the parser
 * stays pure by taking a logger injection rather than importing one — the
 * main-process logger pulls in `electron`, which would break this module's
 * import-safety). Without `onWarn`, malformed lines are silently skipped.
 */
export function createJsonLineSplitter(
  onWarn?: (msg: string) => void,
): JsonLineSplitter {
  // The only mutable state: the not-yet-terminated tail of the stream.
  let buffer = '';

  function parseLine(line: string): unknown[] {
    // Ignore blank/whitespace-only lines (the CLI emits a trailing newline).
    if (line.trim() === '') {
      return [];
    }
    try {
      return [JSON.parse(line) as unknown];
    } catch {
      // Skip, don't throw: never carry the raw line into the warning in case it
      // holds sensitive payload; length is enough to diagnose truncation drift.
      onWarn?.(`skipped malformed stream-json line (${line.length} chars)`);
      return [];
    }
  }

  return {
    push(chunk: string): unknown[] {
      buffer += chunk;
      const segments = buffer.split('\n');
      // The last segment is everything after the final '\n' — a partial line
      // (possibly empty). Hold it; every earlier segment is a complete line.
      buffer = segments.pop() ?? '';
      const out: unknown[] = [];
      for (const segment of segments) {
        out.push(...parseLine(segment));
      }
      return out;
    },

    flush(): unknown[] {
      const remaining = buffer;
      buffer = '';
      return parseLine(remaining);
    },
  };
}

// ---------------------------------------------------------------------------
// (2) Normalization table
// ---------------------------------------------------------------------------
//
// Return-shape decision: `normalize(obj)` returns `NormalizeResult[]` — ALWAYS
// an array (`[]` for ignored/unknown). A single stream-JSON `assistant` message
// can carry MANY content blocks (text + several tool_use + …), and a `user`
// message can carry multiple `tool_result` blocks, so a one-result-per-call
// signature could not express them. An array is the honest shape and keeps the
// call site a flat `for (const r of normalize(obj))`.
//
// Normalization table (Claude Code `--output-format stream-json --verbose`):
//
//   source object                                   → NormalizeResult(s)
//   ─────────────────────────────────────────────────────────────────────────
//   {type:'system', subtype:'init', session_id,     → { session, sessionId }
//                                      model}       + { event: model_info }
//   {type:'stream_event', event:{type:'message_start', …}} → input-only context_usage
//   {type:'assistant', message:{content:[…]}}        → per content block:
//       {type:'text', text}                          → { event: text }
//       {type:'tool_use', name:'TodoWrite', input}   → { event: todo_update }
//       {type:'tool_use', name∈{Write}, input}       → { event: file_edit create }
//       {type:'tool_use', name∈{Edit,MultiEdit,      → { event: file_edit modify }
//                               NotebookEdit}, input}
//       {type:'tool_use', name, input}  (any other)  → { event: tool_use }
//   {type:'user', message:{content:[…]}}             → per content block:
//       {type:'tool_result', content}                → { event: tool_result }
//   {type:'result', subtype:'success', usage, …}     → { event: turn_end }
//   {type:'result', is_error:true | subtype error}   → { event: error }
//   {type:<anything else>} / malformed               → []  (forward-compat)
//
// Notes:
//   • Edit/Write/MultiEdit/NotebookEdit tool_use is mapped to a `file_edit`
//     event ONLY (not double-emitted as a tool_use). Path comes from
//     input.file_path ?? input.path ?? input.notebook_path.
//   • TodoWrite tolerates Claude's `{content,status,activeForm}` todo shape:
//     body ← content, done ← status==='completed', id ← provided id or index.
//   • `result.usage.input_tokens/output_tokens` map to camelCase inputTokens/
//     outputTokens; omitted when not numbers.
//   • An error is NEVER JSON.stringify'd — only a string message is carried.

export type NormalizeResult =
  | { type: 'event'; event: AgentEvent }
  | { type: 'session'; sessionId: string }
  | null; // (kept in the union for callers; normalize itself returns [] not null)

/** Tool names whose `tool_use` is surfaced as a `file_edit` rather than a raw tool call. */
const FILE_EDIT_OPS: Readonly<Record<string, 'create' | 'modify'>> = {
  Write: 'create',
  Edit: 'modify',
  MultiEdit: 'modify',
  NotebookEdit: 'modify',
};
const MAX_TOOL_ACTIVITY_CORRELATIONS = 128;

interface ToolActivityCorrelation {
  browser?: boolean;
  station: SessionActivityStation;
  label: string;
  action: SessionActivityAction;
  commandSummary?: string;
}

interface ToolActivityCorrelations {
  readonly requireKnownTool: boolean;
  remember(operationId: string, correlation: ToolActivityCorrelation): void;
  take(operationId: string): ToolActivityCorrelation | undefined;
  clear(): void;
}

/** Turn-scoped normalizer which correlates content-free tool classifications to results. */
export function createClaudeStreamNormalizer(
  options: { chromeEnabled?: boolean } = {},
): {
  normalize: (obj: unknown) => NormalizeResult[];
} {
  const entries = new Map<string, ToolActivityCorrelation>();
  const correlations: ToolActivityCorrelations = {
    requireKnownTool: options.chromeEnabled === true,
    remember: (operationId, correlation) => {
      entries.delete(operationId);
      entries.set(operationId, correlation);
      while (entries.size > MAX_TOOL_ACTIVITY_CORRELATIONS) {
        const oldest = entries.keys().next().value as string | undefined;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    take: (operationId) => {
      const correlation = entries.get(operationId);
      entries.delete(operationId);
      return correlation;
    },
    clear: () => entries.clear(),
  };
  return { normalize: (obj) => normalizeRecord(obj, correlations) };
}

/**
 * Read the provider session id from any stream record. Claude's durable transcript
 * uses `sessionId` while stream-json historically used `session_id`; accepting both
 * keeps session continuity independent of which record carries the metadata.
 */
export function extractSessionId(obj: unknown): string | undefined {
  if (!isRecord(obj)) return undefined;
  const sessionId = asString(obj.session_id) ?? asString(obj.sessionId);
  return sessionId !== undefined && sessionId.trim() !== ''
    ? sessionId
    : undefined;
}

/**
 * Map a single parsed stream-JSON object to zero-or-more `AgentEvent`s (wrapped
 * as `NormalizeResult`s, plus the session-capture result). Pure and total:
 * unrecognized or malformed input yields `[]`, never a throw.
 */
export function normalize(obj: unknown): NormalizeResult[] {
  return normalizeRecord(obj);
}

function normalizeRecord(
  obj: unknown,
  correlations?: ToolActivityCorrelations,
): NormalizeResult[] {
  if (!isRecord(obj)) {
    return [];
  }
  const type = asString(obj.type);
  switch (type) {
    case 'system':
      return normalizeSystem(obj);
    case 'stream_event': {
      // Only the request's input is known at message_start. The completed assistant
      // record remains the sole source of content, tool activity and billable usage.
      const event = obj.event;
      if (
        !isRecord(event) ||
        event.type !== 'message_start' ||
        !isRecord(event.message) ||
        hasParentToolUseId(obj)
      ) {
        return [];
      }
      const usage = extractUsage(event.message.usage, 'start');
      return usage
        ? [{ type: 'event', event: { kind: 'context_usage', usage } }]
        : [];
    }
    case 'assistant':
      return normalizeAssistant(obj, correlations);
    case 'user':
      return normalizeUser(obj, correlations);
    case 'result':
      correlations?.clear();
      return normalizeResult(obj);
    case 'control_request':
      return normalizeControlRequest(obj);
    default:
      // Unknown top-level type — ignore for forward-compat (spec §9).
      return [];
  }
}

/** System records carry either initialization metadata or a coordinator compaction boundary. */
function normalizeSystem(obj: Record<string, unknown>): NormalizeResult[] {
  const subtype = asString(obj.subtype);
  if (subtype === 'compact_boundary') {
    return normalizeCompactionBoundary(obj);
  }
  if (subtype !== 'init') {
    return [];
  }
  const sessionId = extractSessionId(obj);
  const model = asString(obj.model);
  return [
    ...(sessionId ? [{ type: 'session' as const, sessionId }] : []),
    ...(model
      ? [
          {
            type: 'event' as const,
            event: { kind: 'model_info' as const, model },
          },
        ]
      : []),
  ];
}

/** Normalize Claude's durable main-branch compaction record into a provider-neutral event. */
function normalizeCompactionBoundary(
  obj: Record<string, unknown>,
): NormalizeResult[] {
  if (hasParentToolUseId(obj)) return [];
  const metadata = isRecord(obj.compact_metadata)
    ? obj.compact_metadata
    : undefined;
  if (!metadata) return [];

  const trigger = asString(metadata.trigger);
  const preTokens = asNumber(metadata.pre_tokens);
  const postTokens = asNumber(metadata.post_tokens);
  const cumulativeDroppedTokens = asNumber(metadata.cumulative_dropped_tokens);
  if (
    trigger === undefined ||
    preTokens === undefined ||
    postTokens === undefined ||
    cumulativeDroppedTokens === undefined
  ) {
    return [];
  }
  const durationMs = asNumber(metadata.duration_ms);
  return [
    {
      type: 'event',
      event: {
        kind: 'context_compaction',
        trigger,
        preTokens,
        postTokens,
        cumulativeDroppedTokens,
        ...(durationMs !== undefined ? { durationMs } : {}),
      },
    },
  ];
}

/** assistant messages fan out over their content blocks. */
function normalizeAssistant(
  obj: Record<string, unknown>,
  correlations?: ToolActivityCorrelations,
): NormalizeResult[] {
  const content = messageContent(obj);
  const out: NormalizeResult[] = [];
  for (const block of content) {
    if (!isRecord(block)) {
      continue;
    }
    const blockType = asString(block.type);
    if (blockType === 'text') {
      const delta = asString(block.text);
      if (delta !== undefined) {
        out.push({ type: 'event', event: { kind: 'text', delta } });
      }
    } else if (blockType === 'tool_use') {
      const activity = activityForToolUse(obj, block, correlations);
      if (activity) out.push({ type: 'event', event: activity });
      const event = normalizeToolUse(block);
      if (event) {
        out.push({ type: 'event', event });
      }
    } else if (blockType === 'thinking' || blockType === 'reasoning') {
      out.push({
        type: 'event',
        event: { kind: 'activity', title: 'Thinking' },
      });
    }
    // Other block types are ignored for forward-compat.
  }
  const message = isRecord(obj.message) ? obj.message : undefined;
  const usage = extractUsage(message?.usage);
  if (usage && !hasParentToolUseId(obj)) {
    out.push({
      type: 'event',
      event: { kind: 'context_usage', usage },
    });
  }
  return out;
}

/** A single `tool_use` block → todo_update | file_edit | tool_use. */
function normalizeToolUse(block: Record<string, unknown>): AgentEvent | null {
  const name = asString(block.name);
  if (name === undefined) {
    return null;
  }
  if (isBrowserTool(name)) return null;
  const input = block.input;

  const interaction = normalizeInteractionTool(name, input, asString(block.id));
  if (interaction) return interaction;

  if (name === 'TodoWrite' || isProgressChecklistTool(name)) {
    return { kind: 'todo_update', todos: extractTodos(input) };
  }

  const op = FILE_EDIT_OPS[name];
  if (op !== undefined) {
    const path = extractEditPath(input);
    // A file-edit tool with no resolvable path can't become a file_edit event;
    // fall back to a raw tool_use so the call is still visible in the transcript.
    if (path !== undefined) {
      return { kind: 'file_edit', path, op };
    }
  }

  return { kind: 'tool_use', name, input };
}

function isProgressChecklistTool(name: string): boolean {
  return (
    name === 'mcp__harness-progress__update_tasks' ||
    name === 'harness-progress.update_tasks'
  );
}

/** Claude's SDK control channel uses can_use_tool for permission and question prompts. */
function normalizeControlRequest(
  obj: Record<string, unknown>,
): NormalizeResult[] {
  const request = asRecord(obj.request) ?? obj;
  if (stringField(request, 'subtype') !== 'can_use_tool') return [];

  const requestId = asString(obj.request_id);
  const toolName = stringField(request, 'tool_name');
  if (toolName && isBrowserTool(toolName)) {
    return [
      {
        type: 'event',
        event: { kind: 'permission_request', requestId, toolName, input: {} },
      },
    ];
  }
  const input = request.input;
  if (toolName) {
    const interaction = normalizeInteractionTool(toolName, input, requestId);
    if (interaction) return [{ type: 'event', event: interaction }];
  }

  return [
    {
      type: 'event',
      event: {
        kind: 'permission_request',
        requestId,
        title: stringField(request, 'title'),
        description:
          stringField(request, 'description') ??
          stringField(request, 'decision_reason'),
        toolName,
        input,
      },
    },
  ];
}

/** user messages carry tool_result blocks (one AgentEvent each). */
function normalizeUser(
  obj: Record<string, unknown>,
  correlations?: ToolActivityCorrelations,
): NormalizeResult[] {
  const content = messageContent(obj);
  const out: NormalizeResult[] = [];
  for (const block of content) {
    if (isRecord(block) && asString(block.type) === 'tool_result') {
      const operationId = asString(block.tool_use_id);
      const correlation = operationId
        ? correlations?.take(operationId)
        : undefined;
      if (operationId) {
        const failed = block.is_error === true;
        const activity = sanitizeSessionActivityObservation({
          operationId:
            correlation?.action === 'mcp_tool'
              ? `claude:tool:${operationId}`
              : operationId,
          parentOperationId: asString(obj.parent_tool_use_id),
          station: correlation?.station ?? 'model',
          status: failed ? 'failed' : 'completed',
          label: correlation?.label ?? 'Model response',
          action: correlation?.action ?? 'model_response',
          command: correlation?.commandSummary,
          source: 'claude',
          agentId: asString(obj.agent_id),
          agentType: obj.agent_id ? 'subagent' : 'coordinator',
          agentLabel: asString(obj.agent_type),
          ...(failed ? { errorClass: 'provider_error' as const } : {}),
        });
        if (activity) out.push({ type: 'event', event: activity });
      }
      // Native Chrome results lack the Harness marker. After eviction or a
      // missing ID, an unmatched result could contain signed-in page data.
      if (
        correlation?.browser ||
        (!correlation && correlations?.requireKnownTool)
      )
        continue;
      // The embedded browser marks its own results even without a matching call.
      if (
        typeof block.content === 'string'
          ? block.content.startsWith(BROWSER_RESULT_PREFIX)
          : Array.isArray(block.content) &&
            block.content.some(
              (part: unknown) =>
                isRecord(part) &&
                asString(part.text)?.startsWith(BROWSER_RESULT_PREFIX),
            )
      )
        continue;
      // `content` may be a string or an array of blocks — carry it opaquely.
      out.push({
        type: 'event',
        event: { kind: 'tool_result', output: block.content },
      });
    }
  }
  return out;
}

function activityForToolUse(
  envelope: Record<string, unknown>,
  block: Record<string, unknown>,
  correlations?: ToolActivityCorrelations,
): AgentEvent | null {
  const operationId = asString(block.id);
  const name = asString(block.name);
  if (!operationId || !name) return null;
  const station = stationForClaudeTool(name);
  const correlation = {
    station,
    label: labelForActivityStation(station),
    action: actionForClaudeTool(name),
  };
  const input = isRecord(block.input) ? block.input : undefined;
  const activity = sanitizeSessionActivityObservation({
    operationId:
      correlation.action === 'mcp_tool'
        ? `claude:tool:${operationId}`
        : operationId,
    parentOperationId: asString(envelope.parent_tool_use_id),
    station,
    status: 'running',
    label: correlation.label,
    action: correlation.action,
    command: input?.command,
    source: 'claude',
    agentId: asString(envelope.agent_id),
    agentType: envelope.agent_id ? 'subagent' : 'coordinator',
    agentLabel: asString(envelope.agent_type),
    background: block.is_background === true,
  });
  if (activity) {
    correlations?.remember(operationId, {
      ...correlation,
      browser: isBrowserTool(name),
      ...(activity.commandSummary
        ? { commandSummary: activity.commandSummary }
        : {}),
    });
  }
  return activity;
}

function actionForClaudeTool(name: string) {
  const value = name.toLowerCase();
  if (value.startsWith('mcp__')) return 'mcp_tool' as const;
  if (value === 'agent' || value.includes('task'))
    return 'subagent_activity' as const;
  if (value.includes('skill')) return 'skill_invocation' as const;
  if (value.includes('hook')) return 'hook_invocation' as const;
  if (value.includes('memory') || value.includes('todo'))
    return 'memory_lookup' as const;
  if (value.includes('browser') || value.includes('chrome'))
    return 'browser_action' as const;
  if (value.includes('web') || value.includes('http'))
    return 'web_search' as const;
  if (value.includes('read')) return 'file_read' as const;
  if (value.includes('write')) return 'file_write' as const;
  if (value.includes('edit')) return 'file_edit' as const;
  if (value.includes('glob') || value.includes('grep'))
    return 'file_search' as const;
  if (value.includes('file')) return 'file_edit' as const;
  if (value.includes('bash') || value.includes('shell'))
    return 'shell_command' as const;
  return 'model_response' as const;
}

function stationForClaudeTool(
  name: string,
):
  | 'model'
  | 'memory'
  | 'files'
  | 'shell'
  | 'network'
  | 'browser'
  | 'agents'
  | 'skills'
  | 'hooks'
  | 'mcp' {
  const value = name.toLowerCase();
  if (value.startsWith('mcp__')) return 'mcp';
  if (value === 'agent' || value.includes('task')) return 'agents';
  if (value.includes('skill')) return 'skills';
  if (value.includes('hook')) return 'hooks';
  if (value.includes('memory') || value.includes('todo')) return 'memory';
  if (value.includes('browser') || value.includes('chrome')) return 'browser';
  if (value.includes('web') || value.includes('http')) return 'network';
  if (
    value.includes('read') ||
    value.includes('write') ||
    value.includes('edit') ||
    value.includes('file') ||
    value.includes('glob') ||
    value.includes('grep')
  ) {
    return 'files';
  }
  if (value.includes('bash') || value.includes('shell')) return 'shell';
  return 'model';
}

function labelForActivityStation(
  station: ReturnType<typeof stationForClaudeTool>,
): string {
  return {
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

/** result closes a turn: success → turn_end(usage); error → error(message). */
function normalizeResult(obj: Record<string, unknown>): NormalizeResult[] {
  const subtype = asString(obj.subtype);
  const isError =
    obj.is_error === true || (subtype?.startsWith('error') ?? false);

  if (isError) {
    // Carry only a string message — never JSON.stringify an error object.
    const message = asString(obj.result) ?? subtype ?? 'agent turn failed';
    return [{ type: 'event', event: { kind: 'error', message } }];
  }

  const usage = extractUsage(obj.usage);
  return [
    { type: 'event', event: { kind: 'turn_end', ...(usage ? { usage } : {}) } },
  ];
}

// ---------------------------------------------------------------------------
// Small, defensive extractors (input is untrusted `unknown`)
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Claude identifies subagent transcript records by a non-null parent tool-use id. */
function hasParentToolUseId(obj: Record<string, unknown>): boolean {
  return (
    obj.parent_tool_use_id !== undefined && obj.parent_tool_use_id !== null
  );
}

/** The `message.content` array of an assistant/user object, or `[]`. */
function messageContent(obj: Record<string, unknown>): unknown[] {
  const message = obj.message;
  if (!isRecord(message)) {
    return [];
  }
  const content = message.content;
  return Array.isArray(content) ? content : [];
}

/** Resolve a file-edit tool's target path across the CLI's field spellings. */
function extractEditPath(input: unknown): string | undefined {
  if (!isRecord(input)) {
    return undefined;
  }
  return (
    asString(input.file_path) ??
    asString(input.path) ??
    asString(input.notebook_path)
  );
}

/**
 * Map TodoWrite input to the frozen `Todo[]`. Tolerates Claude's native todo
 * shape (`{content, status, activeForm}`) as well as an already-normalized
 * `{id, body, done}`. `source` is always `'agent'` (these come from the agent).
 */
function extractTodos(input: unknown): Todo[] {
  if (!isRecord(input) || !Array.isArray(input.todos)) {
    return [];
  }
  const todos: Todo[] = [];
  input.todos.forEach((raw, index) => {
    if (!isRecord(raw)) {
      return;
    }
    const body = asString(raw.body) ?? asString(raw.content);
    if (body === undefined) {
      return;
    }
    const done =
      typeof raw.done === 'boolean' ? raw.done : raw.status === 'completed';
    const id = asString(raw.id) ?? String(index);
    const status =
      raw.status === 'pending' ||
      raw.status === 'in_progress' ||
      raw.status === 'completed'
        ? raw.status
        : undefined;
    const activeForm = asString(raw.activeForm);
    todos.push({
      id,
      body,
      done,
      source: 'agent',
      ...(status ? { status } : {}),
      ...(activeForm ? { activeForm } : {}),
    });
  });
  return todos;
}

/** Input includes both cache reads and writes at request start and completion. */
function extractUsage(
  raw: unknown,
  phase: 'start' | 'complete' = 'complete',
): Usage | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const baseInputTokens = asNumber(raw.input_tokens);
  const cachedInputTokens = asNumber(raw.cache_read_input_tokens);
  const cacheWriteInputTokens = asNumber(raw.cache_creation_input_tokens);
  const inputTokens =
    baseInputTokens === undefined &&
    cachedInputTokens === undefined &&
    cacheWriteInputTokens === undefined
      ? undefined
      : (baseInputTokens ?? 0) +
        (cachedInputTokens ?? 0) +
        (cacheWriteInputTokens ?? 0);
  if (phase === 'start') {
    // Don't replace a valid snapshot with placeholder or malformed counts.
    if (
      inputTokens === undefined ||
      inputTokens <= 0 ||
      !Number.isSafeInteger(inputTokens)
    ) {
      return undefined;
    }
    for (const count of [
      raw.input_tokens,
      raw.cache_read_input_tokens,
      raw.cache_creation_input_tokens,
    ]) {
      if (
        count != null &&
        (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      ) {
        return undefined;
      }
    }
  }
  const outputTokens =
    phase === 'start' ? undefined : asNumber(raw.output_tokens);
  if (inputTokens === undefined && outputTokens === undefined) {
    return undefined;
  }
  return {
    ...(phase === 'start' ? { inputOnly: true as const } : {}),
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(cacheWriteInputTokens !== undefined ? { cacheWriteInputTokens } : {}),
  };
}
