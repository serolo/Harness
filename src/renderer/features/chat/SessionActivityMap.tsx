import { memo, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  Blocks,
  Bot,
  Brain,
  BrainCircuit,
  Check,
  CircleSlash2,
  Clock3,
  Cpu,
  Database,
  FileInput,
  FileOutput,
  FilePenLine,
  FileSearch2,
  FileText,
  Globe2,
  Monitor,
  MousePointer2,
  PackageOpen,
  Plug,
  RadioTower,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  User,
  UserRound,
  Users,
  WandSparkles,
  Webhook,
  MessageSquareText,
} from 'lucide-react';
import type {
  HarnessCapabilities,
  HarnessId,
  SessionActivityAction,
  SessionActivityEvent,
  SessionActivityStation,
  SessionActivityStatus,
} from '@shared/harness';
import { formatUsdMicros } from '@shared/billing';
import {
  reduceSessionActivity,
  SESSION_ACTIVITY_STATIONS,
} from './sessionActivityBoard';

const CENTER = { x: 210, y: 215 };
const STATION_RADIUS = 178;
const POSITIONS = Object.fromEntries(
  SESSION_ACTIVITY_STATIONS.map((station, index) => {
    const angle = (index * 2 * Math.PI) / SESSION_ACTIVITY_STATIONS.length;
    return [
      station,
      {
        x: Math.round(CENTER.x + STATION_RADIUS * Math.sin(angle)),
        y: Math.round(CENTER.y - STATION_RADIUS * Math.cos(angle)),
      },
    ];
  }),
);
const LIVE_STATUSES = new Set<SessionActivityStatus>(['running', 'waiting']);

interface AgentActivityScope {
  agentId: string;
  label: string;
  count: number;
  activeCount: number;
}

const HARNESS_LABELS: Record<HarnessId, string> = {
  claude_code: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
};

function humanizeAgentId(
  agentId: string,
  type: 'subagent' | 'worker',
  fallbackNumber: number,
): string {
  const compact = agentId
    .replace(/^(?:agent|subagent|worker|thread)[._:-]+/iu, '')
    .replace(/[._:-]+/gu, ' ')
    .replace(/\b\w/gu, (letter) => letter.toUpperCase())
    .trim();
  const opaque =
    compact.length < 3 ||
    /^[0-9a-f]{8,}$/iu.test(compact.replace(/\s/gu, '')) ||
    /^\d+$/u.test(compact);
  if (!opaque) return compact;
  return `${type === 'worker' ? 'Worker' : 'Agent'} ${fallbackNumber}`;
}

