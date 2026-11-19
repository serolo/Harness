import {
  context,
  SpanStatusCode,
  trace,
  type Span,
  type SpanContext,
  type Tracer,
} from '@opentelemetry/api';

import { calculateTurnBilling } from '@shared/billing';
import type { WorkerDelegationEvidence } from '@shared/delegation';
import type {
  AgentEvent,
  AgentMode,
  HarnessId,
  ReasoningEffort,
  Usage,
} from '@shared/harness';
import {
  INTERNAL_ATTRIBUTE_KEYS,
  SPAN_NAMES,
  type SafeErrorType,
  type ToolCategory,
  type TurnOrigin,
  type TurnOutcome,
} from './catalog';
import { normalizeToolCategory } from './policy';

interface TurnCounters {
  toolUses: number;
  fileEdits: number;
  questions: number;
  permissionRequests: number;
  compactions: number;
  knowledgeSearches: number;
  knowledgeReads: number;
  delegatedWorkers: number;
  todoUpdates: number;
  contextSnapshots: number;
  compactionDurationMs: number;
  compactionReductionTokens: number;
  skillsAvailable: number;
  skillsAccessed: number;
  toolCategories: Record<ToolCategory, number>;
  permissionCategories: Record<ToolCategory, number>;
  fileEditsByOperation: Record<'create' | 'modify' | 'delete', number>;
  compactionsByTrigger: Record<'auto' | 'manual' | 'unknown', number>;
}

interface ActiveTurn {
  span: Span;
  harness: HarnessId;
  requestedModel?: string;
  resolvedModel?: string;
  latestContextUsage?: Usage;
  startedAt: number;
  firstOutputSeen: boolean;
  ended: boolean;
  counters: TurnCounters;
}

export interface StartTurnSpanInput {
  turnId: string;
  harness: HarnessId;
  mode?: AgentMode;
  model?: string;
  effort?: ReasoningEffort;
  sessionKind?: 'fresh' | 'resume' | 'fork';
  origin: TurnOrigin;
}

export interface EndTurnSpanInput {
  outcome: TurnOutcome;
  usage?: Usage;
  errorType?: SafeErrorType;
}

export interface WorkerSpanHandle {
  readonly span: Span;
  ended: boolean;
}

/**
 * Provider-neutral, content-free turn/worker instrumentation. Every method is
 * fail-open: instrumentation can never change the underlying Harness operation.
 */
export class TurnInstrumentation {
  private static readonly MAX_COMPLETED_CONTEXTS = 256;
  private readonly turns = new Map<string, ActiveTurn>();
  private readonly workers = new Set<WorkerSpanHandle>();
  private readonly completedContexts = new Map<string, SpanContext>();

  constructor(
    private readonly tracer: Tracer,
    private readonly now: () => number = Date.now,
  ) {}

  startTurn(input: StartTurnSpanInput): void {
    this.endTurn(input.turnId, {
      outcome: 'error',
      errorType: 'application',
    });
    this.completedContexts.delete(input.turnId);
    try {
      const span = this.tracer.startSpan(SPAN_NAMES.turn, {
        attributes: {
          [INTERNAL_ATTRIBUTE_KEYS.localEntityType]: 'turn',
          [INTERNAL_ATTRIBUTE_KEYS.localEntityId]: input.turnId,
          'gen_ai.operation.name': 'invoke_agent',
          'gen_ai.provider.name': input.harness,
          'harness.agent.provider': input.harness,
          'harness.agent.mode': input.mode ?? 'default',
          ...(input.effort === undefined
            ? {}
            : { 'harness.agent.effort': input.effort }),
          ...(input.sessionKind === undefined
            ? {}
            : { 'harness.turn.session_kind': input.sessionKind }),
          'harness.turn.origin': input.origin,
          ...(input.model === undefined
            ? {}
            : { 'gen_ai.request.model': input.model }),
        },
      });
      this.turns.set(input.turnId, {
        span,
        harness: input.harness,
        requestedModel: input.model,
        startedAt: this.now(),
        firstOutputSeen: false,
        ended: false,
        counters: {
          toolUses: 0,
          fileEdits: 0,
          questions: 0,
          permissionRequests: 0,
          compactions: 0,
          knowledgeSearches: 0,
          knowledgeReads: 0,
          delegatedWorkers: 0,
          todoUpdates: 0,
          contextSnapshots: 0,
          compactionDurationMs: 0,
          compactionReductionTokens: 0,
          skillsAvailable: 0,
          skillsAccessed: 0,
          toolCategories: emptyCategoryCounts(),
          permissionCategories: emptyCategoryCounts(),
          fileEditsByOperation: { create: 0, modify: 0, delete: 0 },
          compactionsByTrigger: { auto: 0, manual: 0, unknown: 0 },
        },
      });
    } catch {
      // Observability is strictly best-effort.
    }
  }

