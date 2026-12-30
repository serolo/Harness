import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getRendererTransport,
  type RendererTransport,
} from '@renderer/ipc/transport';

interface Presentation {
  live: boolean;
  isCurrent: () => boolean;
}

// Keep retired workspace owners restricted until the document is replaced.
export const DevelopmentPresentation = createContext<Presentation | null>(null);

export function useDevelopmentPresentation(): Presentation | null {
  return useContext(DevelopmentPresentation);
}

function ordinary(transport: RendererTransport): boolean {
  return (
    transport.disposableSettings === true &&
    'disposableWorkspaceReview' in transport &&
    transport.disposableWorkspaceReview === true &&
    !transport.disposableAgentConnections &&
    !transport.disposableGithubReads &&
    !transport.disposableFixtureKnowledge &&
    !transport.disposableFixtureKnowledgeApproval &&
    !transport.disposableFixtureKnowledgeRejection &&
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

export function useDevelopmentOwner(
  transport: RendererTransport,
  workspaceReview: boolean,
): Presentation | null {
  const [owner] = useState(() => (workspaceReview ? transport : null));
  const [retired, setRetired] = useState(false);
  const live =
    owner !== null && owner === transport && ordinary(owner) && !retired;
  const committed = useRef<Presentation | null>(null);
  const presentation = useMemo<Presentation>(() => {
    const view: Presentation = {
      live,
      isCurrent: () =>
        committed.current === view &&
        live &&
        owner === getRendererTransport() &&
        ordinary(owner),
    };
    return view;
  }, [owner, live]);

  useLayoutEffect(() => {
    if (!owner) return;
    if (!live) {
      setRetired(true);
      return;
    }
    function retire(event: Event) {
      // Match the transport's event feed lifetime. A cached document can
      // return with the same owner, selection and pending reads.
      if (
        event.type === 'pagehide' &&
        event instanceof PageTransitionEvent &&
        event.persisted
      )
        return;
      committed.current = null;
      setRetired(true);
    }
    window.addEventListener('pagehide', retire);
    window.addEventListener('beforeunload', retire);
    return () => {
      window.removeEventListener('pagehide', retire);
      window.removeEventListener('beforeunload', retire);
    };
  }, [owner, live]);
  useLayoutEffect(() => {
    committed.current = presentation;
    return () => {
      committed.current = null;
    };
  }, [presentation]);
  return owner ? presentation : null;
}
