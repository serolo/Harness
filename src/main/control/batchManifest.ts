import { createHash } from 'node:crypto';
import { z } from 'zod';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const ref = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/)
  .refine(
    (v) =>
      !v.includes('..') &&
      !v.endsWith('.') &&
      v
        .split('/')
        .every(
          (part) => part && !part.startsWith('.') && !part.endsWith('.lock'),
        ),
  );
const source = z.union([
  z
    .object({
      jira: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}-[1-9][0-9]{0,9}$/),
    })
    .strict(),
  z.object({ base: ref, branch: ref }).strict(),
  z.object({ pr: z.number().int().positive().max(2147483647) }).strict(),
]);
const item = z
  .object({
    id,
    projectId: z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/),
    source,
    provider: z.literal('codex'),
    instructions: z
      .string()
      .min(1)
      .max(4096)
      .refine(
        (s) =>
          !!s.trim() &&
          !s.trimStart().startsWith('/') &&
          !/[\p{Cc}\p{Cf}]/u.test(s.replace(/[\n\t\r]/g, '')),
      ),
    dependsOn: z.array(id).max(8).default([]),
    access: z.enum(['read-only', 'workspace-write']).default('read-only'),
  })
  .strict();
export type BatchItem = z.infer<typeof item>;
export const manifestSchema = z
  .object({
    items: z.array(item).min(1).max(16),
    concurrency: z.number().int().min(1).max(2).default(2),
    timeoutSeconds: z.number().int().min(10).max(3600).default(600),
    maxTurns: z.number().int().min(1).max(64).default(32),
    failurePolicy: z.enum(['continue', 'fail-fast']).default('continue'),
  })
  .strict()
  .refine(({ items, maxTurns }) => {
    if (maxTurns < items.length) return false;
    const nodes = new Map(items.map((i) => [i.id, i]));
    const targets = new Set<string>();
    const edges = new Map<string, number>();
    for (const i of items) {
      const s = i.source;
      const branch =
        'jira' in s ? 'jira:' + s.jira : 'pr' in s ? 'pr-' + s.pr : s.branch;
      const key = i.projectId + '/' + branch.toLowerCase();
      if (targets.has(key) || new Set(i.dependsOn).size !== i.dependsOn.length)
        return false;
      targets.add(key);
      for (const dep of i.dependsOn) {
        const count = (edges.get(dep) ?? 0) + 1;
        if (count > 8) return false;
        edges.set(dep, count);
      }
    }
    const done = new Set<string>();
    const visiting = new Set<string>();
    function visit(key: string): boolean {
      if (done.has(key)) return true;
      const node = nodes.get(key);
      if (!node || visiting.has(key)) return false;
      visiting.add(key);
      if (!node.dependsOn.every(visit)) return false;
      visiting.delete(key);
      done.add(key);
      return true;
    }
    return nodes.size === items.length && items.every((i) => visit(i.id));
  });
export type Manifest = z.infer<typeof manifestSchema>;
export function digest(manifest: Manifest) {
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}
export const batchMethods = [
  'run.plan',
  'run.start',
  'run.status',
  'run.wait',
  'run.cancel',
  'run.resume',
  'run.retry',
] as const;
