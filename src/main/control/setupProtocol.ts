import { z } from 'zod';

export const text = z
  .string()
  .min(1)
  .max(4096)
  .refine((s) => s.trim() !== '' && !/[\p{Cc}\p{Cf}]/u.test(s));
export const projectId = text.refine((s) => s.length <= 128);
export const setupName = projectId;
export const setupScripts = z
  .object({
    projectId,
    rejectedLayer: z.boolean().optional(),
    defaultSetup: z.enum(['none', 'configured', 'invalid']),
    scripts: z.array(
      z
        .object({
          name: setupName.nullable(),
          status: z.enum(['available', 'ambiguous', 'invalid']),
        })
        .strict(),
    ),
  })
  .strict();
