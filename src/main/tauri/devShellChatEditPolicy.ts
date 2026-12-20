// Shared by the edit fixture and ordinary Development. Admission to the
// workspace and individual operations is the caller's responsibility.
import { Buffer } from 'node:buffer';
import { AppError } from '../error';
import type { ChatAction } from './devShellChatActions';

export const CHAT_ACTIONS: ReadonlySet<string> = new Set([
  'chat:contexts:fork',
  'chat:clearContext',
  'chat:clear',
]);
export const CHAT_READS: ReadonlySet<string> = new Set([
  'chat:contexts:list',
  'chat:history',
]);
export const CHAT_EDITS: ReadonlySet<string> = new Set([
  'chat:contexts:create',
  'chat:contexts:rename',
  'chat:contexts:close',
]);
export const MAX_CONTEXTS = 8;
export const MAX_LABEL_BYTES = 256;
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export type ChatOperation =
  | ChatAction
  | { kind: 'list' | 'history'; workspaceId: string }
  | { kind: 'create'; workspaceId: string; label: string }
  | { kind: 'rename'; contextId: string; label: string }
  | { kind: 'close'; contextId: string };
export function isChatWorkspace(id: unknown): id is string {
  return id === 'dev-workspace' || id === 'dev-empty';
}

export function validLabel(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    Buffer.byteLength(value) <= MAX_LABEL_BYTES &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
  );
}

function invalid(): never {
  throw new AppError('invalid_input', 'Invalid disposable chat edit.');
}

const WRITE_FIELDS: Record<string, readonly string[]> = {
  'chat:contexts:create': ['workspaceId', 'label', 'initialSessionId'],
  'chat:contexts:rename': ['contextId', 'label'],
  'chat:contexts:close': ['contextId'],
  'chat:contexts:fork': ['workspaceId', 'turnId'],
  'chat:clearContext': ['workspaceId', 'contextId'],
  'chat:clear': ['workspaceId'],
};

export function parseEdit(
  route: string,
  request: unknown,
  owner: string,
): ChatOperation {
  if (
    owner !== 'main' ||
    !Object.hasOwn(WRITE_FIELDS, route) ||
    typeof request !== 'object' ||
    !request ||
    Array.isArray(request) ||
    (Object.getPrototypeOf(request) !== Object.prototype &&
      Object.getPrototypeOf(request) !== null)
  )
    invalid();

  const keys = WRITE_FIELDS[route];
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(request)) {
    const descriptor = Object.getOwnPropertyDescriptor(request, key);
    if (
      typeof key !== 'string' ||
      !keys.includes(key) ||
      !descriptor?.enumerable ||
      !('value' in descriptor)
    )
      invalid();
    fields[key] = descriptor.value;
  }
  if (CHAT_ACTIONS.has(route)) {
    const { workspaceId, turnId, contextId } = fields;
    if (!isChatWorkspace(workspaceId)) invalid();
    if (route === 'chat:clear') return { kind: 'workspace', workspaceId };
    if (route === 'chat:clearContext') {
      if (typeof contextId !== 'string' || !UUID.test(contextId)) invalid();
      return { kind: 'context', workspaceId, contextId };
    }
    if (typeof turnId !== 'string' || !UUID.test(turnId)) invalid();
    return { kind: 'fork', workspaceId, turnId };
  }
  if (route === 'chat:contexts:create') {
    const label = 'label' in fields ? fields.label : '';
    if (
      !isChatWorkspace(fields.workspaceId) ||
      !validLabel(label) ||
      ('initialSessionId' in fields && fields.initialSessionId !== null)
    )
      invalid();
    return {
      kind: 'create',
      workspaceId: fields.workspaceId,
      label: label.trim() || 'Untitled',
    };
  }
  const { contextId, label } = fields;
  if (typeof contextId !== 'string' || !UUID.test(contextId)) invalid();
  if (route === 'chat:contexts:close') return { kind: 'close', contextId };
  if (route !== 'chat:contexts:rename' || !validLabel(label) || !label.trim())
    invalid();
  return { kind: 'rename', contextId, label: label.trim() };
}
