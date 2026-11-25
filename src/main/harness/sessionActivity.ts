import type {
  SessionActivityAction,
  SessionActivityErrorClass,
  SessionActivityEvent,
  SessionActivityMark,
  SessionActivityStation,
  SessionActivityStatus,
} from '@shared/harness';

const MAX_ID_LENGTH = 96;
const MAX_MODEL_LENGTH = 80;
const MAX_AGENT_LABEL_LENGTH = 64;
const MAX_COMMAND_INPUT_LENGTH = 4_096;
const MAX_COMMAND_SUMMARY_LENGTH = 160;
const MAX_SETTLED_OPERATIONS = 80;
const SAFE_ID_CHARACTER = /[^a-zA-Z0-9._:-]/gu;

const DEFAULT_LABELS: Record<SessionActivityStation, string> = {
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
};

const ALLOWED_LABELS = new Set<string>([
  ...Object.values(DEFAULT_LABELS),
  'Permission request',
  'Context compaction',
  'Model switch',
  'Answer ready',
  'Background task',
]);

const TERMINAL_STATUSES = new Set<SessionActivityStatus>([
  'completed',
  'failed',
  'blocked',
  'cancelled',
]);
const STATIONS = new Set<SessionActivityStation>(
  Object.keys(DEFAULT_LABELS) as SessionActivityStation[],
);
const STATUSES = new Set<SessionActivityStatus>([
  'running',
  'completed',
  'failed',
  'blocked',
  'cancelled',
  'waiting',
]);
const SOURCES = new Set<SessionActivityEvent['source']>([
  'supervisor',
  'claude',
  'codex',
  'delegation',
  'harness',
]);
const ERROR_CLASSES = new Set<SessionActivityErrorClass>([
  'permission_denied',
  'provider_error',
  'process_error',
  'timeout',
  'cancelled',
  'invalid_observation',
  'unknown',
]);
const MARKS = new Set<SessionActivityMark>([
  'model_switch',
  'context_compaction',
  'answer_ready',
]);
const ACTIONS = new Set<SessionActivityAction>([
  'user_input',
  'model_response',
  'reasoning',
  'memory_lookup',
  'context_compaction',
  'file_read',
  'file_write',
  'file_edit',
  'file_search',
  'shell_command',
  'network_request',
  'web_search',
  'browser_action',
  'agent_dispatch',
  'subagent_activity',
  'worker_dispatch',
  'skill_invocation',
  'hook_invocation',
  'mcp_tool',
  'dynamic_tool',
  'permission_check',
  'model_switch',
  'answer_ready',
]);

export interface SessionActivityObservation {
  operationId: string;
  parentOperationId?: string;
  station: SessionActivityStation;
  status: SessionActivityStatus;
  at?: number;
  label: string;
  source: SessionActivityEvent['source'];
  agentId?: string;
  agentType?: SessionActivityEvent['agentType'];
  background?: boolean;
  model?: string;
  context?: SessionActivityEvent['context'];
  errorClass?: SessionActivityErrorClass;
  mark?: SessionActivityMark;
  /** Untrusted observations may carry future/arbitrary values; the sanitizer closes the set. */
  action?: SessionActivityAction | string;
  /** Untrusted structured-provider command input; accepted only for shell activity. */
  command?: unknown;
  /** Previously sanitized display summary crossing another main-process normalization pass. */
  commandSummary?: unknown;
  /** Untrusted provider role/name; sanitized to a short display-only label. */
  agentLabel?: unknown;
}

export interface SessionActivityTrackerOptions {
  now?: () => number;
  /** Receives only fixed diagnostics; observations are deliberately never interpolated. */
  diagnostic?: (message: string) => void;
}

function stripControlAndBidi(value: string): string {
  let safe = '';
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    const disallowed =
      point <= 0x1f ||
      (point >= 0x7f && point <= 0x9f) ||
      point === 0x061c ||
      point === 0x200e ||
      point === 0x200f ||
      (point >= 0x202a && point <= 0x202e) ||
      (point >= 0x2066 && point <= 0x2069);
    if (!disallowed) safe += character;
  }
  return safe;
}

function separateControlAndBidi(value: string): string {
  let safe = '';
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    const disallowed =
      point <= 0x1f ||
      (point >= 0x7f && point <= 0x9f) ||
      point === 0x061c ||
      point === 0x200e ||
      point === 0x200f ||
      (point >= 0x202a && point <= 0x202e) ||
      (point >= 0x2066 && point <= 0x2069);
    safe += disallowed ? ' ' : character;
  }
  return safe;
}

