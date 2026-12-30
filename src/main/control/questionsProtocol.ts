import { z } from 'zod';

const id = z.string().min(1).max(128);
const includeInferred = z.boolean().optional();
const questionId = z.string().regex(/^q1\.[\w:-]{1,128}\.[a-f0-9]{32}$/);
const answer = z.union([
  z
    .object({
      choices: z.array(z.number().int().min(0).max(31)).min(1).max(32),
    })
    .strict(),
  z.object({ text: z.string().min(1).max(4096) }).strict(),
]);
export const questionMethods = {
  'question.list': z.object({ chatId: id, includeInferred }).strict(),
  'question.answer': z
    .object({
      questionId,
      answers: z.array(answer).min(1).max(32),
      includeInferred,
    })
    .strict(),
};
const field = z.string().min(1).max(4096);
export const questionGroup = z.object({
  questionId,
  turnId: id,
  chatId: id,
  inferred: z.boolean(),
  items: z
    .array(
      z.object({
        header: field.optional(),
        question: field,
        multiSelect: z.boolean(),
        options: z
          .array(z.object({ label: field, description: field.optional() }))
          .max(32),
      }),
    )
    .min(1)
    .max(32),
});
export const questionResponses = {
  'question.list': z.object({ questions: z.array(questionGroup).max(1) }),
  'question.answer': z.object({ turnId: id }),
};
