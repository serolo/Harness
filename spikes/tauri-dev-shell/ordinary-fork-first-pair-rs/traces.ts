// Capture the delivered deltas before persistence can coalesce them. Owners
// are stable for a conversation but each Resume has a fresh reply and event log.
import {
  pendingReply,
  reduceFixtureReply,
  type FixtureReply,
} from '../../../src/renderer/features/chat/fixtureChatStreamReducer';
import {
  decideChatStream,
  type StreamPhase,
} from '../../../src/main/tauri/devShellChatStreamState';
import { firstEstablishedSlot } from '../../../src/main/tauri/devShellOrdinaryForkFirstEstablished';
import { forkPairSlot } from '../../../src/main/tauri/devShellOrdinaryForkPair';

import { pairFits } from './race';
type Role = 'left' | 'right';
type Frame =
  | { kind: 'start'; owner: Role }
  | { kind: 'text'; owner: Role; delta: string }
  | { kind: 'interrupt'; owner: Role; mode: 'stop' | 'force' }
  | { kind: 'release'; owners: Role[] };
type Run = {
  first: boolean;
  reply: FixtureReply;
  phase: StreamPhase;
  events: string[][];
};

export function project(frames: Frame[]) {
  const active = new Map<Role, Run>();
  const events: [Role, string[][]][] = [];
  const stops: string[] = [];
  const releases: Role[][] = [];
  const settlements: Role[][] = [];
  function current(owner: Role) {
    const run = active.get(owner);
    if (!run) throw new Error('No active fork pair owner');
    return run;
  }
  for (const frame of frames) {
    if (frame.kind === 'start') {
      const owner = frame.owner;

      // Both initial dispatches carry independent seeds. An explicit
      // Resume after interruption uses its own freshly verified handle.
      const first = events.every(([who]) => who !== owner);
      const peers = Array.from(active, ([contextId, run]) => ({
        contextId,
        ordinaryOwner: 'main',
        childOwner: 'main',
        ...(run.first
          ? { firstSource: 'parent' }
          : { establishedFrom: contextId + '-prior' }),
      }));
      if (!(
        (first &&
          peers.length === 1 &&
          'firstSource' in peers[0] &&
          pairFits(peers[0].contextId, owner)) ||
        firstEstablishedSlot(peers, owner, 'main', first, !first) ||
        (!first && forkPairSlot(peers, owner, 'main', true)) ||
        (!peers.length && first)
      ))
        throw new Error('Concurrent admission conflict');
      const reply = reduceFixtureReply(pendingReply(owner), owner, {
        kind: 'started',
        turnId: 'turn-' + events.length,
        mode: 'default',
        sessionId: '',
      });
      if (!reply?.turnId) throw new Error('Rejected fork pair admission');
      const log: string[][] = [];
      events.push([owner, log]);
      active.set(owner, { first, reply, phase: 'running', events: log });
    } else if (frame.kind === 'text') {
      const run = current(frame.owner);
      const next = reduceFixtureReply(run.reply, frame.owner, {
        kind: 'event',
        event: { kind: 'text', delta: frame.delta },
      });
      if (!next || next.deltas !== run.reply.deltas + 1)
        throw new Error('Rejected fork pair text');
      run.events.push(['text', next.text.slice(run.reply.text.length)]);
      run.reply = next;
    } else if (frame.kind === 'interrupt') {
      const run = current(frame.owner);
      const phase = decideChatStream(
        run.phase,
        frame.mode,
        run.reply.owner,
        frame.owner,
        active.size,
      );
      if (phase !== 'stopping' && phase !== 'forced')
        throw new Error('Rejected interruption');
      run.phase = phase;
      stops.push(frame.mode + '-' + run.reply.owner);
    } else {
      // Dispatch every terminal in a batch before settling any owner.
      const batch = frame.owners.map((owner) => {
        const run = current(owner);
        const next = reduceFixtureReply(run.reply, owner, {
          kind: 'event',
          event: { kind: 'turn_end' },
        });
        if (next?.terminal !== 'turn_end') throw new Error('Rejected terminal');
        run.reply = next;
        run.events.push([next.terminal]);
        return owner;
      });
      if (!batch.length) throw new Error('Empty terminal batch');
      releases.push(batch);
      // The release batch can contain both initial turns. Peer settlements
      // follow release order in this controlled supervisor fixture.
      settlements.push(
        batch.map((owner) => {
          const run = current(owner);
          const phase = decideChatStream(
            run.phase,
            'finish',
            run.reply.owner,
            owner,
            active.size,
          );
          if (phase !== 'completed' && phase !== 'interrupted')
            throw new Error('Rejected settlement');
          active.delete(owner);
          return owner;
        }),
      );
    }
  }
  if (active.size) throw new Error('Unsettled fork pair owner');
  return { events, stops, releases, settlements };
}
