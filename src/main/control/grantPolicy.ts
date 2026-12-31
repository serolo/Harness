import { z } from 'zod';

export const grantScope = z.enum([
  'metadata',
  'register',
  'remove',
  'workspace',
  'setup',
  'archive',
  'chat',
  'history',
  'submit',
  'observe',
  'stop',
  'finish',
  'questions',
  'answer',
  'tasks',
  'run',
  'orchestrate',
  'scripts',
]);

// Explicit snapshots only. A future action must never inherit an old "allow all".
const action = z.enum([
  'project.add',
  'project.clone',
  'project.expand',
  'project.remove',
  'workspace.create',
  'workspace.setup',
  'workspace.open',
  'workspace.archive',
  'chat.create',
  'chat.rename',
  'chat.fork',
  'chat.close',
  'chat.send',
  'question.answer',
  'session.stop',
  'session.finish',
  'task.run',
  'script.start',
  'script.stop',
  'script.stopAll',
  'run.start',
  'run.retry',
  'run.resume',
  'run.cancel',
]);
type Action = z.infer<typeof action>;
const actionScope = {
  'project.add': 'register',
  'project.clone': 'register',
  'project.expand': 'register',
  'project.remove': 'remove',
  'workspace.create': 'workspace',
  'workspace.open': 'workspace',
  'workspace.archive': 'archive',
  'workspace.setup': 'setup',
  'chat.create': 'chat',
  'chat.rename': 'chat',
  'chat.fork': 'chat',
  'chat.close': 'chat',
  'chat.send': 'submit',
  'question.answer': 'answer',
  'session.stop': 'stop',
  'session.finish': 'finish',
  'script.start': 'scripts',
  'script.stop': 'scripts',
  'script.stopAll': 'scripts',
  'task.run': 'run',
  'run.start': 'orchestrate',
  'run.retry': 'orchestrate',
  'run.resume': 'orchestrate',
  'run.cancel': 'orchestrate',
} as const satisfies Record<Action, z.infer<typeof grantScope>>;

// Read includes plan previews, which can be journaled but do not start a child.
const readScope = {
  'script.list': 'metadata',
  'script.executions': 'metadata',
  'project.list': 'metadata',
  'project.get': 'metadata',
  'workspace.list': 'metadata',
  'workspace.get': 'metadata',
  'chat.list': 'metadata',
  'chat.get': 'metadata',
  'session.status': 'metadata',
  'chat.history': 'history',
  'question.list': 'questions',
  'task.list': 'tasks',
  'task.status': 'tasks',
  'session.wait': 'observe',
  'session.watch': 'observe',
  'workspace.watch': 'observe',
  'operation.watch': 'observe',
  'run.plan': 'orchestrate',
  'run.status': 'orchestrate',
  'run.wait': 'orchestrate',
} as const satisfies Record<string, z.infer<typeof grantScope>>;

export const methodScope = { ...readScope, ...actionScope };
export const policySchema = z
  .object({
    version: z.literal(1),
    mode: z.enum(['ask', 'custom', 'unattended']),
    actions: z.array(action).max(action.options.length),
  })
  .strict()
  .refine(
    (p) =>
      new Set(p.actions).size === p.actions.length &&
      (p.mode !== 'ask' || p.actions.length === 0),
  );

export const defaultPolicy = (): z.infer<typeof policySchema> => ({
  version: 1,
  mode: 'ask',
  actions: [],
});
export const revisionSchema = z.number().int().nonnegative().safe();
export const lifetimeSchema = z.enum(['finite', 'until-revoked']);
export const timestampSchema = z
  .number()
  .int()
  .positive()
  .max(8_640_000_000_000_000);
export const lifetimeChoice = z.union([
  z.literal(1),
  z.literal(30),
  z.literal(90),
  z.literal(180),
  z.literal(365),
  z.literal('until-revoked'),
]);
const dayMs = 86_400_000;

export function grantDeadline(
  choice: z.infer<typeof lifetimeChoice>,
  now: number,
) {
  // Old builds discard unknown fields. Never leave them an unbounded timestamp.
  const days = choice === 'until-revoked' ? 30 : choice;
  return {
    lifetime: choice === 'until-revoked' ? 'until-revoked' : 'finite',
    expiresAt: timestampSchema.parse(now + days * dayMs),
  } as const;
}