  observe(turnId: string, event: AgentEvent): void {
    const active = this.turns.get(turnId);
    if (!active || active.ended) return;
    try {
      if (event.kind === 'model_info') {
        active.resolvedModel = event.model;
        active.span.setAttribute('gen_ai.response.model', event.model);
        // With no explicit override the provider's selected default is also the
        // effective requested model; an explicit request is never overwritten.
        if (active.requestedModel === undefined) {
          active.requestedModel = event.model;
          active.span.setAttribute('gen_ai.request.model', event.model);
        }
        return;
      }

      if (!active.firstOutputSeen && isProviderOutput(event)) {
        active.firstOutputSeen = true;
        active.span.setAttribute(
          'harness.time_to_first_output_ms',
          Math.max(0, this.now() - active.startedAt),
        );
        active.span.addEvent('harness.agent.first_output');
      }

      switch (event.kind) {
        case 'tool_use': {
          active.counters.toolUses += 1;
          active.counters.toolCategories[normalizeToolCategory(event.name)] +=
            1;
          active.span.addEvent('harness.agent.tool_used', {
            'harness.tool.category': normalizeToolCategory(event.name),
          });
          break;
        }
        case 'file_edit':
          active.counters.fileEdits += 1;
          active.counters.fileEditsByOperation[event.op] += 1;
          break;
        case 'todo_update':
          active.counters.todoUpdates += 1;
          break;
        case 'context_usage':
          active.counters.contextSnapshots += 1;
          active.latestContextUsage = event.usage;
          break;
        case 'question_request':
          active.counters.questions += event.questions.length;
          active.span.addEvent('harness.agent.question_requested', {
            'harness.question.count': event.questions.length,
          });
          break;
        case 'permission_request':
          active.counters.permissionRequests += 1;
          active.counters.permissionCategories[
            normalizeToolCategory(event.toolName)
          ] += 1;
          active.span.addEvent('harness.agent.permission_requested', {
            'harness.tool.category': normalizeToolCategory(event.toolName),
          });
          break;
        case 'context_compaction':
          active.counters.compactions += 1;
          active.counters.compactionDurationMs = boundedAdd(
            active.counters.compactionDurationMs,
            safeNonNegative(event.durationMs),
          );
          active.counters.compactionReductionTokens = boundedAdd(
            active.counters.compactionReductionTokens,
            Math.max(
              0,
              safeNonNegative(event.preTokens) -
                safeNonNegative(event.postTokens),
            ),
          );
          active.counters.compactionsByTrigger[
            normalizeCompactionTrigger(event.trigger)
          ] += 1;
          active.span.addEvent('harness.agent.context_compacted', {
            'harness.compaction.pre_tokens': event.preTokens,
            'harness.compaction.post_tokens': event.postTokens,
            ...(event.durationMs === undefined
              ? {}
              : { 'harness.compaction.duration_ms': event.durationMs }),
          });
          break;
        case 'knowledge_retrieval':
          if (event.operation === 'search')
            active.counters.knowledgeSearches += 1;
          else active.counters.knowledgeReads += 1;
          active.span.addEvent('harness.knowledge.retrieved', {
            'harness.knowledge.operation': event.operation,
            'harness.knowledge.provider': event.provider,
            'harness.knowledge.context_tokens': event.contextTokens,
            ...(event.resultCount === undefined
              ? {}
              : { 'harness.knowledge.result_count': event.resultCount }),
            ...(event.truncated === undefined
              ? {}
              : { 'harness.knowledge.truncated': event.truncated }),
          });
          break;
        case 'knowledge_status':
          active.span.addEvent('harness.knowledge.status', {
            'harness.knowledge.status': event.status,
            ...(event.reason === undefined
              ? {}
              : { 'harness.knowledge.reason': event.reason }),
          });
          break;
        case 'worker_delegation':
          active.counters.delegatedWorkers += 1;
          break;
        case 'meta_skill_access':
          // The event is emitted only after the exact revision set is injected. It is
          // therefore both availability and deterministic access evidence.
          active.counters.skillsAvailable += event.skills.length;
          active.counters.skillsAccessed += event.skills.length;
          break;
      }
    } catch {
      // Observability is strictly best-effort.
    }
  }

