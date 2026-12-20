// The verification-only adapter expands compact fixtures into the measured
// decision inputs. Synthetic quota rows carry byte ballast, never real text.
import type { TurnStreamChunk } from '@shared/ipc';
import {
  parseOrdinaryStart,
  ordinarySlot,
  ordinaryTerminalStatus,
} from '../../../src/main/tauri/devShellOrdinaryConcurrency';
import {
  decideChatStream,
  type StreamPhase,
} from '../../../src/main/tauri/devShellChatStreamState';
import { ordinaryHistory } from '../../../src/main/tauri/devShellOrdinaryClear';
import { ordinaryTabTurns } from '../../../src/main/tauri/devShellOrdinaryTabs';
import {
  canAdmitOrdinary,
  validPrompt,
  type StreamWorkspace,
} from '../../../src/main/tauri/devShellChatStreamStore';
import {
  pendingReply,
  reduceFixtureReply,
} from '../../../src/renderer/features/chat/fixtureChatStreamReducer';

const id = (n: number) =>
  '01923456-aaaa-7abc-8bcd-' + String(n).padStart(12, '0');
const contexts = ['A', 'B', 'C'];
type Input = {
  owners: string[];
  target: string;
  generation: number;
  feed: number;
  revision: number;
  frames: string;
  phase: StreamPhase;
  action: 'stop' | 'force' | 'finish';
  crossed: boolean;
  turns: [string, number, number][];
  pending: string[];
  prompt: string;
};
const bounded = (n: number, limit: number) =>
  Number.isSafeInteger(n) && n >= 0 && n <= limit;
function valid(v: Input) {
  return (
    !!v &&
    Object.keys(v).length === 12 &&
    Array.isArray(v.owners) &&
    v.owners.length <= 2 &&
    v.owners.every((s) =>
      [...contexts, 'fork', 'foreign', 'settling'].includes(s),
    ) &&
    contexts.includes(v.target) &&
    [v.generation, v.feed, v.revision].every((n) => bounded(n, 100)) &&
    typeof v.frames === 'string' &&
    /^[SdEXx!]{0,16}$/u.test(v.frames) &&
    [
      'reserved',
      'running',
      'stopping',
      'timeout',
      'forced',
      'completed',
      'interrupted',
      'error',
    ].includes(v.phase) &&
    ['stop', 'force', 'finish'].includes(v.action) &&
    typeof v.crossed === 'boolean' &&
    Array.isArray(v.turns) &&
    v.turns.length <= 32 &&
    v.turns.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 3 &&
        typeof row[0] === 'string' &&
        /^(?:[ABC][*-]?|-)$/u.test(row[0]) &&
        bounded(row[1], 6) &&
        row[1] > 0 &&
        bounded(row[2], 65536),
    ) &&
    Array.isArray(v.pending) &&
    v.pending.length <= 1 &&
    v.pending.every(validPrompt) &&
    validPrompt(v.prompt)
  );
}

function progress(frames: string) {
  let reply = pendingReply('live');
  for (const frame of frames) {
    const chunk: TurnStreamChunk =
      frame === 'S' || frame === '!'
        ? {
            kind: 'started',
            turnId: id(1),
            mode: 'default',
            sessionId: frame === '!' ? 'foreign' : '',
          }
        : {
            kind: 'event',
            event:
              frame === 'E'
                ? { kind: 'turn_end' }
                : frame === 'X'
                  ? { kind: 'error', message: 'error' }
                  : { kind: 'text', delta: 'd' },
          };
    const next = reduceFixtureReply(
      reply,
      frame === 'x' ? 'retired' : 'live',
      chunk,
    );
    if (!next) return null;
    reply = next;
  }
  return [reply.turnId !== null, reply.deltas, reply.terminal];
}

function binding(v: Input) {
  const contextId = id(contexts.indexOf(v.target));
  const parsed = parseOrdinaryStart({
    contextId,
    generation: v.generation,
    feed: v.feed,
    revision: v.revision,
    expectedLatestTurnId: null,
    intent: 'send',
  });
  return parsed.generation === 1 && parsed.feed === 1 && parsed.revision === 2;
}

export function replay(encoded: string): string {
  try {
    if (encoded.length > 16384) return '';
    const v: Input = JSON.parse(encoded);
    if (!valid(v)) return '';
    const owners = v.owners.map((s) => ({
      contextId: s,
      ordinaryOwner:
        s === 'foreign' ? 'main:2' : s === 'fork' ? undefined : 'main:1',
      settling: s === 'settling',
    }));
    const cleared = new Map<string, number>();
    const turns = v.turns.map(([who, count, size], idx) => {
      if (who !== '-' && who.endsWith('-')) cleared.set(id(idx + 10), 1);
      return {
        id: id(idx + 10),
        idx,
        contextId: who === '-' ? null : id(contexts.indexOf(who[0])),
        status: who.endsWith('*') ? 'streaming' : 'completed',
        events: Array(count).fill(null),
        padding: 'x'.repeat(size),
      };
    });
    // Only fields read by the production selectors and byte counter are materialized.
    const ws = {
      tabs: contexts.map((_, i) => ({ id: id(i) })),
      turns,
      cleared,
      status: 'idle',
    } as unknown as StreamWorkspace;
    let bound = false;
    try {
      bound = binding(v);
    } catch {
      /* A rejected precondition is a measured result. */
    }
    return JSON.stringify([
      ordinarySlot(owners, v.target, 'main:1'),
      bound,
      progress(v.frames),
      decideChatStream(
        v.phase,
        v.action,
        'run',
        v.crossed ? 'other' : 'run',
        owners.length,
      ),
      ordinaryTerminalStatus(turns),
      canAdmitOrdinary(ws, v.prompt, v.pending),
      ordinaryTabTurns(
        ordinaryHistory(ws).turns,
        id(contexts.indexOf(v.target)),
      ).map((t) => t.idx),
    ]);
  } catch {
    return '';
  }
}
