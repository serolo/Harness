// FROZEN CONTRACT (src/shared/** is append-only for later phases — README §5.2).
//
// FROZEN: README §6.3 — supersedes spec §4.1 (push-based sink).
// README §6.3 and spec §4.1 disagree on the Harness shape. README §6.3 WINS and
// is copied verbatim below: startTurn is push-based (takes a StreamSink), adds
// capabilities() + detect(), mcpConfig is REQUIRED, and TurnHandle is push-based with
// an append-only optional force interrupt — there is NO pull-based `events: AsyncIterable`.
// Do not merge the two shapes; Phase 2 builds against this one.

import type { StreamSink } from './ipc';
import type { KnowledgeRetrievalTrace } from './knowledge';
import type {
  WorkerDelegationEvidence,
  WorkerDelegationTurnTrace,
} from './delegation';

export type HarnessId = 'claude_code' | 'codex' | 'cursor';
export type AgentAuthMethod = 'cli' | 'api_key' | 'none';
/** Provider-neutral reasoning effort; adapters validate/map supported levels. */
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface Harness {
  id: HarnessId;
  capabilities(): HarnessCapabilities; // supportsResume, supportsMcp, supportsPlanMode, rawTerminalFallback
  detect(): Promise<DetectResult>; // { installed, version?, authenticated }
  startTurn(
    opts: StartTurnOpts,
    sink: StreamSink<AgentEvent>,
  ): Promise<TurnHandle>;
}

export interface StartTurnOpts {
  workspaceDir: string;
  prompt: string;
  /** Original user-authored text, excluding app-injected model context. */
  displayPrompt?: string;
  /** Knowledge pages selected while preparing this turn. */
  knowledgeSources?: {
    path: string;
    title: string;
    /** Approximate tokens contributed by this source's injected section. APPEND-ONLY. */
    estimatedTokens?: number;
  }[];
  /** Local retrieval metadata for the transcript; never appended to `prompt`. APPEND-ONLY. */
  knowledgeRetrieval?: KnowledgeRetrievalTrace;
  /** Private main-process trace transport. Never persist, render, or expose over IPC. APPEND-ONLY. */
  knowledgeTrace?: { filePath: string; cleanupDir: string };
  attachments: Attachment[]; // files, images, diff comments
  sessionId?: string; // resume previous session
  mode?: AgentMode; // "plan" | "default" | "auto_accept"
  mcpConfig: McpServerConfig[];
  permissionPolicy: PermissionPolicy;
  /** Optional model override passed to the CLI (e.g. `--model sonnet`). APPEND-ONLY (Phase 12). */
  model?: string;
  /** Optional reasoning-effort override passed to providers that support it. APPEND-ONLY. */
  effort?: ReasoningEffort;
  /** Enforce provider-native read-only execution independently of plan semantics. APPEND-ONLY. */
  readOnlyMode?: boolean;
  /** Internal meta-run ownership proof; renderer stream input never forwards this. APPEND-ONLY. */
  metaRunId?: string;
  /** Require provider-enforced workspace-scoped writes for an internal meta child. APPEND-ONLY. */
  scopedWriteMode?: boolean;
  /**
   * The chat tab (`ChatContextRecord.id`) this turn belongs to; persisted onto the turn
   * row, never passed to a CLI. Omitted leaves the turn unowned. APPEND-ONLY.
   */
  contextId?: string;
  /** Main-process knowledge outcome seed; converted into a persisted status event. APPEND-ONLY. */
  knowledgeStatus?: KnowledgeTurnStatusEvent;
  /** Exact meta-skill revisions injected into this internal turn. APPEND-ONLY. */
  metaSkills?: { slug: string; digest: string }[];
  /** Main-process workspace identity used only for process registration. APPEND-ONLY. */
  workspaceId?: string;
  /** Private main-process worker control handoff. Never persist or expose over IPC. APPEND-ONLY. */
  workerDelegationTrace?: WorkerDelegationTurnTrace;
  /** Visible setup fallbacks emitted before provider output. APPEND-ONLY. */
  workerDelegationFallbackEvents?: WorkerDelegationEvidence[];
  /** Main-prepared permission to pass Claude Code's native `--chrome` flag. APPEND-ONLY. */
  chromeEnabled?: boolean;
  /** Fork `sessionId` into a new provider session instead of resuming it in place. APPEND-ONLY. */
  forkSession?: boolean;
  /** User-selected auto-compact window in tokens for a manual Claude turn. APPEND-ONLY. */
  claudeAutoCompactWindow?: 200_000 | 400_000 | 1_000_000;
}

