import type { TurnRecord } from '@shared/models';
import {
  RESUME_PROMPT,
  selectFixtureResume,
} from '../../../src/shared/sessionRecovery';
import { historyToTurns } from '../../../src/renderer/features/chat/chatHistoryProjection';
import {
  prepareFixtureResume,
  projectResumeHistory,
} from '../../../src/main/tauri/devShellChatResume';

type Row = Omit<TurnRecord, 'events'> & { events: [string, number[]][] };
interface Input {
  contextId: string;
  source: string;
  session?: string | null;
  pendingFork: boolean;
  turns: Row[];
}
function decode(turn: Row): TurnRecord | null {
  if (
    typeof turn.id !== 'string' ||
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
    if (
      typeof data.contextId !== 'string' ||
      typeof data.source !== 'string' ||
      (data.session != null && typeof data.session !== 'string') ||
      typeof data.pendingFork !== 'boolean' ||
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
    const rendered = historyToTurns({ turns });
    const projected = projectResumeHistory(turns);
    for (const [i, turn] of projected.entries()) {
      if (JSON.stringify(turn.events) !== JSON.stringify(rendered[i]!.events))
        return '';
    }
    const choice = selectFixtureResume(
      data.contextId,
      rendered,
      data.pendingFork,
    );
    const effective =
      data.pendingFork || data.session === undefined
        ? null
        : prepareFixtureResume(
            turns,
            data.contextId,
            data.source,
            data.session,
          );
    const reduced = projected
      .filter((t) => t.contextId === data.contextId)
      .map((t) =>
        t.events.map((e) => {
          const text =
            e.kind === 'text'
              ? e.delta
              : e.kind === 'user_message'
                ? e.text
                : '';
          return [
            e.kind,
            Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)),
          ];
        }),
      );
    return JSON.stringify([
      choice && [
        choice.sourceTurnId,
        choice.sessionId,
        choice.mode,
        choice.harness,
        choice.model,
      ],
      effective && [
        effective.sourceTurnId,
        effective.sessionId,
        effective.mode,
        effective.harness,
        effective.model,
        effective.recovered,
        effective.prompt,
        RESUME_PROMPT,
      ],
      reduced,
    ]);
  } catch {
    return '';
  }
}
