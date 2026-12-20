import { useCallback, useEffect, useRef, useState } from 'react';

import type { HarnessId } from '@shared/harness';
import type { HarnessInfo } from '@shared/ipc';
import { Button } from '@renderer/components/ui';
import { invoke, subscribeStream } from '@renderer/ipc';
import type {
  DisposableAgentProvider,
  RendererTransport,
} from '@renderer/ipc/transport';

const PROVIDERS = {
  claude: { id: 'claude_code', label: 'Claude Code' },
  codex: { id: 'codex', label: 'Codex' },
} as const;

type ConnectionOperation =
  | {
      kind: 'connect';
      provider: DisposableAgentProvider;
      abort: AbortController;
    }
  | { kind: 'disconnect'; provider: DisposableAgentProvider };

export function DisposableAgentConnection({
  selected,
  transport,
}: {
  selected: HarnessId;
  transport: RendererTransport;
}): React.JSX.Element {
  const provider =
    selected === 'claude_code'
      ? 'claude'
      : selected === 'codex'
        ? 'codex'
        : null;
  const [agents, setAgents] = useState<HarnessInfo[] | null>(null);
  const [checking, setChecking] = useState(true);
  const [operation, setOperation] = useState<ConnectionOperation | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const activeOperation = useRef<ConnectionOperation | null>(null);
  const statusRead = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    const read = ++statusRead.current;
    setChecking(true);
    setStatusUnavailable(false);
    try {
      const next = await invoke('harness:list', undefined);
      if (read === statusRead.current) setAgents(next);
    } catch {
      if (read === statusRead.current) {
        setAgents(null);
        setStatusUnavailable(true);
      }
    } finally {
      if (read === statusRead.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      statusRead.current += 1;
      const pending = activeOperation.current;
      activeOperation.current = null;
      if (pending?.kind === 'connect') pending.abort.abort();
    };
  }, [refresh]);

  const run = async (request: ConnectionOperation): Promise<void> => {
    if (activeOperation.current !== null) return;
    activeOperation.current = request;
    setOperation(request);
    setCancelling(false);
    setNotice(null);
    const { provider } = request;
    const { label } = PROVIDERS[provider];
    let notice: string | null = null;
    try {
      if (request.kind === 'connect') {
        let authenticated = false;
        await subscribeStream(
          'onboarding:login',
          { provider, method: 'cli' },
          (chunk) => {
            if (chunk.kind === 'finished' && chunk.provider === provider) {
              authenticated = chunk.authenticated;
            }
          },
          { signal: request.abort.signal },
        );
        if (!authenticated) notice = `${label} sign-in did not complete.`;
      } else {
        await transport.disconnectDisposableAgent?.(provider);
      }
    } catch (error) {
      notice =
        request.kind === 'disconnect'
          ? `Could not disconnect ${label}.`
          : request.abort.signal.aborted
            ? error instanceof DOMException && error.name === 'AbortError'
              ? null
              : `Could not confirm that ${label} sign-in was cancelled.`
            : `Could not complete ${label} sign-in.`;
    }
    if (activeOperation.current !== request) return;
    // Provider status, rather than the stream or command result, determines the displayed connection.
    await refresh();
    if (activeOperation.current !== request) return;
    activeOperation.current = null;
    setOperation(null);
    setNotice(notice);
  };

  const cancel = (): void => {
    const pending = activeOperation.current;
    if (pending?.kind !== 'connect') return;
    setCancelling(true);
    pending.abort.abort();
  };

  const providerStatus =
    provider === null
      ? undefined
      : agents?.find((agent) => agent.id === PROVIDERS[provider].id)?.detect;
  const busy = operation !== null || checking;

  return (
    <div className="mb-5 border-b border-border-1 pb-4">
      <h2 className="mb-2 text-base font-semibold text-fg-1">Connection</h2>
      <p className="mb-3 text-sm text-fg-2">
        Follow the provider’s sign-in steps in your browser. The connection is
        for this test session.
      </p>
      <p
        data-testid="disposable-agent-status"
        role="status"
        className="text-sm text-fg-1"
      >
        {provider === null
          ? 'Connection setup is unavailable for Cursor.'
          : checking
            ? 'Checking connection…'
            : statusUnavailable
              ? 'Could not check the connection.'
              : providerStatus?.installed !== true
                ? 'CLI unavailable.'
                : providerStatus.authenticated
                  ? 'Connected'
                  : 'Not connected'}
      </p>
      {notice ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {notice}
        </p>
      ) : null}
      {operation ? (
        <p className="mt-2 text-sm text-fg-2" role="status">
          {operation.kind === 'disconnect'
            ? `Disconnecting ${PROVIDERS[operation.provider].label}…`
            : cancelling
              ? 'Cancelling sign-in…'
              : `Waiting for ${PROVIDERS[operation.provider].label} sign-in…`}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {provider !== null && providerStatus?.installed ? (
          providerStatus.authenticated ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              data-testid="disposable-agent-disconnect"
              onClick={() => void run({ kind: 'disconnect', provider })}
            >
              Disconnect
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              data-testid="disposable-agent-connect"
              onClick={() =>
                void run({
                  kind: 'connect',
                  provider,
                  abort: new AbortController(),
                })
              }
            >
              Connect
            </Button>
          )
        ) : null}
        {provider !== null ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            data-testid="disposable-agent-refresh"
            onClick={() => void refresh()}
          >
            Refresh
          </Button>
        ) : null}
        {operation?.kind === 'connect' ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={cancelling}
            data-testid="disposable-agent-cancel"
            onClick={cancel}
          >
            Cancel sign-in
          </Button>
        ) : null}
      </div>
    </div>
  );
}
