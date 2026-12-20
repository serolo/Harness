import {
  decideChatAction,
  type ChatActionInput,
} from '../../../src/main/tauri/devShellChatActions';

function token(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/u.test(value);
}
function ordinal(n: unknown): boolean {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

// Distinguish malformed tool probes ('') from valid, denied actions ('null').
// Preserve every original row and explicit null for the real session decision.
function valid(input: ChatActionInput): boolean {
  const { provider, action, tabs, turns } = input;
  return (
    Object.keys(input).length === 4 &&
    (provider === 'codex' || provider === 'claude_code') &&
    token(action.workspaceId) &&
    ((action.kind === 'fork' &&
      Object.keys(action).length === 3 &&
      token(action.turnId)) ||
      (action.kind === 'context' &&
        Object.keys(action).length === 3 &&
        token(action.contextId)) ||
      (action.kind === 'workspace' && Object.keys(action).length === 2)) &&
    Array.isArray(tabs) &&
    tabs.length <= 16 &&
    tabs.every(
      (t) =>
        Object.keys(t).length === 3 &&
        token(t.id) &&
        token(t.workspaceId) &&
        ordinal(t.position),
    ) &&
    Array.isArray(turns) &&
    turns.length <= 32 &&
    turns.every(
      (t) =>
        Object.keys(t).length === 11 &&
        token(t.id) &&
        token(t.workspaceId) &&
        token(t.status) &&
        ordinal(t.idx) &&
        (t.revertedAt === null || ordinal(t.revertedAt)) &&
        [t.contextId, t.harness, t.mode, t.sessionId, t.model].every(
          (v) => v === null || token(v),
        ) &&
        typeof t.text === 'string' &&
        new TextEncoder().encode(t.text).length <= 4096,
    )
  );
}

export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 65536
  )
    return '';
  try {
    const input: ChatActionInput = JSON.parse(encoded);
    if (!valid(input)) return '';
    const result = decideChatAction(input);
    // Match serde_json's lexical object order. Array order is significant.
    return JSON.stringify(result, [
      'affected',
      'fork',
      'initialHarness',
      'initialModel',
      'initialSessionId',
      'position',
      'turnId',
      'visible',
    ]);
  } catch {
    return '';
  }
}
