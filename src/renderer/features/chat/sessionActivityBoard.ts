import type {
  SessionActivityAction,
  SessionActivityEvent,
  SessionActivityStation,
  SessionActivityStatus,
} from '@shared/harness';

export const SESSION_ACTIVITY_STATIONS = [
  'you',
  'model',
  'memory',
  'files',
  'shell',
  'network',
  'browser',
  'agents',
  'skills',
  'hooks',
  'mcp',
] as const satisfies readonly SessionActivityStation[];

export const SESSION_ACTIVITY_STATION_LABELS: Record<
  SessionActivityStation,
  string
> = {
  you: 'You',
  model: 'Model',
  memory: 'Memory',
  files: 'Files',
  shell: 'Shell',
  network: 'Network',
  browser: 'Browser',
  agents: 'Agents',
  skills: 'Skills',
  hooks: 'Hooks',
  mcp: 'MCP',
};

const TERMINAL = new Set<SessionActivityStatus>([
  'completed',
  'failed',
  'blocked',
  'cancelled',
]);
const ACTIVE = new Set<SessionActivityStatus>(['running', 'waiting']);
const KNOWN_STATUSES = new Set<SessionActivityStatus>([
  'running',
  'waiting',
  'completed',
  'failed',
  'blocked',
  'cancelled',
]);

export interface SessionActivityStationView {
  station: SessionActivityStation;
  label: string;
  status: SessionActivityStatus | 'idle';
  count: number;
  faults: number;
  activeAgents: number;
  elapsedMs: number;
  minuteProgress: number;
  tenMinuteProgress: number;
}

export interface SessionActivityRoute {
  operationId: string;
  station: SessionActivityStation;
  status: SessionActivityStatus;
  active: boolean;
  background: boolean;
  direction: 'outbound' | 'return';
  opacity: number;
  ageMs: number;
}

export interface SessionActivityFeedItem {
  key: string;
  operationId: string;
  at: number;
  actionLabel: string;
  detail: string;
  action?: SessionActivityAction;
  station: SessionActivityStation;
  status: SessionActivityStatus;
  /** Operation duration: live against `now`, frozen at the terminal observation. */
  durationMs: number;
  active: boolean;
  background: boolean;
  agentId?: string;
  commandSummary?: string;
}

const ACTION_LABELS: Record<SessionActivityAction, string> = {
  user_input: 'User input',
  model_response: 'Generate response',
  reasoning: 'Reasoning',
  memory_lookup: 'Access context',
  context_compaction: 'Compact context',
  file_read: 'Read file',
  file_write: 'Write file',
  file_edit: 'Edit file',
  file_search: 'Search files',
  shell_command: 'Run shell command',
  network_request: 'Network request',
  web_search: 'Search the web',
  browser_action: 'Browser action',
  agent_dispatch: 'Dispatch agent task',
  subagent_activity: 'Subagent task',
  worker_dispatch: 'Dispatch worker task',
  skill_invocation: 'Invoke skill',
  hook_invocation: 'Run hook',
  mcp_tool: 'Invoke MCP tool',
  dynamic_tool: 'Invoke dynamic tool',
  permission_check: 'Check permission',
  model_switch: 'Switch model',
  answer_ready: 'Answer ready',
};

const FALLBACK_ACTION_LABELS: Record<SessionActivityStation, string> = {
  you: 'User input',
  model: 'Model response',
  memory: 'Memory access',
  files: 'File operation',
  shell: 'Shell operation',
  network: 'Network request',
  browser: 'Browser action',
  agents: 'Agent task',
  skills: 'Skill invocation',
  hooks: 'Hook invocation',
  mcp: 'MCP call',
};

const KNOWN_ACTIONS = new Set<SessionActivityAction>(
  Object.keys(ACTION_LABELS) as SessionActivityAction[],
);

function isKnownAction(
  action: SessionActivityEvent['action'],
): action is SessionActivityAction {
  return (
    typeof action === 'string' &&
    KNOWN_ACTIONS.has(action as SessionActivityAction)
  );
}

function safeActionLabel(event: SessionActivityEvent): string {
  return isKnownAction(event.action)
    ? ACTION_LABELS[event.action]
    : FALLBACK_ACTION_LABELS[event.station];
}

