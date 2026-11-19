import {
  INTERNAL_ATTRIBUTE_KEYS,
  RESOURCE_KEYS,
  SPAN_NAMES,
  STORAGE_LIMITS,
  type LocalEntityRef,
  type ObservabilitySpanName,
  type ToolCategory,
} from './catalog';

type SafeScalar = string | number | boolean;
type SafeAttributes = Record<string, SafeScalar>;

export interface RawSpanEvent {
  name: string;
  timeMs: number;
  attributes?: Readonly<Record<string, unknown>>;
}

export interface SpanPolicyInput {
  name: string;
  attributes: Readonly<Record<string, unknown>>;
  resource: Readonly<Record<string, unknown>>;
  events: readonly RawSpanEvent[];
}

export interface SanitizedSpanData {
  name: ObservabilitySpanName;
  attributes: SafeAttributes;
  resource: SafeAttributes;
  events: Array<{
    name: string;
    timeMs: number;
    attributes: SafeAttributes;
  }>;
  localEntity: LocalEntityRef | null;
  errorType: string | null;
}

const TURN_ATTRIBUTES = new Set([
  'gen_ai.operation.name',
  'gen_ai.provider.name',
  'gen_ai.request.model',
  'gen_ai.response.model',
  'gen_ai.usage.input_tokens',
  'gen_ai.usage.output_tokens',
  'gen_ai.usage.cache_read.input_tokens',
  'gen_ai.usage.cache_creation.input_tokens',
  'harness.agent.provider',
  'harness.agent.mode',
  'harness.agent.effort',
  'harness.turn.session_kind',
  'harness.turn.origin',
  'harness.turn.outcome',
  'harness.turn.cost_usd_micros',
  'harness.time_to_first_output_ms',
  'harness.count.tool_uses',
  'harness.count.file_edits',
  'harness.count.questions',
  'harness.count.permission_requests',
  'harness.count.compactions',
  'harness.count.knowledge_searches',
  'harness.count.knowledge_reads',
  'harness.count.delegated_workers',
  'harness.count.todo_updates',
  'harness.count.context_snapshots',
  'harness.context.latest_input_tokens',
  'harness.context.latest_output_tokens',
  'harness.context.latest_cached_input_tokens',
  'harness.compaction.total_duration_ms',
  'harness.compaction.total_reduction_tokens',
  'harness.count.skills_available',
  'harness.count.skills_accessed',
  'harness.tool.count.read',
  'harness.tool.count.write',
  'harness.tool.count.edit',
  'harness.tool.count.search',
  'harness.tool.count.shell',
  'harness.tool.count.web',
  'harness.tool.count.mcp',
  'harness.tool.count.agent',
  'harness.tool.count.skill',
  'harness.tool.count.todo',
  'harness.tool.count.other',
  'harness.permission.count.read',
  'harness.permission.count.write',
  'harness.permission.count.edit',
  'harness.permission.count.search',
  'harness.permission.count.shell',
  'harness.permission.count.web',
  'harness.permission.count.mcp',
  'harness.permission.count.agent',
  'harness.permission.count.skill',
  'harness.permission.count.todo',
  'harness.permission.count.other',
  'harness.file_edit.count.create',
  'harness.file_edit.count.modify',
  'harness.file_edit.count.delete',
  'harness.compaction.count.auto',
  'harness.compaction.count.manual',
  'harness.compaction.count.unknown',
  'error.type',
]);

const WORKER_ATTRIBUTES = new Set([
  'gen_ai.operation.name',
  'gen_ai.provider.name',
  'gen_ai.request.model',
  'gen_ai.usage.input_tokens',
  'gen_ai.usage.output_tokens',
  'harness.worker.operation',
  'harness.worker.outcome',
  'harness.worker.latency_ms',
  'harness.worker.input_bytes',
  'harness.worker.output_bytes',
  'harness.worker.estimated_coordinator_tokens_avoided',
  'harness.worker.fallback_category',
  'error.type',
]);

const POST_TURN_ATTRIBUTES = new Set([
  'harness.operation.outcome',
  'error.type',
]);

const KNOWLEDGE_POST_TURN_ATTRIBUTES = new Set([
  ...POST_TURN_ATTRIBUTES,
  'harness.knowledge.extraction.status',
  'harness.knowledge.extraction.reason',
  'harness.knowledge.proposal_count',
  'harness.knowledge.rejected_count',
]);

const RESOURCE_ATTRIBUTES = new Set(Object.values(RESOURCE_KEYS));

