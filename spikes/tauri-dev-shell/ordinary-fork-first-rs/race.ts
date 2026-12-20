// Verification only. The transport's synchronous grant rotation is injected
// from the live method, without importing the WebView bridge or IPC clients.
import { firstCompatible } from '../../../src/main/tauri/devShellOrdinaryForkFirst';
import { forkPairSlot } from '../../../src/main/tauri/devShellOrdinaryForkPair';
import {
  captureOrdinaryChild,
  ordinaryChildMarker,
} from '../../../src/main/tauri/devShellOrdinaryForkExecution';

type Read = {
  occupied: number;
  children: Map<
    string,
    Map<string, { paired: boolean; ordinaryOnly: boolean }>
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
    child: { ordinaryOnly: boolean } | undefined,
    ordinaryChildToken: string | undefined,
  ) => void,
) {
  const second = first === 'child' ? 'ordinary' : 'child';
  const read: Read = {
    occupied: 0,
    sends: new Map([['ordinary', 'send']]),
    resumes: new Map([['ordinary', 'resume']]),
    children: new Map([
      ['child', new Map([['first', { paired: false, ordinaryOnly: true }]])],
      [
        'exclusive',
        new Map([['first', { paired: false, ordinaryOnly: false }]]),
      ],
    ]),
    clears: new Map([[first, 'clear']]),
  };
  const transport: { ordinaryRead?: Read } = { ordinaryRead: read };
  const spending = [first, second].map((id) => {
    const child = transport.ordinaryRead!.children.get(id)?.get('first');
    rotate.call(
      transport,
      transport.ordinaryRead!,
      id,
      child,
      child ? 'private' : undefined,
    );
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

  // The ordinary peer contributes no handle. The first job must reject the
  // parent and any third conversation, even if it completed earlier.
  const own = ordinaryChildMarker('child');
  const captures = [
    captureOrdinaryChild('child', 'parent', own),
    captureOrdinaryChild('child', 'parent', 'parent'),
    captureOrdinaryChild('child', 'parent', ordinaryChildMarker('other')) ===
      undefined,
  ];
  const replacements = [0, 1, 2].flatMap((current) =>
    [0, 1, 2].map((next) => {
      const peer = {
        contextId: second,
        ordinaryOwner: 'main',
        childOwner: current ? 'main' : undefined,
        establishedFrom: current === 1 ? 'prior' : undefined,
      };
      return (
        firstCompatible(current > 0, current === 2, next > 0, next === 2) &&
        forkPairSlot([peer], first, 'main', next === 1)
      );
    }),
  );
  return { spending, captures, replacements };
}
