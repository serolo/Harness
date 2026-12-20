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
import { mixedSlot } from '../../../src/main/tauri/devShellOrdinaryMixed';

type Role = 'ordinary' | 'child';
type Frame =
  | { kind: 'start'; owner: Role }
  | { kind: 'text'; owner: Role; delta: string }
  | { kind: 'interrupt'; owner: Role; mode: 'stop' | 'force' }
  | { kind: 'release'; owners: Role[] };
type Run = { reply: FixtureReply; phase: StreamPhase; events: string[][] };

export function project(frames: Frame[]) {
  const active = new Map<Role, Run>();
  const events: [Role, string[][]][] = [];
  const stops: string[] = [];
  const releases: Role[][] = [];
  const settlements: Role[][] = [];
  function current(owner: Role) {
    const run = active.get(owner);
    if (!run) throw new Error('No active mixed owner');
    return run;
  }
  for (const frame of frames) {
    if (frame.kind === 'start') {
      const owner = frame.owner;
      const peers = Array.from(active.keys(), (contextId) => ({
        contextId,
        ordinaryOwner: 'main',
        childOwner: contextId === 'child' ? 'main' : undefined,
      }));
      if (!mixedSlot(peers, owner, 'main', owner === 'child'))
        throw new Error('Mixed admission conflict');
      const reply = reduceFixtureReply(pendingReply(owner), owner, {
        kind: 'started',
        turnId: 'turn-' + events.length,
        mode: 'default',
        sessionId: '',
      });
      if (!reply?.turnId) throw new Error('Rejected mixed admission');
      const log: string[][] = [];
      events.push([owner, log]);
      active.set(owner, { reply, phase: 'running', events: log });
    } else if (frame.kind === 'text') {
      const run = current(frame.owner);
      const next = reduceFixtureReply(run.reply, frame.owner, {
        kind: 'event',
        event: { kind: 'text', delta: frame.delta },
      });
      if (!next || next.deltas !== run.reply.deltas + 1)
        throw new Error('Rejected mixed text');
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
      // In this controlled Electron schedule, finalizing the child awaits
      // an extra setSessionId write. Model that extra step for a joint
      // release only. This does not constrain the production scheduler.
      const ready = batch.filter((owner) => owner === 'ordinary');
      const afterSession = batch.filter((owner) => owner === 'child');
      settlements.push(
        [...ready, ...afterSession].map((owner) => {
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
  if (active.size) throw new Error('Unsettled mixed owner');
  return { events, stops, releases, settlements };
}
