import type { AppContext } from '../context';
import { ProjectsRepo } from '../db/repos/projects';
import type { BatchOptions } from './batches';
import { batchCheckoutWarnings, preflightBatchCheckout } from './batchCheckout';
import { createBatchChild } from './batchChild';
import { controlWorkspaces } from './workspaces';
import { sessionSnapshot } from './sessionOps';

export function desktopBatches(ctx: AppContext): Omit<BatchOptions, 'dir'> {
  const workspaces = controlWorkspaces(ctx, () => {});
  return {
    cap: process.env.HARNESS_BATCH_CONCURRENCY === '1' ? 1 : 2,
    child: createBatchChild(ctx),
    warnings: (items) => batchCheckoutWarnings(ctx, items),
    async validateProjects(ids) {
      if (process.platform !== 'darwin')
        throw new Error('unsupported_capability');
      const projects = new ProjectsRepo(ctx.db);
      for (const id of ids)
        if (!(await projects.getById(id))) throw new Error('not_found');
    },
    async createWorkspace(item, check, checkpoint, approve) {
      const result = await workspaces(
        'workspace.create',
        { projectId: item.projectId, ...item.source, setup: [] },
        check,
        async (detail) => {
          if (!(await approve(detail))) throw new Error('denied');
        },
        () => {},
        false,
        checkpoint,
        check,
        preflightBatchCheckout,
      );
      if (
        !('workspaceId' in result) ||
        ['needs_attention', 'archived'].includes(result.status)
      )
        throw new Error('conflict');
      return result.workspaceId;
    },
    async answered(turnId, projectId) {
      const saved = await resolveAnswers(ctx, turnId, projectId);
      if (saved.status === 'failed') return 'failed';
      if (saved.status === 'running') return false;
      if (saved.turnId === turnId) {
        // Only the latest question is claimable. An unrelated manual turn can
        // displace it, but can never count as an answer to the original task.
        if (
          saved.status === 'needs_input' ||
          (saved.chatId &&
            ctx.harness.isContextActive(saved.workspaceId, saved.chatId))
        )
          return false;
        return 'failed';
      }
      if (saved.questionId)
        return { turnId: saved.turnId, questionId: saved.questionId };
      return saved.status === 'completed';
    },
    async recover(turnId, projectId) {
      const saved = await resolveAnswers(ctx, turnId, projectId);
      if (saved.status === 'running') throw new Error('conflict');
      return {
        ...saved,
        costMicros: 'usage' in saved ? saved.usage?.costMicros : undefined,
      };
    },
  };
}

// A claimed answer can itself produce a question. Walk only the original chat.
export async function resolveAnswers(
  ctx: AppContext,
  turnId: string,
  projectId: string,
) {
  const first = await sessionSnapshot(ctx, turnId, [projectId]);
  let current = first;
  for (let hop = 0; hop < 64; hop++) {
    const answer = await ctx.db
      .selectFrom('question_answers')
      .select('follow_up_turn_id')
      .where('source_turn_id', '=', current.turnId)
      .executeTakeFirst();
    if (!answer) {
      // sessionSnapshot reports only claimable questions. A nested question
      // can be displaced before the first resume, including across restarts.
      if (current.status === 'completed' && current.chatId) {
        const unclaimed = await ctx.db
          .selectFrom('events')
          .select('id')
          .where('turn_id', '=', current.turnId)
          .where('kind', '=', 'question_request')
          .executeTakeFirst();
        if (unclaimed)
          return {
            ...current,
            status: ctx.harness.isContextActive(
              current.workspaceId,
              current.chatId,
            )
              ? 'running'
              : 'failed',
          };
      }
      if (
        current.turnId !== turnId &&
        ['failed', 'error', 'cancelled', 'aborted', 'interrupted'].includes(
          current.status,
        )
      )
        return { ...current, status: 'failed' };
      return current;
    }
    if (!first.chatId) throw new Error('conflict');
    if (!answer.follow_up_turn_id) {
      // Keep the original one-shot claim closed. A new batch attempt must be approved.
      return {
        ...current,
        status: ctx.harness.isContextActive(first.workspaceId, first.chatId)
          ? 'running'
          : 'failed',
      };
    }
    current = await sessionSnapshot(ctx, answer.follow_up_turn_id, [projectId]);
    if (
      current.chatId !== first.chatId ||
      current.workspaceId !== first.workspaceId
    )
      throw new Error('conflict');
  }
  throw new Error('conflict');
}
