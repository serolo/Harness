import type { TurnRecord } from '@shared/models';
import {
  decideChatAction,
  fixtureSeed,
  type ChatActionInput,
} from '../../../src/main/tauri/devShellChatActions';
import {
  captureChildSession,
  selectForkInput,
} from '../../../src/main/tauri/devShellChatForkStream';
import { selectForkIntent } from '../../../src/renderer/features/chat/fixtureChatForkStream';

type Row = Omit<TurnRecord, 'events'> & { events: [string, number[]][] };
type Input = Omit<Parameters<typeof selectForkInput>[0], 'turns'> & {
  turns: Row[];
  reported: string | null;
  eligibility?: ChatActionInput;
};
function decode(turn: Row): TurnRecord | null {
  if (
    typeof turn.id !== 'string' ||
    typeof turn.workspaceId !== 'string' ||
    typeof turn.status !== 'string' ||
    ![
      turn.contextId,
      turn.mode,
      turn.harness,
      turn.model,
      turn.sessionId,
    ].every((v) => v == null || typeof v === 'string')
  )
    return null;
  const events: TurnRecord['events'] = [];
  for (const [i, pair] of turn.events.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [kind, units] = pair;
    if (
      !Array.isArray(units) ||
      units.length > 40000 ||
      !units.every((n) => Number.isInteger(n) && n >= 0 && n <= 65535)
    )
      return null;
    const value = String.fromCharCode(...units);
    if (kind !== 'user_message' && kind !== 'text' && kind !== 'tool_result')
      return null;
    events.push({
      id: String(i),
      ts: 1,
      turnId: turn.id,
      kind,
      event:
        kind === 'user_message'
          ? { kind, text: value }
          : kind === 'text'
            ? { kind, delta: value }
            : { kind, output: value },
    });
  }
  return { ...turn, events };
}

// One string binding for Rust Anything. The synthetic harness supplies
// metadata exactly as persisted, including absent versus explicit null.
export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 524288
  )
    return '';
  try {
    const data: Input = JSON.parse(encoded);

    if (data.eligibility) {
      const request = data.eligibility;
      if (
        request.action.kind !== 'fork' ||
        !Array.isArray(request.tabs) ||
        !Array.isArray(request.turns)
      )
        return '';
      const fork = decideChatAction(request)?.fork;
      return JSON.stringify([
        'eligibility',
        fork
          ? [
              fork.turnId,
              fork.initialSessionId,
              fork.initialHarness,
              fork.initialModel,
              fork.position,
            ]
          : null,
      ]);
    }
    if (
      !['claude_code', 'codex'].includes(data.provider) ||
      typeof data.tab.id !== 'string' ||
      typeof data.tab.forkSession !== 'boolean' ||
      typeof data.prompt !== 'string' ||
      typeof data.intent !== 'string' ||
      ![data.sessionId, data.reported, data.expectedLatestTurnId].every(
        (v) => v === null || typeof v === 'string',
      ) ||
      !Array.isArray(data.turns) ||
      data.turns.length > 32 ||
      data.turns.reduce((n, t) => n + t.events.length, 0) > 128
    )
      return '';
    const turns: TurnRecord[] = [];
    for (const row of data.turns) {
      const turn = decode(row);
      if (!turn) return '';
      turns.push(turn);
    }
    const ui = selectForkIntent(
      data.tab.forkSession,
      data.expectedLatestTurnId,
      data.intent === 'resume',
    );
    const choice = selectForkInput({ ...data, turns });
    const captured = captureChildSession(
      data.tab.id,
      fixtureSeed(data.provider).sessionId,
      data.reported,
    );
    // Preserve the distinction between refusing a foreign handle and allowing
    // recovery when no handle was returned.
    return JSON.stringify([
      ui && [ui.intent, ui.expectedLatestTurnId],
      choice && [
        choice.forkSession,
        choice.sessionId,
        choice.harness,
        choice.model,
        choice.recovered,
        choice.prompt,
      ],
      captured === undefined ? false : captured,
    ]);
  } catch {
    return '';
  }
}