export interface TurnHandle {
  sessionId: string;
  interrupt(): Promise<void>;
  /** Immediately SIGKILL the complete agent process tree. APPEND-ONLY. */
  forceInterrupt?(): Promise<void>;
}

export type AgentEvent =
  /** Harness metadata used by main-process persistence; not rendered as transcript content. */
  | { kind: 'model_info'; model: string }
  /** Latest provider request's context snapshot; distinct from cumulative turn billing. */
  | { kind: 'context_usage'; usage: Usage }
  | { kind: 'text'; delta: string }
  | { kind: 'activity'; title: string; detail?: string }
  | { kind: 'tool_use'; name: string; input: unknown }
  | { kind: 'tool_result'; output: unknown }
  | { kind: 'file_edit'; path: string; op: 'create' | 'modify' | 'delete' }
  | { kind: 'todo_update'; todos: Todo[] }
  | {
      kind: 'knowledge_proposal';
      projectId: string;
      proposalIds: string[];
    }
  | {
      kind: 'knowledge_context';
      sources: {
        path: string;
        title: string;
        /** Approximate tokens contributed by this source's injected section. APPEND-ONLY. */
        estimatedTokens?: number;
      }[];
      /** Local selection trace rendered in chat, not model context. APPEND-ONLY. */
      retrieval?: KnowledgeRetrievalTrace;
    }
  | { kind: 'turn_end'; usage?: Usage }
  | { kind: 'error'; message: string }
  /** App-originated prompt persisted beside harness events for chat reconstruction. */
  | { kind: 'user_message'; text: string }
  /** Attachments submitted with the adjacent user message. APPEND-ONLY. */
  | { kind: 'user_attachments'; attachments: Attachment[] }
  /** A structured question that needs a conversational answer from the user. */
  | {
      kind: 'question_request';
      requestId?: string;
      questions: AgentQuestion[];
    }
  /** A tool/action permission prompt. This is intentionally distinct from a question. */
  | {
      kind: 'permission_request';
      requestId?: string;
      title?: string;
      description?: string;
      toolName?: string;
      input?: unknown;
    }
  | {
      /** Sanitized usage emitted by Harness's read-only project-knowledge gateway. APPEND-ONLY. */
      kind: 'knowledge_retrieval';
      operation: 'search' | 'read';
      provider: 'qmd' | 'basic' | 'none';
      contextTokens: number;
      resultCount?: number;
      path?: string;
      truncated?: boolean;
      /** Bounded search phrase shown in the transcript so separate attempts are distinguishable. APPEND-ONLY. */
      query?: string;
    }
  /** Sanitized turn-level knowledge availability/usage outcome. APPEND-ONLY. */
  | KnowledgeTurnStatusEvent
  | {
      /** Deterministic record of meta-skill revisions made available to a turn. APPEND-ONLY. */
      kind: 'meta_skill_access';
      skills: { slug: string; digest: string }[];
    }
  | KnowledgeExtractionEvent
  | {
      /** Provider-reported context compaction on the coordinator branch. APPEND-ONLY. */
      kind: 'context_compaction';
      trigger: string;
      preTokens: number;
      postTokens: number;
      cumulativeDroppedTokens: number;
      durationMs?: number;
    }
  | {
      /** Sanitized evidence for a bounded Gemini/Kimi worker call. APPEND-ONLY. */
      kind: 'worker_delegation';
      evidence: WorkerDelegationEvidence;
    }
  /** Content-free, provider-neutral lifecycle evidence for the session activity map. APPEND-ONLY. */
  | SessionActivityEvent;