function safeAgentLabel(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const safe = value
    .replace(/[^\p{L}\p{N} ._:-]+/gu, ' ')
    .replace(/[._:-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 64);
  if (safe.length < 2) return undefined;
  return safe.replace(/\b\w/gu, (letter) => letter.toUpperCase());
}

function safeAgentId(event: SessionActivityEvent): string | undefined {
  const agentId = event.agentId;
  return typeof agentId === 'string' &&
    /^[A-Za-z0-9._:-]{1,96}$/u.test(agentId) &&
    (event.agentType === 'subagent' || event.agentType === 'worker')
    ? agentId
    : undefined;
}

function belongsToMainAgent(event: SessionActivityEvent): boolean {
  return (
    safeAgentId(event) === undefined ||
    event.agentType === 'coordinator' ||
    event.action === 'agent_dispatch' ||
    event.action === 'worker_dispatch'
  );
}

function activeOperationCount(events: readonly SessionActivityEvent[]): number {
  const latest = new Map<string, SessionActivityEvent>();
  for (const event of events) {
    const previous = latest.get(event.operationId);
    if (!previous || event.at >= previous.at)
      latest.set(event.operationId, event);
  }
  return [...latest.values()].filter((event) => LIVE_STATUSES.has(event.status))
    .length;
}

function statusColor(status: SessionActivityStatus | 'idle'): string {
  if (status === 'failed' || status === 'blocked') return 'text-danger';
  if (status === 'running') return 'text-accent';
  if (status === 'waiting') return 'text-warn';
  if (status === 'completed') return 'text-ok';
  return 'text-fg-3';
}

function statusIcon(status: SessionActivityStatus): React.JSX.Element {
  if (status === 'failed' || status === 'blocked') {
    return <AlertTriangle className="h-3 w-3" aria-hidden />;
  }
  if (status === 'cancelled') {
    return <CircleSlash2 className="h-3 w-3" aria-hidden />;
  }
  if (status === 'completed') return <Check className="h-3 w-3" aria-hidden />;
  return <Clock3 className="h-3 w-3" aria-hidden />;
}

function stationIcon(station: SessionActivityStation): React.JSX.Element {
  const className = 'h-4 w-4';
  switch (station) {
    case 'you':
      return <User className={className} aria-hidden />;
    case 'model':
      return <Bot className={className} aria-hidden />;
    case 'memory':
      return <Brain className={className} aria-hidden />;
    case 'files':
      return <FileText className={className} aria-hidden />;
    case 'shell':
      return <SquareTerminal className={className} aria-hidden />;
    case 'network':
      return <Globe2 className={className} aria-hidden />;
    case 'browser':
      return <Monitor className={className} aria-hidden />;
    case 'agents':
      return <Users className={className} aria-hidden />;
    case 'skills':
      return <Sparkles className={className} aria-hidden />;
    case 'hooks':
      return <Webhook className={className} aria-hidden />;
    case 'mcp':
      return <Plug className={className} aria-hidden />;
  }
}

function actionIcon(
  action: SessionActivityAction | undefined,
  station: SessionActivityStation,
): React.JSX.Element {
  const className = 'h-4 w-4';
  switch (action) {
    case 'user_input':
      return <UserRound className={className} aria-hidden />;
    case 'model_response':
      return <MessageSquareText className={className} aria-hidden />;
    case 'reasoning':
      return <BrainCircuit className={className} aria-hidden />;
    case 'memory_lookup':
      return <Database className={className} aria-hidden />;
    case 'context_compaction':
      return <PackageOpen className={className} aria-hidden />;
    case 'file_read':
      return <FileInput className={className} aria-hidden />;
    case 'file_write':
      return <FileOutput className={className} aria-hidden />;
    case 'file_edit':
      return <FilePenLine className={className} aria-hidden />;
    case 'file_search':
      return <FileSearch2 className={className} aria-hidden />;
    case 'shell_command':
      return <SquareTerminal className={className} aria-hidden />;
    case 'network_request':
      return <RadioTower className={className} aria-hidden />;
    case 'web_search':
      return <Search className={className} aria-hidden />;
    case 'browser_action':
      return <MousePointer2 className={className} aria-hidden />;
    case 'agent_dispatch':
      return <Send className={className} aria-hidden />;
    case 'subagent_activity':
      return <Bot className={className} aria-hidden />;
    case 'worker_dispatch':
      return <Cpu className={className} aria-hidden />;
    case 'skill_invocation':
      return <WandSparkles className={className} aria-hidden />;
    case 'hook_invocation':
      return <Webhook className={className} aria-hidden />;
    case 'mcp_tool':
      return <Plug className={className} aria-hidden />;
    case 'dynamic_tool':
      return <Blocks className={className} aria-hidden />;
    case 'permission_check':
      return <ShieldCheck className={className} aria-hidden />;
    case 'model_switch':
      return <RefreshCw className={className} aria-hidden />;
    case 'answer_ready':
      return <BadgeCheck className={className} aria-hidden />;
    case undefined:
      return stationIcon(station);
  }
}

function fidelityMessage(fidelity: HarnessCapabilities['activityFidelity']): {
  tone: string;
  text: string;
} {
  if (!fidelity) {
    return {
      tone: 'border-border-1 bg-surface-well text-fg-2',
      text: 'Activity fidelity has not been reported by this provider.',
    };
  }
  if (fidelity.level === 'none') {
    return {
      tone: 'border-warn bg-warn-muted text-fg-1',
      text: 'Structured activity is unavailable for this provider. Terminal output is never inspected.',
    };
  }
  if (fidelity.level === 'degraded') {
    const unavailable = fidelity.unavailable?.join(', ');
    return {
      tone: 'border-warn bg-warn-muted text-fg-1',
      text: `Structured activity is partial${unavailable ? ` — unavailable: ${unavailable}` : ''}.`,
    };
  }
  return {
    tone: 'border-ok bg-ok-muted text-fg-1',
    text: 'Full structured activity tracing is available.',
  };
}

export interface SessionActivityMapProps {
  events: readonly SessionActivityEvent[];
  now: number;
  fidelity?: HarnessCapabilities['activityFidelity'];
  emptyLabel?: string;
  contextLabel?: string;
  embedded?: boolean;
  harness?: HarnessId;
  /** Turn-level API estimate keyed by operation id; individual action cost is unavailable. */
  costMicrosByOperationId?: ReadonlyMap<string, number>;
  totalCostMicros?: number;
}

export const SessionActivityMap = memo(function SessionActivityMap({
  events,
  now,
  fidelity,
  emptyLabel = 'No recorded activity for this chat yet.',
  contextLabel,
  embedded = false,
  harness,
  costMicrosByOperationId,
  totalCostMicros,
}: SessionActivityMapProps): React.JSX.Element {
  const agentScopes = useMemo(() => {
    const scopes = new Map<
      string,
      {
        type: 'subagent' | 'worker';
        label?: string;
        operations: Map<string, SessionActivityEvent>;
      }
    >();
    for (const event of events) {
      const agentId = safeAgentId(event);
      if (!agentId) continue;
      const current = scopes.get(agentId) ?? {
        type: event.agentType as 'subagent' | 'worker',
        ...(safeAgentLabel(event.agentLabel)
          ? { label: safeAgentLabel(event.agentLabel) }
          : {}),
        operations: new Map<string, SessionActivityEvent>(),
      };
      if (!current.label) current.label = safeAgentLabel(event.agentLabel);
      const previous = current.operations.get(event.operationId);
      if (!previous || event.at >= previous.at) {
        current.operations.set(event.operationId, event);
      }
      scopes.set(agentId, current);
    }
    let agentNumber = 0;
    let workerNumber = 0;
    return [...scopes].map(([agentId, scope]) => {
      const number = scope.type === 'worker' ? ++workerNumber : ++agentNumber;
      return {
        agentId,
        label: scope.label ?? humanizeAgentId(agentId, scope.type, number),
        count: scope.operations.size,
        activeCount: [...scope.operations.values()].filter((event) =>
          LIVE_STATUSES.has(event.status),
        ).length,
      } satisfies AgentActivityScope;
    });
  }, [events]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  useEffect(() => {
    if (
      selectedAgentId !== null &&
      !agentScopes.some((scope) => scope.agentId === selectedAgentId)
    ) {
      setSelectedAgentId(null);
    }
  }, [agentScopes, selectedAgentId]);
  const scopedEvents = useMemo(
    () =>
      selectedAgentId === null
        ? events.filter(belongsToMainAgent)
        : events.filter((event) => safeAgentId(event) === selectedAgentId),
    [events, selectedAgentId],
  );
  const board = useMemo(
    () => reduceSessionActivity(scopedEvents, now),
    [now, scopedEvents],
  );
  const fidelityCopy = fidelityMessage(fidelity);
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = (): void => setReducedMotion(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  const mainEvents = events.filter(belongsToMainAgent);
  const mainActiveCount = activeOperationCount(mainEvents);
  const selectedScopeIndex = agentScopes.findIndex(
    (scope) => scope.agentId === selectedAgentId,
  );
  const selectedTabId =
    selectedAgentId === null
      ? 'session-activity-agent-tab-main'
      : `session-activity-agent-tab-${selectedScopeIndex}`;

  const moveTabFocus = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    const tabs =
      event.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
        '[role="tab"]',
      );
    if (!tabs?.length) return;
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft')
      next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    setSelectedAgentId(
      next === 0 ? null : (agentScopes[next - 1]?.agentId ?? null),
    );
    tabs[next]?.focus();
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {agentScopes.length > 0 ? (
        <div
          role="tablist"
          aria-label="Session activity agents"
          data-testid="session-activity-agent-tabs"
          className="flex shrink-0 items-center gap-1 overflow-x-auto rounded-2 border border-border-1 bg-surface-well p-1"
        >
          <AgentScopeTab
            id="session-activity-agent-tab-main"
            testId="session-activity-agent-tab-main"
            label="Main"
            selected={selectedAgentId === null}
            count={mainEvents.length}
            activeCount={mainActiveCount}
            onClick={() => setSelectedAgentId(null)}
            onKeyDown={(event) => moveTabFocus(event, 0)}
          />
          {agentScopes.map((scope, index) => (
            <AgentScopeTab
              key={scope.agentId}
              id={`session-activity-agent-tab-${index}`}
              testId={`session-activity-agent-tab-${scope.agentId}`}
              label={scope.label}
              title={scope.agentId}
              selected={selectedAgentId === scope.agentId}
              count={scope.count}
              activeCount={scope.activeCount}
              onClick={() => setSelectedAgentId(scope.agentId)}
              onKeyDown={(event) => moveTabFocus(event, index + 1)}
            />
          ))}
        </div>
      ) : null}
      <div
        role={agentScopes.length > 0 ? 'tabpanel' : undefined}
        aria-labelledby={agentScopes.length > 0 ? selectedTabId : undefined}
        data-testid="session-activity-agent-panel"
        className="min-h-0 flex-1"
      >
        <div
          data-testid="session-activity-layout"
          data-layout={embedded ? 'stacked' : 'responsive'}
          className={
            embedded
              ? 'grid h-full min-h-0 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] gap-3 overflow-hidden'
              : 'grid min-h-0 gap-3 lg:grid-cols-[minmax(0,1.45fr)_minmax(16rem,0.7fr)]'
          }
        >
          <section
            className={`min-h-0 min-w-0 rounded-3 border border-border-1 bg-surface-well p-3 shadow-[inset_0_0_60px_var(--accent-muted)] ${embedded ? 'flex h-full flex-col overflow-hidden' : ''}`}
            data-testid="session-activity-topology"
          >
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-display text-lg font-semibold tracking-tight text-fg-1">
                  Live session topology
                </p>
                <p className="mt-0.5 text-xs text-fg-3">
                  {contextLabel
                    ? `Selected context: ${contextLabel}`
                    : 'Correlated provider operations for this chat only'}
                </p>
              </div>
              <div
                className="flex items-center gap-2 rounded-full border border-accent-border bg-surface-panel px-3 py-1 text-xs text-fg-2"
                aria-live="polite"
                data-testid="session-activity-summary"
              >
                <Activity className="h-3.5 w-3.5 text-accent" aria-hidden />
                <span className="max-w-64 truncate">
                  Now: {board.currentAction}
                </span>
                {board.activeSubagents > 0 ? (
                  <span className="font-mono text-2xs text-accent">
                    {board.activeSubagents} agent
                    {board.activeSubagents === 1 ? '' : 's'}
                  </span>
                ) : null}
              </div>
            </div>

            <div
              className={`relative mx-auto w-full ${embedded ? 'min-h-0 flex-1' : 'aspect-square max-w-[34rem]'}`}
            >
              <svg
                viewBox="0 0 420 430"
                className="h-full w-full overflow-visible"
                role="img"
                aria-label="Session activity map for the current Harness session"
                data-testid="session-activity-map"
              >
                <circle
                  cx={CENTER.x}
                  cy={CENTER.y}
                  r="93"
                  fill="none"
                  stroke="currentColor"
                  className="text-border-2"
                  strokeDasharray="2 8"
                />
                <circle
                  cx={CENTER.x}
                  cy={CENTER.y}
                  r="137"
                  fill="none"
                  stroke="currentColor"
                  className="text-border-1"
                  strokeDasharray="2 10"
                />
                {board.stations.map((station) => {
                  const target = POSITIONS[station.station];
                  return (
                    <line
                      key={`spoke-${station.station}`}
                      x1={CENTER.x}
                      y1={CENTER.y}
                      x2={target.x}
                      y2={target.y}
                      stroke="currentColor"
                      strokeWidth="1"
                      className="text-border-1"
                    />
                  );
                })}
                {board.routes.map((route) => {
                  const target = POSITIONS[route.station];
                  const start =
                    route.direction === 'outbound' ? CENTER : target;
                  const end = route.direction === 'outbound' ? target : CENTER;
                  const motionPath = `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
                  const particleCount = reducedMotion
                    ? 1
                    : route.active
                      ? 3
                      : 1;
                  return (
                    <g
                      key={`${route.operationId}:${route.status}`}
                      data-testid="activity-route"
                      data-status={route.status}
                      data-direction={route.direction}
                      style={{ opacity: route.opacity }}
                      aria-hidden="true"
                    >
                      {route.active ? (
                        <line
                          x1={start.x}
                          y1={start.y}
                          x2={end.x}
                          y2={end.y}
                          stroke="currentColor"
                          strokeWidth="8"
                          strokeLinecap="round"
                          className="text-accent opacity-10"
                        />
                      ) : null}
                      <line
                        x1={start.x}
                        y1={start.y}
                        x2={end.x}
                        y2={end.y}
                        stroke="currentColor"
                        strokeWidth={route.active ? 2.5 : 1.5}
                        strokeLinecap="round"
                        strokeDasharray={route.background ? '4 5' : undefined}
                        className={
                          route.status === 'failed' ||
                          route.status === 'blocked'
                            ? 'text-danger'
                            : route.active
                              ? 'text-accent'
                              : 'text-fg-3'
                        }
                      />
                      {Array.from({ length: particleCount }, (_, index) => (
                        <circle
                          key={index}
                          r={index === 0 ? 4 : 2.75}
                          cx={reducedMotion ? end.x : undefined}
                          cy={reducedMotion ? end.y : undefined}
                          fill="currentColor"
                          data-testid="activity-route-particle"
                          className={
                            route.status === 'failed' ||
                            route.status === 'blocked'
                              ? 'text-danger'
                              : 'text-accent'
                          }
                          opacity={index === 0 ? 1 : 0.55}
                        >
                          {!reducedMotion ? (
                            <animateMotion
                              dur={route.active ? '1.8s' : '1.1s'}
                              begin={`${index * 0.45}s`}
                              repeatCount={route.active ? 'indefinite' : '1'}
                              path={motionPath}
                            />
                          ) : null}
                        </circle>
                      ))}
                    </g>
                  );
                })}

                <g data-testid="session-core">
                  <circle
                    cx={CENTER.x}
                    cy={CENTER.y}
                    r="68"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-accent"
                    opacity={
                      board.routes.some((route) => route.active) ? 0.3 : 0
                    }
                    data-testid="session-core-signal"
                    data-active={board.routes.some((route) => route.active)}
                  >
                    {!reducedMotion &&
                    board.routes.some((route) => route.active) ? (
                      <>
                        <animate
                          attributeName="r"
                          values="62;78"
                          dur="1.8s"
                          repeatCount="indefinite"
                        />
                        <animate
                          attributeName="opacity"
                          values="0.35;0"
                          dur="1.8s"
                          repeatCount="indefinite"
                        />
                      </>
                    ) : null}
                  </circle>
                  <circle
                    cx={CENTER.x}
                    cy={CENTER.y}
                    r="68"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="10"
                    className="text-accent opacity-10"
                  />
                  <circle
                    cx={CENTER.x}
                    cy={CENTER.y}
                    r="58"
                    fill="currentColor"
                    className="text-surface-card"
                    stroke="var(--accent)"
                    strokeWidth="2"
                  />
                  <circle
                    cx={CENTER.x}
                    cy={CENTER.y}
                    r="50"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="4"
                    strokeDasharray={`${(board.contextPressure ?? 0) * 314} 314`}
                    transform={`rotate(-90 ${CENTER.x} ${CENTER.y})`}
                    className={
                      board.contextTone === 'red'
                        ? 'text-danger'
                        : board.contextTone === 'amber'
                          ? 'text-warn'
                          : 'text-accent'
                    }
                    data-testid="context-pressure-ring"
                    data-tone={board.contextTone}
                  />
                  <text
                    x={CENTER.x}
                    y={CENTER.y - 10}
                    textAnchor="middle"
                    className="fill-fg-1 text-sm font-semibold uppercase tracking-[0.18em]"
                  >
                    {harness ? HARNESS_LABELS[harness] : 'Harness'}
                  </text>
                  <text
                    x={CENTER.x}
                    y={CENTER.y + 10}
                    textAnchor="middle"
                    className="fill-fg-3 text-[9px]"
                  >
                    {board.currentModel ?? 'active session'}
                  </text>
                  <text
                    x={CENTER.x}
                    y={CENTER.y + 27}
                    textAnchor="middle"
                    className="fill-accent text-[8px]"
                  >
                    {board.contextPressure === undefined
                      ? totalCostMicros === undefined
                        ? 'context —'
                        : `turns ${formatUsdMicros(totalCostMicros)}`
                      : `${Math.round(board.contextPressure * 100)}% context${
                          totalCostMicros === undefined
                            ? ''
                            : ` · ${formatUsdMicros(totalCostMicros)}`
                        }`}
                  </text>
                </g>

                {board.stations.map((station) => {
                  const position = POSITIONS[station.station];
                  const circumference = 100.5;
                  return (
                    <g
                      key={station.station}
                      transform={`translate(${position.x} ${position.y})`}
                      data-testid={`activity-station-${station.station}`}
                      data-status={station.status}
                    >
                      <circle
                        r="28"
                        className="fill-surface-card stroke-border-2"
                        strokeWidth="1.5"
                      />
                      {station.status !== 'idle' ? (
                        <g
                          data-testid={`activity-station-signal-${station.station}`}
                          data-active={station.count > 0}
                        >
                          <circle
                            r="33"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={station.status === 'running' ? 8 : 5}
                            className={`${statusColor(station.status)} opacity-20`}
                          />
                          {!reducedMotion && station.count > 0 ? (
                            <circle
                              r="33"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              className={statusColor(station.status)}
                              opacity="0.28"
                            >
                              <animate
                                attributeName="r"
                                values="33;42"
                                dur="1.8s"
                                repeatCount="indefinite"
                              />
                              <animate
                                attributeName="opacity"
                                values="0.28;0"
                                dur="1.8s"
                                repeatCount="indefinite"
                              />
                            </circle>
                          ) : null}
                        </g>
                      ) : null}
                      <circle
                        r="21"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeDasharray={`${station.minuteProgress * circumference} ${circumference}`}
                        transform="rotate(-90)"
                        className={statusColor(station.status)}
                      />
                      <circle
                        r="24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1"
                        strokeDasharray={`${station.tenMinuteProgress * 151} 151`}
                        transform="rotate(-90)"
                        className="text-fg-3"
                      />
                      <foreignObject x="-10" y="-10" width="20" height="20">
                        <div
                          className={`flex h-5 w-5 items-center justify-center ${statusColor(station.status)}`}
                        >
                          {stationIcon(station.station)}
                        </div>
                      </foreignObject>
                      <text
                        textAnchor="middle"
                        y="43"
                        className="fill-fg-1 text-[10px] font-semibold"
                      >
                        {station.label}
                      </text>
                      <text
                        textAnchor="middle"
                        y="56"
                        className="fill-fg-3 text-[8px] font-mono"
                      >
                        {station.count > 0 ? station.count : ''}
                      </text>
                      {station.count > 1 ? (
                        <text
                          x="19"
                          y="-18"
                          textAnchor="middle"
                          className="fill-accent text-[9px] font-bold"
                        >
                          ×{station.count}
                        </text>
                      ) : null}
                      {station.faults > 0 ? (
                        <text
                          x="-20"
                          y="-18"
                          textAnchor="middle"
                          className="fill-danger text-[9px] font-bold"
                        >
                          !{station.faults}
                        </text>
                      ) : null}
                      {station.activeAgents > 0 ? (
                        <circle cx="20" cy="18" r="4" className="fill-accent" />
                      ) : null}
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="mt-2 grid grid-cols-3 gap-2 text-center text-2xs text-fg-3">
              <PulseLabel
                active={board.modelSwitchPulse}
                label="Model switched"
              />
              <PulseLabel
                active={board.compactionPulse}
                label="Context compacted"
              />
              <PulseLabel
                active={board.answerReadyPulse}
                label="Answer ready"
              />
            </div>
          </section>

          <aside
            className="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden"
            data-testid="session-activity-details"
          >
            <div
              className={`shrink-0 rounded-2 border px-3 py-2 text-xs ${fidelityCopy.tone}`}
            >
              {fidelityCopy.text}
            </div>
            <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3 border border-border-1 bg-surface-panel">
              <div className="flex items-center justify-between border-b border-border-1 px-3 py-2">
                <h3 className="text-xs font-semibold uppercase tracking-caps text-fg-2">
                  Recent activity
                </h3>
                {board.unresolvedFaults > 0 ? (
                  <span className="rounded-full bg-danger-muted px-2 py-0.5 text-2xs font-medium text-danger">
                    {board.unresolvedFaults} unresolved
                  </span>
                ) : null}
              </div>
              <div
                className={
                  embedded
                    ? 'min-h-0 flex-1 overflow-y-auto p-2'
                    : 'max-h-[28rem] overflow-y-auto p-2'
                }
              >
                {board.feed.length === 0 ? (
                  <p
                    className={`px-2 text-center text-xs text-fg-3 ${embedded ? 'flex h-full items-center justify-center py-4' : 'py-8'}`}
                  >
                    {emptyLabel}
                  </p>
                ) : (
                  <ol className="space-y-1" data-testid="session-activity-feed">
                    {board.feed.map((item) => (
                      <li
                        key={item.key}
                        data-operation-id={item.operationId}
                        title={activityTooltip(
                          item,
                          costMicrosByOperationId?.get(item.operationId),
                        )}
                        tabIndex={0}
                        className="flex items-center gap-2 rounded-2 px-2 py-2 text-xs text-fg-2 outline-none hover:bg-bg-3 focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2 border border-border-1 bg-surface-well text-fg-2"
                          data-testid={`activity-action-icon-${item.action ?? `station-${item.station}`}`}
                        >
                          {actionIcon(item.action, item.station)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-fg-1">
                            {item.actionLabel}
                          </span>
                          <span
                            className={`block truncate text-2xs text-fg-3 ${item.commandSummary ? 'font-mono' : ''}`}
                          >
                            {item.detail}
                          </span>
                          <span className="mt-0.5 block text-2xs text-fg-3">
                            Turn est.{' '}
                            {costMicrosByOperationId?.has(item.operationId)
                              ? formatUsdMicros(
                                  costMicrosByOperationId.get(
                                    item.operationId,
                                  ) ?? 0,
                                )
                              : 'unpriced'}
                          </span>
                        </span>
                        {item.background ? (
                          <span className="rounded-full border border-border-1 px-1.5 py-0.5 text-2xs text-fg-3">
                            bg
                          </span>
                        ) : null}
                        <span className="flex shrink-0 flex-col items-end gap-0.5">
                          <span
                            className={`flex items-center gap-1 text-2xs capitalize ${statusColor(item.status)}`}
                          >
                            {statusIcon(item.status)}
                            {item.status}
                          </span>
                          <time className="font-mono text-2xs text-fg-3">
                            {formatAge(item.durationMs, true)}
                          </time>
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
});

function AgentScopeTab({
  id,
  testId,
  label,
  title,
  selected,
  count,
  activeCount,
  onClick,
  onKeyDown,
}: {
  id: string;
  testId: string;
  label: string;
  title?: string;
  selected: boolean;
  count: number;
  activeCount: number;
  onClick: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
}): React.JSX.Element {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      title={title}
      data-testid={testId}
      data-count={count}
      data-active={activeCount}
      className={`flex shrink-0 items-center gap-1.5 rounded-2 px-3 py-1.5 text-xs transition-colors ${
        selected
          ? 'bg-surface-card text-fg-1 shadow-xs'
          : 'text-fg-3 hover:bg-bg-3 hover:text-fg-1'
      }`}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {activeCount > 0 ? (
        <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
      ) : null}
      <span>{label}</span>
      <span className="font-mono text-2xs text-fg-3">{count}</span>
    </button>
  );
}

function PulseLabel({
  active,
  label,
}: {
  active: boolean;
  label: string;
}): React.JSX.Element {
  return (
    <div
      className={`flex items-center justify-center gap-1 rounded-2 border px-2 py-1.5 transition-colors ${
        active
          ? 'border-accent-border bg-accent-muted text-fg-1 motion-safe:animate-pulse'
          : 'border-border-1 bg-surface-well'
      }`}
      data-active={active}
    >
      {label === 'Answer ready' ? (
        <Bot className="h-3 w-3" aria-hidden />
      ) : (
        <Activity className="h-3 w-3" aria-hidden />
      )}
      {label}
    </div>
  );
}

function formatAge(ageMs: number, showSeconds: boolean): string {
  if (ageMs < 1000) return 'now';
  if (showSeconds) {
    const totalSeconds = Math.floor(ageMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return minutes === 0
      ? `${seconds}s`
      : `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }
  if (ageMs < 60_000) return `${Math.floor(ageMs / 1000)}s`;
  return `${Math.floor(ageMs / 60_000)}m`;
}

function activityTooltip(
  item: ReturnType<typeof reduceSessionActivity>['feed'][number],
  costMicros: number | undefined,
): string {
  return [
    item.actionLabel,
    item.detail,
    `Status: ${item.status}`,
    `Duration: ${formatAge(item.durationMs, true)}`,
    `Turn estimate: ${
      costMicros === undefined ? 'unpriced' : formatUsdMicros(costMicros)
    }`,
    item.agentId ? `Agent: ${item.agentId}` : undefined,
  ]
    .filter((part): part is string => Boolean(part))
    .join('\n');
}
