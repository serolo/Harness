import { describe, expect, it } from 'vitest';
import type { TurnRecord } from '@shared/models';
import { RESUME_PROMPT } from '@shared/sessionRecovery';
import type { StreamWorkspace } from './devShellChatStreamStore';
import {
  exampleMarker,
  EXAMPLE_MODEL,
  EXAMPLE_PROMPT,
} from './devShellOrdinaryFork';
import {
  type ChildStart,
  ordinaryChildMarker,
  ordinaryProjection,
} from './devShellOrdinaryForkExecution';
import {
  childLineage,
  mixedChildInput,
  mixedSlot,
  reserveChildHandles,
} from './devShellOrdinaryMixed';

const id = (n: number) =>
  '01923456-aaaa-7abc-8bcd-' + String(n).padStart(12, '0');
const [normal, parent, child, other] = [1, 2, 3, 4].map(id);
const owner = 'main:1';
const ordinary = { contextId: normal, ordinaryOwner: owner };
const established = {
  contextId: child,
  childOwner: owner,
  ordinaryOwner: owner,
};
const exclusive = { contextId: child, childOwner: owner };

describe('occupied slots in a single verified checkout', () => {
  it('allows only the ordinary/ordinary and ordinary/established pairs', () => {
    expect(mixedSlot([ordinary], other, owner, false)).toBe(true);
    expect(mixedSlot([ordinary], child, owner, true)).toBe(true);
    expect(mixedSlot([established], normal, owner, false)).toBe(true);
    expect(mixedSlot([established], other, owner, true)).toBe(false);
    expect(mixedSlot([exclusive], other, owner, false)).toBe(false);
    expect(mixedSlot([exclusive], other, owner, true)).toBe(false);
    expect(mixedSlot([ordinary], child, undefined, false)).toBe(false);
    expect(mixedSlot([], child, undefined, true)).toBe(false);
  });
  it.each([false, true])(
    'rejects duplicates, late or foreign grants and third reservations (child %s)',
    (asChild) => {
      expect(mixedSlot([ordinary], normal, owner, asChild)).toBe(false);
      expect(mixedSlot([ordinary], other, 'main:2', asChild)).toBe(false);
      expect(
        mixedSlot([{ ...ordinary, settling: true }], other, owner, asChild),
      ).toBe(false);
      expect(mixedSlot([ordinary, established], other, owner, asChild)).toBe(
        false,
      );
      expect(
        mixedSlot(
          [{ ...established, childOwner: 'main:2' }],
          other,
          owner,
          asChild,
        ),
      ).toBe(false);
    },
  );
});

function turn(
  contextId: string,
  idx: number,
  status: TurnRecord['status'],
): TurnRecord {
  const turnId = id(10 + idx);
  const text = contextId === parent ? EXAMPLE_PROMPT : 'input ' + idx;
  const at = 100 + idx;
  const inherited = contextId !== normal;
  return {
    id: turnId,
    contextId,
    idx,
    workspaceId: 'dev-workspace',
    mode: 'default',
    startedAt: at,
    endedAt: status === 'streaming' ? null : at,
    status,
    inputTokens: null,
    outputTokens: null,
    harness: inherited ? 'codex' : null,
    model: inherited ? EXAMPLE_MODEL : null,
    sessionId:
      contextId === parent
        ? exampleMarker(turnId)
        : inherited
          ? ordinaryChildMarker(contextId)
          : null,
    events: [
      {
        id: id(at * 10),
        ts: at,
        turnId,
        kind: 'user_message',
        event: { kind: 'user_message', text },
      },
      ...['Development ', 'offline ', 'reply ', 'ready.']
        .slice(0, status === 'completed' ? 4 : 1)
        .map((delta, i) => ({
          id: id(at * 10 + i + 1),
          ts: at,
          turnId,
          kind: 'text',
          event: { kind: 'text' as const, delta },
        })),
    ],
  };
}
function sample() {
  const ws: StreamWorkspace = {
    status: 'working',
    cleared: new Map(),
    tabs: [normal, parent, child, other].map((contextId, position) => ({
      id: contextId,
      label: 'Same name',
      workspaceId: 'dev-workspace',
      position,
      createdAt: 100,
      initialSessionId: null,
      initialHarness: null,
      initialModel: null,
      forkSession: false,
    })),
    turns: [
      turn(parent, 0, 'completed'),
      turn(child, 1, 'completed'),
      turn(child, 2, 'interrupted'),
      turn(normal, 3, 'streaming'),
    ],
  };
  const start: ChildStart = {
    contextId: child,
    expectedLatestTurnId: ws.turns[2].id,
    sourceTurnId: null,
    intent: 'resume',
    revision: 2,
    generation: 1,
    feed: 1,
  };
  return { ws, start };
}

