// Migration runner — tiny, explicit, idempotent.
//
// Applied version is tracked via SQLite's built-in `PRAGMA user_version` (a 32-bit
// int stored in the DB header) rather than a bookkeeping table — no extra schema,
// and it survives WAL checkpoints. On startup we apply every migration whose
// `version` is greater than the current `user_version`, IN ORDER, each inside its
// own transaction, bumping `user_version` at the end of each.
//
// Guarantees the round-trip test (Task 10) asserts:
//   - Fresh DB (user_version 0): all pending migrations apply exactly once.
//   - Re-run on an up-to-date DB: no migration re-applies (no double-apply / errors).

import type { Database as SqliteDb } from 'better-sqlite3';
import { migration0001Core } from './0001_core';
import { migration0003TurnsEvents } from './0003_turns_events';
import { migration0005DiffReview } from './0005_diff_review';
import { migration0006Integrations } from './0006_integrations';
import { migration0007WorkspacePr } from './0007_workspace_pr';
import { migration0008ScheduledTasks } from './0008_scheduled_tasks';
import { migration0008WorkspaceLocation } from './0008_workspace_location';
import { migration0009WorkspaceMenu } from './0009_workspace_menu';
import { migration0010TurnBilling } from './0010_turn_billing';
import { migration0011ProjectSettings } from './0011_project_settings';
import { migration0012TaskHarnessOverride } from './0012_task_harness_override';
import { migration0013TaskAttachments } from './0013_task_attachments';
import { migration0014TaskEffort } from './0014_task_effort';
import { migration0015MetaAgents } from './0015_meta_agents';
import { migration0015KnowledgeContextBudget } from './0015_knowledge_context_budget';
import { migration0016ChatContexts } from './0016_chat_contexts';
import { migration0017ProjectDirectoryName } from './0017_project_directory_name';
import { migration0018LiveWorkspaceNames } from './0018_live_workspace_names';
import { migration0019MetaSkillUsage } from './0019_meta_skill_usage';
import { migration0020WorkspaceJira } from './0020_workspace_jira';
import { migration0021WorkerDelegation } from './0021_worker_delegation';
import { migration0022ChatContextFork } from './0022_chat_context_fork';
import { migration0023ObservabilitySpans } from './0023_observability_spans';
import { migration0024ProjectArchival } from './0024_project_archival';
import { migration0025WorkspaceWorkerMetrics } from './0025_workspace_worker_metrics';
import { migration0026ObservabilityAnalyticsIndexes } from './0026_observability_analytics_indexes';
import { migration0027UsageCoach } from './0027_usage_coach';
import { migration0028Reserved } from './0028_reserved';

/**
 * One numbered migration. `up` receives the raw better-sqlite3 handle and runs
 * synchronously; the runner wraps each call in a transaction, so `up` must not
 * open its own. Additive migrations may provide `isApplied` when they can safely
 * verify their schema change independently of `user_version`. This repairs databases
 * produced by parallel feature branches that temporarily reused a version number.
 */
export interface Migration {
  version: number;
  isApplied?(db: SqliteDb): boolean;
  up(db: SqliteDb): void;
}

/**
 * The ordered migration list. APPEND-ONLY: later phases add their migration at
 * the end (version 2, 3, …) and never edit a shipped one (README §5.3).
 * Kept sorted by `version` at construction; the runner also sorts defensively.
 */
const migrations: readonly Migration[] = [
  migration0001Core,
  migration0003TurnsEvents,
  migration0005DiffReview,
  migration0006Integrations,
  migration0007WorkspacePr,
  migration0008ScheduledTasks,
  migration0008WorkspaceLocation,
  migration0009WorkspaceMenu,
  migration0010TurnBilling,
  migration0011ProjectSettings,
  migration0012TaskHarnessOverride,
  migration0013TaskAttachments,
  migration0014TaskEffort,
  migration0015MetaAgents,
  migration0015KnowledgeContextBudget,
  migration0016ChatContexts,
  migration0017ProjectDirectoryName,
  migration0018LiveWorkspaceNames,
  migration0019MetaSkillUsage,
  migration0020WorkspaceJira,
  migration0021WorkerDelegation,
  migration0022ChatContextFork,
  migration0023ObservabilitySpans,
  migration0024ProjectArchival,
  migration0025WorkspaceWorkerMetrics,
  migration0026ObservabilityAnalyticsIndexes,
  migration0027UsageCoach,
  migration0028Reserved,
];

/** Latest schema understood by this binary, derived from the append-only registry. */
export const LATEST_SCHEMA_VERSION = Math.max(
  0,
  ...migrations.map((migration) => migration.version),
);

/** Read the current schema version from `PRAGMA user_version`. */
export function getUserVersion(db: SqliteDb): number {
  // pragma() returns [{ user_version: N }] for a value pragma.
  const row = db.pragma('user_version', { simple: true });
  return typeof row === 'number' ? row : 0;
}

/**
 * Apply all pending migrations in ascending version order. Idempotent and
 * re-runnable: migrations normally skip by version; migrations with a schema probe
 * can repair a missing additive change even when user_version is already at or above it.
 *
 * Each migration is applied inside its own transaction and the `user_version` is
 * bumped in the SAME transaction — so a mid-migration crash leaves the version
 * unchanged and the migration is retried cleanly on next boot (all-or-nothing).
 */
export function runMigrations(db: SqliteDb): void {
  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  let current = getUserVersion(db);

  for (const migration of ordered) {
    const hasSchemaProbe = migration.isApplied !== undefined;
    const schemaApplied = migration.isApplied?.(db) ?? false;
    if (migration.version <= current && (!hasSchemaProbe || schemaApplied)) {
      continue;
    }

    // better-sqlite3 transaction: throws → rolls back, leaving user_version intact.
    const apply = db.transaction((m: Migration) => {
      // A schema probe can report that an additive change already exists even when
      // user_version is behind. In that case only advance the version marker.
      if (!schemaApplied) {
        m.up(db);
      }
      const nextVersion = Math.max(current, m.version);
      // PRAGMA can't be parameterized; versions are integers controlled by migrations.
      db.pragma(`user_version = ${nextVersion}`);
      current = nextVersion;
    });
    apply(migration);
  }
}