const EVENT_ATTRIBUTES: Readonly<Record<string, ReadonlySet<string>>> = {
  'harness.agent.first_output': new Set(),
  'harness.agent.tool_used': new Set(['harness.tool.category']),
  'harness.agent.question_requested': new Set(['harness.question.count']),
  'harness.agent.permission_requested': new Set(['harness.tool.category']),
  'harness.agent.tool_summary': new Set([
    'harness.tool.count.read',
    'harness.tool.count.write',
    'harness.tool.count.edit',
    'harness.tool.count.search',
    'harness.tool.count.shell',
    'harness.tool.count.web',
    'harness.tool.count.mcp',
    'harness.tool.count.agent',
    'harness.tool.count.skill',
    'harness.tool.count.todo',
    'harness.tool.count.other',
  ]),
  'harness.agent.permission_summary': new Set([
    'harness.permission.count.read',
    'harness.permission.count.write',
    'harness.permission.count.edit',
    'harness.permission.count.search',
    'harness.permission.count.shell',
    'harness.permission.count.web',
    'harness.permission.count.mcp',
    'harness.permission.count.agent',
    'harness.permission.count.skill',
    'harness.permission.count.todo',
    'harness.permission.count.other',
  ]),
  'harness.agent.file_edit_summary': new Set([
    'harness.file_edit.count.create',
    'harness.file_edit.count.modify',
    'harness.file_edit.count.delete',
  ]),
  'harness.agent.compaction_summary': new Set([
    'harness.compaction.count.auto',
    'harness.compaction.count.manual',
    'harness.compaction.count.unknown',
  ]),
  'harness.agent.context_compacted': new Set([
    'harness.compaction.pre_tokens',
    'harness.compaction.post_tokens',
    'harness.compaction.duration_ms',
  ]),
  'harness.knowledge.retrieved': new Set([
    'harness.knowledge.operation',
    'harness.knowledge.provider',
    'harness.knowledge.context_tokens',
    'harness.knowledge.result_count',
    'harness.knowledge.truncated',
  ]),
  'harness.knowledge.status': new Set([
    'harness.knowledge.status',
    'harness.knowledge.reason',
  ]),
};

const SAFE_ENUMS: Readonly<Record<string, ReadonlySet<string>>> = {
  'gen_ai.operation.name': new Set(['invoke_agent']),
  'harness.agent.provider': new Set(['claude_code', 'codex', 'cursor']),
  'harness.agent.mode': new Set(['plan', 'default', 'auto_accept']),
  'harness.agent.effort': new Set(['low', 'medium', 'high', 'xhigh', 'max']),
  'harness.turn.session_kind': new Set(['fresh', 'resume', 'fork']),
  'harness.turn.origin': new Set(['manual', 'scheduled', 'meta', 'unknown']),
  'harness.turn.outcome': new Set([
    'completed',
    'error',
    'interrupted',
    'watchdog',
  ]),
  'harness.worker.operation': new Set(['bulk_read', 'code_write']),
  'harness.worker.outcome': new Set([
    'completed',
    'error',
    'cancelled',
    'fallback',
  ]),
  'harness.operation.outcome': new Set([
    'completed',
    'error',
    'cancelled',
    'fallback',
  ]),
  'harness.worker.fallback_category': new Set([
    'provider_unavailable',
    'policy',
    'timeout',
    'invalid_result',
    'unknown',
  ]),
  'error.type': new Set([
    'application',
    'provider',
    'timeout',
    'cancelled',
    'validation',
    'unknown',
  ]),
  'harness.tool.category': new Set([
    'read',
    'write',
    'edit',
    'search',
    'shell',
    'web',
    'mcp',
    'agent',
    'skill',
    'todo',
    'other',
  ]),
  'harness.knowledge.operation': new Set(['search', 'read']),
  'harness.knowledge.provider': new Set(['qmd', 'basic', 'none']),
  'harness.knowledge.status': new Set([
    'not_configured',
    'prepared',
    'searched',
    'read',
    'no_results',
    'unused',
    'fallback',
    'failed',
  ]),
  'harness.knowledge.reason': new Set([
    'disabled',
    'initialization',
    'selection',
    'gateway',
    'unused',
  ]),
  'harness.knowledge.extraction.status': new Set([
    'disabled',
    'skipped',
    'no_proposals',
    'proposed',
    'failed',
  ]),
  'harness.knowledge.extraction.reason': new Set([
    'plan',
    'no_changes',
    'snapshot',
    'processing',
  ]),
};

const IDENTIFIER_ATTRIBUTES = new Set([
  'gen_ai.provider.name',
  'gen_ai.request.model',
  'gen_ai.response.model',
]);

function isSpanName(value: string): value is ObservabilitySpanName {
  return (Object.values(SPAN_NAMES) as string[]).includes(value);
}

function allowedAttributes(name: ObservabilitySpanName): ReadonlySet<string> {
  if (name === SPAN_NAMES.turn) return TURN_ATTRIBUTES;
  if (name === SPAN_NAMES.worker) return WORKER_ATTRIBUTES;
  if (name === SPAN_NAMES.knowledge) return KNOWLEDGE_POST_TURN_ATTRIBUTES;
  return POST_TURN_ATTRIBUTES;
}

