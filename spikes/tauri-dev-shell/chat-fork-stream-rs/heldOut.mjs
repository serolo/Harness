// Separately constructed inputs. No recorded examples or oracle outputs are reused.
export const heldOut = Array.from({ length: 48 }, (_, i) => {
  const workspaceId = 'dev-workspace';
  const id = 'tab-' + i;
  const provider = i % 2 === 0 ? 'claude_code' : 'codex';
  const model = provider === 'codex' ? 'fixture-model' : null;
  const session = model ? 'fixture-only-codex' : 'fixture-only-claude';
  const pending = i < 10;
  const tab = {
    id,
    workspaceId,
    position: 2,
    label: 'Forked chat',
    forkSession: pending,
    initialHarness: pending ? provider : null,
    initialSessionId: pending ? session : null,
    initialModel: pending ? model : null,
  };
  const prompt =
    'Continue the interrupted task. Check the current workspace and saved progress first. Avoid repeating completed actions.';
  const glyph = ['\0', '🌱', '\n', '\ufeff', '\t', '\\', '"', '\udc00'][i % 8];
  const latest = i % 6 === 0 ? 'fixture-child-' + id : null;
  const current = {
    id: 'saved-' + i,
    workspaceId,
    contextId: id,
    status: 'interrupted',
    sessionId: latest,
    harness: provider,
    model,
    mode: 'default',
    events: [
      { event: { kind: 'user_message', text: 'Interrupted ' + i } },
      { event: { kind: 'text', delta: glyph.repeat(i < 39 ? i : 13000) } },
      { event: { kind: 'text', delta: '🎈' } },
      { event: { kind: 'tool_result', output: 'attachment denied' } },
      { event: { kind: 'text', delta: '✓' } },
    ],
  };
  const sibling = {
    ...current,
    id: 'foreign',
    contextId: 'original',
    sessionId: session,
    status: 'completed',
    events: [{ event: { kind: 'user_message', text: 'SIBLING' } }],
  };
  return {
    tab,
    provider,
    claim: pending && i % 3 !== 0 ? tab : null,
    sessionId: pending ? null : latest,
    prompt: i % 3 === 0 ? prompt : 'Continue ' + i,
    reported: i % 4 === 0 ? session : 'fixture-child-' + id,
    intent: pending ? 'first' : i % 3 === 0 ? 'resume' : 'send',
    expectedLatestTurnId: pending ? null : current.id,
    turns: pending
      ? [sibling]
      : [
          {
            ...current,
            id: 'previous',
            sessionId: 'fixture-child-' + id,
            events: [{ event: { kind: 'user_message', text: 'Previous' } }],
          },
          sibling,
          current,
        ],
  };
});