/** Stable activity-map destinations. APPEND-ONLY. */
export type SessionActivityStation =
  | 'you'
  | 'model'
  | 'memory'
  | 'files'
  | 'shell'
  | 'network'
  | 'browser'
  | 'agents'
  | 'skills'
  | 'hooks'
  | 'mcp';

/** A lifecycle status reported by a structured provider or Harness itself. APPEND-ONLY. */
export type SessionActivityStatus =
  'running' | 'completed' | 'failed' | 'blocked' | 'cancelled' | 'waiting';

/** Coarse, content-free failure classification safe to persist and render. APPEND-ONLY. */
export type SessionActivityErrorClass =
  | 'permission_denied'
  | 'provider_error'
  | 'process_error'
  | 'timeout'
  | 'cancelled'
  | 'invalid_observation'
  | 'unknown';

/** Supplementary lifecycle signals which do not require a separate IPC path. APPEND-ONLY. */
export type SessionActivityMark =
  'model_switch' | 'context_compaction' | 'answer_ready';

/**
 * Privacy-bounded activity evidence. Labels and identifiers are sanitized by main before this
 * event is persisted; no prompt, response, raw tool input/output, path, URL, or unredacted command
 * belongs in this record. APPEND-ONLY.
 */
export interface SessionActivityEvent {
  kind: 'session_activity';
  operationId: string;
  parentOperationId?: string;
  station: SessionActivityStation;
  status: SessionActivityStatus;
  /** Authoritative epoch-millisecond time retained even when history drops its row envelope. */
  at: number;
  /** Fixed/classified display label, never provider- or user-authored content. */
  label: string;
  source: 'supervisor' | 'claude' | 'codex' | 'delegation' | 'harness';
  agentId?: string;
  agentType?: 'coordinator' | 'subagent' | 'worker';
  background?: boolean;
  model?: string;
  /** Provider-reported context use only; never inferred from text. */
  context?: { usedTokens: number; maxTokens?: number };
  errorClass?: SessionActivityErrorClass;
  mark?: SessionActivityMark;
  /** Closed, content-free action classification used for safe feed detail. APPEND-ONLY. */
  action?: SessionActivityAction;
  /** Bounded, secret-redacted shell summary for display only; never reuse for execution. APPEND-ONLY. */
  commandSummary?: string;
  /** Short sanitized provider role for human-readable agent tabs. APPEND-ONLY. */
  agentLabel?: string;
}

/** Privacy-safe action categories; adapters must never put provider-authored text here. APPEND-ONLY. */
export type SessionActivityAction =
  | 'user_input'
  | 'model_response'
  | 'reasoning'
  | 'memory_lookup'
  | 'context_compaction'
  | 'file_read'
  | 'file_write'
  | 'file_edit'
  | 'file_search'
  | 'shell_command'
  | 'network_request'
  | 'web_search'
  | 'browser_action'
  | 'agent_dispatch'
  | 'subagent_activity'
  | 'worker_dispatch'
  | 'skill_invocation'
  | 'hook_invocation'
  | 'mcp_tool'
  | 'dynamic_tool'
  | 'permission_check'
  | 'model_switch'
  | 'answer_ready';

export type KnowledgeTurnStatus =
  | 'not_configured'
  | 'prepared'
  | 'searched'
  | 'read'
  | 'no_results'
  | 'unused'
  | 'fallback'
  | 'failed';

export interface KnowledgeTurnStatusEvent {
  kind: 'knowledge_status';
  status: KnowledgeTurnStatus;
  provider?: 'qmd' | 'basic' | 'none';
  reason?: 'disabled' | 'initialization' | 'selection' | 'gateway' | 'unused';
}

/** Provider-neutral shape used by Claude Code and Codex question prompts. */
export interface AgentQuestion {
  id?: string;
  header?: string;
  question: string;
  multiSelect?: boolean;
  options?: AgentQuestionOption[];
}

export interface AgentQuestionOption {
  label: string;
  description?: string;
}

// Attachment format is frozen in Phase 2 and consumed by Phase 4:
export type Attachment =
  | { type: 'file'; path: string }
  | { type: 'image'; path: string }
  | {
      type: 'diff_comment';
      file: string;
      lineStart: number;
      lineEnd: number;
      side: 'old' | 'new';
      excerpt: string;
      body: string;
    };

