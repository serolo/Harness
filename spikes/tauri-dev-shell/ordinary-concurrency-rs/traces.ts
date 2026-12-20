// Replay the same tagged inputs as the Electron supervisor tests. Keep the
// reducer's live owner fixed for its whole run, including after completion.
import {
  pendingReply,
  reduceFixtureReply,
} from '../../../src/renderer/features/chat/fixtureChatStreamReducer';
import {
  ordinarySlot,
  ordinaryTerminalStatus,
} from '../../../src/main/tauri/devShellOrdinaryConcurrency';

type Tab = 'A' | 'B';
type Frame = { target: Tab; owner: Tab | 'retired' } & (
  { kind: 'started' } | { kind: 'text'; delta: string } | { kind: 'turn_end' }
);

export function project(frames: Frame[]) {
  const replies = { A: pendingReply('A'), B: pendingReply('B') };
  const active = new Set<Tab>();
  const finish: Tab[] = [];
  const statuses: string[] = [];
  const snapshots: [string, string, string][] = [];
  let activeAfterFirst = false;
  for (const frame of frames) {
    const key = frame.target;
    const previous = replies[key];
    const next = reduceFixtureReply(
      previous,
      frame.owner,
      frame.kind === 'started'
        ? { kind: 'started', turnId: key, mode: 'default', sessionId: '' }
        : {
            kind: 'event',
            event:
              frame.kind === 'text'
                ? { kind: 'text', delta: frame.delta }
                : { kind: 'turn_end' },
          },
    );
    if (!next) throw Error('Invalid trace order');
    replies[key] = next;
    if (next.turnId && !previous.turnId) {
      const owners = Array.from(active, (contextId) => ({
        contextId,
        ordinaryOwner: 'main',
      }));
      if (!ordinarySlot(owners, key, 'main')) throw Error('Trace conflict');
      active.add(key);
    }
    if (next.terminal && !previous.terminal) {
      if (!active.delete(key)) throw Error('Unowned terminal');
      finish.push(key);
      if (finish.length === 1) activeAfterFirst = active.size === 1;
    }
    const status = ordinaryTerminalStatus(
      Array.from(active, () => ({ status: 'streaming' })),
    );
    if (statuses.at(-1) !== status) statuses.push(status);
    snapshots.push([replies.A.text, replies.B.text, status]);
  }
  return {
    finish,
    statuses,
    activeAfterFirst,
    transcripts: { A: replies.A.text, B: replies.B.text },
    snapshots,
  };
}
