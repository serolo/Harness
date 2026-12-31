import type { KnowledgeExtractionEvent } from '@shared/harness';
// Main-process entry + CONVERGENCE point (Task 9, README §3 L84–91).
//
// This is the single place that:
//   1. initializes electron-log FIRST (so even pre-ready failures are captured);
//   2. on `app.whenReady()`, opens the DB (runs migrations synchronously), loads
//      settings, instantiates EVERY subsystem stub, assembles the one concrete
//      `AppContext`, and calls `registerIpc(ctx)`;
//   3. creates a HARDENED `BrowserWindow` (contextIsolation + nodeIntegration:false
//      + sandbox + webSecurity + strict CSP) — README §7.6, NON-NEGOTIABLE;
//   4. wires the `harness://` deep link (log-only for now — nav is Phase 5+);
//   5. tears down services after all windows close on quit.
//
// SECURITY (README §7.6, get-it-right-once): the renderer reaches main ONLY through
// the preload `window.api`. No Node integration, no `ipcRenderer`, no remote content.
// `better-sqlite3` loads in THIS (main) process only — never the sandboxed renderer.

import { join } from 'node:path';
import { closeSync, fstatSync, openSync } from 'node:fs';
import { rm } from 'node:fs/promises';

import {
  app,
  BrowserWindow,
  Menu,
  MenuItem,
  session,
  shell,
  type MenuItemConstructorOptions,
  type OnHeadersReceivedListenerDetails,
  type HeadersReceivedResponse,
} from 'electron';

import { registerShutdown } from './shutdown';
import { openDb } from './db';
import { reconcileProjectStorage } from './projectStorage';
import { SettingsService } from './settings';
import { loadStoredProjectSettings } from './settings/projectStore';
import { GitService } from './git';
import { WorkspaceManager } from './workspace';
import { HarnessSupervisor } from './harness/supervisor';
import { TurnRecorder } from './harness/turns';
import { TurnsRepo } from './db/repos/turns';
import { EventsRepo } from './db/repos/events';
import { NotificationService } from './harness/notifications';
import { withLoginPath } from './process/withLoginPath';
import { ClaudeCodeHarness } from './harness/claude-code';
import { CodexHarness } from './harness/codex';
import { TurnPreparationService } from './harness/turnPreparation';
import { CursorHarness } from './harness/cursor';
import type { RawPtySpawner } from './harness/raw-terminal';
import { MockHarness } from './harness/mock';
import { E2EMetaHarness } from './harness/e2e-meta';
import type { Harness } from '@shared/harness';
import type { Project } from '@shared/models';
import { PtyService } from './pty';
import { ProcessRegistry, ProcessRunner } from './process';
import { DiffService } from './diff';
import { DiffCommentsRepo } from './db/repos/comments';
import { CheckpointService } from './checkpoint';
import { CheckpointsRepo } from './db/repos/checkpoints';
import { TodosRepo } from './db/repos/todos';
import { ScheduledTasksRepo } from './db/repos/tasks';
import { TaskScheduler } from './scheduler';
import { AgentRegistry } from './agents/registry';
import { AgentRunsRepo } from './db/repos/agentRuns';
import { AgentDispatchesRepo } from './db/repos/agentDispatches';
import { createMetaHarnessService } from './meta-harness';
import { ChecksService } from './checks';
import { IntegrationService } from './integrations';
import { githubCliAuthStatus } from './integrations/github/ghCli';
import { LinearService } from './integrations/linear';
import { JiraCliService } from './integrations/jira';
import { WorkerInvocationsRepo } from './db/repos/workerInvocations';
import { WorkerService } from './delegation/worker-service';
import { WorkerDelegationBroker } from './delegation/broker';
import { OnboardingService } from './onboarding';
import { qmdStatus } from './knowledge/qmd';
import { readFile, writeFile } from 'node:fs/promises';
import {
  onboardingStatePath,
  updatePreferencesPath,
  pricingCatalogPath,
  rootDirectory,
} from './paths';
import {
  autoUpdaterFromModule,
  loadReleaseUpdater,
  UpdateService,
} from './update';
import { WikiService } from './knowledge';
import { hasEligibleRepositoryChanges } from './knowledge/reconciliation';
import { PricingService } from './billing/pricing';
import { SecretStore } from './integrations/secrets';
import { PrWorkflow } from './integrations/github/pr';
import { IntegrationsRepo } from './db/repos/integrations';
import { ScriptExecutions } from './pty/scripts';
import { Monitor } from './control/monitor';
import { desktopBatches } from './control/desktopBatches';
import { createSessionOperations, sessionSnapshot } from './control/sessionOps';
import { createQuestionOperations } from './control/questions';
import { chatHub } from './control/chatHub';
import { createChatOperations } from './control/chats';
import { controlScripts } from './control/scripts';
import { controlWorkspaces } from './control/workspaces';
import { desktopControl } from './control/desktop';
import { controlProjects } from './control/projects';
import { ProjectsRepo } from './db/repos/projects';
import { WorkspacesRepo } from './db/repos/workspaces';
import * as naming from './workspace/naming';
import * as ports from './workspace/ports';
import { runSetup } from './workspace/setup';
import { emitAll } from './ipc/events';
import type { EventChannel, EventPayload } from '@shared/ipc';
import type { AppContext } from './context';
import {
  consumeDevelopmentResetRequest,
  registerIpc,
  settingsForProject,
  removeInactiveProject,
  nextProjectDirectoryName,
  focusRefreshWorkspaceIds,
} from './ipc/register';
import { resolveDeepLink, WorkspaceLinkRouter } from './deeplink';
import {
  NATIVE_VIEW_ROLES,
  resolveShortcuts,
  type ShortcutAction,
} from './shortcuts';
import { initLogging } from './logging';
import { sanitizeErrorMessage } from './security/sanitize-error';
import { bootstrapCrashReporting, TelemetryService } from './telemetry';
import { ObservabilityService } from './observability';
import { SPAN_NAMES } from './observability/catalog';
import { OperationInstrumentation } from './observability/operationInstrumentation';
import { TurnInstrumentation } from './observability/turnInstrumentation';
import { ObservabilityAnalyticsRepo } from './db/repos/observabilityAnalytics';
import { UsageCoachRepo } from './db/repos/usageCoach';
import { UsageCoachService } from './usage-coach/service';
import { EphemeralAnalysisService } from './harness/ephemeralAnalysis';

ensureStandardFileDescriptors();

// Keep Electron's internal application name and process title aligned with the
// branded development runtime created by scripts/dev.mjs.
process.title = 'Harness';
app.setName('Harness');

// --- Constants -------------------------------------------------------------

/** Deep-link scheme (spec §5.8, `harness://workspace/<id>`). Also drives appId/Keychain. */
const DEEP_LINK_SCHEME = 'harness';

