// Kysely table (row) types for the SQLite database.
//
// These describe the DB storage shape, which is deliberately NOT identical to the
// DTOs in `src/shared/models.ts`:
//   - SQLite has no boolean type — booleans are stored as INTEGER 0/1 (none in the
//     Phase 0 core tables, but the convention is documented here for later tables).
//   - Enum-ish columns are stored as TEXT; we widen them to the shared string-literal
//     unions so a read is typed, while a write is still validated by the repo layer.
//   - Nullable DDL columns (spec §3) map to `x | null`.
// The row↔DTO mapping is kept EXPLICIT in the repos (repos/projects.ts,
// repos/workspaces.ts) — never implicit — so a schema drift surfaces at the mapping.

import type {
  TurnStatus,
  WorkspaceSourceKind,
  WorkspaceStatus,
  WorkspaceLocation,
} from '@shared/models';
import type { AgentMode, HarnessId, ReasoningEffort } from '@shared/harness';
import type { TaskOrigin, TaskState } from '@shared/tasks';
import type {
  AgentDispatchPurpose,
  AgentDispatchStatus,
  MetaRunStatus,
} from '@shared/agents';
import type {
  WorkerInvocationStatus,
  WorkerOperation,
  WorkerProvider,
} from '@shared/delegation';

/**
 * `projects` table (spec §3 DDL). Column set is authoritative:
 * id, name, origin_url, default_branch, repo_path, created_at.
 */
export interface ProjectsTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  name: string; // TEXT NOT NULL
  origin_url: string; // TEXT NOT NULL
  default_branch: string; // TEXT NOT NULL
  repo_path: string; // TEXT NOT NULL
  created_at: number; // INTEGER NOT NULL — epoch millis
  directory_name: string | null; // stable filesystem-safe name, migration 0017
  archived_at: number | null; // soft removal timestamp, migration 0024
}

export interface ProjectSettingsTable {
  project_id: string;
  settings_json: string;
  updated_at: number;
}

/**
 * `workspaces` table (spec §3 DDL). Nullable columns per the DDL:
 * worktree_path, source_kind, source_ref, port, archived_at.
 * `status`, `source_kind`, and `harness` are TEXT but typed as the frozen
 * string-literal unions from the shared contracts.
 */
export interface WorkspacesTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  project_id: string; // TEXT NOT NULL REFERENCES projects(id)
  name: string; // TEXT NOT NULL — city name, unique per project
  branch: string; // TEXT NOT NULL
  base_branch: string; // TEXT NOT NULL
  worktree_path: string | null; // TEXT — NULL when archived
  status: WorkspaceStatus; // TEXT NOT NULL — idle|working|needs_attention|running|archived
  source_kind: WorkspaceSourceKind | null; // TEXT — none|branch|pr|github_issue|linear_issue
  source_ref: string | null; // TEXT — PR number / issue key / branch name
  harness: HarnessId; // TEXT NOT NULL — claude_code|codex|cursor
  port: number | null; // INTEGER — allocated dev-server port
  created_at: number; // INTEGER NOT NULL — epoch millis
  archived_at: number | null; // INTEGER — epoch millis, NULL until archived
  pr_number: number | null; // INTEGER — PR number, migration 0007, NULL until a PR is opened
  location: WorkspaceLocation; // TEXT NOT NULL — worktree|project, migration 0008
  is_unread: number; // INTEGER NOT NULL — 0/1, migration 0009
  is_pinned: number; // INTEGER NOT NULL — 0/1, migration 0009
  jira_site: string | null; // TEXT — active Jira Cloud site, migration 0020
  jira_issue_key: string | null; // TEXT — primary work item key
  jira_issue_title: string | null; // TEXT — bounded cached summary
  jira_issue_status: string | null; // TEXT — bounded cached status name
  jira_attached_at: number | null; // INTEGER — epoch millis
  jira_refreshed_at: number | null; // INTEGER — epoch millis
}

/**
 * `turns` table (migration 0003 — Phase 2). One agent request/response cycle scoped
 * to a workspace. `status`/`mode` are TEXT widened to the frozen shared unions; the
 * write path (TurnsRepo) validates. Nullable per DDL: session_id, mode, ended_at,
 * input_tokens, output_tokens. `idx` is the 0-based ordinal, UNIQUE per workspace.
 */
