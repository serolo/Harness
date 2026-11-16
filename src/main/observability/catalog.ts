import type { SpanStatusCode } from '@opentelemetry/api';

export const OBSERVABILITY_SCOPE_NAME = 'com.harness.desktop';
export const OBSERVABILITY_SCOPE_VERSION = '1.0.0';

// Pinned package/convention contract. GenAI semantic conventions are still
// development-status in this release; stable resource keys use the official names,
// while every Harness-specific concept remains under `harness.*`.
export const OTEL_API_VERSION = '1.9.1';
export const OTEL_TRACE_SDK_VERSION = '2.10.0';
export const OTEL_SEMANTIC_CONVENTIONS_VERSION = '1.43.0';
export const GEN_AI_CONVENTIONS_STABILITY = 'development';

export const SPAN_NAMES = {
  turn: 'harness.agent.turn',
  worker: 'harness.worker.invoke',
  checkpoint: 'harness.checkpoint.snapshot',
  diff: 'harness.diff.reconcile',
  checks: 'harness.checks.refresh',
  knowledge: 'harness.knowledge.reconcile',
} as const;

export type ObservabilitySpanName =
  (typeof SPAN_NAMES)[keyof typeof SPAN_NAMES];

export const RESOURCE_KEYS = {
  serviceName: 'service.name',
  serviceVersion: 'service.version',
  osType: 'os.type',
  hostArch: 'host.arch',
  deploymentEnvironment: 'deployment.environment.name',
} as const;

export const INTERNAL_ATTRIBUTE_KEYS = {
  localEntityType: 'harness.internal.local_entity.type',
  localEntityId: 'harness.internal.local_entity.id',
} as const;

export type TurnOrigin = 'manual' | 'scheduled' | 'meta' | 'unknown';
export type TurnOutcome = 'completed' | 'error' | 'interrupted' | 'watchdog';
export type OperationOutcome = 'completed' | 'error' | 'cancelled' | 'fallback';
export type SafeErrorType =
  | 'application'
  | 'provider'
  | 'timeout'
  | 'cancelled'
  | 'validation'
  | 'unknown';

export interface TurnSpanAttributes {
  'gen_ai.operation.name'?: 'invoke_agent';
  'gen_ai.provider.name'?: string;
  'gen_ai.request.model'?: string;
  'gen_ai.usage.input_tokens'?: number;
  'gen_ai.usage.output_tokens'?: number;
  'gen_ai.usage.cache_read.input_tokens'?: number;
  'gen_ai.usage.cache_creation.input_tokens'?: number;
  'harness.agent.provider'?: 'claude_code' | 'codex' | 'cursor';
  'harness.agent.mode'?: 'plan' | 'default' | 'auto_accept';
  'harness.turn.origin'?: TurnOrigin;
  'harness.turn.outcome'?: TurnOutcome;
  'harness.turn.cost_usd_micros'?: number;
  'harness.time_to_first_output_ms'?: number;
  'harness.count.tool_uses'?: number;
  'harness.count.file_edits'?: number;
  'harness.count.questions'?: number;
  'harness.count.permission_requests'?: number;
  'harness.count.compactions'?: number;
  'harness.count.knowledge_searches'?: number;
  'harness.count.knowledge_reads'?: number;
  'harness.count.delegated_workers'?: number;
  'error.type'?: SafeErrorType;
}

export interface WorkerSpanAttributes {
  'gen_ai.operation.name'?: 'invoke_agent';
  'gen_ai.provider.name'?: string;
  'gen_ai.request.model'?: string;
  'gen_ai.usage.input_tokens'?: number;
  'gen_ai.usage.output_tokens'?: number;
  'harness.worker.operation'?: 'bulk_read' | 'code_write';
  'harness.worker.outcome'?: OperationOutcome;
  'harness.worker.latency_ms'?: number;
  'harness.worker.input_bytes'?: number;
  'harness.worker.output_bytes'?: number;
  'harness.worker.estimated_coordinator_tokens_avoided'?: number;
  'harness.worker.fallback_category'?:
    | 'provider_unavailable'
    | 'policy'
    | 'timeout'
    | 'invalid_result'
    | 'unknown';
  'error.type'?: SafeErrorType;
}

export interface PostTurnSpanAttributes {
  'harness.operation.outcome'?: OperationOutcome;
  'error.type'?: SafeErrorType;
}

export type SpanAttributesFor<Name extends ObservabilitySpanName> =
  Name extends typeof SPAN_NAMES.turn
    ? TurnSpanAttributes
    : Name extends typeof SPAN_NAMES.worker
      ? WorkerSpanAttributes
      : PostTurnSpanAttributes;

export type TurnSpanEvent =
  | { name: 'harness.agent.first_output'; attributes?: never }
  | {
      name: 'harness.agent.tool_used';
      attributes: { 'harness.tool.category': string };
    }
  | {
      name: 'harness.agent.question_requested';
      attributes: { 'harness.question.count': number };
    }
  | {
      name: 'harness.agent.permission_requested';
      attributes: { 'harness.tool.category': string };
    }
  | {
      name: 'harness.agent.context_compacted';
      attributes: {
        'harness.compaction.pre_tokens': number;
        'harness.compaction.post_tokens': number;
        'harness.compaction.duration_ms'?: number;
      };
    }
  | {
      name: 'harness.knowledge.retrieved';
      attributes: {
        'harness.knowledge.operation': 'search' | 'read';
        'harness.knowledge.provider': 'qmd' | 'basic' | 'none';
        'harness.knowledge.context_tokens': number;
        'harness.knowledge.result_count'?: number;
        'harness.knowledge.truncated'?: boolean;
      };
    }
  | {
      name: 'harness.knowledge.status';
      attributes: {
        'harness.knowledge.status': string;
        'harness.knowledge.reason'?: string;
      };
    };

export type SpanEventFor<Name extends ObservabilitySpanName> =
  Name extends typeof SPAN_NAMES.turn ? TurnSpanEvent : never;

export interface LocalEntityRef {
  type: 'turn' | 'worker' | 'post_turn';
  id: string;
}

export interface ObservabilityStatus {
  code: SpanStatusCode;
  errorType?: SafeErrorType;
}

export const STORAGE_LIMITS = {
  maxBatchSize: 128,
  maxAttributeJsonBytes: 16 * 1024,
  maxResourceJsonBytes: 2 * 1024,
  maxEventJsonBytes: 32 * 1024,
  maxRows: 50_000,
  retentionMs: 90 * 24 * 60 * 60 * 1_000,
} as const;