/** Initial window geometry — placeholder; real persistence is a later phase. */
const WINDOW_DEFAULTS = {
  width: 1440,
  height: 900,
  // 560px center workspace + 280px/360px default side panes + two 1px dividers.
  // Side panes are fixed while open, so the native window must preserve this total.
  minWidth: 1202,
  minHeight: 600,
  // macOS only: inset the native traffic lights into the renderer's custom titlebar
  // strip (Harness design system) instead of drawing a full native title bar. Real
  // OS-drawn traffic lights, not a renderer-painted substitute. Other platforms keep
  // the default frame — no custom titlebar there.
  ...(process.platform === 'darwin'
    ? {
        titleBarStyle: 'hiddenInset' as const,
        trafficLightPosition: { x: 14, y: 13 },
      }
    : {}),
};

// electron-log is the process-wide logger; init it before anything else can fail.
const logger = initLogging();

// Only live contexts may handle focus refreshes or Dock activation.
let appContext: AppContext | undefined;

/**
 * electron-vite sets `ELECTRON_RENDERER_URL` to the dev-server address ONLY while
 * running under `electron-vite dev`. Its presence is the canonical dev signal (the
 * `@electron-toolkit/utils` `is.dev` helper checks exactly this). In a packaged /
 * built run the var is absent and we load the built `index.html` from disk.
 *
 * Read once at module load; `process.env` is stable for the process lifetime.
 */
const rendererDevUrl = process.env['ELECTRON_RENDERER_URL'];
const isDev = rendererDevUrl !== undefined && rendererDevUrl !== '';

/**
 * macOS GUI launches can leave stdin/stdout/stderr closed. Node's child_process spawn
 * can then fail before the child starts with EBADF, even when we request pipes for the
 * child's stdio. Repair the process-level fd table by opening /dev/null into any closed
 * standard slots. `openSync` returns the lowest available fd, so if fd 0, 1, or 2 is
 * closed, this fills that exact slot.
 */
function ensureStandardFileDescriptors(): void {
  if (process.platform === 'win32') return;
  for (let fd = 0; fd <= 2; fd += 1) {
    try {
      fstatSync(fd);
    } catch {
      const opened = openSync('/dev/null', fd === 0 ? 'r' : 'a');
      if (opened > 2) {
        closeSync(opened);
      }
    }
  }
}

// --- Content-Security-Policy ----------------------------------------------

/**
 * Build the CSP header value. The policy forbids remote content except for
 * GitHub's dedicated avatar CDN; the only dev-vs-prod difference is the
 * relaxations Vite's HMR runtime requires:
 *
 *   - dev: the renderer is served from the Vite dev server over http + a `ws:`
 *     socket for HMR, and Vite injects inline `<script>`/`<style>` for fast
 *     refresh — so `script-src`/`style-src` need `'unsafe-inline'` and
 *     `connect-src` must allow the dev origin + its websocket.
 *   - prod: everything is bundled and served from the `file:` origin, so we lock
 *     it down to `'self'` (plus `'unsafe-inline'` for styles only, which Tailwind
 *     / Radix inject at runtime — matching index.html's baseline meta CSP).
 *
 * `object-src 'none'` + `base-uri 'self'` + `frame-ancestors 'none'` are always on:
 * no plugins, no `<base>` hijack, no embedding of the app in a frame.
 */
function buildCsp(): string {
  const common = [
    "default-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data: https://avatars.githubusercontent.com",
    "font-src 'self' data:",
  ];

  if (isDev) {
    // Derive the dev origin (http) + its ws origin from the Vite URL so the CSP
    // tracks whatever host/port electron-vite chose, rather than hardcoding it.
    const devOrigin = originOf(rendererDevUrl) ?? "'self'";
    const wsOrigin = devOrigin.replace(/^http/, 'ws');
    return [
      ...common,
      // Vite's HMR client + React Fast Refresh inject inline scripts in dev.
      `script-src 'self' 'unsafe-inline' ${devOrigin}`,
      `style-src 'self' 'unsafe-inline' ${devOrigin}`,
      `connect-src 'self' ${devOrigin} ${wsOrigin}`,
    ].join('; ');
  }

  // Production: no inline scripts, no remote anything. Styles keep 'unsafe-inline'
  // because Tailwind/Radix inject stylesheets at runtime (see index.html meta CSP).
  return [
    ...common,
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self'",
  ].join('; ');
}

/** Extract the `scheme://host:port` origin from a URL, or `undefined` if unparseable. */
function originOf(url: string | undefined): string | undefined {
  if (url === undefined) {
    return undefined;
  }
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * Attach the CSP to every response on the default session. Using the response
 * header (rather than only the `<meta>` in index.html) is the authoritative,
 * main-controlled path README §7.6 prefers — it also covers responses the meta tag
 * cannot (e.g. the dev-server documents).
 */
function installCsp(): void {
  const csp = buildCsp();
  session.defaultSession.webRequest.onHeadersReceived(
    (
      details: OnHeadersReceivedListenerDetails,
      callback: (response: HeadersReceivedResponse) => void,
    ) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [csp],
        },
      });
    },
  );
}

// --- AppContext assembly (the ONE place it is constructed) ------------------

/**
 * Open the DB (runs migrations synchronously — completes BEFORE any window can call
 * DB-backed IPC), load settings, instantiate every subsystem stub, and assemble the
 * concrete `AppContext`. This is the single construction site for the 11-field
 * context type defined in `context.ts`.
 *
 * Phase 1 wires the real `WorkspaceManager`: it receives the db-backed repos, the
 * stateless `GitService`, the pure name/port allocators, the read-only settings, the
 * setup-command runner, a process-stop hook (a Phase-3 no-op), and a broadcast `emit`
 * closure over every open window. `ProcessRunner` requires a `ProcessRegistry` (its
 * only constructor arg); every remaining subsystem is still a no-arg Phase-0 stub.
 * Later phases inject their own collaborators here.
 */
const controlMonitor = new Monitor();

