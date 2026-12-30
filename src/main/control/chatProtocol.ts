import { z } from 'zod';

const clean = (limit: number) =>
  z
    .string()
    .min(1)
    .max(limit)
    .refine((s) => s.trim() !== '' && !/[\p{Cc}\p{Cf}]/u.test(s));
const id = clean(128);
const name = clean(120);
const provider = { agent: clean(200).optional(), model: clean(200).optional() };
const selected = z.object({ chatId: id }).strict();
const workspace = z.object({ workspaceId: id }).strict();
export const chatMethods = {
  'chat.list': workspace,
  'chat.create': workspace.extend({ name: name.optional(), ...provider }),
  'chat.get': selected,
  'chat.rename': selected.extend({ name }),
  'chat.close': selected,
  'chat.fork': selected.extend({ turnId: id, name: name.optional() }),
  'chat.send': selected.extend({
    ...provider,
    message: z
      .string()
      .refine(
        (s) =>
          !!s.trim() &&
          !/\p{Cc}/u.test(s.replace(/[\r\n\t]/g, '')) &&
          !s.trimStart().startsWith('/') &&
          Buffer.byteLength(s) <= 65536,
      ),
  }),
  'chat.history': selected.extend({
    last: z.number().int().min(1).max(100),
    cursor: clean(512).optional(),
  }),
  'session.status': z.object({ turnId: id }).strict(),
};
export const chatResult = selected.extend({
  workspaceId: id,
  name: z.string(),
  resumed: z.boolean(),
  agent: z.string().optional(),
  model: z.string().optional(),
});
export const accepted = z.object({ turnId: id }).strict();
export const chatResponses = {
  'chat.list': z.object({ chats: z.array(chatResult) }),
  'session.status': accepted.extend({
    chatId: id.optional(),
    questionId: clean(180).optional(),
    workspaceId: id,
    status: id,
  }),
  'chat.history': z.object({
    turns: z
      .array(
        accepted.extend({
          user: z.string(),
          assistant: z.string(),
          status: id,
        }),
      )
      .max(100),
    nextCursor: clean(512).optional(),
  }),
  'chat.get': chatResult,
  'chat.send': accepted,
  'chat.create': chatResult,
  'chat.rename': chatResult,
  'chat.close': chatResult,
  'chat.fork': chatResult,
};
