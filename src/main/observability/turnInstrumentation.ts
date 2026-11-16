import {
  context,
  SpanStatusCode,
  trace,
  type Span,
  type Tracer,
} from '@opentelemetry/api';

import { calculateTurnBilling } from '@shared/billing';
import type { WorkerDelegationEvidence } from '@shared/delegation';
import type { AgentEvent, AgentMode, HarnessId, Usage } from '@shared/harness';
import {
  INTERNAL_ATTRIBUTE_KEYS,
  SPAN_NAMES,
  type SafeErrorType,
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
}

interface ActiveTurn {
  span: Span;
  harness: HarnessId;
  model?: string;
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
  private readonly turns = new Map<string, ActiveTurn>();
  private readonly workers = new Set<WorkerSpanHandle>();

  constructor(
    private readonly tracer: Tracer,
    private readonly now: () => number = Date.now,
  ) {}

  startTurn(input: StartTurnSpanInput): void {
    this.endTurn(input.turnId, {
      outcome: 'error',
      errorType: 'application',
    });
    try {
      const span = this.tracer.startSpan(SPAN_NAMES.turn, {
        attributes: {
          [INTERNAL_ATTRIBUTE_KEYS.localEntityType]: 'turn',
          [INTERNAL_ATTRIBUTE_KEYS.localEntityId]: input.turnId,
          'gen_ai.operation.name': 'invoke_agent',
          'gen_ai.provider.name': input.harness,
          'harness.agent.provider': input.harness,
          'harness.agent.mode': input.mode ?? 'default',
          'harness.turn.origin': input.origin,
          ...(input.model === undefined
            ? {}
            : { 'gen_ai.request.model': input.model }),
        },
      });
      this.turns.set(input.turnId, {
        span,
        harness: input.harness,
        model: input.model,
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
        active.model = event.model;
        active.span.setAttribute('gen_ai.request.model', event.model);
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
          active.span.addEvent('harness.agent.tool_used', {
            'harness.tool.category': normalizeToolCategory(event.name),
          });
          break;
        }
        case 'file_edit':
          active.counters.fileEdits += 1;
          break;
        case 'question_request':
          active.counters.questions += event.questions.length;
          active.span.addEvent('harness.agent.question_requested', {
            'harness.question.count': event.questions.length,
          });
          break;
        case 'permission_request':
          active.counters.permissionRequests += 1;
          active.span.addEvent('harness.agent.permission_requested', {
            'harness.tool.category': normalizeToolCategory(event.toolName),
          });
          break;
        case 'context_compaction':
          active.counters.compactions += 1;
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
      });
      if (input.usage) {
        setUsage(span, input.usage);
        if (active.model) {
          const billing = calculateTurnBilling(
            active.harness,
            active.model,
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