describe('private child lineage and selected session', () => {
  it('uses only the child handle and literal input regardless of an unrelated later row or retired source', () => {
    const { ws, start } = sample();
    const selection = {
      harness: 'codex',
      model: EXAMPLE_MODEL,
      sessionId: ordinaryChildMarker(child),
      recovered: false,
      forkSession: false,
    };
    expect(mixedChildInput(ws, start, RESUME_PROMPT)).toEqual({
      ...selection,
      prompt: RESUME_PROMPT,
    });
    ws.cleared?.set(ws.turns[0].id, 200);
    ws.turns[0].contextId = null;
    ws.tabs = ws.tabs.filter((t) => t.id !== parent);
    expect(
      mixedChildInput(ws, { ...start, intent: 'send' }, 'literal'),
    ).toEqual({ ...selection, prompt: 'literal' });
    expect(childLineage(ordinaryProjection(ws), child)).toBeNull();
    expect(
      mixedChildInput(ordinaryProjection(ws), start, RESUME_PROMPT),
    ).toBeNull();
  });
  it('requires exclusive recovery if only an older message has a handle', () => {
    const { ws, start } = sample();
    ws.turns[2].sessionId = null;
    expect(childLineage(ws, child)).toBe('missing');
    expect(mixedChildInput(ws, start, RESUME_PROMPT)).toBeNull();
    ws.turns.pop();
    ws.status = 'idle';
    expect(mixedChildInput(ws, start, RESUME_PROMPT)).toBeNull();
  });
  it.each([
    'cleared',
    'detached',
    'pending',
    'substituted',
    'parent',
    'duplicated',
    'model',
    'streaming',
    'ordinary',
  ] as const)('rejects %s lineage', (fault) => {
    const { ws, start } = sample();
    const latest = ws.turns[2];
    switch (fault) {
      case 'cleared':
        for (const t of ws.turns)
          if (t.contextId === child) ws.cleared?.set(t.id, 200);
        break;
      case 'detached':
        for (const t of ws.turns) if (t.contextId === child) t.contextId = null;
        ws.tabs = ws.tabs.filter((t) => t.id !== child);
        break;
      case 'pending':
        ws.tabs[2].forkSession = true;
        break;
      case 'substituted':
        latest.sessionId = ordinaryChildMarker(other);
        break;
      case 'parent':
        latest.sessionId = ws.turns[0].sessionId;
        break;
      case 'duplicated':
        ws.turns.push({
          ...turn(other, 4, 'completed'),
          contextId: null,
          sessionId: latest.sessionId,
        });
        break;
      case 'model':
        ws.turns[1].model = null;
        break;
      case 'streaming':
        latest.status = 'streaming';
        break;
      case 'ordinary':
        ws.turns[1] = { ...turn(normal, 1, 'completed'), contextId: child };
        break;
    }
    expect(childLineage(ws, child)).toBeNull();
    expect(mixedChildInput(ws, start, RESUME_PROMPT)).toBeNull();
  });
  it('rejects stale or ineligible Resume, first claims and reintroduced source references', () => {
    const { ws, start } = sample();
    expect(
      mixedChildInput(
        ws,
        { ...start, expectedLatestTurnId: ws.turns[1].id },
        RESUME_PROMPT,
      ),
    ).toBeNull();
    expect(
      mixedChildInput(
        ws,
        {
          ...start,
          intent: 'first',
          sourceTurnId: ws.turns[0].id,
          expectedLatestTurnId: null,
        },
        RESUME_PROMPT,
      ),
    ).toBeNull();
    expect(
      mixedChildInput(
        ws,
        { ...start, sourceTurnId: ws.turns[0].id },
        RESUME_PROMPT,
      ),
    ).toBeNull();
    expect(mixedChildInput(ws, start, 'literal')).toBeNull();
    ws.turns[2] = turn(child, 2, 'completed');
    expect(mixedChildInput(ws, start, RESUME_PROMPT)).toBeNull();
  });
  it.each(['child', 'missing child', 'detached', 'idle', 'two'] as const)(
    'requires exactly one active ordinary peer (invalid peer %s)',
    (fault) => {
      const { ws, start } = sample();
      switch (fault) {
        case 'child':
          ws.turns[3] = turn(other, 3, 'streaming');
          break;
        case 'missing child':
          ws.turns[3] = { ...turn(other, 3, 'streaming'), sessionId: null };
          break;
        case 'detached':
          ws.turns[3].contextId = null;
          break;
        case 'idle':
          ws.status = 'idle';
          break;
        case 'two':
          ws.turns.push({ ...turn(normal, 4, 'streaming'), contextId: other });
          break;
      }
      expect(mixedChildInput(ws, start, RESUME_PROMPT)).toBeNull();
    },
  );
  it('reserves actual encoded handle growth only on an uncaptured streaming child without altering storage', () => {
    const { ws } = sample();
    ws.turns[2].sessionId = null;
    ws.turns.push({ ...turn(other, 4, 'streaming'), sessionId: null });
    const original = structuredClone(ws.turns);
    const sized = reserveChildHandles(ws.turns);
    expect(sized).toEqual([
      ...original.slice(0, 4),
      { ...original[4], sessionId: ordinaryChildMarker(other) },
    ]);
    const bytes = (rows: TurnRecord[]) =>
      Buffer.byteLength(JSON.stringify(rows));
    expect(bytes(sized) - bytes(original)).toBe(72 + 2 - 4);
    expect(reserveChildHandles(sized)).toEqual(sized);
    expect(ws.turns).toEqual(original);
  });
});
