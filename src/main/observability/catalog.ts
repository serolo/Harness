import type { SpanStatusCode } from '@opentelemetry/api';
import type {
  LocalAnalyticsMetricDefinition,
  LocalAnalyticsMetricId,
} from '@shared/observability';

export const OBSERVABILITY_SCOPE_NAME = 'com.harness.desktop';
export const OBSERVABILITY_SCOPE_VERSION = '1.0.0';

// Pinned package/convention contract. GenAI semantic conventions are still
// development-status in this release; stable resource keys use the official names,
// while every Harness-specific concept remains under `harness.*`.
export const OTEL_API_VERSION = '1.9.1';
export const OTEL_TRACE_SDK_VERSION = '2.10.0';
export const OTEL_SEMANTIC_CONVENTIONS_VERSION = '1.43.0';
export const GEN_AI_CONVENTIONS_STABILITY = 'development';
export const GEN_AI_CONVENTIONS_AUDITED_AT = '2026-11-18';
export const LOCAL_ANALYTICS_CATALOG_VERSION = '2026-11-18';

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
  'gen_ai.response.model'?: string;
  'gen_ai.usage.input_tokens'?: number;
  'gen_ai.usage.output_tokens'?: number;
  'gen_ai.usage.cache_read.input_tokens'?: number;
  'gen_ai.usage.cache_creation.input_tokens'?: number;
  'harness.agent.provider'?: 'claude_code' | 'codex' | 'cursor';
  'harness.agent.mode'?: 'plan' | 'default' | 'auto_accept';
  'harness.agent.effort'?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  'harness.turn.session_kind'?: 'fresh' | 'resume' | 'fork';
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
  'harness.count.todo_updates'?: number;
  'harness.count.context_snapshots'?: number;
  'harness.context.latest_input_tokens'?: number;
  'harness.context.latest_output_tokens'?: number;
  'harness.context.latest_cached_input_tokens'?: number;
  'harness.compaction.total_duration_ms'?: number;
  'harness.compaction.total_reduction_tokens'?: number;
  'harness.count.skills_available'?: number;
  'harness.count.skills_accessed'?: number;
  'harness.tool.count.read'?: number;
  'harness.tool.count.write'?: number;
  'harness.tool.count.edit'?: number;
  'harness.tool.count.search'?: number;
  'harness.tool.count.shell'?: number;
  'harness.tool.count.web'?: number;
  'harness.tool.count.mcp'?: number;
  'harness.tool.count.agent'?: number;
  'harness.tool.count.skill'?: number;
  'harness.tool.count.todo'?: number;
  'harness.tool.count.other'?: number;
  'harness.permission.count.read'?: number;
  'harness.permission.count.write'?: number;
  'harness.permission.count.edit'?: number;
  'harness.permission.count.search'?: number;
  'harness.permission.count.shell'?: number;
  'harness.permission.count.web'?: number;
  'harness.permission.count.mcp'?: number;
  'harness.permission.count.agent'?: number;
  'harness.permission.count.skill'?: number;
  'harness.permission.count.todo'?: number;
  'harness.permission.count.other'?: number;
  'harness.file_edit.count.create'?: number;
  'harness.file_edit.count.modify'?: number;
  'harness.file_edit.count.delete'?: number;
  'harness.compaction.count.auto'?: number;
  'harness.compaction.count.manual'?: number;
  'harness.compaction.count.unknown'?: number;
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

export interface KnowledgePostTurnSpanAttributes extends PostTurnSpanAttributes {
  'harness.knowledge.extraction.status'?:
    'disabled' | 'skipped' | 'no_proposals' | 'proposed' | 'failed';
  'harness.knowledge.extraction.reason'?:
    'plan' | 'no_changes' | 'snapshot' | 'processing';
  'harness.knowledge.proposal_count'?: number;
  'harness.knowledge.rejected_count'?: number;
}

export type SpanAttributesFor<Name extends ObservabilitySpanName> =
  Name extends typeof SPAN_NAMES.turn
    ? TurnSpanAttributes
    : Name extends typeof SPAN_NAMES.worker
      ? WorkerSpanAttributes
      : Name extends typeof SPAN_NAMES.knowledge
        ? KnowledgePostTurnSpanAttributes
        : PostTurnSpanAttributes;

export type ToolCategory =
  | 'read'
  | 'write'
  | 'edit'
  | 'search'
  | 'shell'
  | 'web'
  | 'mcp'
  | 'agent'
  | 'skill'
  | 'todo'
  | 'other';