  endTurn(turnId: string, input: EndTurnSpanInput): boolean {
    const active = this.turns.get(turnId);
    if (!active || active.ended) return false;
    active.ended = true;
    this.turns.delete(turnId);
    try {
      const { counters, span } = active;
      this.rememberCompletedContext(turnId, span);
      span.setAttributes({
        'harness.turn.outcome': input.outcome,
        'harness.count.tool_uses': counters.toolUses,
        'harness.count.file_edits': counters.fileEdits,
        'harness.count.questions': counters.questions,
        'harness.count.permission_requests': counters.permissionRequests,
        'harness.count.compactions': counters.compactions,
        'harness.count.knowledge_searches': counters.knowledgeSearches,
        'harness.count.knowledge_reads': counters.knowledgeReads,
        'harness.count.delegated_workers': counters.delegatedWorkers,
        'harness.count.todo_updates': counters.todoUpdates,
        'harness.count.context_snapshots': counters.contextSnapshots,
        'harness.compaction.total_duration_ms': counters.compactionDurationMs,
        'harness.compaction.total_reduction_tokens':
          counters.compactionReductionTokens,
        'harness.count.skills_available': counters.skillsAvailable,
        'harness.count.skills_accessed': counters.skillsAccessed,
      });
      setLatestContextUsage(span, active.latestContextUsage);
      addCategorySummaries(span, counters);
      if (input.usage) {
        setUsage(span, input.usage);
        const billingModel = active.resolvedModel ?? active.requestedModel;
        if (billingModel) {
          const billing = calculateTurnBilling(
            active.harness,
            billingModel,
            input.usage,
          );
          if (billing) {
            span.setAttribute(
              'harness.turn.cost_usd_micros',
              billing.costMicros,
            );
          }
        }
      }
      if (input.errorType) span.setAttribute('error.type', input.errorType);
      span.setStatus({
        code:
          input.outcome === 'completed'
            ? SpanStatusCode.OK
            : SpanStatusCode.ERROR,
      });
      span.end();
    } catch {
      try {
        active.span.end();
      } catch {
        // Observability is strictly best-effort.
      }
    }
    return true;
  }

  /** One-shot retrieval keeps detached post-turn work correlated without retaining IDs. */
  takeCompletedContext(turnId: string): SpanContext | undefined {
    const completed = this.completedContexts.get(turnId);
    this.completedContexts.delete(turnId);
    return completed;
  }

  endAll(outcome: TurnOutcome = 'interrupted'): void {
    for (const turnId of [...this.turns.keys()]) {
      this.endTurn(turnId, {
        outcome,
        errorType: outcome === 'interrupted' ? 'cancelled' : 'application',
      });
    }
    for (const worker of [...this.workers]) this.cancelWorker(worker);
  }

