// Pure decisions over a bounded synthetic snapshot. The SQLite session checks
// storage provenance separately and compares the actual write to this result.
export type FixtureProvider = 'codex' | 'claude_code';
export type ChatAction =
  | { kind: 'fork'; workspaceId: string; turnId: string }
  | { kind: 'context'; workspaceId: string; contextId: string }
  | { kind: 'workspace'; workspaceId: string };

export interface ChatActionInput {
  provider: FixtureProvider;
  action: ChatAction;
  tabs: readonly { id: string; workspaceId: string; position: number }[];
  turns: readonly {
    id: string;
    workspaceId: string;
    idx: number;
    contextId: string | null;
    status: string;
    revertedAt: number | null;
    sessionId: string | null;
    harness: string | null;
    model: string | null;
    mode: string | null;
    text: string;
  }[];
}

export interface ChatDecision {
  fork: {
    turnId: string;
    initialSessionId: string;
    initialHarness: FixtureProvider;
    initialModel: string | null;
    position: number;
  } | null;
  affected: string[];
  visible: string[];
}

export function fixtureSeed(provider: FixtureProvider) {
  return provider === 'codex'
    ? {
        harness: provider,
        sessionId: 'fixture-only-codex',
        model: 'fixture-model',
      }
    : { harness: provider, sessionId: 'fixture-only-claude', model: null };
}

export function decideChatAction({
  action,
  provider,
  tabs,
  turns,
}: ChatActionInput): ChatDecision | null {
  const { workspaceId } = action;
  if (workspaceId !== 'dev-workspace' && workspaceId !== 'dev-empty')
    return null;
  const local = tabs.filter((tab) => tab.workspaceId === workspaceId);
  const members = new Set(local.map((tab) => tab.id));
  const current = turns
    .filter((t) => t.workspaceId === workspaceId && t.revertedAt === null)
    .sort((a, b) => a.idx - b.idx);
  const visible = current.filter(
    (t) => t.contextId !== null && members.has(t.contextId),
  );

  if (action.kind === 'fork') {
    const source = visible.find((t) => t.id === action.turnId);
    const seed = fixtureSeed(provider);
    if (
      !source ||
      source.status !== 'completed' ||
      source.mode === 'plan' ||
      !source.text.trim() ||
      source.harness !== seed.harness ||
      source.sessionId !== seed.sessionId ||
      source.model !== seed.model ||
      visible.some(
        (t) => t.contextId === source.contextId && t.idx > source.idx,
      ) ||
      local.length >= 8
    )
      return null;
    return {
      fork: {
        turnId: source.id,
        initialSessionId: source.sessionId,
        initialHarness: source.harness,
        initialModel: source.model,
        position: Math.max(...local.map((tab) => tab.position)) + 1,
      },
      affected: [],
      visible: visible.map((t) => t.id),
    };
  }

  if (action.kind === 'context' && !members.has(action.contextId)) return null;
  // Detached turns still belong to a workspace clear. No context selection
  // (including a missing or stale id) can widen into a workspace request.
  const targets = current.filter(
    (t) => action.kind === 'workspace' || t.contextId === action.contextId,
  );
  if (targets.some((t) => t.status === 'streaming')) return null;
  const affected = new Set(targets.map((t) => t.id));
  return {
    fork: null,
    affected: [...affected],
    visible: visible.filter((t) => !affected.has(t.id)).map((t) => t.id),
  };
}