export interface TurnsTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  workspace_id: string; // TEXT NOT NULL REFERENCES workspaces(id)
  idx: number; // INTEGER NOT NULL — 0-based ordinal, UNIQUE per workspace
  status: TurnStatus; // TEXT NOT NULL — streaming|completed|interrupted|error
  session_id: string | null; // TEXT — harness resume handle
  mode: AgentMode | null; // TEXT — plan|default|auto_accept
  started_at: number; // INTEGER NOT NULL — epoch millis
  ended_at: number | null; // INTEGER — epoch millis, NULL while streaming
  input_tokens: number | null; // INTEGER — usage at turn end
  output_tokens: number | null; // INTEGER
  reverted_at: number | null; // INTEGER — epoch millis (migration 0005), NULL unless reverted
  harness: HarnessId | null; // TEXT — provider used for this turn (migration 0010)
  model: string | null; // TEXT — requested/resolved provider model
  cached_input_tokens: number | null; // INTEGER — cached portion of input_tokens
  cache_write_input_tokens: number | null; // INTEGER — prompt-cache writes
  cost_micros: number | null; // INTEGER — estimated USD micro-dollars
  pricing_key: string | null; // TEXT — versioned catalogue/rate key
  context_id: string | null; // TEXT — owning chat tab (migration 0016); NULL for task-owned/closed
}

/**
 * `events` table (migration 0003 — Phase 2). The frozen `AgentEvent`s emitted during
 * a turn, stored as opaque JSON. `kind` is deliberately NOT narrowed to a union —
 * unknown future event kinds must round-trip (forward-compat, see the migration note);
 * `payload_json` is the full `JSON.stringify(AgentEvent)`.
 */
export interface EventsTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  turn_id: string; // TEXT NOT NULL REFERENCES turns(id)
  kind: string; // TEXT NOT NULL — AgentEvent.kind, not narrowed (forward-compat)
  payload_json: string; // TEXT NOT NULL — JSON.stringify(AgentEvent)
  ts: number; // INTEGER NOT NULL — epoch millis
}

/**
 * `checkpoints` table (migration 0005 — Phase 4). One row per per-turn
 * `git commit-tree` snapshot (spec §9), used to power revert. `ref_name` is the
 * `refs/checkpoints/<workspace>/<idx>` ref the commit is anchored under; `sha` is
 * the commit-tree SHA itself.
 */
export interface CheckpointsTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  workspace_id: string; // TEXT NOT NULL REFERENCES workspaces(id)
  turn_id: string; // TEXT NOT NULL REFERENCES turns(id)
  ref_name: string; // TEXT NOT NULL — refs/checkpoints/<ws>/<idx>
  sha: string; // TEXT NOT NULL — commit-tree SHA
  created_at: number; // INTEGER NOT NULL — epoch millis
}

/**
 * `diff_comments` table (migration 0005 — Phase 4). Inline review comments that
 * become `diff_comment` agent attachments. `line_start`/`line_end`/`side` are
 * NULL for a file-level (not line-anchored) comment. `state` tracks the comment's
 * lifecycle: open|sent|resolved.
 */
export interface DiffCommentsTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  workspace_id: string; // TEXT NOT NULL REFERENCES workspaces(id)
  file_path: string; // TEXT NOT NULL
  line_start: number | null; // INTEGER — NULL for a file-level comment
  line_end: number | null; // INTEGER — NULL for a file-level comment
  side: 'old' | 'new' | null; // TEXT — NULL for a file-level comment
  body: string; // TEXT NOT NULL
  state: 'open' | 'sent' | 'resolved'; // TEXT NOT NULL
  created_at: number; // INTEGER NOT NULL — epoch millis
}

/**
 * `todos` table (migration 0005 — Phase 4). Fed by agent `todo_update` events and
 * user-authored entries alike (`source`). `done` is INTEGER 0/1 — SQLite has no
 * boolean type (see file header convention).
 */
export interface TodosTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  workspace_id: string; // TEXT NOT NULL REFERENCES workspaces(id)
  body: string; // TEXT NOT NULL
  done: number; // INTEGER NOT NULL — 0/1
  source: 'user' | 'agent'; // TEXT NOT NULL
  created_at: number; // INTEGER NOT NULL — epoch millis
  updated_at: number; // INTEGER NOT NULL — epoch millis
}