function feedDetail(event: SessionActivityEvent): string {
  const detail = [
    ...(event.commandSummary ? [event.commandSummary] : []),
    SESSION_ACTIVITY_STATION_LABELS[event.station],
  ];
  if (event.model) detail.push(event.model);
  if (event.agentType === 'subagent') detail.push('Subagent');
  if (event.agentType === 'worker') detail.push('Worker');
  if (event.agentType === 'coordinator') detail.push('Coordinator');
  if (event.background) detail.push('Background');
  return detail.join(' · ');
}

export interface SessionActivityBoard {
  stations: SessionActivityStationView[];
  routes: SessionActivityRoute[];
  feed: SessionActivityFeedItem[];
  currentAction: string;
  unresolvedFaults: number;
  activeSubagents: number;
  contextPressure?: number;
  contextTone: 'neutral' | 'amber' | 'red';
  modelSwitchPulse: boolean;
  compactionPulse: boolean;
  answerReadyPulse: boolean;
  retainedCount: number;
  currentModel?: string;
}

interface OperationState {
  first: SessionActivityEvent;
  latest: SessionActivityEvent;
}

function isStation(value: string): value is SessionActivityStation {
  return (SESSION_ACTIVITY_STATIONS as readonly string[]).includes(value);
}

function clampedProgress(elapsedMs: number, durationMs: number): number {
  return Math.min(1, Math.max(0, elapsedMs / durationMs));
}