function sanitizeIdentifier(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const sanitized = stripControlAndBidi(value)
    .replace(SAFE_ID_CHARACTER, '_')
    .slice(0, MAX_ID_LENGTH);
  return sanitized.length === 0 ? undefined : sanitized;
}

function sanitizeModel(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const sanitized = stripControlAndBidi(value)
    .trim()
    .slice(0, MAX_MODEL_LENGTH);
  return sanitized.length === 0 ? undefined : sanitized;
}

function sanitizeAgentLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const sanitized = separateControlAndBidi(value)
    .replace(/[^\p{L}\p{N} ._:-]+/gu, ' ')
    .replace(/[._:-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_AGENT_LABEL_LENGTH);
  return sanitized.length < 2 ? undefined : sanitized;
}

function shellCommandText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((part) => typeof part === 'string')
  ) {
    return value.join(' ');
  }
  return undefined;
}

/**
 * Produce a display-only shell summary. Redaction intentionally favors hiding useful detail over
 * risking credentials: every environment assignment, credential flag/header, URL, and familiar
 * token shape is removed before the bounded summary crosses into persisted history.
 */
function sanitizeShellCommand(value: unknown): string | undefined {
  const raw = shellCommandText(value)?.slice(0, MAX_COMMAND_INPUT_LENGTH);
  if (!raw) return undefined;
  const separated = separateControlAndBidi(raw);
  let summary = stripControlAndBidi(separated).replace(/\s+/gu, ' ').trim();
  if (!summary) return undefined;

  summary = summary
    .replace(
      /(^|\s)([A-Za-z_][A-Za-z0-9_]*)=(?:"[^"]*"|'[^']*'|\S+)/gu,
      '$1$2=[redacted]',
    )
    .replace(
      /((?:--?)(?:token|password|passwd|passphrase|secret|api[-_]?key|auth(?:orization)?|credential|client[-_]?secret)(?:=|\s+))(?:"[^"]*"|'[^']*'|\S+)/giu,
      '$1[redacted]',
    )
    .replace(
      /((?:proxy-)?authorization\s*:\s*)(?:(?:basic|bearer)\s+)?(?:"[^"]*"|'[^']*'|\S+)/giu,
      '$1[redacted]',
    )
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`]+/giu, '[url]')
    .replace(/(^|\s)(?:[A-Za-z]:\\|~\/|\.{1,2}\/|\/)[^\s'"`]+/gu, '$1[path]')
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{12,}|xox[baprs]-[A-Za-z0-9-]{12,})\b/gu,
      '[redacted]',
    )
    .replace(/\s+/gu, ' ')
    .trim();
  if (!summary) return undefined;
  if (summary.length <= MAX_COMMAND_SUMMARY_LENGTH) return summary;
  return `${summary.slice(0, MAX_COMMAND_SUMMARY_LENGTH - 1).trimEnd()}…`;
}

function finiteTokenCount(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.trunc(value));
}

/**
 * Applies the privacy boundary to a structured observation. Provider/user-authored labels never
 * pass through: unknown values collapse to the station's fixed, content-free label.
 */
export function sanitizeSessionActivityObservation(
  observation: SessionActivityObservation,
  now: () => number = Date.now,
): SessionActivityEvent | null {
  if (
    !STATIONS.has(observation.station) ||
    !STATUSES.has(observation.status) ||
    !SOURCES.has(observation.source)
  ) {
    return null;
  }
  const operationId = sanitizeIdentifier(observation.operationId);
  if (operationId === undefined) return null;

  const observedAt = observation.at ?? now();
  const at =
    Number.isFinite(observedAt) && observedAt >= 0
      ? Math.trunc(observedAt)
      : now();
  const parentOperationId = sanitizeIdentifier(observation.parentOperationId);
  const agentId = sanitizeIdentifier(observation.agentId);
  const model = sanitizeModel(observation.model);
  const agentLabel = sanitizeAgentLabel(observation.agentLabel);
  const usedTokens = finiteTokenCount(observation.context?.usedTokens);
  const maxTokens = finiteTokenCount(observation.context?.maxTokens);
  const context =
    usedTokens === undefined
      ? undefined
      : { usedTokens, ...(maxTokens === undefined ? {} : { maxTokens }) };
  const label = ALLOWED_LABELS.has(observation.label)
    ? observation.label
    : DEFAULT_LABELS[observation.station];
  const commandSummary =
    observation.action === 'shell_command'
      ? sanitizeShellCommand(
          observation.command === undefined
            ? observation.commandSummary
            : observation.command,
        )
      : undefined;

  return {
    kind: 'session_activity',
    operationId,
    ...(parentOperationId === undefined ? {} : { parentOperationId }),
    station: observation.station,
    status: observation.status,
    at,
    label,
    source: observation.source,
    ...(agentId === undefined ? {} : { agentId }),
    ...(observation.agentType === undefined ||
    !['coordinator', 'subagent', 'worker'].includes(observation.agentType)
      ? {}
      : { agentType: observation.agentType }),
    ...(observation.background === undefined
      ? {}
      : { background: observation.background }),
    ...(model === undefined ? {} : { model }),
    ...(context === undefined ? {} : { context }),
    ...(observation.errorClass === undefined ||
    !ERROR_CLASSES.has(observation.errorClass)
      ? {}
      : { errorClass: observation.errorClass }),
    ...(observation.mark === undefined || !MARKS.has(observation.mark)
      ? {}
      : { mark: observation.mark }),
    ...(observation.action === undefined ||
    !ACTIONS.has(observation.action as SessionActivityAction)
      ? {}
      : { action: observation.action as SessionActivityAction }),
    ...(commandSummary === undefined ? {} : { commandSummary }),
    ...(agentLabel === undefined ? {} : { agentLabel }),
  };
}