/**
 * `integrations` table (migration 0006 — Phase 5). One connected external account
 * (GitHub/Linear, spec §3). `account_label` is the human login label (nullable for a
 * connection that carries none). `token_ref` is the safeStorage ciphertext file id —
 * NEVER the raw token, which is encrypted at rest outside SQLite (spec §7).
 */
export interface IntegrationsTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  kind: 'github' | 'linear'; // TEXT NOT NULL — provider
  account_label: string | null; // TEXT — human login label, NULL if none
  token_ref: string; // TEXT NOT NULL — safeStorage ciphertext id, NEVER the raw token
  created_at: number; // INTEGER NOT NULL — epoch millis
}

/**
 * `scheduled_tasks` table (migration 0008 — Phase 12). One per-workspace scheduled agent
 * task: a prompt + optional `model`/`mode` + an OPTIONAL one-shot `scheduled_at`, a
 * lifecycle `state`, an `origin`, and a nullable `turn_id` back-reference. `state`/`origin`
 * are TEXT widened to the frozen shared unions; the write path (ScheduledTasksRepo)
 * validates. Nullable per DDL: model, mode, scheduled_at, turn_id, error_message.
 */
export interface ScheduledTasksTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  workspace_id: string; // TEXT NOT NULL REFERENCES workspaces(id)
  prompt: string; // TEXT NOT NULL
  model: string | null; // TEXT — NULL = CLI default
  mode: AgentMode | null; // TEXT — plan|default|auto_accept, NULL = settings default
  scheduled_at: number | null; // INTEGER — epoch millis, NULL = untimed
  state: TaskState; // TEXT NOT NULL — pending|scheduled|queued|running|done|missed|error
  origin: TaskOrigin; // TEXT NOT NULL — user|limit_resume
  turn_id: string | null; // TEXT — NULL until the task has produced a turn
  error_message: string | null; // TEXT — NULL unless firing/the turn failed
  created_at: number; // INTEGER NOT NULL — epoch millis
  updated_at: number; // INTEGER NOT NULL — epoch millis
  harness_override: HarnessId | null; // TEXT — NULL = use workspace harness
  attachments_json: string; // TEXT NOT NULL — JSON-encoded Attachment[], default []
  effort: ReasoningEffort | null; // TEXT — NULL = app default, migration 0014
  agent_id: string | null;
  agent_name: string | null;
  agent_revision: string | null;
  agent_snapshot_json: string | null; // main-only immutable normalized snapshot
  agent_snapshot_digest: string | null;
  meta_run_id: string | null;
}

/** Durable immutable meta-run snapshot and lifecycle state (migration 0015). */
export interface AgentRunsTable {
  id: string;
  project_id: string;
  source_workspace_id: string;
  coordinator_workspace_id: string | null;
  agent_id: string;
  agent_name: string;
  agent_revision: string;
  snapshot_json: string;
  snapshot_digest: string;
  goal: string;
  allow_push: number;
  allow_open_pr: number;
  status: MetaRunStatus;
  final_summary: string | null;
  error: string | null;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  coordinator_skill_usage_json: string; // migration 0019; agent-reported, not verified cognition
}

/** One direct child delegated by a coordinator (migration 0015). */
export interface AgentDispatchesTable {
  id: string;
  run_id: string;
  parent_dispatch_id: string | null;
  role: string;
  purpose: AgentDispatchPurpose;
  child_agent_slug: string;
  workspace_id: string | null;
  branch: string | null;
  turn_id: string | null;
  session_id: string | null;
  harness: HarnessId;
  model: string | null;
  status: AgentDispatchStatus;
  summary: string | null;
  changed_files_json: string;
  diff_stat: string | null;
  error: string | null;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  skill_usage_json: string; // migration 0019; agent-reported, not verified cognition
  debate_stage: 'partner' | 'critique' | null;
  debate_round: number | null;
}

/**
 * `chat_contexts` table (migration 0016). One durable chat tab for a workspace:
 * a label, a 0-based `position` (tab order), and an optional `initial_session_id`
 * (the provider session the tab resumes from; NULL = start fresh). Turn membership
 * lives on the other side of the edge, in `turns.context_id`.
 */