export interface ToolCategorySummaryAttributes {
  'harness.tool.count.read': number;
  'harness.tool.count.write': number;
  'harness.tool.count.edit': number;
  'harness.tool.count.search': number;
  'harness.tool.count.shell': number;
  'harness.tool.count.web': number;
  'harness.tool.count.mcp': number;
  'harness.tool.count.agent': number;
  'harness.tool.count.skill': number;
  'harness.tool.count.todo': number;
  'harness.tool.count.other': number;
}

export interface PermissionCategorySummaryAttributes {
  'harness.permission.count.read': number;
  'harness.permission.count.write': number;
  'harness.permission.count.edit': number;
  'harness.permission.count.search': number;
  'harness.permission.count.shell': number;
  'harness.permission.count.web': number;
  'harness.permission.count.mcp': number;
  'harness.permission.count.agent': number;
  'harness.permission.count.skill': number;
  'harness.permission.count.todo': number;
  'harness.permission.count.other': number;
}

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
      name: 'harness.agent.tool_summary';
      attributes: ToolCategorySummaryAttributes;
    }
  | {
      name: 'harness.agent.permission_summary';
      attributes: PermissionCategorySummaryAttributes;
    }
  | {
      name: 'harness.agent.file_edit_summary';
      attributes: {
        'harness.file_edit.count.create': number;
        'harness.file_edit.count.modify': number;
        'harness.file_edit.count.delete': number;
      };
    }
  | {
      name: 'harness.agent.compaction_summary';
      attributes: {
        'harness.compaction.count.auto': number;
        'harness.compaction.count.manual': number;
        'harness.compaction.count.unknown': number;
      };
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

type MetricCatalogEntry = Omit<LocalAnalyticsMetricDefinition, 'id'>;

const ALL_ANALYTICS_SCOPES = ['all', 'project', 'workspace'] as const;

function metric(
  label: string,
  unit: MetricCatalogEntry['unit'],
  evidence: MetricCatalogEntry['evidence'],
  source: MetricCatalogEntry['source'],
  options: Partial<
    Pick<
      MetricCatalogEntry,
      'denominator' | 'exportable' | 'otelName' | 'unavailableReason'
    >
  > = {},
): MetricCatalogEntry {
  return {
    label,
    unit,
    evidence,
    source,
    supportedScopes: ALL_ANALYTICS_SCOPES,
    exportable:
      options.exportable ?? (evidence === 'measured' || evidence === 'partial'),
    ...options,
  };
}

const unavailable = (
  label: string,
  unit: MetricCatalogEntry['unit'],
  reason: string,
): MetricCatalogEntry =>
  metric(label, unit, 'unavailable', 'provider_native', {
    exportable: false,
    unavailableReason: reason,
  });

/**
 * Closed decision-support catalog. The key is the stable renderer-facing ID;
 * values describe provenance and interpretation, never live measurements.
 */
export const LOCAL_ANALYTICS_METRIC_CATALOG: Readonly<
  Record<LocalAnalyticsMetricId, MetricCatalogEntry>
> = {
  'turns.total': metric('Turns', 'count', 'measured', 'turns'),
  'turns.completed': metric('Completed turns', 'count', 'measured', 'turns'),
  'turns.error': metric('Turns ending in error', 'count', 'measured', 'turns'),
  'turns.interrupted': metric(
    'Interrupted turns',
    'count',
    'measured',
    'turns',
  ),
  'turns.watchdog': metric(
    'Watchdog timeouts',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'tokens.input': metric('Input tokens', 'tokens', 'measured', 'turns'),
  'tokens.output': metric('Output tokens', 'tokens', 'measured', 'turns'),
  'tokens.cache_read': metric(
    'Cache-read input tokens',
    'tokens',
    'measured',
    'turns',
  ),
  'tokens.cache_write': metric(
    'Cache-write input tokens',
    'tokens',
    'measured',
    'turns',
  ),
  'tokens.per_completed_turn': metric(
    'Tokens per completed turn',
    'tokens',
    'measured',
    'turns',
    { denominator: 'completed turns' },
  ),
  'cost.estimated': metric(
    'Estimated list-price cost',
    'usd_micros',
    'estimated',
    'turns',
    { exportable: false },
  ),
  'cost.per_completed_turn': metric(
    'Estimated cost per completed turn',
    'usd_micros',
    'estimated',
    'turns',
    { denominator: 'priced completed turns', exportable: false },
  ),
  'coverage.priced_turns': metric(
    'Pricing coverage',
    'percent',
    'measured',
    'turns',
    { denominator: 'turns with usage' },
  ),
  'coverage.usage_reported': metric(
    'Usage reporting coverage',
    'percent',
    'measured',
    'turns',
    { denominator: 'eligible turns' },
  ),
  'latency.turn_p50': metric(
    'Turn duration p50',
    'milliseconds',
    'measured',
    'turns',
    { otelName: 'gen_ai.invoke_agent.duration' },
  ),
  'latency.turn_p95': metric(
    'Turn duration p95',
    'milliseconds',
    'measured',
    'turns',
    { otelName: 'gen_ai.invoke_agent.duration' },
  ),
  'latency.first_visible_output_p50': metric(
    'First visible output p50',
    'milliseconds',
    'measured',
    'sanitized_spans',
  ),
  'latency.first_visible_output_p95': metric(
    'First visible output p95',
    'milliseconds',
    'measured',
    'sanitized_spans',
  ),
  'interaction.tool_uses': metric(
    'Tool uses',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'interaction.file_edits': metric(
    'File edits',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'interaction.questions': metric(
    'Questions requested',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'interaction.permission_requests': metric(
    'Permission requests',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'interaction.todo_updates': metric(
    'Todo updates',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'context.reported_tokens': metric(
    'Latest reported context tokens',
    'tokens',
    'partial',
    'sanitized_spans',
  ),
  'context.compactions': metric(
    'Context compactions',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'context.compaction_duration': metric(
    'Compaction duration',
    'milliseconds',
    'partial',
    'sanitized_spans',
  ),
  'context.compaction_reduction': metric(
    'Compaction token reduction',
    'tokens',
    'partial',
    'sanitized_spans',
  ),
  'knowledge.configured': metric(
    'Knowledge configured',
    'percent',
    'measured',
    'sanitized_spans',
    { denominator: 'turns reporting knowledge status' },
  ),
  'knowledge.used': metric(
    'Knowledge used',
    'percent',
    'measured',
    'sanitized_spans',
    { denominator: 'turns with knowledge configured' },
  ),
  'knowledge.no_results': metric(
    'Knowledge searches with no result',
    'percent',
    'measured',
    'sanitized_spans',
    { denominator: 'turns with knowledge configured' },
  ),
  'knowledge.fallback': metric(
    'Knowledge fallback',
    'percent',
    'measured',
    'sanitized_spans',
    { denominator: 'turns with knowledge configured' },
  ),
  'knowledge.context_tokens': metric(
    'Knowledge context tokens',
    'tokens',
    'measured',
    'sanitized_spans',
  ),
  'knowledge.extractions': metric(
    'Knowledge extractions',
    'count',
    'measured',
    'turn_events',
  ),
  'knowledge.proposals': metric(
    'Knowledge proposals',
    'count',
    'measured',
    'turn_events',
  ),
  'knowledge.rejections': metric(
    'Rejected knowledge candidates',
    'count',
    'measured',
    'turn_events',
  ),
  'workers.calls': metric(
    'Bounded worker calls',
    'count',
    'measured',
    'worker_invocations',
  ),
  'workers.completed': metric(
    'Completed worker calls',
    'count',
    'measured',
    'worker_invocations',
  ),
  'workers.fallback': metric(
    'Worker fallbacks',
    'count',
    'measured',
    'worker_invocations',
  ),
  'workers.tokens': metric(
    'Reported worker tokens',
    'tokens',
    'measured',
    'worker_invocations',
  ),
  'workers.latency_p50': metric(
    'Worker latency p50',
    'milliseconds',
    'measured',
    'worker_invocations',
  ),
  'workers.estimated_coordinator_tokens_avoided': metric(
    'Estimated coordinator tokens avoided',
    'tokens',
    'estimated',
    'worker_invocations',
    { exportable: false },
  ),
  'scheduled.done': metric(
    'Completed scheduled tasks',
    'count',
    'measured',
    'scheduled_tasks',
  ),
  'scheduled.missed': metric(
    'Missed scheduled tasks',
    'count',
    'measured',
    'scheduled_tasks',
  ),
  'scheduled.error': metric(
    'Scheduled task errors',
    'count',
    'measured',
    'scheduled_tasks',
  ),
  'scheduled.queue_delay': metric(
    'Scheduled task queue delay',
    'milliseconds',
    'measured',
    'scheduled_tasks',
  ),
  'scheduled.limit_resume': metric(
    'Usage-limit resume tasks',
    'count',
    'measured',
    'scheduled_tasks',
  ),
  'agents.runs': metric('Meta-agent runs', 'count', 'measured', 'meta_runs'),
  'agents.completed': metric(
    'Completed meta-agent runs',
    'count',
    'measured',
    'meta_runs',
  ),
  'agents.dispatches': metric(
    'Meta-agent dispatches',
    'count',
    'measured',
    'meta_dispatches',
  ),
  'agents.dispatch_duration': metric(
    'Meta-agent dispatch duration',
    'milliseconds',
    'measured',
    'meta_dispatches',
  ),
  'agents.fan_out': metric(
    'Meta-agent fan-out',
    'count',
    'measured',
    'meta_dispatches',
    { denominator: 'meta-agent runs' },
  ),
  'skills.available': metric(
    'Skills made available',
    'count',
    'measured',
    'turn_events',
    { exportable: false },
  ),
  'skills.accessed': metric(
    'Skills deterministically accessed',
    'count',
    'measured',
    'turn_events',
    { exportable: false },
  ),
  'skills.reported': metric(
    'Skills reported as consulted',
    'count',
    'partial',
    'meta_dispatches',
    { exportable: false },
  ),
  'post_turn.checkpoint_duration': metric(
    'Checkpoint duration',
    'milliseconds',
    'measured',
    'sanitized_spans',
  ),
  'post_turn.diff_duration': metric(
    'Diff reconciliation duration',
    'milliseconds',
    'measured',
    'sanitized_spans',
  ),
  'post_turn.checks_duration': metric(
    'Checks refresh duration',
    'milliseconds',
    'measured',
    'sanitized_spans',
  ),
  'post_turn.knowledge_duration': metric(
    'Knowledge reconciliation duration',
    'milliseconds',
    'measured',
    'sanitized_spans',
  ),
  'coverage.turn_spans': metric(
    'Turn span coverage',
    'percent',
    'measured',
    'sanitized_spans',
    { denominator: 'eligible turns' },
  ),
  'coverage.models': metric('Model coverage', 'percent', 'measured', 'turns', {
    denominator: 'eligible turns',
  }),
  'coverage.first_visible_output': metric(
    'First visible output coverage',
    'percent',
    'measured',
    'sanitized_spans',
    { denominator: 'instrumented turns' },
  ),
  'coverage.knowledge': metric(
    'Knowledge status coverage',
    'percent',
    'measured',
    'sanitized_spans',
    { denominator: 'instrumented turns' },
  ),
  'coverage.worker_usage': metric(
    'Worker usage coverage',
    'percent',
    'measured',
    'worker_invocations',
    { denominator: 'bounded worker calls' },
  ),
  'coverage.post_turn': metric(
    'Post-turn operation coverage',
    'percent',
    'measured',
    'sanitized_spans',
    { denominator: 'eligible post-turn operations' },
  ),
  'health.export_failures': metric(
    'Local export failures',
    'count',
    'measured',
    'process_health',
    { exportable: false },
  ),
  'health.truncated_spans': metric(
    'Truncated local spans',
    'count',
    'measured',
    'process_health',
    { exportable: false },
  ),
  'health.pruned_spans': metric(
    'Pruned local spans',
    'count',
    'measured',
    'process_health',
    { exportable: false },
  ),
  'health.retention_pressure': metric(
    'Retention capacity used',
    'percent',
    'measured',
    'process_health',
    { exportable: false },
  ),
  'provider.api_calls': unavailable(
    'Provider API calls',
    'count',
    'Harness observes agent turns, not individual provider requests.',
  ),
  'provider.api_latency': unavailable(
    'Provider API latency',
    'milliseconds',
    'Provider request boundaries are not available across all harnesses.',
  ),
  'provider.true_ttft': unavailable(
    'Provider time to first token',
    'milliseconds',
    'First visible Harness output is not provider time to first token.',
  ),
  'provider.retries': unavailable(
    'Provider retries',
    'count',
    'Provider retry attempts are not reported through the shared harness contract.',
  ),
  'provider.refusals': unavailable(
    'Provider refusals',
    'count',
    'Provider refusal metadata is not reported consistently across harnesses.',
  ),
  'provider.tool_success': unavailable(
    'Tool success',
    'percent',
    'Tool results have no provider-neutral success correlation.',
  ),
  'provider.tool_duration': unavailable(
    'Tool duration',
    'milliseconds',
    'Tool start and result events have no provider-neutral correlation ID.',
  ),
  'provider.permission_wait': unavailable(
    'Permission wait time',
    'milliseconds',
    'Permission resolution timing is not part of the shared event contract.',
  ),
  'provider.active_user_time': unavailable(
    'Active user time',
    'milliseconds',
    'Harness does not observe user attention or active-time boundaries.',
  ),
  'provider.exact_billed_cost': unavailable(
    'Exact billed cost',
    'usd_micros',
    'Local pricing is an estimate and cannot represent subscriptions or credits.',
  ),
  'provider.ai_authored_lines': unavailable(
    'AI-authored lines',
    'count',
    'Workspace changes cannot be attributed to AI authorship honestly.',
  ),
  'provider.task_quality': unavailable(
    'Task quality',
    'percent',
    'Process completion and local checks do not prove correctness or quality.',
  ),
  'errors.provider': metric(
    'Provider errors',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'errors.application': metric(
    'Application errors',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'errors.watchdog': metric(
    'Watchdog errors',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'interaction.file_edits_create': metric(
    'Files created',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'interaction.file_edits_modify': metric(
    'Files modified',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'interaction.file_edits_delete': metric(
    'Files deleted',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'knowledge.searches': metric(
    'Knowledge searches',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'knowledge.reads': metric(
    'Knowledge reads',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'knowledge.results': metric(
    'Knowledge results',
    'count',
    'partial',
    'sanitized_spans',
  ),
  'knowledge.truncated': metric(
    'Truncated knowledge results',
    'count',
    'partial',
    'sanitized_spans',
  ),
  'workers.failed': metric(
    'Failed worker calls',
    'count',
    'measured',
    'worker_invocations',
  ),
  'workers.cancelled': metric(
    'Cancelled worker calls',
    'count',
    'measured',
    'worker_invocations',
  ),
  'workers.input_bytes': metric(
    'Worker input bytes',
    'bytes',
    'measured',
    'worker_invocations',
  ),
  'workers.output_bytes': metric(
    'Worker output bytes',
    'bytes',
    'measured',
    'worker_invocations',
  ),
  'agents.failed': metric(
    'Failed meta-agent runs',
    'count',
    'measured',
    'meta_runs',
  ),
  'agents.cancelled': metric(
    'Cancelled meta-agent runs',
    'count',
    'measured',
    'meta_runs',
  ),
  'agents.dispatch_failed': metric(
    'Failed meta-agent dispatches',
    'count',
    'measured',
    'meta_dispatches',
  ),
  'agents.max_depth': metric(
    'Maximum dispatch depth',
    'count',
    'measured',
    'meta_dispatches',
  ),
  'post_turn.checkpoint_errors': metric(
    'Checkpoint errors',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'post_turn.diff_errors': metric(
    'Diff reconciliation errors',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'post_turn.checks_errors': metric(
    'Checks refresh errors',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'post_turn.knowledge_errors': metric(
    'Knowledge reconciliation errors',
    'count',
    'measured',
    'sanitized_spans',
  ),
  'health.export_attempts': metric(
    'Local export attempts',
    'count',
    'measured',
    'process_health',
    { exportable: false },
  ),
  'health.export_successes': metric(
    'Successfully exported local spans',
    'count',
    'measured',
    'process_health',
    { exportable: false },
  ),
  'health.rejected_spans': metric(
    'Rejected local spans',
    'count',
    'measured',
    'process_health',
    { exportable: false },
  ),
  'health.last_successful_export_at': metric(
    'Last successful local export',
    'timestamp_ms',
    'measured',
    'process_health',
    { exportable: false },
  ),
  'health.dropped_spans': metric(
    'Explicitly dropped local spans',
    'count',
    'measured',
    'process_health',
    { exportable: false },
  ),
};

/** Fixed renderer-safe projection; live values and local-only labels are added by repositories. */
export const LOCAL_ANALYTICS_METRIC_DEFINITIONS: readonly LocalAnalyticsMetricDefinition[] =
  (Object.keys(LOCAL_ANALYTICS_METRIC_CATALOG) as LocalAnalyticsMetricId[]).map(
    (id) => ({
      id,
      ...LOCAL_ANALYTICS_METRIC_CATALOG[id],
    }),
  );

export const STORAGE_LIMITS = {
  maxBatchSize: 128,
  maxAttributeJsonBytes: 16 * 1024,
  maxResourceJsonBytes: 2 * 1024,
  maxEventJsonBytes: 32 * 1024,
  maxRows: 50_000,
  retentionMs: 90 * 24 * 60 * 60 * 1_000,
} as const;
