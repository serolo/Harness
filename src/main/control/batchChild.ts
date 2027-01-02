import { lstatSync, realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { BrowserWindow, app } from 'electron';
import { AppError } from '@shared/errors';
import type { AgentEvent } from '@shared/harness';
import type { StreamSink } from '@shared/ipc';
import type { AppContext } from '../context';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { ProjectsRepo } from '../db/repos/projects';
import { TurnsRepo } from '../db/repos/turns';
import {
  assertBatchConfigAbsent,
  batchGuard,
  batchQuestionInstruction,
  type BatchTurn,
} from '../harness/batchPolicy';
import { emitAll } from '../ipc/events';
import { cliControlDir, worktreesDir } from '../paths';
import type { BatchChild } from './batches';
import { chatHub } from './chatHub';
import { pendingQuestionId } from './questions';

function conflict(): never {
  throw new Error('conflict');
}
function windows() {
  return BrowserWindow.getAllWindows().map((w) => w.webContents);
}

export function createBatchChild(ctx: AppContext): BatchChild {
  const chats = new ChatContextsRepo(ctx.db);
  const turns = new TurnsRepo(ctx.db);
  const projects = new ProjectsRepo(ctx.db);
  const stream = chatHub((frame) =>
    emitAll(windows(), 'control:chatFrame', frame),
  );
  return async (input) => {
    const {
      workspaceId,
      projectId,
      attemptId,
      signal,
      access,
      instructions,
      checkpoint,
    } = input;
    const check = () => {
      signal.throwIfAborted();
      input.check();
    };
    check();
    if (access !== 'read-only' && access !== 'workspace-write') conflict();
    const cwd = (await ctx.workspaces.get(workspaceId))?.worktreePath;
    if (!cwd) conflict();
    check();
    const release = ctx.metaHarness.claimBatchChild(
      workspaceId,
      attemptId,
      cwd,
    );
    try {
      const ws = await ctx.workspaces.get(workspaceId);
      const project = await projects.getById(projectId);
      if (
        !project ||
        !ws ||
        ws.projectId !== projectId ||
        (ws.status !== 'idle' &&
          !(input.chatId && ws.status === 'needs_attention')) ||
        ws.archivedAt != null ||
        ws.location === 'project' ||
        ws.worktreePath !== cwd
      )
        conflict();
      const root = realpathSync(ws.worktreePath);
      if (
        dirname(root) !== realpathSync(worktreesDir(project.directoryName)) ||
        !lstatSync(join(root, '.git')).isFile() ||
        [cliControlDir(), app.getPath('userData'), project.repoPath].some(
          (path) => {
            const target = realpathSync(path);
            return target === root || target.startsWith(root + sep);
          },
        )
      )
        conflict();
      check();
      assertBatchConfigAbsent(root);
      const chat = input.chatId
        ? await chats.get(input.chatId)
        : await chats.create({
            workspaceId,
            label: 'Batch task',
            initialHarness: 'codex',
          });
      if (
        !chat ||
        chat.workspaceId !== workspaceId ||
        chat.initialHarness !== 'codex' ||
        chat.initialSessionId ||
        chat.forkSession
      )
        conflict();
      const chatId = chat.id;
      checkpoint({ chatId });
      emitAll(windows(), 'control:contextsChanged', { workspaceId });
      check();
      const opts: BatchTurn = await ctx.turnPreparation.prepareTurn(
        ws,
        {
          workspaceDir: root,
          prompt: instructions + '\n\n' + batchQuestionInstruction,
          displayPrompt: instructions,
          attachments: [],
          mode: 'default',
          mcpConfig: [],
          permissionPolicy: {},
          readOnlyMode: access === 'read-only',
          scopedWriteMode: access === 'workspace-write',
          metaRunId: attemptId,
        },
        'batch-child',
        'codex',
      );
      let turnId: string | undefined;
      const frames = stream(workspaceId, chatId, instructions);
      let finish!: () => void;
      const terminal = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const sink: StreamSink<AgentEvent> = {
        push(event) {
          if (event.kind === 'turn_end' || event.kind === 'error') finish();
          frames.push({ kind: 'event', event });
        },
        end: finish,
        error: finish,
      };
      // This guard is invoked by the adapter before any launch and again after
      // asynchronous executable resolution and permission negotiation.
      opts[batchGuard] = () => {
        if (!turnId) {
          turnId = ctx.harness.turnIdForSink(sink);
          if (!turnId) conflict();
          checkpoint({ chatId, turnId });
          frames.push({
            kind: 'started',
            turnId,
            sessionId: '',
            mode: 'default',
          });
        }
        check();
        if (
          ctx.harness.getContextActiveTurnId(workspaceId, chatId) !== turnId ||
          realpathSync(ws.worktreePath!) !== root
        )
          conflict();
      };
      const interrupt = () => {
        if (
          !turnId ||
          ctx.harness.getContextActiveTurnId(workspaceId, chatId) !== turnId
        )
          return;
        void ctx.harness
          .forceInterruptContext(workspaceId, chatId)
          .catch(() => {
            /* Supervisor enforces its stop deadline. */
          });
      };
      let completed = false;
      try {
        check();
        if ((await chats.get(chatId))?.workspaceId !== workspaceId) conflict();
        check();
        signal.addEventListener('abort', interrupt, { once: true });
        await ctx.harness.startContextTurn(
          workspaceId,
          chatId,
          opts,
          sink,
          'codex',
        );
        ctx.harness.takeStartedTurnId(workspaceId, chatId);
        if (!turnId) conflict();
        await terminal;
        await ctx.harness.waitForFinalization(turnId);
        const turn = await turns.visibleChatTurn(turnId);
        if (
          !turn ||
          turn.workspaceId !== workspaceId ||
          turn.contextId !== chatId ||
          turn.status !== 'completed' ||
          turn.harness !== 'codex'
        )
          throw new Error('execution_failed');
        const questionId = await pendingQuestionId(ctx, turnId);
        check();
        completed = true;
        return {
          chatId,
          turnId,
          questionId,
          costMicros: turn.costMicros ?? undefined,
        };
      } finally {
        signal.removeEventListener('abort', interrupt);
        if (!turnId) ctx.turnPreparation.discard(opts);
        if (completed) frames.end();
        else
          frames.error(new AppError('harness', 'Batch task did not complete'));
      }
    } finally {
      release();
    }
  };
}
