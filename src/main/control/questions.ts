import { formatQuestionAnswers } from '@shared/questionAnswers';
import type { AppContext } from '../context';
import { ChatContextsRepo } from '../db/repos/chatContexts';
import { TurnsRepo } from '../db/repos/turns';
import { pendingGroup } from '../harness/questionClaims';
import type { createChatOperations } from './chats';
import { questionMethods } from './questionsProtocol';

export async function pendingQuestionId(
  ctx: AppContext,
  turnId: string,
): Promise<string | undefined> {
  const turn = await new TurnsRepo(ctx.db).visibleChatTurn(turnId);
  if (!turn?.contextId) return;
  const group = await pendingGroup(
    ctx,
    turn.workspaceId,
    turn.contextId,
    false,
  );
  return group?.turnId === turnId ? group.questionId : undefined;
}

export function createQuestionOperations(
  ctx: AppContext,
  chatOps: ReturnType<typeof createChatOperations>,
) {
  return async (
    method: string,
    params: Record<string, unknown>,
    projectIds: string[],
    approve: (detail: string) => Promise<boolean>,
    check: (projectId?: string) => void = () => {},
  ) => {
    if (!Object.hasOwn(questionMethods, method))
      throw new Error('invalid_input');
    const result =
      questionMethods[method as keyof typeof questionMethods].safeParse(params);
    if (!result.success) throw new Error('invalid_input');
    const request = result.data;
    const source =
      'questionId' in request
        ? await new TurnsRepo(ctx.db).visibleChatTurn(
            request.questionId.split('.')[1]!,
          )
        : null;
    const chatId = 'chatId' in request ? request.chatId : source?.contextId;
    if (!chatId) throw new Error('not_found');
    const chat = await new ChatContextsRepo(ctx.db).get(chatId);
    if (!chat || (source && source.workspaceId !== chat.workspaceId))
      throw new Error('not_found');
    const ws = await ctx.workspaces.get(chat.workspaceId);
    if (!ws || ws.status === 'archived') throw new Error('not_found');
    if (!projectIds.includes(ws.projectId)) throw new Error('denied');
    check(ws.projectId);
    const group = await pendingGroup(
      ctx,
      ws.id,
      chatId,
      request.includeInferred === true,
    );
    check();
    if ('chatId' in request) return { questions: group ? [group] : [] };
    if (!group || group.questionId !== request.questionId)
      throw new Error('conflict');
    const message = formatQuestionAnswers(group.items, request.answers);
    if (!message) throw new Error('invalid_input');
    return chatOps(
      'chat.send',
      { chatId, message },
      projectIds,
      approve,
      check,
      group,
    );
  };
}
