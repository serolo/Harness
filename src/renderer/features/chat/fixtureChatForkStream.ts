import type { FixtureForkStream } from '@renderer/ipc/transport';
import type { RenderedTurn } from '@renderer/stores/chat';
import type { ChatContextRecord } from '@shared/models';

export function selectForkIntent(
  pending: boolean,
  latestTurnId: string | null,
  resume: boolean,
): FixtureForkStream | null {
  if (pending && (latestTurnId !== null || resume)) return null;
  if (resume && latestTurnId === null) return null;
  return {
    intent: pending ? 'first' : resume ? 'resume' : 'send',
    expectedLatestTurnId: latestTurnId,
  };
}

type Tab = Partial<
  Pick<
    ChatContextRecord,
    | 'id'
    | 'label'
    | 'forkSession'
    | 'initialSessionId'
    | 'initialHarness'
    | 'initialModel'
  >
>;

const SOURCE = 'fixture-only-codex';
const MODEL = 'fixture-model';

export function pendingForkTab(tab: Tab): boolean {
  return (
    tab.label === 'Forked chat' &&
    tab.forkSession === true &&
    tab.initialSessionId === SOURCE &&
    tab.initialHarness === 'codex' &&
    tab.initialModel === MODEL
  );
}

function cleared(tab: Tab): boolean {
  return (
    tab.forkSession === false &&
    tab.initialSessionId === null &&
    tab.initialHarness === null &&
    tab.initialModel === null
  );
}

export interface ForkSource {
  parent: boolean;
  pending: boolean;
  inherited: boolean;
  latestTurnId: string | null;
  sessionId: string | null;
  canResume: boolean;
}

// Only the latest confirmed turn supplies a continuation. A pending child
// carries a branch point, never a resumable session in the renderer.
export function forkSource(
  tab: Tab,
  position: number,
  latest: RenderedTurn | undefined,
): ForkSource | null {
  const parent = position === 1 && tab.label === 'Delivery';
  if (!parent && !(position === 2 && tab.label === 'Forked chat')) return null;
  const pending = pendingForkTab(tab);
  if (pending ? latest !== undefined : !cleared(tab)) return null;
  if (latest && latest.contextId !== tab.id) return null;
  const sessionId = latest?.sessionId ?? null;
  const inherited =
    pending || (latest?.harness === 'codex' && latest.model === MODEL);
  if (parent) {
    if (!inherited || sessionId !== SOURCE) return null;
  } else if (inherited) {
    if (sessionId !== null && sessionId !== 'fixture-child-' + tab.id)
      return null;
  } else if (
    sessionId !== null ||
    latest?.harness != null ||
    latest?.model != null
  ) {
    return null;
  }
  return {
    parent,
    pending,
    inherited,
    sessionId,
    latestTurnId: latest?.turnId ?? null,
    canResume:
      latest?.status === 'interrupted' &&
      latest.events.some(
        (e) => e.kind === 'user_message' && e.text.trim() !== '',
      ),
  };
}

export function validForkSession(
  source: ForkSource,
  id: string,
  reported: string,
): boolean {
  if (source.sessionId !== null) return reported === source.sessionId;
  return (
    reported === '' || (source.inherited && reported === 'fixture-child-' + id)
  );
}
