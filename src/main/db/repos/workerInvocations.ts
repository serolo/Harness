import { v7 as uuidv7 } from 'uuid';
import type {
  MonthlyWorkerDelegationUsage,
  WorkerDelegationEvidence,
} from '@shared/delegation';
import type { AppDatabase } from '../index';
import type { WorkerInvocationsTable } from '../schema';

const MAX_FALLBACK_REASON_LENGTH = 300;

export interface RecordWorkerInvocationInput {
  projectId: string;
  workspaceId?: string;
  turnId?: string;
  fileCount: number;
  evidence: Omit<WorkerDelegationEvidence, 'invocationId'> & {
    invocationId?: string;
  };
}

/** Metadata-only worker invocation persistence. Source/generated bodies never enter SQLite. */
export class WorkerInvocationsRepo {
  constructor(private readonly db: AppDatabase) {}

  async record(input: RecordWorkerInvocationInput): Promise<string> {
    const id = input.evidence.invocationId ?? uuidv7();
    const row: WorkerInvocationsTable = {
      id,
      project_id: input.projectId,
      workspace_id: input.workspaceId ?? null,
      turn_id: input.turnId ?? null,
      operation: input.evidence.operation,
      provider: input.evidence.provider,
      model: input.evidence.model ?? null,
      status: input.evidence.status,
      file_count: input.fileCount,
      input_bytes: input.evidence.inputBytes,
      output_bytes: input.evidence.outputBytes,
      worker_input_tokens: input.evidence.usage?.inputTokens ?? null,
      worker_output_tokens: input.evidence.usage?.outputTokens ?? null,
      worker_total_tokens:
        input.evidence.usage?.totalTokens ??
        (input.evidence.usage === undefined
          ? null
          : (input.evidence.usage.inputTokens ?? 0) +
            (input.evidence.usage.outputTokens ?? 0)),
      worker_usage_reported: input.evidence.usage === undefined ? 0 : 1,
      estimated_avoided_tokens:
        input.evidence.estimatedCoordinatorTokensAvoided,
      latency_ms: input.evidence.latencyMs,
      fallback_reason:
        input.evidence.fallbackReason
          ?.replace(/[\r\n\t]+/g, ' ')
          .slice(0, MAX_FALLBACK_REASON_LENGTH) ?? null,
      created_at: input.evidence.createdAt,
    };
    await this.db.insertInto('worker_invocations').values(row).execute();
    return id;
  }

  async monthly(
    projectId: string,
    month: string,
    startAt: number,
    endAt: number,
  ): Promise<MonthlyWorkerDelegationUsage> {
    const rows = await this.db
      .selectFrom('worker_invocations')
      .select([
        'status',
        'input_bytes',
        'worker_input_tokens',
        'worker_output_tokens',
        'worker_total_tokens',
        'worker_usage_reported',
        'estimated_avoided_tokens',
        'latency_ms',
      ])
      .where('project_id', '=', projectId)
      .where('created_at', '>=', startAt)
      .where('created_at', '<', endAt)
      .execute();
    const latencies = rows.map((row) => row.latency_ms).sort((a, b) => a - b);
    const midpoint = Math.floor(latencies.length / 2);
    const medianLatencyMs =
      latencies.length === 0
        ? null
        : latencies.length % 2 === 1
          ? latencies[midpoint]
          : Math.round((latencies[midpoint - 1]! + latencies[midpoint]!) / 2);
    return {
      projectId,
      month,
      calls: rows.length,
      completedCalls: rows.filter((row) => row.status === 'completed').length,
      fallbackCalls: rows.filter((row) => row.status === 'fallback').length,
      failedCalls: rows.filter((row) => row.status === 'failed').length,
      cancelledCalls: rows.filter((row) => row.status === 'cancelled').length,
      bytesShunted: rows.reduce((sum, row) => sum + row.input_bytes, 0),
      workerInputTokens: rows.reduce(
        (sum, row) => sum + (row.worker_input_tokens ?? 0),
        0,
      ),
      workerOutputTokens: rows.reduce(
        (sum, row) => sum + (row.worker_output_tokens ?? 0),
        0,
      ),
      workerTotalTokens: rows.reduce(
        (sum, row) => sum + (row.worker_total_tokens ?? 0),
        0,
      ),
      workerUsageReportedCalls: rows.reduce(
        (sum, row) => sum + row.worker_usage_reported,
        0,
      ),
      estimatedCoordinatorTokensAvoided: rows.reduce(
        (sum, row) => sum + row.estimated_avoided_tokens,
        0,
      ),
      medianLatencyMs,
    };
  }
}
