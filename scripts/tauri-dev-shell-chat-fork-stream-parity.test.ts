import { describe, expect, it } from 'vitest';
import type { ChatContextRecord, TurnRecord } from '../src/shared/models';
import {
  captureChildSession,
  selectForkInput,
} from '../src/main/tauri/devShellChatForkStream';

const workspaceId = 'dev-workspace';
const tab: ChatContextRecord = {
  workspaceId,
  id: 'child',
  position: 2,
  label: 'Forked chat',
  createdAt: 10,
  forkSession: false,
  initialSessionId: null,
  initialHarness: null,
  initialModel: null,
};
const pending = {
  ...tab,
  forkSession: true,
  initialSessionId: 'fixture-only-codex',
  initialHarness: 'codex',
  initialModel: 'fixture-model',
} as const;
const input = {
  tab: pending,
  turns: [],
  provider: 'codex',
  expectedLatestTurnId: null,
  intent: 'first',
  sessionId: null,
  claim: pending,
  prompt: 'Branch',
} as const;
const prompt =
  'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
function interrupted(id: string, text: string): TurnRecord {
  return {
    id,
    workspaceId,
    idx: 4,
    contextId: tab.id,
    sessionId: null,
    harness: 'codex',
    model: 'fixture-model',
    mode: 'default',
    status: 'interrupted',
    startedAt: 1,
    endedAt: 2,
    inputTokens: null,
    outputTokens: null,
    events: [
      {
        id: 'e' + id,
        turnId: id,
        ts: 1,
        kind: 'user_message',
        event: { kind: 'user_message', text },
      },
    ],
  };
}
describe('offline fork parity reference', () => {
  it('derives first execution exclusively from a winning pending child claim', () => {
    expect(selectForkInput(input)).toStrictEqual({
      prompt: 'Branch',
      sessionId: 'fixture-only-codex',
      harness: 'codex',
      model: 'fixture-model',
      forkSession: true,
      recovered: false,
    });
    const claude = {
      ...pending,
      initialSessionId: 'fixture-only-claude',
      initialHarness: 'claude_code',
      initialModel: null,
    } as const;
    expect(
      selectForkInput({
        ...input,
        provider: 'claude_code',
        tab: claude,
        claim: claude,
      }),
    ).toMatchObject({
      harness: 'claude_code',
      sessionId: 'fixture-only-claude',
      model: null,
    });
    for (const mutation of [
      { claim: null },
      { claim: tab },
      { claim: { ...pending, id: 'other' } },
      { claim: { ...pending, initialModel: null } },
      { sessionId: pending.initialSessionId },
      { tab },
      { expectedLatestTurnId: 'old' },
    ]) {
      expect(selectForkInput({ ...input, ...mutation })).toBeNull();
    }
    expect(
      selectForkInput({ ...input, claim: null, tab, intent: 'send' }),
    ).toEqual({
      prompt: 'Branch',
      sessionId: null,
      harness: null,
      model: null,
      forkSession: false,
      recovered: false,
    });
  });
  it('never selects a parent, sibling or stale child session when the latest has no ID', () => {
    const source = 'fixture-only-codex';
    const child = 'fixture-child-child';
    expect(captureChildSession(tab.id, source, source)).toBeNull();
    expect(captureChildSession(tab.id, source, null)).toBeNull();
    expect(captureChildSession(tab.id, source, child)).toBe(child);
    expect(
      captureChildSession(tab.id, source, 'fixture-child-other'),
    ).toBeUndefined();
    const turns = [
      { ...interrupted('old', 'prior'), sessionId: child },
      {
        ...interrupted('foreign', 'wrong workspace'),
        workspaceId: 'dev-empty',
      },
      {
        ...interrupted('source', 'wrong tab'),
        contextId: 'parent',
        sessionId: source,
      },
      interrupted('new', 'child only'),
    ];
    const request = {
      ...input,
      turns,
      tab,
      claim: null,
      intent: 'resume',
      prompt,
      expectedLatestTurnId: 'new',
    } as const;
    const selected = selectForkInput(request);
    expect(selected).toMatchObject({
      sessionId: null,
      recovered: true,
      forkSession: false,
      harness: 'codex',
      model: 'fixture-model',
    });
    expect(selected?.prompt).toContain('child only');
    expect(selected?.prompt).not.toContain('wrong');
    for (const sessionId of [source, child, 'fixture-child-other'])
      expect(selectForkInput({ ...request, sessionId })).toBeNull();
    expect(
      selectForkInput({ ...request, expectedLatestTurnId: 'old' }),
    ).toBeNull();
    expect(selectForkInput({ ...request, prompt: 'Continue' })).toBeNull();
  });
});