  startWorker(
    turnId: string | undefined,
    operation: WorkerDelegationEvidence['operation'],
    provider: WorkerDelegationEvidence['provider'],
    model?: string,
  ): WorkerSpanHandle | undefined {
    const parent = turnId === undefined ? undefined : this.turns.get(turnId);
    if (!parent || parent.ended) return undefined;
    try {
      const parentContext = trace.setSpan(context.active(), parent.span);
      const handle = {
        span: this.tracer.startSpan(
          SPAN_NAMES.worker,
          {
            attributes: {
              [INTERNAL_ATTRIBUTE_KEYS.localEntityType]: 'worker',
              'gen_ai.operation.name': 'invoke_agent',
              'gen_ai.provider.name': provider,
              'harness.worker.operation': operation,
              ...(model === undefined ? {} : { 'gen_ai.request.model': model }),
            },
          },
          parentContext,
        ),
        ended: false,
      };
      this.workers.add(handle);
      return handle;
    } catch {
      return undefined;
    }
  }

  endWorker(
    handle: WorkerSpanHandle | undefined,
    evidence: WorkerDelegationEvidence,
  ): void {
    if (!handle || handle.ended) return;
    handle.ended = true;
    this.workers.delete(handle);
    try {
      handle.span.setAttributes({
        [INTERNAL_ATTRIBUTE_KEYS.localEntityId]: evidence.invocationId,
        'harness.worker.outcome': workerOutcome(evidence.status),
        'harness.worker.latency_ms': evidence.latencyMs,
        'harness.worker.input_bytes': evidence.inputBytes,
        'harness.worker.output_bytes': evidence.outputBytes,
        'harness.worker.estimated_coordinator_tokens_avoided':
          evidence.estimatedCoordinatorTokensAvoided,
      });
      if (evidence.usage?.inputTokens !== undefined) {
        handle.span.setAttribute(
          'gen_ai.usage.input_tokens',
          evidence.usage.inputTokens,
        );
      }
      if (evidence.usage?.outputTokens !== undefined) {
        handle.span.setAttribute(
          'gen_ai.usage.output_tokens',
          evidence.usage.outputTokens,
        );
      }
      if (evidence.status === 'fallback' || evidence.status === 'failed') {
        handle.span.setAttribute('error.type', 'provider');
        if (evidence.status === 'fallback') {
          handle.span.setAttribute(
            'harness.worker.fallback_category',
            fallbackCategory(evidence.fallbackReason),
          );
        }
      } else if (evidence.status === 'cancelled') {
        handle.span.setAttribute('error.type', 'cancelled');
      }
      handle.span.setStatus({
        code:
          evidence.status === 'completed'
            ? SpanStatusCode.OK
            : SpanStatusCode.ERROR,
      });
      handle.span.end();
    } catch {
      try {
        handle.span.end();
      } catch {
        // Observability is strictly best-effort.
      }
    }
  }

  private cancelWorker(handle: WorkerSpanHandle): void {
    if (handle.ended) return;
    handle.ended = true;
    this.workers.delete(handle);
    try {
      handle.span.setAttributes({
        'harness.worker.outcome': 'cancelled',
        'error.type': 'cancelled',
      });
      handle.span.setStatus({ code: SpanStatusCode.ERROR });
      handle.span.end();
    } catch {
      try {
        handle.span.end();
      } catch {
        // Observability is strictly best-effort.
      }
    }
  }

  private rememberCompletedContext(turnId: string, span: Span): void {
    try {
      this.completedContexts.set(turnId, span.spanContext());
      while (
        this.completedContexts.size > TurnInstrumentation.MAX_COMPLETED_CONTEXTS
      ) {
        const oldest = this.completedContexts.keys().next().value as
          string | undefined;
        if (oldest === undefined) break;
        this.completedContexts.delete(oldest);
      }
    } catch {
      // Some test/no-op spans do not expose usable context; turn completion still wins.
    }
  }
}

function setUsage(span: Span, usage: Usage): void {
  if (usage.inputTokens !== undefined) {
    span.setAttribute('gen_ai.usage.input_tokens', usage.inputTokens);
  }
  if (usage.outputTokens !== undefined) {
    span.setAttribute('gen_ai.usage.output_tokens', usage.outputTokens);
  }
  if (usage.cachedInputTokens !== undefined) {
    span.setAttribute(
      'gen_ai.usage.cache_read.input_tokens',
      usage.cachedInputTokens,
    );
  }
  if (usage.cacheWriteInputTokens !== undefined) {
    span.setAttribute(
      'gen_ai.usage.cache_creation.input_tokens',
      usage.cacheWriteInputTokens,
    );
  }
}

