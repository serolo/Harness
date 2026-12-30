import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, KeyRound, TerminalSquare } from 'lucide-react';
import type { HarnessId } from '@shared/harness';
import { Button } from '@renderer/components/ui';
import {
  offlineAgentReply,
  type OfflineAgentProvider,
  type OfflineAgentRequest,
  type OfflineAgentState,
  type OfflineAgentTransport,
} from '@renderer/ipc/offlineAgents';
import {
  agentConnectionPolicy,
  synchronizeAgentMethod,
  type AgentMethod,
} from './agentConnectionPolicy';

export function AgentAuthCard({
  method,
  title,
  selected,
  disabled,
  detail,
  onClick,
}: {
  method: AgentMethod;
  title: string;
  selected: boolean;
  disabled: boolean;
  detail: string;
  onClick: () => void;
}): React.JSX.Element {
  const Icon = method === 'cli' ? TerminalSquare : KeyRound;
  return (
    <button
      type="button"
      data-testid={`agent-auth-${method}`}
      aria-pressed={selected}
      data-selected={selected ? 'true' : 'false'}
      disabled={disabled}
      onClick={onClick}
      className={`relative flex min-h-28 flex-col items-center justify-center rounded-2 border ${
        selected
          ? 'border-accent bg-bg-4 text-fg-1'
          : 'border-border-1 bg-surface-well text-fg-2 enabled:hover:border-border-2 enabled:hover:bg-bg-4'
      } disabled:cursor-default disabled:opacity-70`}
    >
      {selected ? (
        <CheckCircle2 className="absolute right-3 top-3 h-4 w-4" aria-hidden />
      ) : null}
      <Icon className="mb-2 h-5 w-5" aria-hidden />
      <span className="text-sm font-semibold">{title}</span>
      <span className="mt-1 text-xs text-fg-3">{detail}</span>
    </button>
  );
}

export function canSimulateAgents(transport: OfflineAgentTransport): boolean {
  return (
    transport.disposableSettings === true &&
    transport.disposableWorkspaceReview === true &&
    typeof transport.offlineAgents === 'function' &&
    !transport.disposableAgentConnections &&
    !transport.disposableGithubReads &&
    !transport.disposableFixtureKnowledge &&
    !transport.disposableFixtureKnowledgeRejection &&
    !transport.disposableFixtureKnowledgeApproval &&
    !transport.disposableFixtureRuns &&
    !transport.disposableFixtureDiff &&
    !transport.disposableFixtureGitWorkbench &&
    !transport.disposableFixtureGitStaging &&
    !transport.disposableFixtureChat &&
    !transport.disposableFixtureChatStream &&
    !transport.disposableFixtureChatForkStream &&
    !transport.disposableFixtureChatResume &&
    !transport.disposableFixtureChatEdit &&
    !transport.disposableFixtureChatActions
  );
}

type Action = OfflineAgentRequest['action'];
type View = {
  provider: OfflineAgentProvider;
  state?: OfflineAgentState;
  busy?: Action;
};
const CANCEL_AFTER_MS = 115_000; // Leave time for cancellation before the native two-minute limit.

function followUp(
  state: OfflineAgentState,
  action: Exclude<Action, 'read'>,
): OfflineAgentRequest {
  const { provider, revision, token } = state;
  return { action, provider, revision, token };
}

async function retireAttempt(
  transport: OfflineAgentTransport,
  state: OfflineAgentState,
) {
  try {
    await transport.offlineAgents?.(followUp(state, 'cancel'));
  } catch {
    // A replacement read or a retired feed can already have revoked this lease.
  }
}

function useOfflineConnection(
  selected: HarnessId,
  transport: OfflineAgentTransport,
) {
  const [choice, setChoice] = useState<AgentMethod>('cli');
  const [view, setView] = useState<View>();
  const dispatch = useRef<(action: Action) => void>();
  const enabled = canSimulateAgents(transport);

  useEffect(() => {
    if (selected === 'cursor' || !enabled) {
      setView(undefined);
      return;
    }
    const provider = selected;
    let retired = false;
    let state: OfflineAgentState | undefined;
    let active: OfflineAgentRequest | undefined;
    let cancelOnBegin = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Keep the current lease and request in this effect's scope. A tab switch
    // can retire a pending attempt before React paints its response.
    async function run(action: Action): Promise<void> {
      if (retired) return;
      if (active) {
        if (action !== 'cancel') return;
        if (active.action === 'begin') cancelOnBegin = true;
        if (active.action !== 'complete') return;
      }
      if (action !== 'read' && !state) return;
      clearTimeout(timer);
      const request: OfflineAgentRequest =
        action === 'read' || !state
          ? { action: 'read', provider }
          : followUp(state, action);
      active = request;
      setView({ provider, state, busy: action });
      try {
        const reply = offlineAgentReply(
          request,
          await transport.offlineAgents?.(request),
        );
        if (!reply) throw new Error('Invalid simulation response');
        if (retired || active !== request) {
          if (reply.pending) void retireAttempt(transport, reply);
          return;
        }
        const previous = state;
        state = reply;
        active = undefined;
        if (reply.pending && cancelOnBegin) {
          cancelOnBegin = false;
          return run('cancel');
        }
        if (reply.pending)
          timer = setTimeout(() => void run('cancel'), CANCEL_AFTER_MS);
        setChoice((method) =>
          synchronizeAgentMethod(
            method,
            previous?.authMethod ?? 'none',
            reply.authMethod,
            previous === undefined,
          ),
        );
        setView({ provider, state });
      } catch {
        if (retired || active !== request) return;
        // The write may already have committed. Only a new read can recover.
        state = undefined;
        active = undefined;
        cancelOnBegin = false;
        setView({ provider });
      }
    }

    dispatch.current = (action) => void run(action);
    // A StrictMode test mount must not acquire a lease on the live feed.
    queueMicrotask(() => void run('read'));
    return () => {
      retired = true;
      dispatch.current = undefined;
      clearTimeout(timer);
      if (state?.pending && active?.action !== 'cancel')
        void retireAttempt(transport, state);
    };
  }, [selected, transport, enabled]);

  const current = view?.provider === selected ? view : undefined;
  const select = (method: AgentMethod) => {
    if (method === choice) return;
    if (current?.state?.pending || current?.busy === 'begin')
      dispatch.current?.('cancel');
    setChoice(method);
  };
  return {
    method: selected === 'cursor' ? ('cli' as const) : choice,
    select,
    state: current?.state,
    busy: current
      ? current.busy
      : selected !== 'cursor'
        ? ('read' as const)
        : undefined,
    run: (action: Action) => dispatch.current?.(action),
  };
}

