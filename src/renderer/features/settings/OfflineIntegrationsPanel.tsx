import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Button, Select } from '@renderer/components/ui';
import {
  acceptsIntegrationAction,
  MAX_INTEGRATIONS_REVISION,
  offlineIntegrationsReply,
  type IntegrationSample,
  type OfflineIntegrationsRequest,
  type OfflineIntegrationsState,
  type OfflineIntegrationsTransport,
} from '@renderer/ipc/offlineIntegrations';
import {
  jiraConnectionPolicy,
  offlineJiraStatus,
} from './jiraConnectionPolicy';

export function canSimulateIntegrations(
  transport: OfflineIntegrationsTransport,
): transport is OfflineIntegrationsTransport {
  return (
    transport.disposableSettings === true &&
    transport.disposableWorkspaceReview === true &&
    typeof transport.offlineIntegrations === 'function' &&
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

type PrivateTransport = Pick<
  OfflineIntegrationsTransport,
  'offlineIntegrations' | 'integrationsLifetime'
>;
type View = {
  phase: 'loading' | 'busy' | 'ready' | 'pending' | 'error';
  state?: OfflineIntegrationsState;
  completing?: boolean;
};

const choices = [
  { value: '0', label: 'Installed and signed out' },
  { value: '1', label: 'Missing' },
  { value: '2', label: 'Unsupported site' },
  { value: '3', label: 'Inspection failure' },
];
const descriptions = [
  'The simulated CLI is installed and signed out.',
  'The simulated CLI is missing. Choose Installed and signed out to simulate installation.',
  'This sample site is unsupported. Choose another sample or simulate sign-in.',
  'The simulated inspection failed. Choose another sample or simulate sign-in.',
  'Sample site',
];
const CANCEL_AFTER_MS = 115_000; // Allow time for Cancel before native expiry.

function followUp(
  action: 'refresh' | 'begin' | 'complete' | 'cancel' | 'logout',
  { revision, token }: OfflineIntegrationsState,
): OfflineIntegrationsRequest {
  return { action, revision, token };
}

async function retire(
  transport: PrivateTransport,
  state: OfflineIntegrationsState,
) {
  try {
    await transport.offlineIntegrations?.(followUp('cancel', state));
  } catch {
    // A newer read, process loss or a published completion can retire it first.
  }
}

function useSimulation(transport: PrivateTransport) {
  const [view, setView] = useState<View>({ phase: 'loading' });
  const [refreshes, setRefreshes] = useState(0);
  const operation = useRef(0);
  const active = useRef<OfflineIntegrationsRequest['action']>();
  const pending = useRef<OfflineIntegrationsState>();

  async function send(
    request: OfflineIntegrationsRequest,
    before?: OfflineIntegrationsState,
  ) {
    const { action } = request;
    if (
      !acceptsIntegrationAction(before, request) ||
      (active.current &&
        !(active.current === 'complete' && action === 'cancel'))
    )
      return;
    const ticket = ++operation.current;
    active.current = action;
    if (action === 'cancel') pending.current = undefined;
    setView(
      action === 'read'
        ? { phase: 'loading' }
        : { phase: 'busy', state: before, completing: action === 'complete' },
    );
    try {
      let reply = offlineIntegrationsReply(
        request,
        await transport.offlineIntegrations?.(request),
        before,
      );
      if (operation.current !== ticket) {
        if (reply?.pending) void retire(transport, reply);
        return;
      }
      if (!reply) throw new Error();
      pending.current = reply.pending ? reply : undefined;
      // A publication acknowledgement is not a status check. Wait for the
      // verified refresh before displaying the resulting connection.
      if (action === 'complete' || action === 'logout') {
        active.current = 'refresh';
        setView({ phase: 'busy' });
        const refresh = followUp('refresh', reply);
        reply = offlineIntegrationsReply(
          refresh,
          await transport.offlineIntegrations?.(refresh),
          reply,
        );
        if (operation.current !== ticket) return;
        if (!reply) throw new Error();
      }
      if (active.current === 'refresh') setRefreshes((count) => count + 1);
      setView({ phase: reply.pending ? 'pending' : 'ready', state: reply });
    } catch {
      if (operation.current !== ticket) return;
      pending.current = undefined;
      setView({ phase: 'error' });
    } finally {
      if (operation.current === ticket) active.current = undefined;
    }
  }

  useLayoutEffect(() => {
    // StrictMode can retire the first mount before the read starts. A late
    // begin reply may only cancel the lease it acquired.
    const ticket = ++operation.current;
    setView({ phase: 'loading' });
    setRefreshes(0);
    queueMicrotask(() => {
      if (ticket === operation.current) void send({ action: 'read' });
    });
    return () => {
      operation.current++;
      active.current = undefined;
      if (pending.current) void retire(transport, pending.current);
      pending.current = undefined;
    };
  }, [transport]);

  const lifetime = transport.integrationsLifetime;
  useLayoutEffect(() => {
    if (!lifetime) return;
    const lost = () => {
      operation.current++;
      active.current = undefined;
      pending.current = undefined;
      setView({ phase: 'error' });
    };
    if (lifetime.aborted) return lost();
    lifetime.addEventListener('abort', lost);
    return () => lifetime.removeEventListener('abort', lost);
  }, [lifetime]);

  const attempt = view.state?.pending ? view.state : undefined;
  useEffect(() => {
    if (!attempt) return;
    const timer = setTimeout(() => {
      if (pending.current === attempt)
        void send(followUp('cancel', attempt), attempt);
    }, CANCEL_AFTER_MS);
    return () => clearTimeout(timer);
  }, [attempt]);

  return { ...view, refreshes, send };
}

export function OfflineIntegrationsPanel({
  transport,
}: {
  transport: PrivateTransport;
}): React.JSX.Element {
  const { phase, state, completing, refreshes, send } =
    useSimulation(transport);
  const policy = jiraConnectionPolicy(
    state ? offlineJiraStatus(state.status) : null,
    phase !== 'ready',
  );
  const frozen =
    policy.disabled || state?.revision === MAX_INTEGRATIONS_REVISION;
  const run = (action: Parameters<typeof followUp>[0]) => {
    if (state) void send(followUp(action, state), state);
  };
  return (
    <div
      className="space-y-4 py-4"
      data-testid="offline-integrations"
      data-state={phase}
      data-revision={state?.revision}
      data-status={state?.status}
      data-refreshes={refreshes}
    >
      <div className="rounded-3 border border-border-2 bg-bg-3 p-3">
        <h2 className="text-sm font-semibold text-fg-1">
          Offline integration simulation
        </h2>
        <p className="mt-1 text-sm text-fg-2">
          No real account is connected. Samples are discarded on quit.
        </p>
      </div>
      <div className="space-y-3 rounded-3 border border-border-1 bg-surface-well p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-fg-1">Jira Cloud</h3>
          <Button
            variant="ghost"
            size="sm"
            data-testid="integrations-refresh"
            disabled={policy.disabled}
            onClick={() => run('refresh')}
          >
            Refresh
          </Button>
        </div>
        <div role="status" className="space-y-1 text-sm text-fg-2">
          {state ? (
            <>
              <strong className={policy.connected ? 'text-ok' : 'text-fg-2'}>
                {policy.connected ? 'Connected' : 'Not connected'}
              </strong>
              {policy.connected ? (
                <p className="text-fg-1">Active site only</p>
              ) : null}
              <p>{descriptions[state.status]}</p>
            </>
          ) : null}
          {phase === 'loading' ? <p>Loading the sample…</p> : null}
          {phase === 'busy' ? <p>Updating the sample…</p> : null}
          {phase === 'pending' ? (
            <p>Simulated sign-in pending. Finish or cancel this attempt.</p>
          ) : null}
        </div>
        {phase === 'error' ? (
          <>
            <p role="alert" className="text-sm text-danger">
              Could not confirm the sample. Retry to read the saved status.
            </p>
            <Button
              size="sm"
              data-testid="integrations-retry"
              onClick={() => void send({ action: 'read' })}
            >
              Retry
            </Button>
          </>
        ) : null}
        {state && !policy.connected ? (
          <label className="flex flex-wrap items-center gap-3 text-sm text-fg-2">
            <span>CLI sample</span>
            <Select
              aria-label="CLI sample"
              data-testid="integrations-sample"
              disabled={frozen}
              value={String(state.status)}
              options={choices}
              autoComplete="off"
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (!choices.some((choice) => choice.value === value)) return;
                void send(
                  {
                    action: 'sample',
                    sample: Number(value) as IntegrationSample,
                    token: state.token,
                    revision: state.revision,
                  },
                  state,
                );
              }}
            />
          </label>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {state?.pending ? (
            <>
              <Button
                size="sm"
                variant="primary"
                data-testid="integrations-complete"
                disabled={phase !== 'pending'}
                onClick={() => run('complete')}
              >
                Finish
              </Button>
              <Button
                size="sm"
                data-testid="integrations-cancel"
                disabled={phase !== 'pending' && !completing}
                onClick={() => run('cancel')}
              >
                Cancel
              </Button>
            </>
          ) : (
            <>
              {policy.signIn ? (
                <Button
                  size="sm"
                  data-testid="integrations-begin"
                  disabled={frozen}
                  onClick={() => run('begin')}
                >
                  Simulate {policy.signIn}
                </Button>
              ) : null}
              {policy.logout ? (
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="integrations-logout"
                  disabled={frozen}
                  onClick={() => run('logout')}
                >
                  Simulate Log out
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>
      <p className="text-sm text-fg-3">
        GitHub account management is unavailable in this test session.
      </p>
    </div>
  );
}
