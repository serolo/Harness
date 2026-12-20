// Keep these valid samples independent of the recorded input factory.
export const heldOut = Array.from({ length: 40 }, (_, i) => {
  const contextId = 'group-' + i;
  const message = ['✳️', '\0', '\n\t', 'ß', '本', '\ufeff', '🌱', '"'][i % 8];
  const delivery = i % 2 === 0;
  const source = 'paused-' + i;
  const session = delivery ? 'fixture-only-codex' : null;
  const current = {
    contextId,
    id: source,
    status: 'interrupted',
    sessionId: session,
    mode: delivery ? 'plan' : 'default',
    harness: delivery ? 'codex' : null,
    model: delivery ? 'fixture-model' : null,
    events: [
      { event: { kind: 'user_message', text: 'continue ' + i } },
      {
        event: {
          kind: 'text',
          delta: message.repeat(i === 39 ? 18000 : i + 1),
        },
      },
      { event: { kind: 'text', delta: '…' } },
      { event: { kind: 'tool_result', output: 'excluded' } },
      { event: { kind: 'text', delta: '✓' } },
    ],
  };
  return {
    contextId,
    source,
    session,
    pendingFork: false,
    turns: [
      { ...current, id: 'previous', status: 'completed' },
      {
        ...current,
        id: 'other-turn',
        contextId: 'sibling',
        status: 'streaming',
      },
      current,
    ],
  };
});
