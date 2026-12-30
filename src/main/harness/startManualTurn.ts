import { dialog } from 'electron';
import type {
  AgentEvent,
  HarnessId,
  ReasoningEffort,
  StartTurnOpts,
} from '@shared/harness';
import type { StreamSink, TurnStartArg, TurnStreamChunk } from '@shared/ipc';
import type { ChatContextRecord } from '@shared/models';
import { MODEL_PATTERN } from '@shared/tasks';
import { AppError } from '../error';
import type { AppContext } from '../context';
import { batchOwnsChat } from '../control/batchOwnership';
import { TurnsRepo } from '../db/repos/turns';
import { claimQuestion, recordAnswer } from './questionClaims';
import { ChatContextsRepo } from '../db/repos/chatContexts';

const REASONING_EFFORTS = new Set<ReasoningEffort>([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);

export function assertTaskEffort(
  effort: unknown,
): asserts effort is ReasoningEffort {
  if (!REASONING_EFFORTS.has(effort as ReasoningEffort)) {
    throw new AppError(
      'invalid_input',
      'effort must be low|medium|high|xhigh|max',
    );
  }
}

export function assertTaskModel(model: unknown): asserts model is string {
  if (typeof model !== 'string' || !MODEL_PATTERN.test(model)) {
    throw new AppError('invalid_input', 'invalid model');
  }
}

// A provider session is scoped to its owning tab. A stale renderer must
// explicitly start fresh rather than resume another provider's session.
async function checkResume(
  ctx: AppContext,
  context: ChatContextRecord,
  sessionId: string,
  harness: HarnessId,
  fallback: HarnessId,
) {
  const [latest] = await new TurnsRepo(ctx.db).chatPage(
    context.workspaceId,
    context.id,
    1,
  );
  const saved = latest ? latest.sessionId : context.initialSessionId;
  const owner = latest?.harness ?? context.initialHarness ?? fallback;
  if (saved !== sessionId || harness !== owner)
    throw new AppError(
      'conflict',
      'The chat session or its provider changed. Reload the chat before continuing.',
    );
}

// A batch owns its entire dedicated chat, including nested answers. Never rely
// on the caller supplying a question ID or on the CLI's ordinary send consent.
async function confirmBatchHandoff(
  workspaceId: string,
  chatId: string,
  provider: HarnessId,
  external: boolean,
) {
  const result = await dialog.showMessageBox({
    type: 'warning',
    message: 'Continue this batch chat outside the batch?',
    detail: [
      `This ${external ? 'external' : 'Desktop'} request starts a manual ${provider} turn with project permissions.`,
      'Batch isolation ends for this turn. Project settings may permit file changes, network access, MCP tools and delegation.',
      'Batch time, turn and concurrency limits do not apply. Cancelling the batch will not stop this turn. Use Stop in the chat.',
      `Workspace ${workspaceId}\nChat ${chatId}`,
    ].join('\n\n'),
    buttons: ['Cancel', 'Start manual turn'],
    defaultId: 0,
    cancelId: 0,
  });
  if (result.response !== 1) {
    if (external) throw new Error('denied');
    throw new AppError('conflict', 'Manual turn cancelled.');
  }
}

/** Shared manual submission boundary. The sink belongs to the caller and outlives
 * acceptance. Even providers which exit during startup publish started first. */
export async function startManualTurn(
  arg: TurnStartArg,
  ctx: AppContext,
  sink: StreamSink<TurnStreamChunk>,
  guard?: { revalidate(): Promise<void>; check(): void; questionId?: string },
): Promise<string> {
  let preparedOpts: StartTurnOpts | undefined;
  let turnAccepted = false;
  try {
    // Validate + narrow the untrusted payload before acting.
    if (typeof arg.workspaceId !== 'string' || arg.workspaceId === '') {
      throw new AppError('invalid_input', 'workspaceId is required');
    }
    if (typeof arg.prompt !== 'string' || arg.prompt.trim() === '') {
      throw new AppError('invalid_input', 'prompt is required');
    }
    if (
      arg.displayPrompt !== undefined &&
      (typeof arg.displayPrompt !== 'string' || arg.displayPrompt.trim() === '')
    ) {
      throw new AppError('invalid_input', 'displayPrompt must be a string');
    }
    const attachments = Array.isArray(arg.attachments) ? arg.attachments : [];
    if (arg.model !== undefined) assertTaskModel(arg.model);
    if (arg.effort !== undefined) assertTaskEffort(arg.effort);

    const workspace = await ctx.workspaces.get(arg.workspaceId);
    if (!workspace) {
      throw new AppError('not_found', 'workspace not found', {
        workspaceId: arg.workspaceId,
      });
    }
    if (!workspace.worktreePath) {
      throw new AppError('conflict', 'workspace has no worktree (archived?)', {
        workspaceId: arg.workspaceId,
      });
    }
    await ctx.metaHarness.assertWorkspaceAvailable(arg.workspaceId);

    let harnessOverride =
      typeof arg.harness === 'string' ? (arg.harness as HarnessId) : undefined;
    if (
      harnessOverride !== undefined &&
      !['claude_code', 'codex', 'cursor'].includes(harnessOverride)
    ) {
      throw new AppError('invalid_input', 'unknown harness', {
        harness: harnessOverride,
      });
    }

    if (arg.forkSession !== undefined && typeof arg.forkSession !== 'boolean') {
      throw new AppError('invalid_input', 'forkSession must be a boolean');
    }
    let selectedHarness = harnessOverride ?? workspace.harness;
    let selectedModel = arg.model;
    const hasExplicitSession = Object.prototype.hasOwnProperty.call(
      arg,
      'sessionId',
    );
    let sessionId = hasExplicitSession
      ? typeof arg.sessionId === 'string' && arg.sessionId !== ''
        ? arg.sessionId
        : undefined
      : !arg.contextId &&
          (harnessOverride === undefined ||
            harnessOverride === workspace.harness)
        ? await ctx.recorder.latestSessionId(arg.workspaceId)
        : undefined;
    // Owning chat tab. NEVER trusted as given: an id from the renderer is only
    // accepted once it resolves to a real row belonging to THIS workspace, so a
    // turn can't be filed into another workspace's transcript. Omitted (or empty)
    // leaves the turn unowned — the task/scheduler path, which never sets it.
    let contextId: string | undefined;
    let forkSession = false;
    let forkSourceSessionId: string | undefined;
    if (typeof arg.contextId === 'string' && arg.contextId !== '') {
      const context = await new ChatContextsRepo(ctx.db).get(arg.contextId);
      if (!context || context.workspaceId !== arg.workspaceId) {
        throw new AppError('not_found', 'chat context not found', {
          contextId: arg.contextId,
          workspaceId: arg.workspaceId,
        });
      }
      contextId = context.id;
      if (context.forkSession === true) {
        if (
          !context.initialSessionId ||
          (context.initialHarness !== 'claude_code' &&
            context.initialHarness !== 'codex')
        ) {
          throw new AppError('conflict', 'fork seed is incomplete');
        }
        // The durable seed is authoritative. Never let a renderer swap the
        // provider/session/model that main captured from the source turn.
        sessionId = context.initialSessionId;
        harnessOverride = context.initialHarness;
        selectedHarness = context.initialHarness;
        selectedModel = context.initialModel ?? undefined;
        forkSession = true;
      } else if (arg.forkSession === true) {
        throw new AppError('conflict', 'chat context is not forkable');
      } else if (sessionId) {
        await checkResume(
          ctx,
          context,
          sessionId,
          selectedHarness,
          workspace.harness,
        );
      }
    }
    if (arg.forkSession === true && contextId === undefined) {
      throw new AppError('conflict', 'forking requires a chat context');
    }
    if (
      arg.questionSourceTurnId !== undefined &&
      (typeof arg.questionSourceTurnId !== 'string' ||
        !arg.questionSourceTurnId ||
        !contextId ||
        forkSession)
    )
      throw new AppError(
        'invalid_input',
        'Question answers require a manual chat and source turn.',
      );
    // Preparation can enable project integrations. Obtain explicit consent
    // before that work or any durable question claim, then recheck ownership.
    if (contextId && batchOwnsChat(contextId)) {
      guard?.check();
      await confirmBatchHandoff(
        arg.workspaceId,
        contextId,
        selectedHarness,
        !!guard,
      );
      await guard?.revalidate();
      const current = await new ChatContextsRepo(ctx.db).get(contextId);
      if (current?.workspaceId !== arg.workspaceId)
        throw new AppError('conflict', 'Batch chat is no longer available.');
      await ctx.metaHarness.assertWorkspaceAvailable(arg.workspaceId);
      guard?.check();
    }
    const opts = await ctx.turnPreparation.prepareTurn(
      workspace,
      {
        workspaceDir: workspace.worktreePath,
        displayPrompt: arg.displayPrompt ?? arg.prompt,
        prompt: arg.prompt,
        attachments,
        sessionId,
        mode: arg.mode,
        model: selectedModel,
        effort: arg.effort,
        contextId,
        forkSession,
      },
      'manual',
      selectedHarness,
    );
    preparedOpts = opts;

    // Buffer events until the `started` frame is sent (started-first guarantee).
    let started = false;
    const buffered: AgentEvent[] = [];
    let terminalBeforeStarted:
      { kind: 'end' } | { kind: 'error'; error: AppError } | undefined;
    const telemetryStartedAt = Date.now();
    let telemetryCompleted = false;
    const resolvedMode = opts.mode ?? 'default';
    const agentSink: StreamSink<AgentEvent> = {
      push: (event) => {
        if (!telemetryCompleted && event.kind === 'turn_end') {
          telemetryCompleted = true;
          ctx.telemetry.capture('turn completed', {
            harness: selectedHarness,
            mode: resolvedMode,
            outcome: 'completed',
            duration_ms: Date.now() - telemetryStartedAt,
          });
        } else if (!telemetryCompleted && event.kind === 'error') {
          telemetryCompleted = true;
          ctx.telemetry.capture('turn completed', {
            harness: selectedHarness,
            mode: resolvedMode,
            outcome: 'error',
            duration_ms: Date.now() - telemetryStartedAt,
          });
        }
        if (started) sink.push({ kind: 'event', event });
        else buffered.push(event);
      },
      end: () => {
        if (started) sink.end();
        else terminalBeforeStarted = { kind: 'end' };
      },
      error: (e) => {
        if (started) sink.error(e);
        else terminalBeforeStarted = { kind: 'error', error: e };
      },
    };

    // Revalidate immediately before the supervisor's synchronous reservation. A tab
    // may be confirmed closed while `prepareTurn` awaits project context; without
    // this second read that stale request could spawn a model behind the closed tab.
    // Fork contexts additionally use a conditional update as a durable one-shot
    // claim. Consumption happens before provider start, so a failed or retried
    // request can never branch from the source session a second time.
    await guard?.revalidate();
    if (contextId !== undefined) {
      const contexts = new ChatContextsRepo(ctx.db);
      if (forkSession) {
        const seed = await contexts.claimForkSeed(contextId, arg.workspaceId);
        if (!seed) {
          throw new AppError('conflict', 'fork seed was already consumed');
        }
        if (
          !seed.initialSessionId ||
          (seed.initialHarness !== 'claude_code' &&
            seed.initialHarness !== 'codex')
        ) {
          throw new AppError('conflict', 'fork seed is incomplete');
        }
        // The claimed record, rather than either renderer input or the earlier
        // planning read, is authoritative at the process-launch boundary.
        opts.sessionId = seed.initialSessionId;
        opts.model = seed.initialModel ?? undefined;
        opts.forkSession = true;
        forkSourceSessionId = seed.initialSessionId;
        harnessOverride = seed.initialHarness;
        selectedHarness = seed.initialHarness;
      } else {
        const currentContext = await contexts.get(contextId);
        if (!currentContext || currentContext.workspaceId !== arg.workspaceId) {
          throw new AppError('not_found', 'chat context not found', {
            contextId,
            workspaceId: arg.workspaceId,
          });
        }
        if (opts.sessionId)
          await checkResume(
            ctx,
            currentContext,
            opts.sessionId,
            selectedHarness,
            workspace.harness,
          );
      }
    }

    guard?.check();
    const questionId =
      arg.questionSourceTurnId && contextId
        ? await claimQuestion(
            ctx,
            arg.workspaceId,
            contextId,
            arg.questionSourceTurnId,
            guard?.questionId,
          )
        : undefined;
    guard?.check();
    const handle =
      contextId === undefined
        ? await ctx.harness.startTurn(
            arg.workspaceId,
            opts,
            agentSink,
            harnessOverride,
          )
        : await ctx.harness.startContextTurn(
            arg.workspaceId,
            contextId,
            opts,
            agentSink,
            harnessOverride,
          );
    ctx.telemetry.capture('turn started', {
      harness: selectedHarness,
      mode: resolvedMode,
    });
    turnAccepted = true;
    const turnId =
      contextId === undefined
        ? (ctx.harness.takeStartedTurnId?.(arg.workspaceId) ??
          ctx.harness.getActiveTurnId(arg.workspaceId) ??
          '')
        : (ctx.harness.takeStartedTurnId?.(arg.workspaceId, contextId) ??
          ctx.harness.getContextActiveTurnId(arg.workspaceId, contextId) ??
          '');
    sink.push({
      kind: 'started',
      turnId,
      // Adapters must replace a fork source with the child id, but keep the IPC
      // boundary fail-closed if an adapter ever echoes the branch point.
      sessionId:
        handle.sessionId === forkSourceSessionId ? '' : handle.sessionId,
      mode: opts.mode ?? 'default',
    });
    started = true;
    for (const event of buffered) {
      sink.push({ kind: 'event', event });
    }
    if (terminalBeforeStarted?.kind === 'error') {
      sink.error(terminalBeforeStarted.error);
    } else if (terminalBeforeStarted?.kind === 'end') {
      sink.end();
    }

    if (questionId && turnId) await recordAnswer(ctx, questionId, turnId);
    return turnId;
  } catch (error) {
    if (!turnAccepted) ctx.turnPreparation.discard(preparedOpts);
    throw error;
  }
}