function setLatestContextUsage(span: Span, usage: Usage | undefined): void {
  if (usage?.inputTokens !== undefined) {
    span.setAttribute('harness.context.latest_input_tokens', usage.inputTokens);
  }
  if (usage?.outputTokens !== undefined) {
    span.setAttribute(
      'harness.context.latest_output_tokens',
      usage.outputTokens,
    );
  }
  if (usage?.cachedInputTokens !== undefined) {
    span.setAttribute(
      'harness.context.latest_cached_input_tokens',
      usage.cachedInputTokens,
    );
  }
}

function emptyCategoryCounts(): Record<ToolCategory, number> {
  return {
    read: 0,
    write: 0,
    edit: 0,
    search: 0,
    shell: 0,
    web: 0,
    mcp: 0,
    agent: 0,
    skill: 0,
    todo: 0,
    other: 0,
  };
}

function addCategorySummaries(span: Span, counters: TurnCounters): void {
  // These totals must survive the SDK's bounded event history. Keeping them on
  // the turn span makes the closed rollups exact even after individual events
  // reach the event-count limit.
  span.setAttributes({
    ...prefixCategoryCounts('harness.tool.count', counters.toolCategories),
    ...prefixCategoryCounts(
      'harness.permission.count',
      counters.permissionCategories,
    ),
    'harness.file_edit.count.create': counters.fileEditsByOperation.create,
    'harness.file_edit.count.modify': counters.fileEditsByOperation.modify,
    'harness.file_edit.count.delete': counters.fileEditsByOperation.delete,
    'harness.compaction.count.auto': counters.compactionsByTrigger.auto,
    'harness.compaction.count.manual': counters.compactionsByTrigger.manual,
    'harness.compaction.count.unknown': counters.compactionsByTrigger.unknown,
  });
}

function prefixCategoryCounts(
  prefix: 'harness.tool.count' | 'harness.permission.count',
  counts: Record<ToolCategory, number>,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counts).map(([category, count]) => [
      `${prefix}.${category}`,
      count,
    ]),
  );
}

function normalizeCompactionTrigger(
  trigger: string,
): 'auto' | 'manual' | 'unknown' {
  const normalized = trigger.toLowerCase();
  if (normalized === 'auto' || normalized === 'automatic') return 'auto';
  if (normalized === 'manual' || normalized === 'user') return 'manual';
  return 'unknown';
}

function safeNonNegative(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? Math.min(value, Number.MAX_SAFE_INTEGER)
    : 0;
}

function boundedAdd(left: number, right: number): number {
  return Math.min(left + right, Number.MAX_SAFE_INTEGER);
}

function isProviderOutput(event: AgentEvent): boolean {
  switch (event.kind) {
    case 'text':
    case 'activity':
    case 'tool_use':
    case 'tool_result':
    case 'file_edit':
    case 'todo_update':
    case 'question_request':
    case 'permission_request':
      return true;
    default:
      // Terminal boundaries and app-originated knowledge/delegation metadata are
      // not provider output and must not fabricate first-output latency.
      return false;
  }
}

function workerOutcome(
  status: WorkerDelegationEvidence['status'],
): 'completed' | 'error' | 'cancelled' | 'fallback' {
  if (status === 'failed') return 'error';
  return status;
}

function fallbackCategory(
  reason: string | undefined,
):
  'provider_unavailable' | 'policy' | 'timeout' | 'invalid_result' | 'unknown' {
  const value = reason?.toLowerCase() ?? '';
  if (/timeout|timed out|deadline/.test(value)) return 'timeout';
  if (/policy|denied|unavailable for this turn|not allowed/.test(value)) {
    return 'policy';
  }
  if (/invalid|malformed|parse|schema/.test(value)) return 'invalid_result';
  if (/provider|authenticated|installed|executable|spawn/.test(value)) {
    return 'provider_unavailable';
  }
  return 'unknown';
}
