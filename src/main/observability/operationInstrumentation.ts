import {
  context,
  SpanStatusCode,
  trace,
  type Span,
  type SpanContext,
  type Tracer,
} from '@opentelemetry/api';

import {
  INTERNAL_ATTRIBUTE_KEYS,
  type SPAN_NAMES,
  type KnowledgePostTurnSpanAttributes,
  type ObservabilitySpanName,
  type OperationOutcome,
  type PostTurnSpanAttributes,
  type SafeErrorType,
} from './catalog';

export interface StartOperationInput {
  name: Exclude<
    ObservabilitySpanName,
    typeof SPAN_NAMES.turn | typeof SPAN_NAMES.worker
  >;
  turnId: string;
  parent: SpanContext;
}

export interface EndOperationInput {
  outcome: OperationOutcome;
  errorType?: SafeErrorType;
  attributes?: PostTurnSpanAttributes | KnowledgePostTurnSpanAttributes;
}

export interface OperationSpanHandle {
  readonly span: Span;
  ended: boolean;
}

/**
 * Fail-open post-turn spans with explicit completed-turn parentage. The local turn
 * identifier is stripped by the exporter and exists only to join local analytics.
 */
export class OperationInstrumentation {
  constructor(private readonly tracer: Tracer) {}

  start(input: StartOperationInput): OperationSpanHandle | undefined {
    try {
      const parentContext = trace.setSpanContext(
        context.active(),
        input.parent,
      );
      return {
        span: this.tracer.startSpan(
          input.name,
          {
            attributes: {
              [INTERNAL_ATTRIBUTE_KEYS.localEntityType]: 'turn',
              [INTERNAL_ATTRIBUTE_KEYS.localEntityId]: input.turnId,
            },
          },
          parentContext,
        ),
        ended: false,
      };
    } catch {
      return undefined;
    }
  }

  end(
    handle: OperationSpanHandle | undefined,
    input: EndOperationInput,
  ): boolean {
    if (!handle || handle.ended) return false;
    handle.ended = true;
    try {
      handle.span.setAttributes({
        ...input.attributes,
        'harness.operation.outcome': input.outcome,
        ...(input.errorType === undefined
          ? {}
          : { 'error.type': input.errorType }),
      });
      handle.span.setStatus({
        code:
          input.outcome === 'completed'
            ? SpanStatusCode.OK
            : SpanStatusCode.ERROR,
      });
      handle.span.end();
      return true;
    } catch {
      try {
        handle.span.end();
      } catch {
        // Observability is strictly best-effort.
      }
      return false;
    }
  }
}