async function createAppContext(): Promise<AppContext> {
  // openDb() → default path via paths.dbPath(); pragmas (WAL, FK) + migrations run
  // synchronously inside openDb, so by the time it returns the schema is current.
  const db = openDb();
  logger.info('[startup] database opened + migrations applied');

  const storageGit = new GitService();
  await reconcileProjectStorage(db, storageGit);
  logger.info('[startup] project storage paths reconciled');

  const settings = new SettingsService();
  settings.load();
  logger.info('[startup] settings loaded');

  const telemetry = await TelemetryService.create();
  const observability = await ObservabilityService.create({
    db,
    serviceVersion: app.getVersion(),
    environment: app.isPackaged ? 'production' : 'development',
    log: (message) => logger.warn(message),
  });
  const turnInstrumentation = new TurnInstrumentation(observability.tracer);
  const operationInstrumentation = new OperationInstrumentation(
    observability.tracer,
  );

  const pricing = new PricingService({
    cachePath: pricingCatalogPath(),
    log: (message) => logger.info(`[startup] ${message}`),
  });
  void pricing.start();

  // Phase 1: repos + git + allocators + broadcast emitter, injected into the manager.
  const projectsRepo = new ProjectsRepo(db);
  const workspacesRepo = new WorkspacesRepo(db);
  const git = storageGit;
  const settingsForStoredProject = async (project: Project) => {
    const stored = await loadStoredProjectSettings(db, project);
    const scoped = new SettingsService();
    return scoped.loadResult({
      projectDir: project.repoPath,
      projectSettings: stored.value,
    }).settings;
  };

  // One-time compatibility import: preserve every valid legacy project settings
  // file in SQLite before removing the file from the repository checkout.
  void projectsRepo
    .list()
    .then((projects) =>
      Promise.all(
        projects.map((project) => loadStoredProjectSettings(db, project)),
      ),
    )
    .catch((error: unknown) => {
      logger.warn(
        `[settings] legacy project settings migration failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });

  // Broadcast an event to every open window (destroyed WebContents are skipped in emitAll).
  const emit = <K extends EventChannel>(
    event: K,
    payload: EventPayload<K>,
  ): void => {
    if (event === 'workspace:status') {
      const { workspaceId, status } =
        payload as EventPayload<'workspace:status'>;
      controlMonitor.publish('workspace', workspaceId, {
        type: 'status',
        workspaceId,
        status,
      });
    } else if (event === 'notify:needsAttention') {
      const { workspaceId } = payload as EventPayload<'notify:needsAttention'>;
      controlMonitor.publish('workspace', workspaceId, {
        type: 'notification',
        workspaceId,
      });
    }
    emitAll(
      BrowserWindow.getAllWindows().map((w) => w.webContents),
      event,
      payload,
    );
  };

  // Phase 6: hot-reload — re-merge on external edits to a settings layer file and
  // broadcast `settings:changed` so open renderers refetch. Handlers already read
  // `ctx.settings.get()` fresh, so this only refreshes the snapshot + notifies; an
  // in-flight turn keeps the settings it snapshotted at start. Stopped in will-quit.
  settings.watch(() => emit('settings:changed', {}));

  // ProcessRegistry is shared: the runner owns it (`.registry`) and PtyService registers
  // its children into the SAME one, so archive + quit tree-kill runs AND terminals.
  const processRegistry = new ProcessRegistry();

  // Phase 3: tree-kill the workspace's process group BEFORE its worktree is force-removed
  // (archive) — routes the Phase-1 stop hook through the shared registry.
  const scriptExecutions = new ScriptExecutions((tab) =>
    emit('terminal:scriptTab', tab),
  );
  const stopWorkspaceProcesses = async (id: string): Promise<void> => {
    await processRegistry.stopWorkspace(id);
    await scriptExecutions.drainWorkspace(id);
  };

  const workspaces = new WorkspaceManager({
    repos: { projects: projectsRepo, workspaces: workspacesRepo },
    git,
    naming,
    ports,
    settings,
    settingsForProject: settingsForStoredProject,
    runSetup,
    stopWorkspaceProcesses,
    emit,
  });

  // Phase 2: turn/event persistence + recorder (coalescing write path). The TurnsRepo
  // is shared with CheckpointService (revert marks later turns reverted).
  const turnsRepo = new TurnsRepo(db);
  // Recover before IPC, the scheduler or a new agent can observe stale streams.
  // WorkspaceManager remains the sole status writer, even during startup.
  const interruptedWorkspaces = await turnsRepo
    .reconcileInterruptedChats()
    .catch((err) => {
      logger.error(
        `[startup] chat recovery failed: ${sanitizeErrorMessage(err)}`,
      );
      return [];
    });
  for (const id of interruptedWorkspaces) {
    try {
      const workspace = await workspaces.get(id);
      if (workspace?.status === 'working' && workspace.archivedAt === null) {
        await workspaces.setStatus(id, 'needs_attention');
      }
    } catch (err) {
      logger.error(
        `[startup] chat status recovery failed for ${id}: ${sanitizeErrorMessage(err)}`,
      );
    }
  }
  const recorder = new TurnRecorder({
    turns: turnsRepo,
    events: new EventsRepo(db),
  });

  // Phase 4: diff computation + inline comments, and per-turn worktree checkpoints.
  // Constructed BEFORE the supervisor so the turn-end hook (Task 8) can snapshot a
  // checkpoint + recompute the diff off the finalize path.
  const diff = new DiffService({
    git,
    getWorkspace: (id) => workspaces.get(id),
    emit,
    comments: new DiffCommentsRepo(db),
  });
  const checkpoint = new CheckpointService({
    git,
    getWorkspace: (id) => workspaces.get(id),
    checkpoints: new CheckpointsRepo(db),
    turns: turnsRepo,
  });
  const todos = new TodosRepo(db);
  const knowledge = new WikiService(db);
  const jira = new JiraCliService({ workspaces: workspacesRepo });
  const workerDelegation = new WorkerDelegationBroker(
    new WorkerService(),
    new WorkerInvocationsRepo(db),
    turnInstrumentation,
  );
  const turnPreparation = new TurnPreparationService({
    getProject: (projectId) => projectsRepo.getById(projectId),
    settingsForProject: settingsForStoredProject,
    // Browser access is user-owned authority. Never derive it from repository layers.
    userSettings: () => settings.get(),
    knowledge,
    warn: (message) => logger.warn(message),
    jiraIssueForTurn: (workspace) => jira.issueForTurn(workspace),
    delegation: workerDelegation,
  });

  // Keep notification clicks on the same navigation path as OS links.
  const notifications = new NotificationService({
    settings,
    onDeepLink: handleDeepLink,
    setBadge: (count) => app.dock?.setBadge(count ? String(count) : ''),
  });

  // Phase 5: GitHub integration + merge-readiness checks + PR lifecycle. Constructed
  // BEFORE the harness so the turn-end hook can recompute checks off the finalize path.
  //   - integrations: OAuth device-flow / PAT connect; tokens encrypted at rest via
  //     SecretStore (DB holds only a tokenRef). Device flow needs a client id (env).
  //   - checks: aggregates git + PR/CI/deploy/review + todo signals; failing CI raises
  //     needs_attention via the SAME setStatus + `notify:needsAttention` seam the harness
  //     uses for a finished turn (best-effort).
  //   - prWorkflow: open/merge a PR + compose fix-review/fix-check turns.
  // Shared across the GitHub + Linear connectors: one integrations repo (rows carry a
  // `kind` discriminator) and one SecretStore (token-at-rest under userData/secrets).
  const secrets = new SecretStore();
  const secureStorageAvailable = secrets.unlock();
  logger.info(
    `[startup] secure storage ${secureStorageAvailable ? 'unlocked' : 'unavailable or denied'}`,
  );
  const managedClaudeApiKey = secureStorageAvailable
    ? await secrets.getOptional('claude-api-key')
    : undefined;
  if (managedClaudeApiKey) {
    process.env['ANTHROPIC_API_KEY'] = managedClaudeApiKey;
    delete process.env['ANTHROPIC_AUTH_TOKEN'];
  }
  const managedCodexApiKey = secureStorageAvailable
    ? await secrets.getOptional('codex-api-key')
    : undefined;
  if (managedCodexApiKey) {
    process.env['OPENAI_API_KEY'] = managedCodexApiKey;
  }
  const integrationsRepo = new IntegrationsRepo(db);
  const integrations = new IntegrationService({
    repo: integrationsRepo,
    secrets,
    clientId: process.env['AGENTAPP_GITHUB_CLIENT_ID'],
  });
  // Phase 7: Linear connector (API-key connect + GraphQL issue listing / write-back).
  const linear = new LinearService({ repo: integrationsRepo, secrets });
  const checks = new ChecksService({
    git,
    getWorkspace: (id) => workspacesRepo.getById(id),
    getProject: (id) => projectsRepo.getById(id),
    integrations,
    todos,
    emit,
    setNeedsAttention: async (workspaceId, reason) => {
      await workspaces.setStatus(workspaceId, 'needs_attention');
      emit('notify:needsAttention', { workspaceId, reason });
    },
  });
  const prWorkflow = new PrWorkflow({
    git,
    integrations,
    checks,
    workspaces: workspacesRepo,
    getWorkspace: (id) => workspacesRepo.getById(id),
    getProject: (id) => projectsRepo.getById(id),
    settings,
    diff,
  });

  // Phase 12: forward-declared so the harness `onTurnEnd` hook (below) can drain the
  // workspace's queued tasks; assigned after the supervisor is constructed. `let` is
  // required (not const) because that closure captures `scheduler` before this assignment.
  // eslint-disable-next-line prefer-const -- forward-referenced by the onTurnEnd closure above its assignment
  let scheduler: TaskScheduler | undefined;
  // Detached Git snapshots captured before adapters can mutate a worktree. Concurrent
  // contexts in one workspace must never overwrite each other's baseline.
  const turnBaselines = new Map<string, string>();

  // The harness supervisor owns live turns + drives status through the turn lifecycle.
  // Phase 4 wires two best-effort hooks: persist the agent's todo set on each
  // `todo_update`, and — after a turn finalizes — snapshot a checkpoint, recompute the
  // diff, and reconcile inline comments. Every hook is fire-and-forget with its own
  // error handling so a checkpoint/diff/todo failure can never wedge a turn.
  const harness = new HarnessSupervisor({
    recorder,
    getWorkspace: (id) => workspaces.get(id),
    setStatus: (id, status) => workspaces.setStatus(id, status),
    emit,
    notifications,
    instrumentation: turnInstrumentation,
    getWatchdogTimeouts: (mode, harnessId) => {
      const agent = settings.get().agent;
      const idleMinutes =
        harnessId === 'claude_code'
          ? (agent.claudeCodeIdleWatchdogMinutes ?? agent.idleWatchdogMinutes)
          : harnessId === 'codex'
            ? (agent.codexIdleWatchdogMinutes ?? agent.idleWatchdogMinutes)
            : agent.idleWatchdogMinutes;
      return {
        idleMs: idleMinutes * 60_000,
        ...(mode === 'plan'
          ? { totalMs: agent.planTurnWatchdogMinutes * 60_000 }
          : {}),
      };
    },
    onTodoUpdate: (workspaceId, todoList) => {
      void todos.replaceAgentTodos(workspaceId, todoList).catch((err) => {
        logger.error(
          `[turn-end] persisting agent todos for ${workspaceId} failed: ${String(err)}`,
        );
      });
    },
    onTurnStart: async (workspaceId, turnId, opts) => {
      turnBaselines.delete(turnId);
      if (opts.mode === 'plan') return;
      const workspace = await workspaces.get(workspaceId);
      if (workspace === null || workspace.worktreePath === null) return;
      const config = await knowledge.getConfig(workspace.projectId);
      if (!config.enabled || !config.extractAfterTurn) return;
      const sha = await git.commitTree(
        workspace.worktreePath,
        `knowledge baseline: turn ${turnId}`,
      );
      turnBaselines.set(turnId, sha);
    },
    onTurnEnd: (workspaceId, turnId) => {
      // Phase 12: drain the workspace's queued scheduled tasks (FIFO, one per turn-end).
      // Fire-and-forget with its own error handling inside the scheduler.
      scheduler?.onWorkspaceTurnEnd(workspaceId);
      void (async () => {
        const completedTurnContext =
          turnInstrumentation.takeCompletedContext(turnId);
        const startOperation = (
          name:
            | typeof SPAN_NAMES.checkpoint
            | typeof SPAN_NAMES.diff
            | typeof SPAN_NAMES.checks
            | typeof SPAN_NAMES.knowledge,
        ) =>
          completedTurnContext === undefined
            ? undefined
            : operationInstrumentation.start({
                name,
                turnId,
                parent: completedTurnContext,
              });
        const baseline = turnBaselines.get(turnId);
        turnBaselines.delete(turnId);
        let checkpointSha: string | undefined;
        const checkpointSpan = startOperation(SPAN_NAMES.checkpoint);
        // Snapshot the worktree under refs/checkpoints/<ws>/<idx> (best-effort).
        try {
          checkpointSha = (await checkpoint.snapshot(workspaceId, turnId)).sha;
          operationInstrumentation.end(checkpointSpan, {
            outcome: 'completed',
          });
        } catch (err) {
          operationInstrumentation.end(checkpointSpan, {
            outcome: 'error',
            errorType: 'application',
          });
          logger.error(
            `[turn-end] checkpoint snapshot for ${workspaceId} failed: ${String(err)}`,
          );
        }
        // Recompute the diff + notify the renderer, then reconcile sent comments.
        diff.invalidate(workspaceId);
        emit('diff:changed', { workspaceId });
        const diffSpan = startOperation(SPAN_NAMES.diff);
        try {
          await diff.reconcileComments(workspaceId);
          operationInstrumentation.end(diffSpan, { outcome: 'completed' });
        } catch (err) {
          operationInstrumentation.end(diffSpan, {
            outcome: 'error',
            errorType: 'application',
          });
          logger.error(
            `[turn-end] comment reconcile for ${workspaceId} failed: ${String(err)}`,
          );
        }
        // Phase 5: recompute merge-readiness checks now the tree/diff changed (the same
        // trigger point as `diff:changed`). Best-effort — a checks failure (e.g. no
        // GitHub account) must never wedge the turn-end hook.
        const checksSpan = startOperation(SPAN_NAMES.checks);
        try {
          await checks.refresh(workspaceId);
          operationInstrumentation.end(checksSpan, { outcome: 'completed' });
        } catch (err) {
          operationInstrumentation.end(checksSpan, {
            outcome: 'error',
            errorType: 'application',
          });
          logger.error(
            `[turn-end] checks refresh for ${workspaceId} failed: ${String(err)}`,
          );
        }
        let extractionEvidence: KnowledgeExtractionEvent | undefined;
        const reportExtraction = async (
          event: KnowledgeExtractionEvent,
        ): Promise<void> => {
          extractionEvidence = event;
          await recorder.record(turnId, event);
          emit('knowledge:extractionCompleted', { workspaceId, turnId, event });
        };
        const reportSkipped = async (
          status: KnowledgeExtractionEvent['status'],
          reason?: KnowledgeExtractionEvent['reason'],
        ): Promise<void> =>
          reportExtraction({
            kind: 'knowledge_extraction',
            status,
            reason,
            proposalCount: 0,
            rejectedCount: 0,
          });
        const knowledgeSpan = startOperation(SPAN_NAMES.knowledge);
        try {
          const workspace = await workspaces.get(workspaceId);
          const turns = await recorder.history(workspaceId);
          const turn = turns.find((candidate) => candidate.id === turnId);
          if (workspace !== null && turn !== undefined) {
            const knowledgeConfig = await knowledge.getConfig(
              workspace.projectId,
            );
            if (!knowledgeConfig.enabled || !knowledgeConfig.extractAfterTurn) {
              await reportSkipped('disabled');
              return;
            }
            if (turn.mode === 'plan') {
              await reportSkipped('skipped', 'plan');
              return;
            }
            if (
              workspace.worktreePath === null ||
              baseline === undefined ||
              checkpointSha === undefined
            ) {
              await reportSkipped('failed', 'snapshot');
              return;
            }
            const changedPaths = (
              await git.diffBetween(
                workspace.worktreePath,
                baseline,
                checkpointSha,
              )
            ).files.flatMap((file) =>
              [file.oldPath, file.path].filter(
                (path): path is string => typeof path === 'string',
              ),
            );
            if (!hasEligibleRepositoryChanges(turn.mode, changedPaths)) {
              await reportSkipped('skipped', 'no_changes');
              return;
            }
            const responseText = turn.events
              .filter(
                (
                  event,
                ): event is typeof event & {
                  event: { kind: 'text'; delta: string };
                } => event.event.kind === 'text',
              )
              .map((event) => event.event.delta)
              .join('');
            const outcome = await knowledge.reconcileTurnWithOutcome({
              projectId: workspace.projectId,
              workspaceId,
              turnId,
              responseText,
            });
            const { proposals, rejectedCount, status } = outcome;
            await reportExtraction({
              kind: 'knowledge_extraction',
              status,
              rejectedCount,
              proposalCount: proposals.length,
            });
            if (proposals.length === 0) {
              return;
            }
            const proposalIds = proposals.map((proposal) => proposal.id);
            const event = {
              kind: 'knowledge_proposal' as const,
              projectId: workspace.projectId,
              proposalIds,
            };
            await recorder.record(turnId, event);
            emit('knowledge:proposalsCreated', {
              workspaceId,
              turnId,
              projectId: workspace.projectId,
              proposalIds,
            });
            emit('knowledge:changed', { projectId: workspace.projectId });
          }
        } catch {
          logger.error('[turn-end] knowledge reconciliation failed');
          await reportSkipped('failed', 'processing').catch(() => {
            logger.error(
              '[turn-end] knowledge extraction outcome could not be persisted',
            );
          });
        } finally {
          const evidence = extractionEvidence;
          const failed = evidence?.status === 'failed';
          operationInstrumentation.end(knowledgeSpan, {
            outcome: failed ? 'error' : 'completed',
            ...(failed ? { errorType: 'application' as const } : {}),
            ...(evidence === undefined
              ? {}
              : {
                  attributes: {
                    'harness.knowledge.extraction.status': evidence.status,
                    ...(evidence.reason === undefined
                      ? {}
                      : {
                          'harness.knowledge.extraction.reason':
                            evidence.reason,
                        }),
                    'harness.knowledge.proposal_count': evidence.proposalCount,
                    'harness.knowledge.rejected_count': evidence.rejectedCount,
                  },
                }),
          });
        }
      })();
    },
  });

  // Phase 12: scheduled tasks — the repo + the firing service. The scheduler goes
  // ENTIRELY through the supervisor (persistence/status/notifications come free), starts
  // every task with fresh provider context, and mirrors each fired turn's events to the
  // reserved `turn:event` broadcast. `start()`/`stop()` are wired in
  // `whenReady`/`will-quit` below.
  const tasks = new ScheduledTasksRepo(db);
  scheduler = new TaskScheduler({
    repo: tasks,
    harness,
    getWorkspace: (id) => workspaces.get(id),
    turnPreparation,
    emit,
  });

  // The shared PTY service; also adapts to raw-terminal harness spawners.
  const pty = new PtyService(processRegistry, scriptExecutions);
  const rawPtySpawner: RawPtySpawner = {
    bidirectional: true,
    spawn: (options) => pty.spawnRaw(options),
  };

  // Register the harness backing the frozen `claude_code` id (D2): the real CLI
  // adapter, or the scripted MockHarness when settings/env select it. `AGENTAPP_E2E`
  // always forces the mock so CI/E2E never depend on an installed `claude`.
  const useMock =
    settings.get().agent.harnessImpl === 'mock' ||
    process.env['AGENTAPP_MOCK_HARNESS'] === '1' ||
    process.env['AGENTAPP_E2E'] === '1';
  const isE2EHarness = process.env['AGENTAPP_E2E'] === '1';
  // Share one bounded PATH probe without blocking window startup or caching credentials.
  const loginPath = useMock ? undefined : withLoginPath({});
  const adapter: Harness = isE2EHarness
    ? new E2EMetaHarness('claude_code')
    : useMock
      ? new MockHarness()
      : new ClaudeCodeHarness(rawPtySpawner, loginPath);
  harness.register(adapter);
  logger.info(
    `[startup] harness registered: ${adapter.id} (${useMock ? 'mock' : 'claude-code'})`,
  );

  // Phase 7: register the additional real agent CLIs (Codex, Cursor). Skipped under the
  // mock (E2E/CI never depend on an installed CLI). Registration does NOT spawn — a
  // `detect()` only runs when the renderer lists harnesses or a turn starts, and degrades
  // gracefully when the CLI is absent. Cursor has no structured JSON stream, so it runs
  // through the raw-terminal fallback: `PtyService.spawnRaw` structurally satisfies the
  // injected `RawPtySpawner` (it surfaces the exit code the transcript needs), so it is
  // passed straight in with no adapter glue. Teardown of a raw Cursor turn goes through
  // the supervisor's `quitAll`→`interrupt`→`kill` path, same as the other adapters.
  if (isE2EHarness) {
    harness.register(new E2EMetaHarness('codex'));
    logger.info('[startup] harness registered: codex (deterministic E2E)');
  } else if (!useMock) {
    harness.register(new CodexHarness(rawPtySpawner, loginPath));
    harness.register(new CursorHarness(rawPtySpawner));
    logger.info('[startup] harness registered: codex, cursor (Phase 7)');
  }

  // Explanations fail closed until a provider adapter proves native no-tools and
  // no-workspace isolation. Deterministic recommendations remain fully available.
  const usageCoach = new UsageCoachService({
    analytics: async () => new ObservabilityAnalyticsRepo(db),
    repo: new UsageCoachRepo(db),
    harness,
    analysis: new EphemeralAnalysisService(),
  });

  const agentRuns = new AgentRunsRepo(db);
  const agentDispatches = new AgentDispatchesRepo(db);
  const agents = new AgentRegistry({
    detectProviders: async () =>
      (await harness.listHarnesses()).map((item) => ({
        id: item.id,
        installed: item.detect.installed,
        authenticated: item.detect.authenticated,
      })),
    emitChanged: (projectId, agentId, reason) =>
      emit('metaAgent:changed', { projectId, agentId, reason }),
    trashItem: (path) => shell.trashItem(path),
    isAgentReferenced: (_projectId, agentId) =>
      tasks.hasAgentReference(agentId),
  });
  const { service: metaHarness, broker: controlBroker } =
    createMetaHarnessService({
      registry: agents,
      runs: agentRuns,
      dispatches: agentDispatches,
      workspaces,
      harness,
      emit,
      turnPreparation,
      diff,
      publisher: prWorkflow,
    });
  harness.setWorkspaceClaimGuard((workspaceId, metaRunId) =>
    metaHarness.authorizeWorkspaceStart(workspaceId, metaRunId),
  );
  scheduler.setMetaHarness(metaHarness);

  // Phase 6: onboarding readiness composer (harness / GitHub / projects) for the first-run
  // wizard (spec §7). Reads existing signals only — no new persistence.
  const onboarding = new OnboardingService({
    listHarnesses: () => harness.listHarnesses(),
    countGithubAccounts: async () => (await integrations.list('github')).length,
    githubAuthenticated: async () =>
      (await githubCliAuthStatus()).authenticated,
    countProjects: async () => (await projectsRepo.list()).length,
    qmdInstalled: async () => (await qmdStatus()).installed,
    isAcknowledged: async () => {
      try {
        const saved = JSON.parse(
          await readFile(onboardingStatePath(), 'utf8'),
        ) as { version?: unknown; acknowledged?: unknown };
        return saved.version === 3 && saved.acknowledged === true;
      } catch {
        return false;
      }
    },
    acknowledge: async () => {
      await writeFile(
        onboardingStatePath(),
        JSON.stringify({ version: 3, acknowledged: true }, null, 2),
        'utf8',
      );
    },
  });

  // Release packages embed app-update.yml. Its validated presence is the capability
  // signal: generic packaged/local builds remain network-free and never load
  // electron-updater.
  const autoUpdater = await loadReleaseUpdater({
    isPackaged: app.isPackaged,
    readMetadata: () =>
      readFile(join(process.resourcesPath, 'app-update.yml'), 'utf8'),
    importUpdater: async () =>
      autoUpdaterFromModule(await import('electron-updater')),
    log: (message) => logger.warn(message),
  });
  const updater = new UpdateService({
    preferencesPath: updatePreferencesPath(),
    isPackaged: app.isPackaged,
    feedConfigured: autoUpdater !== undefined,
    autoUpdater,
    currentVersion: app.getVersion(),
    onStatusChange: (status) => emit('update:status', status),
    log: (message) => logger.info(message),
  });
  const ctx: AppContext = {
    notifications,
    db,
    settings,
    git,
    workspaces,
    harness,
    recorder,
    pty,
    process: new ProcessRunner(
      processRegistry,
      (id, status) => workspaces.setStatus(id, status),
      async (id) => (await workspaces.get(id))?.status ?? null,
    ),
    diff,
    checkpoint,
    checks,
    integrations,
    linear,
    prWorkflow,
    onboarding,
    updater,
    tasks,
    scheduler,
    knowledge,
    pricing,
    secrets,
    agents,
    agentRuns,
    agentDispatches,
    controlBroker,
    metaHarness,
    turnPreparation,
    telemetry,
    jira,
    workerDelegation,
    observability,
    usageCoach,
  };

  return ctx;
}

// --- Window ----------------------------------------------------------------

/**
 * Create the hardened main window. `webPreferences` here are the get-it-right-once
 * security decisions (README §7.6) — do not relax them:
 *   - contextIsolation: true   — renderer + preload run in separate JS worlds.
 *   - nodeIntegration:  false  — no Node globals (`require`/`process`) in the page.
 *   - sandbox:          true   — renderer runs in an OS sandbox; preload is limited.
 *   - webSecurity:      true   — same-origin policy enforced.
 * The ONLY renderer→main bridge is the preload's `window.api` (contextBridge).
 */
function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    ...WINDOW_DEFAULTS,
    show: false, // reveal only once the first paint is ready (avoids white flash)
    webPreferences: {
      // Preload is emitted by electron-vite as CommonJS `out/preload/index.cjs`
      // (a sandboxed preload must be CJS; see electron.vite.config.ts). This file
      // runs from `out/main/index.js`, so the sibling `../preload/` resolves it in
      // both dev and prod.
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  window.once('ready-to-show', () => {
    const check = Menu.getApplicationMenu()?.getMenuItemById('checkForUpdates');
    if (check) check.enabled = true;
    window.show();
  });

  // Phase 5: on window focus, recompute merge-readiness checks for every workspace the
  // renderer has fetched (spec §5.5).
  window.on('focus', refreshChecksOnFocus);
  const resetNavigation = (): void => {
    linkRouter.reset();
    appContext?.notifications.view(null);
  };
  window.on('closed', resetNavigation);
  window.webContents.on(
    'did-start-navigation',
    (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) resetNavigation();
    },
  );

  if (isDev) {
    // Dev: load from the Vite dev server so HMR works. `rendererDevUrl` is defined
    // here because `isDev` is derived from it.
    void window.loadURL(rendererDevUrl as string);
  } else {
    // Prod: load the built renderer entry from disk (file: origin, locked by CSP).
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return window;
}

/**
 * Recompute merge-readiness checks for every workspace the renderer has fetched, on
 * window focus (spec §5.5). The tracked-id set is owned by `src/main/ipc/register.ts`
 * (populated by `checks:get`); each refresh is best-effort — a failure (no GitHub
 * account, a network error) is logged, never thrown. A no-op before the AppContext is
 * assembled.
 */
function refreshChecksOnFocus(): void {
  const ctx = appContext;
  if (!ctx) return;
  for (const workspaceId of focusRefreshWorkspaceIds()) {
    void ctx.checks
      .refresh(workspaceId)
      .catch((err) =>
        logger.error(
          `[focus-refresh] checks refresh for ${workspaceId} failed: ${String(err)}`,
        ),
      );
  }
}

// --- Deep link (spec §5.8) -------------------------------------------------

const linkRouter = new WorkspaceLinkRouter();

function handleDeepLink(url: string): void {
  logger.info(`[deep-link] received: ${url}`);
  const target = resolveDeepLink(url);
  if (target === null) {
    logger.warn(`[deep-link] unroutable, ignoring: ${url}`);
    return;
  }
  linkRouter.open(target, BrowserWindow.getAllWindows()[0], () => {
    if (appContext) createWindow();
  });
}

/** Pull the first `harness://` URL out of an argv array (Windows/Linux path). */
function findDeepLinkInArgv(argv: string[]): string | undefined {
  return argv.find((arg) => arg.startsWith(`${DEEP_LINK_SCHEME}://`));
}

// --- Application menu / keyboard shortcuts (spec §5.4) ---------------------

/** Broadcast a menu/accelerator action to every open renderer (`menu:action`). */
function emitMenuAction(actionId: string): void {
  emitAll(
    BrowserWindow.getAllWindows().map((w) => w.webContents),
    'menu:action',
    { actionId },
  );
}

/**
 * Build the application menu from the resolved keymap (`shortcuts.ts`). Standard
 * roles (app/edit) keep native copy-paste etc.; the View/Workspace submenus expose our
 * accelerated actions, each of which broadcasts a `menu:action` the renderer handles.
 *
 * We deliberately use MENU accelerators, not `globalShortcut`: these bindings (⌘T, ⌘K,
 * ⌘1…) must fire only while the app is focused — a `globalShortcut` would hijack them
 * system-wide from every other app. So there is nothing to `unregisterAll()` on quit.
 */
function buildAppMenu(actions: readonly ShortcutAction[]): Menu {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const item = (id: string): MenuItemConstructorOptions | null => {
    const a = byId.get(id);
    return a
      ? {
          label: a.label,
          accelerator: a.accelerator,
          click: () => emitMenuAction(a.id),
        }
      : null;
  };
  const workspaceItems = actions
    .filter((a) => a.id.startsWith('selectWorkspace:'))
    .map((a): MenuItemConstructorOptions => ({
      label: a.label,
      accelerator: a.accelerator,
      click: () => emitMenuAction(a.id),
    }));
  const nonNull = (
    items: (MenuItemConstructorOptions | null)[],
  ): MenuItemConstructorOptions[] =>
    items.filter((i): i is MenuItemConstructorOptions => i !== null);

  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [{ role: 'appMenu' } as MenuItemConstructorOptions]
      : []),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: nonNull([
        item('showDiff'),
        item('showTerminal'),
        { type: 'separator' },
        item('commandPalette'),
        item('openSettings'),
        { type: 'separator' },
        ...NATIVE_VIEW_ROLES.map((role): MenuItemConstructorOptions => ({
          role,
        })),
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ]),
    },
    {
      label: 'Workspace',
      submenu: nonNull([
        item('newWorkspace'),
        item('openPr'),
        item('archiveWorkspace'),
        { type: 'separator' },
        ...workspaceItems,
      ]),
    },
  ];
  const menu = Menu.buildFromTemplate(template);
  if (process.platform === 'darwin') {
    // Keep Electron's native application roles and insert just below About.
    menu.items[0].submenu?.insert(
      1,
      new MenuItem({
        id: 'checkForUpdates',
        label: 'Check for Updates…',
        enabled: false,
        click: () => emitMenuAction('checkForUpdates'),
      }),
    );
  }
  return menu;
}

// --- Lifecycle -------------------------------------------------------------

// Single-instance lock: a second launch (e.g. from a deep link) must forward to the
// running instance rather than spin up a duplicate. If we don't get the lock, quit.
// Playwright launches isolated app instances with throwaway user-data roots. They must
// not contend with a developer's already-running Harness process for the global lock,
// otherwise Electron exits cleanly before the first test window is created.
const isE2E = process.env['AGENTAPP_E2E'] === '1';

// Sentry's Electron native integration must initialize before the ready event. The
// bootstrap is a strict no-op unless crash reporting was explicitly persisted on a
// previous launch and a production DSN was embedded at build time.
bootstrapCrashReporting();
const gotSingleInstanceLock = isE2E || app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  // Register as the default handler for `harness://` so the OS routes deep links here.
  if (!isE2E) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);

  // macOS delivers deep links via `open-url` (fires even before `whenReady`).
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });

  // Windows/Linux deliver deep links as argv to the second launch, surfaced here.
  app.on('second-instance', (_event, argv) => {
    const url = findDeepLinkInArgv(argv);
    if (url !== undefined) {
      handleDeepLink(url);
    }
    // Focus the existing window so the second launch feels like it "did something".
    const [existing] = BrowserWindow.getAllWindows();
    if (existing) {
      if (existing.isMinimized()) {
        existing.restore();
      }
      existing.focus();
    }
  });

  void app.whenReady().then(async () => {
    // electron-builder embeds the production icon during packaging, but Electron's
    // development binary otherwise keeps its default Dock icon.
    if (process.platform === 'darwin' && !app.isPackaged && !isE2E) {
      app.dock?.setIcon(join(app.getAppPath(), 'build', 'icon.png'));
    }

    // Order matters: CSP + IPC must be in place BEFORE the window loads content that
    // will call `app:ping` / DB IPC on mount.
    installCsp();

    const ctx = await createAppContext();
    appContext = ctx;
    const chats = createChatOperations(
      ctx,
      chatHub((frame) =>
        emitAll(
          BrowserWindow.getAllWindows().map((w) => w.webContents),
          'control:chatFrame',
          frame,
        ),
      ),
      (workspaceId) =>
        emitAll(
          BrowserWindow.getAllWindows().map((w) => w.webContents),
          'control:contextsChanged',
          { workspaceId },
        ),
    );
    const detachObserver = ctx.harness.observeTurns((event) => {
      if (event.type !== 'terminal')
        controlMonitor.publish('session', event.turnId, event);
      if (event.type !== 'activity')
        controlMonitor.publish('workspace', event.workspaceId, event);
    });
    const control =
      process.platform === 'darwin' &&
      app.isPackaged &&
      !isE2E &&
      !process.env['AGENTAPP_USER_DATA']
        ? desktopControl(
            controlProjects(
              ctx,
              (id, check) => removeInactiveProject(ctx, id, check),
              nextProjectDirectoryName,
              () =>
                emitAll(
                  BrowserWindow.getAllWindows().map((w) => w.webContents),
                  'control:projectsChanged',
                  null,
                ),
            ),
            () =>
              appContext
                ? (BrowserWindow.getFocusedWindow() ??
                  BrowserWindow.getAllWindows()[0] ??
                  createWindow())
                : undefined,
            {
              scripts: controlScripts(ctx, settingsForProject),
              chats,
              actions: createSessionOperations(ctx),
              batches: desktopBatches(ctx),
              questions: createQuestionOperations(ctx, chats),
              monitor: controlMonitor,
              snapshot: async (scope, key, ids, check) => {
                if (scope === 'workspace') {
                  const ws = await ctx.workspaces.get(key);
                  if (!ws) throw new Error('not_found');
                  check(ws.projectId);
                  return { workspaceId: key, status: ws.status };
                }
                return sessionSnapshot(ctx, key, ids, check);
              },
              workspaces: controlWorkspaces(ctx, (workspaceId) =>
                linkRouter.open(
                  { workspaceId },
                  BrowserWindow.getAllWindows()[0],
                  () => {
                    if (appContext) createWindow();
                  },
                ),
              ),
              onStage: (event) =>
                emitAll(
                  BrowserWindow.getAllWindows().map((w) => w.webContents),
                  'control:workspaceProgress',
                  event,
                ),
            },
          )
        : undefined;
    registerShutdown(
      app,
      async () => {
        appContext = undefined;
        detachObserver();
        control?.close();
        await shutdown(ctx);
      },
      (err) =>
        logger.error(
          `[shutdown] teardown failed: ${sanitizeErrorMessage(err)}`,
        ),
    );
    registerIpc(
      ctx,
      (sender) => {
        linkRouter.ready((target) => emitAll([sender], 'nav:deepLink', target));
      },
      control,
    );
    await control
      ?.start()
      .catch(() => logger.warn('[startup] CLI unavailable'));
    logger.info('[startup] IPC registered');

    await ctx.metaHarness.recover().catch((err) => {
      logger.error(
        `[startup] meta-run recovery failed: ${sanitizeErrorMessage(err)}`,
      );
      return [];
    });

    // Quit can begin while startup recovery is awaiting I/O.
    if (!appContext) return;

    // Phase 12: reconcile scheduled tasks at boot (overdue → missed), then start the tick
    // loop. Fire-and-forget; a failure is logged inside the service and never blocks boot.
    void ctx.scheduler
      .start()
      .catch((err) =>
        logger.error(`[startup] scheduler start failed: ${String(err)}`),
      );

    if (!BrowserWindow.getAllWindows().length) createWindow();
    logger.info('[startup] window created');
    ctx.telemetry.capture('app launched');

    // Phase 6: install the application menu (accelerators broadcast `menu:action`).
    // Overrides would come from settings once a `[shortcuts]` section exists; today the
    // defaults are used. Menu accelerators need no quit teardown (see buildAppMenu).
    Menu.setApplicationMenu(buildAppMenu(resolveShortcuts()));
    logger.info('[startup] application menu installed');

    // Phase 6: best-effort update check on launch. No-op on the descoped (unsupported)
    // path; a failure is logged inside the service and never blocks startup.
    void ctx.updater.checkOnLaunch();

    // macOS: re-create a window when the dock icon is clicked with none open.
    app.on('activate', () => {
      if (appContext && BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  // Standard macOS behavior: keep the app alive when all windows close (the user
  // re-opens via the dock); quit on other platforms.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    } else {
      // The update dialog is hosted by the renderer.
      const check =
        Menu.getApplicationMenu()?.getMenuItemById('checkForUpdates');
      if (check) check.enabled = false;
    }
  });
}

// Keep the database open while turns finalize and services flush their work.
async function shutdown(ctx: AppContext): Promise<void> {
  // Phase 4: stop every diff status monitor so timers don't outlive the app.
  try {
    ctx.diff.stopAll();
  } catch (err) {
    logger.error(`[shutdown] diff monitor teardown failed: ${String(err)}`);
  }
  // Phase 6: stop the settings hot-reload watcher (its own chokidar handle).
  try {
    ctx.settings.stopWatching();
  } catch (err) {
    logger.error(`[shutdown] settings watcher teardown failed: ${String(err)}`);
  }
  // Phase 6: detach auto-updater listeners (no-op on the descoped path).
  try {
    ctx.updater.dispose();
  } catch (err) {
    logger.error(`[shutdown] updater teardown failed: ${String(err)}`);
  }
  // Phase 12: stop the scheduler tick loop. In-flight scheduler turns are interrupted by
  // the `harness.quitAll()` below; their stale `running` rows are fixed on next boot's
  // reconcile.
  try {
    ctx.scheduler.stop();
  } catch (err) {
    logger.error(`[shutdown] scheduler teardown failed: ${String(err)}`);
  }
  async function stop(
    name: string,
    action: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await action();
    } catch (err) {
      logger.error(
        `[shutdown] ${name} teardown failed: ${sanitizeErrorMessage(err)}`,
      );
    }
  }

  // Interrupt agent turns before killing the remaining PTYs and script processes.
  await stop('agent registry', () => ctx.agents.stop());
  await stop('worker delegation', () => ctx.workerDelegation.shutdown());
  await stop('meta-harness', () => ctx.metaHarness.shutdown());
  await stop('harness', () => ctx.harness.quitAll());
  await stop('process', () => ctx.process.registry.killAll());
  await stop('observability', () => ctx.observability.shutdown());
  await stop('usage coach', () => ctx.usageCoach.shutdown());
  await stop('telemetry', () => ctx.telemetry.shutdown());
  logger.info('[shutdown] agents interrupted + process trees torn down');

  const reset = consumeDevelopmentResetRequest();
  await stop('database', () => ctx.db.destroy());
  if (reset) {
    await stop('development reset', async () => {
      const managedProjects = join(rootDirectory(), 'projects');
      await session.defaultSession.clearStorageData();
      await rm(managedProjects, { recursive: true, force: true });
      await rm(app.getPath('userData'), { recursive: true, force: true });
    });
  }
}