interface Deadline {
  expiresAt: number;
  lifetime?: z.infer<typeof lifetimeSchema>;
}
export function isGrantActive(grant: Deadline, now = Date.now()): boolean {
  return (
    timestampSchema.safeParse(grant.expiresAt).success &&
    (grant.lifetime === 'until-revoked' ||
      ((grant.lifetime === undefined || grant.lifetime === 'finite') &&
        grant.expiresAt > now))
  );
}

interface PolicyGrant extends Deadline {
  scopes: readonly string[];
  projectIds: readonly string[];
  policy?: {
    version: 1;
    mode: 'ask' | 'custom' | 'unattended';
    actions: readonly string[];
  };
}
export function withinScopes(
  scopes: readonly string[],
  actions: readonly Action[],
) {
  return actions.every((a) => scopes.includes(actionScope[a]));
}

export function allowedActions(scopes: readonly string[]): Action[] {
  return action.options.filter((item) => {
    if (!scopes.includes(actionScope[item])) return false;
    if (item === 'run.start' || item === 'run.resume' || item === 'run.retry')
      return withinScopes(scopes, [
        'workspace.create',
        'chat.create',
        'chat.send',
      ]);
    return true;
  });
}

// Only call with a verified grant and effects derived by Desktop from validated
// requests, resolved owners and previews. Never accept effects from the caller.
export interface ApprovalEffects {
  projectId?: string;
  projectIds?: readonly string[];
  setup?: readonly string[];
  archiveScript?: boolean;
}

// A permanent decision from the prompt may add just the action being shown.
// Route compound operations and grants with overlapping setup consent to the
// full editor, where the user can see the combined effects before saving.
export function rememberableAction(
  method: string,
  effects: ApprovalEffects,
  policy: z.infer<typeof policySchema>,
): Action | undefined {
  switch (method) {
    case 'workspace.create':
      if (
        effects.setup?.length !== 0 ||
        policy.actions.includes('workspace.setup')
      )
        return;
      return method;
    case 'workspace.archive':
      if (
        effects.archiveScript !== false ||
        policy.actions.includes('workspace.setup')
      )
        return;
      return method;
    case 'workspace.open':
    case 'project.remove':
    case 'chat.create':
    case 'chat.rename':
    case 'chat.fork':
    case 'chat.close':
    case 'chat.send':
    case 'question.answer':
    case 'session.stop':
    case 'session.finish':
    case 'script.start':
    case 'script.stop':
    case 'script.stopAll':
    case 'task.run':
      return method;
    default:
      return;
  }
}

export function decideApproval(
  grant: PolicyGrant,
  method: string,
  effects: ApprovalEffects = {},
  now = Date.now(),
): 'read' | 'allow' | 'ask' | 'deny' {
  if (
    !isGrantActive(grant, now) ||
    !Object.hasOwn(methodScope, method) ||
    method === 'project.expand' ||
    method === 'workspace.setup'
  )
    return 'deny';
  const scope = methodScope[method as keyof typeof methodScope];
  if (!grant.scopes.includes(scope)) return 'deny';
  const batch = method.startsWith('run.');
  const registration = scope === 'register';
  const targets = batch
    ? effects.projectIds
    : effects.projectId === undefined
      ? []
      : [effects.projectId];
  if (
    !targets ||
    (!targets.length && !registration && method !== 'project.list') ||
    !targets.every((id) => grant.projectIds.includes(id))
  )
    return 'deny';
  if (Object.hasOwn(readScope, method)) return 'read';
  const required: Action[] = [action.parse(method)];
  if (registration) required.push('project.expand');
  // Omitted setup means project defaults may run. Only [] explicitly skips it.
  if (method === 'workspace.create' && effects.setup?.length !== 0)
    required.push('workspace.setup');
  if (method === 'workspace.archive') {
    if (typeof effects.archiveScript !== 'boolean') return 'deny';
    if (effects.archiveScript) required.push('workspace.setup');
  }
  if (batch && method !== 'run.cancel')
    required.push('workspace.create', 'chat.create', 'chat.send');
  if (!withinScopes(grant.scopes, required)) return 'deny';
  const parsed = policySchema.safeParse(
    grant.policy === undefined ? defaultPolicy() : grant.policy,
  );
  if (!parsed.success || !withinScopes(grant.scopes, parsed.data.actions))
    return 'deny';
  const policy = parsed.data;
  if (required.every((a) => policy.actions.includes(a))) return 'allow';
  return policy.mode === 'unattended' ? 'deny' : 'ask';
}