/**
 * Per-turn lifecycle tracker. It is intentionally independent of provider transports: adapters
 * supply structured observations, while this class owns sanitization, correlation, deduplication,
 * and orphan closure. Any observer defect is fail-open and suppresses only map evidence.
 */
export class SessionActivityTracker {
  private readonly active = new Map<string, SessionActivityEvent>();
  private readonly lastStatus = new Map<string, SessionActivityStatus>();
  private readonly settledIds = new Set<string>();
  private readonly settledAt = new Map<string, number>();
  private readonly now: () => number;
  private readonly diagnostic: (message: string) => void;

  constructor(options: SessionActivityTrackerOptions = {}) {
    this.now = options.now ?? Date.now;
    this.diagnostic = options.diagnostic ?? (() => undefined);
  }

  get activeCount(): number {
    return this.active.size;
  }

  observe(observation: SessionActivityObservation): SessionActivityEvent[] {
    try {
      const event = sanitizeSessionActivityObservation(observation, this.now);
      if (event === null) {
        this.reportDiagnostic('session activity observation rejected');
        return [];
      }
      if (this.lastStatus.get(event.operationId) === event.status) return [];
      if (
        !TERMINAL_STATUSES.has(event.status) &&
        this.settledAt.has(event.operationId)
      ) {
        return [];
      }

      this.lastStatus.set(event.operationId, event.status);
      if (TERMINAL_STATUSES.has(event.status)) {
        const active = this.active.get(event.operationId);
        const correlated =
          active === undefined
            ? event
            : {
                ...active,
                status: event.status,
                at: event.at,
                ...(event.errorClass === undefined
                  ? {}
                  : { errorClass: event.errorClass }),
                ...(event.mark === undefined ? {} : { mark: event.mark }),
              };
        this.active.delete(event.operationId);
        this.settledAt.set(event.operationId, event.at);
        this.rememberSettled(event.operationId);
        return [correlated];
      } else {
        this.settledIds.delete(event.operationId);
        this.active.set(event.operationId, event);
      }
      return [event];
    } catch {
      this.reportDiagnostic('session activity observer failed');
      return [];
    }
  }

  closeOpen(
    status: 'failed' | 'cancelled',
    at = this.now(),
  ): SessionActivityEvent[] {
    try {
      const closed: SessionActivityEvent[] = [];
      for (const event of this.active.values()) {
        const terminal: SessionActivityEvent = {
          ...event,
          status,
          at: Number.isFinite(at) && at >= 0 ? Math.trunc(at) : this.now(),
          ...(status === 'failed'
            ? { errorClass: 'process_error' as const }
            : {}),
        };
        closed.push(terminal);
        this.lastStatus.set(event.operationId, status);
        this.settledAt.set(event.operationId, terminal.at);
        this.rememberSettled(event.operationId);
      }
      this.active.clear();
      return closed;
    } catch {
      this.reportDiagnostic('session activity cleanup failed');
      return [];
    }
  }

  private rememberSettled(operationId: string): void {
    this.settledIds.delete(operationId);
    this.settledIds.add(operationId);
    while (this.settledIds.size > MAX_SETTLED_OPERATIONS) {
      const oldest = this.settledIds.values().next().value as
        string | undefined;
      if (oldest === undefined) break;
      this.settledIds.delete(oldest);
      this.lastStatus.delete(oldest);
      this.settledAt.delete(oldest);
    }
  }

  private reportDiagnostic(message: string): void {
    try {
      this.diagnostic(message);
    } catch {
      // Diagnostics are deliberately unable to affect provider execution.
    }
  }
}