function connectionStatus(state: OfflineAgentState | undefined, busy?: Action) {
  if (busy)
    return busy === 'read' ? 'Checking simulation…' : 'Updating simulation…';
  if (!state) return 'Status unavailable. Refresh to try again.';
  if (state.error) return 'Simulation error. Retry to reset the sample.';
  if (!state.installed) return 'CLI missing. Select Installed to continue.';
  if (state.pending) return 'CLI setup pending';
  if (state.authMethod === 'api_key') return 'Connected · API key';
  if (state.authMethod === 'cli') return 'Connected · CLI';
  return 'Disconnected';
}

export function OfflineAgentConnection({
  selected,
  transport,
}: {
  selected: HarnessId;
  transport: OfflineAgentTransport;
}): React.JSX.Element | null {
  const { method, select, state, busy, run } = useOfflineConnection(
    selected,
    transport,
  );
  if (!canSimulateAgents(transport)) return null;
  const policy = agentConnectionPolicy(selected, method, state);
  const cursor = selected === 'cursor';
  const pending = state?.pending === true;
  const disabled = !!busy || pending;
  const ready = state && state.installed && !state.error;
  const detail = (card: AgentMethod) => {
    if (cursor) return 'Unavailable in simulation';
    if (state && !policy.installed) return 'CLI missing';
    if (policy.authMethod === card) return 'Current';
    if (card === 'cli' && state?.cli) return 'Retained CLI session';
    return card === 'cli' ? 'Simulated CLI session' : 'Fixed sample key';
  };
  const button = (action: Action, label: string, blocked = disabled) => (
    <Button
      data-testid={`offline-agent-${action === 'read' ? 'refresh' : action}`}
      disabled={blocked}
      onClick={() => run(action)}
    >
      {label}
    </Button>
  );

  return (
    <div
      className="mb-5 space-y-3 border-b border-border-1 pb-5"
      data-testid="offline-agent-panel"
      data-provider={selected}
      data-revision={state?.revision}
      data-current={policy.authMethod}
      data-pending={pending}
      data-busy={!!busy}
      aria-busy={!!busy}
    >
      <h2 className="text-sm font-semibold text-fg-1">
        Offline simulation · No real account is connected
      </h2>
      <div className="grid grid-cols-2 gap-3">
        <AgentAuthCard
          method="cli"
          title={cursor ? 'Cursor account' : 'CLI'}
          selected={method === 'cli'}
          disabled={cursor}
          detail={detail('cli')}
          onClick={() => select('cli')}
        />
        <AgentAuthCard
          method="api_key"
          title={selected === 'claude_code' ? 'API Key' : 'API key'}
          selected={method === 'api_key'}
          disabled={!policy.supportsApiKey}
          detail={detail('api_key')}
          onClick={() => select('api_key')}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p
          data-testid="offline-agent-status"
          role="status"
          className="mr-auto text-sm text-fg-2"
        >
          {cursor
            ? 'Connection setup is unavailable for Cursor.'
            : connectionStatus(state, busy)}
        </p>
        {!cursor && button('read', state || busy ? 'Refresh' : 'Retry')}
      </div>
      {ready && (
        <div className="flex flex-wrap gap-2">
          {pending ? (
            <>
              {button('complete', 'Complete simulated CLI setup', !!busy)}
              {button('cancel', 'Cancel', !!busy && busy !== 'complete')}
            </>
          ) : policy.isManagedApiKey ? (
            state.configured ? (
              button('remove', 'Remove sample key')
            ) : (
              button('configure', 'Apply sample key')
            )
          ) : state.cli ? (
            button('disconnect', 'Disconnect simulated CLI')
          ) : state.configured ? (
            <p className="text-sm text-fg-2">
              Remove the sample key before starting CLI setup.
            </p>
          ) : (
            button('begin', 'Start simulated CLI setup')
          )}
        </div>
      )}
      {state && (
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-2 text-xs text-fg-3">
            Changing the sample resets this provider’s simulated connections.
          </legend>
          {button(
            'installed',
            state.error ? 'Retry' : 'Installed',
            disabled || (!!ready && !state.authenticated),
          )}
          {button('missing', 'Missing CLI', disabled || !state.installed)}
          {button('error', 'Simulate error', disabled || state.error)}
        </fieldset>
      )}
    </div>
  );
}