// ---------------------------------------------------------------------------
// Supporting types README §6.3 references but does not fully spell out.
// Frozen here so every harness adapter (Phase 2, 7) shares one definition.
// ---------------------------------------------------------------------------

/** Per-harness feature flags letting the UI degrade gracefully (spec §4.3). */
export interface HarnessCapabilities {
  supportsResume: boolean;
  supportsMcp: boolean;
  supportsPlanMode: boolean;
  rawTerminalFallback: boolean;
  /** Adapter can enforce a filesystem read-only turn without claiming plan mode. APPEND-ONLY. */
  supportsReadOnlyMode?: boolean;
  /** Adapter can invoke MCP tools non-interactively while remaining read-only. APPEND-ONLY. */
  supportsReadOnlyMcp?: boolean;
  /** Adapter can write inside the current workspace without unsandboxed bypass. APPEND-ONLY. */
  supportsScopedWriteMode?: boolean;
  /** Structured lifecycle fidelity available to the activity map. APPEND-ONLY. */
  activityFidelity?: {
    level: 'full' | 'degraded' | 'none';
    protocol?: string;
    unavailable?: SessionActivityStation[];
  };
}

/** Result of probing whether a harness CLI is installed/authenticated. */
export interface DetectResult {
  installed: boolean;
  version?: string;
  authenticated: boolean;
  /** Active local authentication source when the provider exposes it. APPEND-ONLY. */
  authMethod?: AgentAuthMethod;
  /** Non-secret trailing credential characters for settings display. APPEND-ONLY. */
  credentialHint?: string;
  /** Human-readable provider name for connected-auth details. APPEND-ONLY. */
  providerLabel?: string;
  /** Human-readable subscription or billing plan when locally available. APPEND-ONLY. */
  planLabel?: string;
  /** Human-readable authentication mechanism. APPEND-ONLY. */
  authLabel?: string;
  /** Non-secret account identity such as an email address. APPEND-ONLY. */
  accountLabel?: string;
}

/** Agent run mode (spec §4.1). */
export type AgentMode = 'plan' | 'default' | 'auto_accept';

/** A single MCP server passed through to the agent CLI (spec §4.2 / §5.7 [mcp]). */
export interface McpServerConfig {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

/**
 * Agent permission policy (spec §7). `allowedTools` is the harness-native
 * tool allowlist; `allow`/`deny` are command allow/deny lists;
 * `confirmBeforeRun` surfaces as `needs_attention` before executing.
 */
export interface PermissionPolicy {
  allowedTools?: string[];
  allow?: string[];
  deny?: string[];
  confirmBeforeRun?: boolean;
}

/** A todo item (matches spec §3 `todos` table + the `todo_update` event). */
export interface Todo {
  id: string;
  body: string;
  done: boolean;
  source: 'user' | 'agent';
  /** Provider-reported lifecycle when it distinguishes active work from pending work. APPEND-ONLY. */
  status?: 'pending' | 'in_progress' | 'completed';
  /** Provider wording for the task while it is actively being worked. APPEND-ONLY. */
  activeForm?: string;
}

/** Token accounting reported at turn end. */
export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  /** Input tokens served from a provider cache; included in inputTokens when reported. */
  cachedInputTokens?: number;
  /** Input tokens written to a provider prompt cache. */
  cacheWriteInputTokens?: number;
  /** Request-start context snapshot, excluded from live billing. APPEND-ONLY. */
  inputOnly?: true;
}

/** Sanitized post-turn extraction result; independent of retrieval. APPEND-ONLY. */
export interface KnowledgeExtractionEvent {
  kind: 'knowledge_extraction';
  status: 'disabled' | 'skipped' | 'no_proposals' | 'proposed' | 'failed';
  reason?: 'plan' | 'no_changes' | 'snapshot' | 'processing';
  proposalCount: number;
  rejectedCount: number;
}

/** Private main-process cleanup only. Never serialize or expose to renderers. */
export interface StartTurnOpts {
  revokeBrowser?: () => void;
}
