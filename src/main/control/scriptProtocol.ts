import { z } from 'zod';

const clean = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !!s.trim() && !/[\p{Cc}\p{Cf}]/u.test(s));
const target = z
  .object({ projectId: clean(128), workspaceId: clean(128) })
  .strict();
const executionId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const actionId = clean(512);
export const scriptMethods = {
  'script.list': target,
  'script.executions': target,
  'script.start': target.extend({ actionId }),
  'script.stop': target.extend({ executionId }),
  'script.stopAll': target,
};
export const scriptResult = z
  .object({ executionIds: z.array(executionId).max(16384) })
  .strict();
export const scriptAction = z.object({ actionId, name: clean(512) }).strict();
export const scriptGroup = scriptAction.extend({ members: z.array(actionId) });
export const scriptResponses = {
  'script.list': z
    .object({
      actions: z.array(scriptAction),
      groups: z.array(scriptGroup),
    })
    .strict(),
  'script.executions': z
    .object({
      executions: z.array(
        scriptAction.extend({
          executionId,
          status: z.enum(['running', 'exited', 'failed', 'stopped']),
          exitCode: z.number().int().nullable(),
        }),
      ),
    })
    .strict(),
  'script.start': scriptResult,
  'script.stop': scriptResult,
  'script.stopAll': scriptResult,
};
