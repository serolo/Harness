import { createHash } from 'node:crypto';
import { conversationalQuestions } from '@shared/questionAnswers';
import { questionGroup } from '../control/questionsProtocol';
import type { AppContext } from '../context';
import { AppError } from '../error';
import { TurnsRepo } from '../db/repos/turns';
import { EventsRepo } from '../db/repos/events';

export async function pendingGroup(
  ctx: AppContext,
  workspaceId: string,
  chatId: string,
  includeInferred: boolean,
  audience: 'desktop' | 'automation' = 'automation',
) {
  const [source] = await new TurnsRepo(ctx.db).chatPage(workspaceId, chatId, 1);
  if (
    !source ||
    source.status !== 'completed' ||
    ctx.harness.isContextActive(workspaceId, chatId)
  )
    return;
  const claimed = await ctx.db
    .selectFrom('question_answers')
    .select('question_id')
    .where('source_turn_id', '=', source.id)
    .executeTakeFirst();
  if (claimed) return;
  const events = await new EventsRepo(ctx.db).listByTurn(source.id);
  const group = conversationalQuestions(
    events.map((e) => e.event),
    includeInferred,
    audience,
  );
  if (!group) return;
  const items = group.questions.map((item) => ({
    question: item.question,
    header: item.header,
    multiSelect: item.multiSelect === true,
    options: item.options ?? [],
  }));
  const identity = JSON.stringify([chatId, source.id, group.inferred, items]);
  if (Buffer.byteLength(identity) > 128 * 1024) return;
  const digest = createHash('sha256')
    .update(identity)
    .digest('hex')
    .slice(0, 32);
  const result = questionGroup.safeParse({
    questionId: `q1.${source.id}.${digest}`,
    chatId,
    turnId: source.id,
    inferred: group.inferred,
    items,
  });
  return result.success ? result.data : undefined;
}

// Every transport reserves the same source before launching the follow-up.
// An ambiguous startup failure leaves a closed claim to avoid a second run.
export async function claimQuestion(
  ctx: AppContext,
  workspaceId: string,
  chatId: string,
  sourceId: string,
  expectedId?: string,
) {
  const group = await pendingGroup(
    ctx,
    workspaceId,
    chatId,
    true,
    expectedId ? 'automation' : 'desktop',
  );
  if (
    !group ||
    group.turnId !== sourceId ||
    (expectedId && group.questionId !== expectedId)
  )
    throw new AppError('conflict', 'This question is no longer current.');
  // Test "still latest" and insert in one statement. A different message may
  // have arrived during question recovery or while the confirmation was open.
  const claim = await ctx.db
    .insertInto('question_answers')
    .columns(['source_turn_id', 'question_id'])
    .expression((eb) =>
      eb
        .selectFrom('turns')
        .select([
          'id as source_turn_id',
          eb.val(group.questionId).as('question_id'),
        ])
        .where('id', '=', sourceId)
        .where('status', '=', 'completed')
        .where(
          'id',
          '=',
          eb
            .selectFrom('turns')
            .select('id')
            .where('workspace_id', '=', workspaceId)
            .where('context_id', '=', chatId)
            .where('reverted_at', 'is', null)
            .orderBy('idx', 'desc')
            .limit(1),
        ),
    )
    .onConflict((c) => c.doNothing())
    .executeTakeFirst();
  if (claim.numInsertedOrUpdatedRows !== 1n)
    throw new AppError('conflict', 'This question has already been answered.');
  return group.questionId;
}

export async function recordAnswer(
  ctx: AppContext,
  questionId: string,
  turnId: string,
) {
  await ctx.db
    .updateTable('question_answers')
    .set({ follow_up_turn_id: turnId })
    .where('question_id', '=', questionId)
    .execute();
}