function safeIdentifier(value: string): string | undefined {
  const normalized = value
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/[^A-Za-z0-9._:-]/g, '_')
    .slice(0, 128);
  return normalized === '' ? undefined : normalized;
}

function safeScalar(key: string, value: unknown): SafeScalar | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0
      ? Math.min(value, Number.MAX_SAFE_INTEGER)
      : undefined;
  }
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return undefined;
  if (IDENTIFIER_ATTRIBUTES.has(key)) return safeIdentifier(value);
  const enumValues = SAFE_ENUMS[key];
  if (enumValues) return enumValues.has(value) ? value : undefined;
  if (key === RESOURCE_KEYS.serviceName)
    return value === 'harness' ? value : undefined;
  if (key === RESOURCE_KEYS.deploymentEnvironment) {
    return ['development', 'production', 'test'].includes(value)
      ? value
      : undefined;
  }
  if (key === RESOURCE_KEYS.osType || key === RESOURCE_KEYS.hostArch) {
    return safeIdentifier(value);
  }
  if (key === RESOURCE_KEYS.serviceVersion) return safeIdentifier(value);
  return undefined;
}

function pickAttributes(
  input: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>,
): SafeAttributes {
  const result: SafeAttributes = {};
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.has(key)) continue;
    const safe = safeScalar(key, value);
    if (safe !== undefined) result[key] = safe;
  }
  return result;
}

function localEntity(
  attributes: Readonly<Record<string, unknown>>,
): LocalEntityRef | null {
  const type = attributes[INTERNAL_ATTRIBUTE_KEYS.localEntityType];
  const id = attributes[INTERNAL_ATTRIBUTE_KEYS.localEntityId];
  if (
    (type !== 'turn' && type !== 'worker' && type !== 'post_turn') ||
    typeof id !== 'string' ||
    !/^[A-Za-z0-9-]{1,128}$/.test(id)
  ) {
    return null;
  }
  return { type, id };
}

function boundedJson<T>(
  value: T,
  maxBytes: number,
): T | { _truncated: true; _bytes: number } {
  const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
  return bytes <= maxBytes ? value : { _truncated: true, _bytes: bytes };
}

/** Positive policy boundary applied before a completed span can reach durable storage. */
export function sanitizeSpan(input: SpanPolicyInput): SanitizedSpanData | null {
  if (!isSpanName(input.name)) return null;
  const attributes = pickAttributes(
    input.attributes,
    allowedAttributes(input.name),
  );
  const resource = pickAttributes(input.resource, RESOURCE_ATTRIBUTES);
  const events =
    input.name === SPAN_NAMES.turn
      ? input.events.flatMap((event) => {
          const allowed = EVENT_ATTRIBUTES[event.name];
          if (!allowed || !Number.isFinite(event.timeMs)) return [];
          return [
            {
              name: event.name,
              timeMs: Math.max(0, event.timeMs),
              attributes: pickAttributes(event.attributes ?? {}, allowed),
            },
          ];
        })
      : [];
  const boundedAttributes = boundedJson(
    attributes,
    STORAGE_LIMITS.maxAttributeJsonBytes,
  );
  const boundedResource = boundedJson(
    resource,
    STORAGE_LIMITS.maxResourceJsonBytes,
  );
  const boundedEvents = boundedJson(events, STORAGE_LIMITS.maxEventJsonBytes);
  return {
    name: input.name,
    attributes:
      '_truncated' in boundedAttributes ? boundedAttributes : attributes,
    resource: '_truncated' in boundedResource ? boundedResource : resource,
    events: '_truncated' in boundedEvents ? [] : events,
    localEntity: localEntity(input.attributes),
    errorType:
      typeof attributes['error.type'] === 'string'
        ? attributes['error.type']
        : null,
  };
}

/** Reduce arbitrary provider tool names to a closed, content-free category. */
export function normalizeToolCategory(name: string | undefined): ToolCategory {
  const value = name?.toLowerCase() ?? '';
  if (/read|cat|view/.test(value)) return 'read';
  if (/write|create/.test(value)) return 'write';
  if (/edit|patch|replace/.test(value)) return 'edit';
  if (/search|find|grep|glob/.test(value)) return 'search';
  if (/bash|shell|terminal|exec/.test(value)) return 'shell';
  if (/web|http|browser/.test(value)) return 'web';
  if (/mcp/.test(value)) return 'mcp';
  if (/agent|subagent|worker/.test(value)) return 'agent';
  if (/skill/.test(value)) return 'skill';
  if (/todo|task/.test(value)) return 'todo';
  return 'other';
}
