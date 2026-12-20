import {
  decideChatStream,
  type StreamAction,
  type StreamPhase,
} from '../../../src/main/tauri/devShellChatStreamState';
import {
  pendingReply,
  reduceFixtureReply,
  type FixtureReply,
} from '../../../src/renderer/features/chat/fixtureChatStreamReducer';

type Operation = StreamAction | 'started' | 'text' | 'turn_end' | 'error';
type Step = [owner: string, target: string, op: Operation, data: string];

function valid(step: Step): boolean {
  if (
    !Array.isArray(step) ||
    step.length !== 4 ||
    !step.every((s) => typeof s === 'string')
  )
    return false;
  const [owner, target, op, data] = step;
  const token = /^[A-Za-z0-9_-]{1,64}$/u;
  if (!token.test(owner) || !token.test(target)) return false;
  if (op === 'started' || op === 'text')
    return (
      !/\p{Cs}/u.test(data) && new TextEncoder().encode(data).length <= 256
    );
  return (
    !data &&
    [
      'reserve',
      'begin',
      'stop',
      'force',
      'expire',
      'finish',
      'turn_end',
      'error',
    ].includes(op)
  );
}

function frame(
  reply: FixtureReply,
  target: string,
  op: Exclude<Operation, StreamAction>,
  data: string,
) {
  if (op === 'started')
    return reduceFixtureReply(reply, target, {
      kind: 'started',
      turnId: data,
      sessionId: '',
      mode: 'default',
    });
  const event =
    op === 'text'
      ? { kind: op, delta: data }
      : op === 'error'
        ? { kind: op, message: 'Offline reply timed out.' }
        : { kind: op };
  return reduceFixtureReply(reply, target, { kind: 'event', event });
}

// One slot per logical subscription, including superseded owners. The array
// after each tick exposes intermediate decisions even if final states agree.
export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 16384
  )
    return '';
  try {
    const input: Step[] = JSON.parse(encoded);
    if (
      !Array.isArray(input) ||
      !input.length ||
      input.length > 48 ||
      !input.every(valid)
    )
      return '';
    const phases = new Map<string, StreamPhase | null>();
    const replies = new Map<string, FixtureReply>();
    const busy = () =>
      Array.from(phases.values()).filter(
        (s) => s && !['completed', 'interrupted', 'error'].includes(s),
      ).length;
    let terminals = 0;
    return JSON.stringify(
      input.map(([owner, target, op, data]) => {
        const previous = phases.get(owner) ?? null;
        const reply = replies.get(owner) ?? pendingReply(owner);
        let rejected = false;
        if (
          op === 'started' ||
          op === 'text' ||
          op === 'turn_end' ||
          op === 'error'
        ) {
          const next = frame(reply, target, op, data);
          rejected = next === null;
          if (next) {
            if (!reply.terminal && next.terminal) terminals++;
            replies.set(owner, next);
          }
        } else {
          phases.set(
            owner,
            decideChatStream(previous, op, owner, target, busy()),
          );
        }
        const current = replies.get(owner) ?? reply;
        return [
          owner,
          phases.get(owner) ?? null,
          current.turnId,
          current.text,
          current.deltas,
          current.terminal,
          rejected,
          busy(),
          terminals,
        ];
      }),
    );
  } catch {
    return '';
  }
}
