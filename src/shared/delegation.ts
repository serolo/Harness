// FROZEN CONTRACT (src/shared/** is append-only — README §5.2).
//
// Provider-neutral worker-delegation DTOs. Gemini and Kimi are worker providers,
// never HarnessId values: the coordinating turn is still owned by Claude/Codex.

/** Authenticated local CLI used for one bounded worker invocation. */
export type WorkerProvider = 'gemini' | 'kimi';

/** Bounded delegation operations exposed by the run-scoped MCP server. */
export type WorkerOperation = 'bulk_read' | 'code_write';

/** Durable, content-free outcome recorded for one invocation. */
export type WorkerInvocationStatus =
  'completed' | 'failed' | 'fallback' | 'cancelled';

/** Provider-reported usage. Fields remain optional because CLI support varies. */
export interface WorkerTokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

/**
 * Sanitized evidence displayed in the transcript. This deliberately contains no
 * source bodies, generated code, prompts, stderr, credentials, or absolute paths.
 */
export interface WorkerDelegationEvidence {
  invocationId: string;
  operation: WorkerOperation;
  provider: WorkerProvider;
  model?: string;
  status: WorkerInvocationStatus;
  paths?: string[];
  targetPath?: string;
  inputBytes: number;
  outputBytes: number;
  usage?: WorkerTokenUsage;
  /** Counterfactual estimate, never a billed-token or dollar-savings claim. */
  estimatedCoordinatorTokensAvoided: number;
  latencyMs: number;
  fallbackReason?: string;
  createdAt: number;
  /** Fixed, content-free warning when durable evidence could not be stored. APPEND-ONLY. */
  persistenceWarning?: string;
}

/** Local CLI/capability status shown by project settings. */
export interface WorkerProviderStatus {
  provider: WorkerProvider;
  installed: boolean;
  compatible: boolean;
  authenticated: boolean;
  version?: string;
  message?: string;
}

/** Project/month aggregate. Counterfactual token savings are estimates. */
export interface MonthlyWorkerDelegationUsage {
  projectId: string;
  month: string;
  calls: number;
  completedCalls: number;
  fallbackCalls: number;
  failedCalls: number;
  cancelledCalls: number;
  bytesShunted: number;
  workerInputTokens: number;
  workerOutputTokens: number;
  /** Sum of provider-reported total tokens; meaningful only when reportedCalls > 0. APPEND-ONLY. */
  workerTotalTokens: number;
  /** Calls for which the provider supplied token usage. APPEND-ONLY. */
  workerUsageReportedCalls: number;
  /** Counterfactual estimate, explicitly not a billing value. */
  estimatedCoordinatorTokensAvoided: number;
  medianLatencyMs: number | null;
}

/** Private main-process handoff; never persist, render, or expose over IPC. */
export interface WorkerDelegationTurnTrace {
  runId: string;
  cleanupDir: string;
  stateFile: string;
  hookCommand?: string;
  /** Exec-form arguments for the temporary Claude PreToolUse hook. APPEND-ONLY. */
  hookArgs?: string[];
}
