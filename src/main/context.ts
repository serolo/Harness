// AppContext — the single object holding every service singleton + the DB handle
// (the old "AppState", README §3 L85, §7.3). It is threaded to IPC registration
// (`registerIpc(ctx)`, Task 6) and passed to services that need siblings.
//
// THIS FILE DEFINES ONLY THE TYPE. Concrete construction (opening the DB, loading
// settings, instantiating each service, and assembling the object) happens in
// `src/main/index.ts` (Task 9) on `app.whenReady()`, and is NOT done here.
//
// All imports are TYPE-ONLY so that pulling `AppContext` into a module (e.g. the
// IPC layer) never drags native modules (better-sqlite3, node-pty) into that
// module's runtime graph — only their types. `AppDatabase` + `SettingsService`
// are imported type-only per the plan's Execution Strategy note.

import type { NotificationService } from './harness/notifications';
import type { AppDatabase } from './db';
import type { SettingsService } from './settings';
import type { GitService } from './git';
import type { WorkspaceManager } from './workspace';
import type { HarnessSupervisor } from './harness/supervisor';
import type { TurnRecorder } from './harness/turns';
import type { PtyService } from './pty';
import type { ProcessRunner } from './process';
import type { DiffService } from './diff';
import type { CheckpointService } from './checkpoint';
import type { ChecksService } from './checks';
import type { IntegrationService } from './integrations';
import type { LinearService } from './integrations/linear';
import type { PrWorkflow } from './integrations/github/pr';
import type { OnboardingService } from './onboarding';
import type { UpdateService } from './update';
import type { ScheduledTasksRepo } from './db/repos/tasks';
import type { TaskScheduler } from './scheduler';
import type { WikiService } from './knowledge';
import type { PricingService } from './billing/pricing';
import type { SecretStore } from './integrations/secrets';
import type { AgentRegistry } from './agents/registry';
import type { AgentRunsRepo } from './db/repos/agentRuns';
import type { AgentDispatchesRepo } from './db/repos/agentDispatches';
import type { ControlBroker } from './meta-harness/control-broker';
import type { MetaHarnessService } from './meta-harness';
import type { TurnPreparationService } from './harness/turnPreparation';
import type { TelemetryService } from './telemetry';
import type { JiraCliService } from './integrations/jira';
import type { WorkerDelegationBroker } from './delegation/broker';
import type { ObservabilityService } from './observability';
import type { UsageCoachService } from './usage-coach/service';

/**
 * Service singletons + the typed DB handle, shared across the main process.
 * Exactly the 11 fields the plan (Task 5) freezes; later phases add fields
 * additively (README §5.2), never reorder or remove.
 *
 * `process.registry` (the `ProcessRegistry` used for tree-kill on quit) is
 * reachable via `process.registry` on the `ProcessRunner` — it is not a separate
 * top-level field.
 */
export interface AppContext {
  /** Typed Kysely handle over better-sqlite3 (Task 4). */
  db: AppDatabase;
  /** Read-only layered settings (Task 7). */
  settings: SettingsService;
  notifications: NotificationService;
  /** Git worktree/diff/refs wrapper (Phase 1/4). */
  git: GitService;
  /** Workspace lifecycle + status machine owner (Phase 1). */
  workspaces: WorkspaceManager;
  /** Live agent processes + turn routing (Phase 2). */
  harness: HarnessSupervisor;
  /** Turn/event persistence + chat reconstruction (Phase 2). */
  recorder: TurnRecorder;
  /** node-pty terminals (Phase 3). */
  pty: PtyService;
  /** Named run/setup/archive scripts; `.registry` for tree-kill (Phase 3). */
  process: ProcessRunner;
  /** Diff computation + inline comments (Phase 4). */
  diff: DiffService;
  /** Per-turn worktree checkpoints (Phase 4). */
  checkpoint: CheckpointService;
  /** Merge-readiness aggregator (Phase 5). */
  checks: ChecksService;
  /** GitHub/Linear connectors (Phase 5/7). */
  integrations: IntegrationService;
  /** Linear connector: connect/list/disconnect, issue listing + write-back (Phase 7). */
  linear: LinearService;
  /** PR lifecycle: open/merge + prepare fix-review/fix-check turns (Phase 5). */
  prWorkflow: PrWorkflow;
  /** Onboarding readiness composer (harness / GitHub / projects) (Phase 6, spec §7). */
  onboarding: OnboardingService;
  /** Auto-update lifecycle (electron-updater; descoped/guarded) (Phase 6, README §6.5). */
  updater: UpdateService;
  /** Scheduled-tasks repository (Phase 12). */
  tasks: ScheduledTasksRepo;
  /** Scheduled-task firing service: tick loop + boot reconcile + queue drain (Phase 12). */
  scheduler: TaskScheduler;
  /** Local-first, Git-backed OKF v0.1 project knowledge wiki. */
  knowledge: WikiService;
  /** Startup-refreshed, last-known-good model token pricing. */
  pricing: PricingService;
  /** OS-encrypted singleton credentials used by agent providers. */
  secrets: SecretStore;
  /** Validated built-in and project-scoped agent definitions. */
  agents: AgentRegistry;
  agentRuns: AgentRunsRepo;
  agentDispatches: AgentDispatchesRepo;
  controlBroker: ControlBroker;
  metaHarness: MetaHarnessService;
  /** Project-aware knowledge/settings preparation shared by every turn producer. */
  turnPreparation: TurnPreparationService;
  /** App-global, explicitly consented product analytics + crash reporting. */
  telemetry: TelemetryService;
  /** Official Atlassian CLI-backed Jira Cloud integration. */
  jira: JiraCliService;
  /** Run-scoped Gemini/Kimi worker authority and lifecycle owner. APPEND-ONLY. */
  workerDelegation: WorkerDelegationBroker;
  /** Content-free on-device OpenTelemetry spans and local analytics. APPEND-ONLY. */
  observability: ObservabilityService;
  /** Deterministic local usage recommendations and fail-closed explanations. APPEND-ONLY. */
  usageCoach: UsageCoachService;
}
