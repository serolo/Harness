// Independent synthetic rows. Never use these to record or generate the port.
const workspaceId = 'dev-workspace';
const foreign = 'dev-empty';

export const heldOut = Array.from({ length: 48 }, (_, i) => {
  const scenario = i % 24;
  const provider = i < 24 ? 'codex' : 'claude_code';
  const source = {
    id: 'unseen-' + i,
    workspaceId,
    contextId: 'one',
    idx: 4,
    harness: provider,
    model: provider === 'codex' ? 'fixture-model' : null,
    sessionId:
      provider === 'codex' ? 'fixture-only-codex' : 'fixture-only-claude',
    status: 'completed',
    revertedAt: null,
    mode: null,
    text: 'Fixture answer',
  };
  const sibling = {
    ...source,
    id: 'sibling',
    contextId: 'two',
    idx: 6,
    status: 'interrupted',
    sessionId: null,
  };
  const turns = [
    sibling,
    { ...source, id: 'detached', idx: 17, contextId: null },
    {
      ...source,
      id: 'foreign',
      idx: 1,
      workspaceId: foreign,
      contextId: 'other',
    },
    { ...source, id: 'hidden', idx: 21, revertedAt: 1 },
    source,
    { ...source, id: 'earlier', idx: 2, sessionId: null },
  ];
  const tabs = [
    { id: 'two', workspaceId, position: 11 },
    { id: 'other', workspaceId: foreign, position: 30 },
    { id: 'one', workspaceId, position: 1 },
  ];
  const action =
    scenario < 14
      ? { kind: 'fork', workspaceId, turnId: source.id }
      : scenario < 20
        ? { kind: 'context', workspaceId, contextId: 'one' }
        : { kind: 'workspace', workspaceId };
  switch (scenario) {
    case 1:
      source.text = '\ufeff\u3000';
      break;
    case 2:
      source.text = '\u0085';
      break;
    case 3:
      source.revertedAt = 0;
      break;
    case 4:
      source.mode = 'plan';
      break;
    case 5:
      source.harness = null;
      break;
    case 6:
      source.model = 'other';
      break;
    case 7:
      source.sessionId = null;
      break;
    case 8:
      source.status = 'interrupted';
      break;
    case 9:
      sibling.contextId = 'one';
      break;
    case 10:
      action.turnId = 'foreign';
      break;
    case 11:
      action.turnId = 'detached';
      break;
    case 12:
    case 13:
      for (let j = 0; j < scenario - 7; j++)
        tabs.push({ id: 'extra-' + j, workspaceId, position: j + 2 });
      break;
    case 15:
      action.contextId = 'other';
      break;
    case 16:
      source.status = 'streaming';
      break;
    case 17:
      sibling.status = 'streaming';
      break;
    case 18:
      source.revertedAt = 4;
      break;
    case 19:
      action.contextId = 'two';
      break;
    case 21:
      action.workspaceId = foreign;
      break;
    case 22:
      source.status = 'streaming';
      break;
    case 23:
      turns.length = 0;
      break;
  }
  return { action, provider, tabs, turns };
});
