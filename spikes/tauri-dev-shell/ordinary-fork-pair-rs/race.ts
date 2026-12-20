// Verification only. The transport's synchronous grant rotation is injected
// from the live method, without importing the WebView bridge or IPC clients.
import { forkPairSlot } from '../../../src/main/tauri/devShellOrdinaryForkPair';
import {
  captureOrdinaryChild,
  ordinaryChildMarker,
} from '../../../src/main/tauri/devShellOrdinaryForkExecution';

type Read = {
  occupied: number;
  children: Map<string, Map<string, { paired: boolean }>>;
  sends: Map<string, string>;
  resumes: Map<string, string>;
  clears: Map<string, string>;
};

export function race(
  first: string,
  rotate: (this: { ordinaryRead?: Read }, read: Read, context: string) => void,
) {
  const second = first === 'left' ? 'right' : 'left';
  const owners = [first, second];
  const read: Read = {
    occupied: 0,
    children: new Map(
      [...owners, 'exclusive'].map((id) => [
        id,
        new Map(
          ['send', 'resume'].map((action) => [
            action,
            { paired: id !== 'exclusive' },
          ]),
        ),
      ]),
    ),
    sends: new Map(),
    resumes: new Map(),
    clears: new Map([[first, 'clear']]),
  };
  const transport: { ordinaryRead?: Read } = { ordinaryRead: read };
  const spending = owners.map((id) => {
    rotate.call(transport, transport.ordinaryRead!, id);
    const remaining = transport.ordinaryRead;
    if (remaining?.clears.size) throw Error('Mutation authorization survived');
    return remaining
      ? Array.from(remaining.children, ([peer, keys]) => [
          peer,
          [...keys.keys()],
        ])
      : null;
  });

  // The oldest provisional insertion can capture after the newest. Neither
  // capture may substitute the sibling's session or use the parent's.
  const captures = [owners, [...owners].reverse()].map((order) =>
    order.map((id) => {
      const own = ordinaryChildMarker(id);
      const wrong = ordinaryChildMarker(id === first ? second : first);
      return [
        id,
        captureOrdinaryChild(id, 'parent', own),
        captureOrdinaryChild(id, 'parent', wrong) === undefined,
      ];
    }),
  );
  // Re-evaluate the free slot with a fresh read in all four combinations.
  const replacements = [false, true].flatMap((child) =>
    [false, true].map((next) => {
      const peer = {
        contextId: second,
        ordinaryOwner: 'main',
        childOwner: child ? 'main' : undefined,
        establishedFrom: child ? 'terminal' : undefined,
      };
      return [
        forkPairSlot([peer], first, 'main', next),
        forkPairSlot([peer], second, 'main', next),
        forkPairSlot([{ ...peer, settling: true }], first, 'main', next),
      ];
    }),
  );
  return { spending, captures, replacements };
}
