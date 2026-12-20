import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@renderer/components/ui';
import {
  ENVIRONMENT_LIMITS,
  offlineEnvironmentReply,
  proposedEnvironment,
  sameEnvironment,
  type EnvironmentProposal,
  type EnvironmentSnapshot,
  type OfflineEnvironmentRequest,
  type OfflineEnvironmentState,
  type OfflineEnvironmentTransport,
} from '@renderer/ipc/offlineEnvironment';
import {
  duplicateMcpEnvKeys,
  nextReveal,
  normalizeSamples,
} from './environmentPolicy';
import {
  draftPairs,
  OfflineEnvironmentRows,
  sampleDraft,
  type EnvironmentDraft,
} from './OfflineEnvironmentRows';

export function canSimulateEnvironment(
  transport: OfflineEnvironmentTransport,
): transport is OfflineEnvironmentTransport {
  return (
    transport.disposableSettings === true &&
    transport.disposableWorkspaceReview === true &&
    typeof transport.offlineEnvironment === 'function' &&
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
  OfflineEnvironmentTransport,
  'offlineEnvironment' | 'environmentLifetime'
>;
export type OfflineEnvironmentEditorProps = { transport: PrivateTransport };

const CANCEL_AFTER_MS = 115_000; // Leave room for Cancel before the two-minute native expiry.
const status = {
  loading: 'Loading samples…',
  ready: 'Choose a sample to start editing.',
  dirty:
    'Save or cancel these edits before editing the other collection. Blank names are skipped.',
  preparing: 'Checking changes…',
  pending: 'Confirm changes to these samples.',
  saving: 'Saving samples…',
  cancelling: 'Cancelling…',
  error:
    'Could not confirm the current samples. Retry to read the saved configuration.',
};

type View = {
  phase: keyof typeof status;
  source?: OfflineEnvironmentState;
  draft?: EnvironmentDraft;
  dirty?: keyof EnvironmentDraft;
  proposed?: EnvironmentSnapshot;
  reset?: boolean;
  saved?: boolean;
};

function change({
  source,
  draft,
  dirty,
}: View): EnvironmentProposal | undefined {
  if (
    !source ||
    !dirty ||
    !draft ||
    source.revision >= ENVIRONMENT_LIMITS.revision
  )
    return;
  const { env, mcp } = draft;
  // Check per server before constructing a single wire row. Never collapse
  // duplicate nested keys into a valid-looking map.
  if (
    dirty === 'mcp' &&
    mcp.some(
      (server) => duplicateMcpEnvKeys({ env: draftPairs(server.env) }).size,
    )
  )
    return;
  const proposal =
    dirty === 'env'
      ? { env: normalizeSamples(draftPairs(env)) }
      : {
          mcp: mcp.map((server) => ({
            server: server.value,
            args: server.args.map((arg) => arg.value),
            env: normalizeSamples(draftPairs(server.env)),
          })),
        };
  if (!sameEnvironment(source, proposedEnvironment(source, proposal)))
    return proposal;
  return;
}

function followUp(
  action: 'commit' | 'cancel',
  { token, revision }: OfflineEnvironmentState,
): OfflineEnvironmentRequest {
  return { action, token, revision };
}

async function retire(
  transport: PrivateTransport,
  state: OfflineEnvironmentState,
) {
  try {
    await transport.offlineEnvironment?.(followUp('cancel', state));
  } catch {
    // A replacement read or a published commit may already own the lease.
  }
}

export function OfflineEnvironmentEditor({
  transport,
}: OfflineEnvironmentEditorProps): React.JSX.Element {
  const [view, setView] = useState<View>({ phase: 'loading' });
  const [revealed, setRevealed] = useState<number | null>(null);
  const rowId = useRef(0);
  const nextId = () => ++rowId.current;
  const operation = useRef(0);
  const active = useRef<OfflineEnvironmentRequest['action']>();
  const pending = useRef<OfflineEnvironmentState>();
  const { phase, source, draft } = view;

  function showSnapshot(state: OfflineEnvironmentState, saved = false) {
    setView({
      phase: 'ready',
      source: state,
      draft: sampleDraft(state, nextId),
      saved,
    });
    setRevealed(nextReveal);
  }

  async function send(request: OfflineEnvironmentRequest, previous?: View) {
    const { action } = request;
    if (active.current && !(active.current === 'commit' && action === 'cancel'))
      return;
    const ticket = ++operation.current;
    active.current = action;
    const before = previous?.source;
    const proposal =
      request.action === 'prepare' && before
        ? proposedEnvironment(before, request)
        : previous?.proposed;
    if (action === 'cancel') pending.current = undefined;
    setRevealed(nextReveal);
    setView(
      action === 'read'
        ? { phase: 'loading' }
        : {
            ...previous,
            phase:
              action === 'prepare'
                ? 'preparing'
                : action === 'commit'
                  ? 'saving'
                  : 'cancelling',
            saved: false,
          },
    );
    try {
      const reply = offlineEnvironmentReply(
        request,
        await transport.offlineEnvironment?.(request),
      );
      if (ticket !== operation.current) {
        if (reply?.pending) void retire(transport, reply);
        return;
      }
      const expected = action === 'commit' ? proposal : before;
      if (
        !reply ||
        reply.token === before?.token ||
        (action === 'read'
          ? before &&
            (reply.revision < before.revision ||
              (reply.revision === before.revision &&
                !sameEnvironment(before, reply)))
          : !expected || !sameEnvironment(expected, reply))
      )
        throw new Error();
      pending.current = reply.pending ? reply : undefined;
      if (reply.pending) {
        setView({
          ...previous,
          phase: 'pending',
          source: reply,
          proposed: proposal,
          reset: 'reset' in request,
          saved: false,
        });
      } else {
        showSnapshot(reply, action === 'commit');
      }
    } catch {
      if (ticket !== operation.current) return;
      pending.current = undefined;
      setView({ phase: 'error' });
    } finally {
      if (ticket === operation.current) active.current = undefined;
    }
  }

  useLayoutEffect(() => {
    // StrictMode's first mount can retire before it starts a read. A late
    // prepare must be retired with its own token, never the successor's.
    const ticket = ++operation.current;
    setRevealed(nextReveal);
    setView({ phase: 'loading' });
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

  const lifetime = transport.environmentLifetime;
  useLayoutEffect(() => {
    if (!lifetime) return;
    const lost = () => {
      ++operation.current;
      active.current = undefined;
      pending.current = undefined;
      setRevealed(nextReveal);
      setView({ phase: 'error' });
    };
    if (lifetime.aborted) return lost();
    lifetime.addEventListener('abort', lost);
    return () => lifetime.removeEventListener('abort', lost);
  }, [lifetime]);

  useEffect(() => {
    if (phase !== 'pending' || !source) return;
    const timeout = setTimeout(() => {
      if (pending.current === source)
        void send(followUp('cancel', source), view);
    }, CANCEL_AFTER_MS);
    return () => clearTimeout(timeout);
  }, [view]);

  function edit(patch: Partial<EnvironmentDraft>) {
    if (!draft || active.current || (phase !== 'ready' && phase !== 'dirty'))
      return;
    const dirty = patch.env ? 'env' : 'mcp';
    if (view.dirty && view.dirty !== dirty) return;
    setRevealed(nextReveal);
    setView({
      ...view,
      draft: { ...draft, ...patch },
      dirty,
      phase: 'dirty',
      saved: false,
    });
  }

  function prepare(proposal: EnvironmentProposal) {
    if (!source) return;
    const { revision, token } = source;
    void send({ action: 'prepare', revision, token, ...proposal }, view);
  }

  const proposed = change(view);
  const confirming =
    phase === 'pending' || phase === 'saving' || phase === 'cancelling';
  const ready = phase === 'ready';
  return (
    <div
      className="flex flex-col gap-3 px-3 pb-2"
      data-testid="offline-environment"
      data-state={phase}
      data-revision={source?.revision}
    >
      <div className="rounded-md border border-border-1 bg-surface-well p-3">
        <h3 className="text-sm font-semibold text-fg-1">
          Offline configuration simulation
        </h3>
        <p className="mt-1 text-xs text-fg-2">
          Samples are discarded on quit. They never run or affect your projects.
        </p>
      </div>
      {draft && source ? (
        <OfflineEnvironmentRows
          draft={draft}
          controls={{
            nextId,
            revealed,
            toggle: (id) => setRevealed((current) => nextReveal(current, id)),
          }}
          editable={(section) =>
            source.revision < ENVIRONMENT_LIMITS.revision &&
            (ready || (phase === 'dirty' && view.dirty === section))
          }
          edit={edit}
        />
      ) : null}
      <p
        role={phase === 'error' ? 'alert' : 'status'}
        className={
          phase === 'error' ? 'text-xs text-danger' : 'text-xs text-fg-2'
        }
      >
        {view.saved
          ? 'Samples saved.'
          : phase === 'pending' && view.reset
            ? 'Reset all sample variables and servers?'
            : status[phase]}
      </p>
      {phase === 'error' ? (
        <Button
          size="sm"
          data-testid="environment-retry"
          onClick={() => void send({ action: 'read' })}
        >
          Retry
        </Button>
      ) : source ? (
        <div className="flex flex-wrap gap-2">
          {confirming ? (
            <Button
              size="sm"
              variant={view.reset ? 'danger' : 'primary'}
              data-testid="environment-confirm"
              disabled={phase !== 'pending'}
              onClick={() => void send(followUp('commit', source), view)}
            >
              {view.reset ? 'Confirm Reset' : 'Confirm Save'}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              data-testid="environment-save"
              disabled={phase !== 'dirty' || !proposed}
              onClick={() => proposed && prepare(proposed)}
            >
              Save
            </Button>
          )}
          <Button
            size="sm"
            data-testid="environment-cancel"
            disabled={!['dirty', 'pending', 'saving'].includes(phase)}
            onClick={() =>
              phase === 'dirty'
                ? showSnapshot(source)
                : void send(followUp('cancel', source), view)
            }
          >
            Cancel
          </Button>
          <Button
            size="sm"
            data-testid="environment-refresh"
            disabled={!ready}
            onClick={() => void send({ action: 'read' }, view)}
          >
            Refresh
          </Button>
          <Button
            size="sm"
            data-testid="environment-reset"
            disabled={
              !ready ||
              !(source.env.length || source.mcp.length) ||
              source.revision >= ENVIRONMENT_LIMITS.revision
            }
            onClick={() => prepare({ reset: true })}
          >
            Reset
          </Button>
        </div>
      ) : null}
    </div>
  );
}