/** Pure, deterministic projection of one selected chat context's activity records. */
export function reduceSessionActivity(
  input: readonly SessionActivityEvent[],
  now: number,
): SessionActivityBoard {
  const ordered = input
    .map((event, index) => ({
      // Older Codex histories recorded MCP calls under Hooks.
      event:
        event.station === 'hooks' && event.action === 'mcp_tool'
          ? { ...event, station: 'mcp' as const }
          : event,
      index,
    }))
    .filter(
      ({ event }) =>
        Number.isFinite(event.at) &&
        isStation(event.station) &&
        KNOWN_STATUSES.has(event.status) &&
        typeof event.operationId === 'string',
    )
    .sort((a, b) => a.event.at - b.event.at || a.index - b.index);
  const deduped: SessionActivityEvent[] = [];
  const signatures = new Set<string>();

  for (const { event } of ordered) {
    const signature = `${event.operationId}\u0000${event.status}\u0000${event.at}`;
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    deduped.push(event);
  }

  const allOperations = buildOperations(deduped);
  const allUnresolved = [...allOperations.values()].filter(({ latest }) =>
    ACTIVE.has(latest.status),
  );
  const retained = dedupeEvents([
    ...deduped.slice(-80),
    ...allUnresolved.flatMap(({ first, latest }) => [first, latest]),
  ]).sort((a, b) => a.at - b.at);
  const operations = buildOperations(retained);
  const unresolved = [...operations.values()].filter(({ latest }) =>
    ACTIVE.has(latest.status),
  );
  const lastUserAt =
    [...retained].reverse().find((event) => event.station === 'you')?.at ??
    -Infinity;

  const faults = retained.filter(
    (event) =>
      event.at >= lastUserAt &&
      (event.status === 'failed' || event.status === 'blocked'),
  );
  const stationViews = SESSION_ACTIVITY_STATIONS.map((station) => {
    const stationOps = [...operations.values()].filter(
      ({ latest }) => latest.station === station,
    );
    const active = stationOps.filter(({ latest }) => ACTIVE.has(latest.status));
    const newest = (active.length ? active : stationOps)
      .map(({ latest }) => latest)
      .sort((a, b) => b.at - a.at)[0];
    const oldestStart = active.reduce(
      (value, operation) => Math.min(value, operation.first.at),
      now,
    );
    const elapsedMs = active.length ? Math.max(0, now - oldestStart) : 0;
    return {
      station,
      label: SESSION_ACTIVITY_STATION_LABELS[station],
      status: newest?.status ?? 'idle',
      count: active.length,
      faults: faults.filter((event) => event.station === station).length,
      activeAgents: active.filter(
        ({ latest }) =>
          latest.agentType === 'subagent' || latest.agentType === 'worker',
      ).length,
      elapsedMs,
      minuteProgress: clampedProgress(elapsedMs, 60_000),
      tenMinuteProgress: clampedProgress(elapsedMs, 600_000),
    } satisfies SessionActivityStationView;
  });

  const routeCandidates = [...operations.values()]
    .filter(({ latest }) => {
      if (ACTIVE.has(latest.status)) return true;
      const age = Math.max(0, now - latest.at);
      return TERMINAL.has(latest.status) && age <= 60_000;
    })
    .sort((a, b) => b.latest.at - a.latest.at);
  const activeRoutes = routeCandidates.filter(({ latest }) =>
    ACTIVE.has(latest.status),
  );
  const recentRoutes = routeCandidates
    .filter(({ latest }) => TERMINAL.has(latest.status))
    .slice(0, 7);
  const routes = [...activeRoutes, ...recentRoutes].map(({ latest }) => {
    const ageMs = Math.max(0, now - latest.at);
    const opacity = ACTIVE.has(latest.status)
      ? 1
      : ageMs <= 40_000
        ? 0.68
        : Math.max(0, 0.68 * (1 - (ageMs - 40_000) / 20_000));
    return {
      operationId: latest.operationId,
      station: latest.station,
      status: latest.status,
      active: ACTIVE.has(latest.status),
      background: latest.background === true,
      direction: TERMINAL.has(latest.status) ? 'return' : 'outbound',
      opacity,
      ageMs,
    } satisfies SessionActivityRoute;
  });

  const newestContext = [...retained]
    .reverse()
    .find((event) => event.context?.maxTokens);
  const contextPressure = newestContext?.context?.maxTokens
    ? Math.min(
        1,
        Math.max(
          0,
          newestContext.context.usedTokens / newestContext.context.maxTokens,
        ),
      )
    : undefined;
  const pulseWindow = (mark: SessionActivityEvent['mark']): boolean =>
    retained.some(
      (event) =>
        event.mark === mark && now >= event.at && now - event.at <= 2_500,
    );
  const newestActive = unresolved.sort((a, b) => b.latest.at - a.latest.at)[0]
    ?.latest;
  const newest = retained.at(-1);

  return {
    stations: stationViews,
    routes,
    feed: [...operations.values()]
      .sort((a, b) => b.latest.at - a.latest.at)
      .slice(0, 16)
      .map(({ first, latest }, index) => {
        const event = latest;
        const commandSummary = event.commandSummary ?? first.commandSummary;
        const displayEvent = commandSummary
          ? { ...event, commandSummary }
          : event;
        const active = ACTIVE.has(event.status);
        const durationMs = Math.max(0, (active ? now : event.at) - first.at);
        return {
          key: `${event.operationId}:${event.status}:${event.at}:${index}`,
          operationId: event.operationId,
          at: event.at,
          actionLabel: safeActionLabel(event),
          detail: feedDetail(displayEvent),
          ...(isKnownAction(event.action) ? { action: event.action } : {}),
          station: event.station,
          status: event.status,
          durationMs,
          active,
          background: event.background === true,
          ...(event.agentId ? { agentId: event.agentId } : {}),
          ...(commandSummary ? { commandSummary } : {}),
        };
      }),
    currentAction: newestActive
      ? safeActionLabel(newestActive)
      : newest
        ? safeActionLabel(newest)
        : 'No recorded activity',
    unresolvedFaults: faults.length,
    activeSubagents: unresolved.filter(
      ({ latest }) =>
        latest.agentType === 'subagent' || latest.agentType === 'worker',
    ).length,
    contextPressure,
    contextTone:
      contextPressure === undefined
        ? 'neutral'
        : contextPressure >= 0.9
          ? 'red'
          : contextPressure >= 0.7
            ? 'amber'
            : 'neutral',
    modelSwitchPulse: pulseWindow('model_switch'),
    compactionPulse: pulseWindow('context_compaction'),
    answerReadyPulse: pulseWindow('answer_ready'),
    retainedCount: retained.length,
    ...([...retained].reverse().find((event) => event.model)?.model
      ? {
          currentModel: [...retained].reverse().find((event) => event.model)
            ?.model,
        }
      : {}),
  };
}

function buildOperations(
  events: readonly SessionActivityEvent[],
): Map<string, OperationState> {
  const operations = new Map<string, OperationState>();
  for (const event of events) {
    const previous = operations.get(event.operationId);
    operations.set(event.operationId, {
      first: previous?.first ?? event,
      latest: event,
    });
  }
  return operations;
}

function dedupeEvents(
  events: readonly SessionActivityEvent[],
): SessionActivityEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    const signature = `${event.operationId}\u0000${event.status}\u0000${event.at}`;
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}