export interface ChatContextsTable {
  id: string; // TEXT PRIMARY KEY — UUIDv7
  workspace_id: string; // TEXT NOT NULL REFERENCES workspaces(id)
  label: string; // TEXT NOT NULL — user-visible tab label
  initial_session_id: string | null; // TEXT — NULL = fresh session (no resume)
  position: number; // INTEGER NOT NULL — 0-based tab order
  created_at: number; // INTEGER NOT NULL — epoch millis
  /** One-shot provider-native fork on this context's first turn (migration 0022). */
  fork_session: 0 | 1;
  /** Provider that owns `initial_session_id`; null for ordinary fresh contexts. */
  initial_harness: HarnessId | null;
  /** Model inherited by the first forked turn; null when the provider did not report one. */
  initial_model: string | null;
}

/** Content-free worker evidence (migration 0021). */
export interface WorkerInvocationsTable {
  id: string;
  project_id: string;
  workspace_id: string | null;
  turn_id: string | null;
  operation: WorkerOperation;
  provider: WorkerProvider;
  model: string | null;
  status: WorkerInvocationStatus;
  file_count: number;
  input_bytes: number;
  output_bytes: number;
  worker_input_tokens: number | null;
  worker_output_tokens: number | null;
  worker_total_tokens: number | null;
  worker_usage_reported: number;
  estimated_avoided_tokens: number;
  latency_ms: number;
  fallback_reason: string | null;
  created_at: number;
}

/** Sanitized completed OTEL spans used only for bounded on-device analytics. */
export interface ObservabilitySpansTable {
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  name:
    | 'harness.agent.turn'
    | 'harness.worker.invoke'
    | 'harness.checkpoint.snapshot'
    | 'harness.diff.reconcile'
    | 'harness.checks.refresh'
    | 'harness.knowledge.reconcile';
  scope_name: string;
  scope_version: string | null;
  start_time: number;
  end_time: number;
  duration_ms: number;
  status_code: number;
  error_type: string | null;
  attributes_json: string;
  resource_json: string;
  events_json: string;
  local_entity_type: 'turn' | 'worker' | 'post_turn' | null;
  local_entity_id: string | null;
  created_at: number;
}

/** Local-only Usage Coach disposition; derived recommendations are never stored. */
export interface UsageCoachPreferencesTable {
  fingerprint: string;
  scope_kind: 'all' | 'project' | 'workspace';
  scope_id: string;
  rule_id: string;
  target_key: string;
  evidence_digest: string | null;
  pricing_version: string | null;
  disposition: 'dismissed' | 'snoozed';
  snoozed_until: number | null;
  created_at: number;
  updated_at: number;
}

/** Bounded sanitized generated copy; never contains the analysis prompt or raw evidence. */
export interface UsageCoachExplanationsTable {
  fingerprint: string;
  summary: string;
  caveat: string;
  provider: HarnessId;
  model: string | null;
  evidence_digest: string | null;
  pricing_version: string | null;
  status: 'succeeded' | 'failed' | 'cancelled' | 'timed_out';
  input_tokens: number | null;
  output_tokens: number | null;
  cost_micros: number | null;
  generated_at: number;
}

/**
 * The Kysely database interface. One key per table. Later phases APPEND their
 * tables here (turns, events, checkpoints, …) alongside their new migration —
 * never edit an existing table type in a way that diverges from a shipped
 * migration (README §5.3, additive schema).
 */
export interface Database {
  question_answers: {
    source_turn_id: string;
    question_id: string;
    follow_up_turn_id: string | null;
  };
  projects: ProjectsTable;
  project_settings: ProjectSettingsTable;
  workspaces: WorkspacesTable;
  turns: TurnsTable;
  events: EventsTable;
  checkpoints: CheckpointsTable;
  diff_comments: DiffCommentsTable;
  todos: TodosTable;
  integrations: IntegrationsTable;
  scheduled_tasks: ScheduledTasksTable;
  agent_runs: AgentRunsTable;
  agent_dispatches: AgentDispatchesTable;
  chat_contexts: ChatContextsTable;
  worker_invocations: WorkerInvocationsTable;
  observability_spans: ObservabilitySpansTable;
  usage_coach_preferences: UsageCoachPreferencesTable;
  usage_coach_explanations: UsageCoachExplanationsTable;
}
