// Verification only. The transport's synchronous grant rotation is injected
// from the live method, without importing the WebView bridge or IPC clients.
import { firstEstablishedSlot } from '../../../src/main/tauri/devShellOrdinaryForkFirstEstablished';
import { firstCompatible } from '../../../src/main/tauri/devShellOrdinaryForkFirst';
import { forkPairSlot } from '../../../src/main/tauri/devShellOrdinaryForkPair';
import {
  captureOrdinaryChild,
  ordinaryChildMarker,
} from '../../../src/main/tauri/devShellOrdinaryForkExecution';

import {
  firstPairSlot,
  type FirstRead,
} from '../../../src/main/tauri/devShellOrdinaryForkFirstPair';

// The supplemental trace needs only these exact fields from the independently
// verified read. The full pending tuple is exercised by the string adapter.
export function pairFits(first: string, second: string, unilateral = false) {
  const workspaceId = 'dev-workspace';
  const read: FirstRead = {
    source: {
      id: 'parent',
      workspaceId,
      idx: 0,
      status: 'completed',
      sessionId: 'source',
      mode: 'default',
      startedAt: 1,
      endedAt: 1,
      inputTokens: null,
      outputTokens: null,
      events: [],
    },
    established: false,
    pending: [first, second].map((id, position) => ({
      id,
      workspaceId,
      label: 'Chat',
      initialSessionId: 'source',
      position,
      createdAt: 1,
      forkSession: true,
    })),
    revision: 1,
  };
  const target = {
    contextId: second,
    sourceTurnId: 'parent',
    expectedLatestTurnId: null,
    generation: 1,
    feed: 1,
    revision: 1,
    intent: 'first' as const,
  };
  return firstPairSlot(
    [
      {
        contextId: first,
        ordinaryOwner: 'main',
        childOwner: 'main',
        firstSource: 'parent',
        firstRead: unilateral ? undefined : read,
      },
    ],
    target,
    read,
    'main',
  );
}
type Read = {
  occupied: number;
  children: Map<
    string,
    Map<
      string,
      {
        paired: boolean;
        ordinaryOnly: boolean;
        firstWithEstablished: boolean;
        firstWithFirst: boolean;
        firstWithFirstAndEstablished: boolean;
      }
    >
  >;
  sends: Map<string, string>;
  resumes: Map<string, string>;
  clears: Map<string, string>;
};

export function race(
  first: string,
  rotate: (
    this: { ordinaryRead?: Read },
    read: Read,
    context: string,
    child:
      | {
          ordinaryOnly: boolean;
          firstWithEstablished: boolean;
          firstWithFirst: boolean;
          firstWithFirstAndEstablished: boolean;
        }
      | undefined,
    ordinaryChildToken: string | undefined,
  ) => void,
) {
  const second = first === 'left' ? 'right' : 'left';
  const read: Read = {
    occupied: 0,
    sends: new Map(),
    resumes: new Map(),
    children: new Map(
      ['left', 'right', 'legacy', 'exclusive', 'established'].map((id) => [
        id,
        new Map([
          [
            id === 'established' ? 'send' : 'first',
            {
              paired: id === 'established',
              ordinaryOnly: id === 'legacy',
              firstWithEstablished: false,
              firstWithFirst: id === 'left' || id === 'right',
              firstWithFirstAndEstablished: false,
            },
          ],
        ]),
      ]),
    ),
    clears: new Map([[first, 'clear']]),
  };
  const transport: { ordinaryRead?: Read } = { ordinaryRead: read };
  const spending = [first, second].map((id) => {
    const child = transport
      .ordinaryRead!.children.get(id)
      ?.get(id === 'established' ? 'send' : 'first');
    if (!child) throw Error('Missing scoped action');
    rotate.call(transport, transport.ordinaryRead!, id, child, 'private');
    const left = transport.ordinaryRead;
    if (!left) return null;
    if (left.clears.size) throw Error('Stale mutation');
    return [...left.sends.keys()]
      .map((context) => [
        context,
        ['send', ...(left.resumes.has(context) ? ['resume'] : [])],
      ])
      .concat(
        Array.from(left.children, ([peer, keys]) => [peer, [...keys.keys()]]),
      );
  });

  // Each capture belongs to the exact child even behind a newer insertion.
  const own = ordinaryChildMarker(first);
  const captures = [
    captureOrdinaryChild(first, 'parent', own),
    captureOrdinaryChild(first, 'parent', 'parent'),
    captureOrdinaryChild(first, 'parent', ordinaryChildMarker(second)) ===
      undefined,
  ];
  const replacements = [0, 1, 2].flatMap((current) =>
    [0, 1, 2].map((next) => {
      const peer = {
        contextId: second,
        ordinaryOwner: 'main',
        childOwner: current ? 'main' : undefined,
        firstSource: current === 2 ? 'source' : undefined,
        establishedFrom: current === 1 ? 'prior' : undefined,
      };
      return (
        (next === 2 && current === 2 && pairFits(second, first)) ||
        firstEstablishedSlot([peer], first, 'main', next === 2, next === 1) ||
        (firstCompatible(current > 0, current === 2, next > 0, next === 2) &&
          forkPairSlot([peer], first, 'main', next === 1))
      );
    }),
  );
  replacements.push(pairFits(second, first, true));
  // A legacy first action cannot gain a continuation through grant rotation.
  const legacy = { ...read, children: new Map(read.children) };
  const scoped = { ordinaryRead: legacy };
  rotate.call(
    scoped,
    legacy,
    'legacy',
    legacy.children.get('legacy')!.get('first'),
    'legacy-token',
  );
  return {
    spending,
    captures,
    replacements,
    legacy: [...scoped.ordinaryRead.children.keys()],
  };
}
