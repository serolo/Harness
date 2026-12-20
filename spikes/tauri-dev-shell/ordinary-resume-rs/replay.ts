import type { TurnRecord } from '@shared/models';
import { prepareOrdinaryResume } from '../../../src/main/tauri/devShellOrdinaryResume';
import { historyToTurns } from '../../../src/renderer/features/chat/chatHistoryProjection';
import { replay as stream } from '../chat-stream-rs/replay';

interface Sample {
  contextId: string;
  source: string;
  session?: string | null;
  pendingFork: boolean;
  turns: TurnRecord[];
  trace: unknown[];
}

// Verify the offer independently from dispatch. A valid interruption can
// remain visible even though an older click would no longer be admissible.
export function replay(encoded: string): string {
  if (
    typeof encoded !== 'string' ||
    new TextEncoder().encode(encoded).length > 131072
  )
    return '';
  try {
    const { turns, contextId, source, session, pendingFork, trace }: Sample =
      JSON.parse(encoded);
    if (
      typeof contextId !== 'string' ||
      typeof source !== 'string' ||
      typeof pendingFork !== 'boolean' ||
      !Array.isArray(turns) ||
      turns.length > 32 ||
      turns.reduce((sum, t) => sum + t.events.length, 0) > 128
    )
      return '';
    // Match the input types accepted by Tauri 29's replay port, including
    // malformed held-out rows. Reject invalid events before rendering.
    if (session != null && typeof session !== 'string') return '';
    for (const turn of turns) {
      if (
        typeof turn.id !== 'string' ||
        typeof turn.status !== 'string' ||
        ![
          turn.contextId,
          turn.mode,
          turn.harness,
          turn.model,
          turn.sessionId,
        ].every((v) => v == null || typeof v === 'string') ||
        !Array.isArray(turn.events)
      )
        return '';
      for (const { event } of turn.events) {
        const text =
          event.kind === 'user_message'
            ? event.text
            : event.kind === 'text'
              ? event.delta
              : event.kind === 'tool_result'
                ? ''
                : null;
        if (typeof text !== 'string' || text.length > 40000) return '';
      }
    }
    const states = stream(JSON.stringify(trace));
    if (!states) return '';
    const rendered = historyToTurns({ turns });
    const projection = rendered
      .filter((t) => t.contextId === contextId)
      .map((t) =>
        t.events.map((e) => {
          const s =
            e.kind === 'user_message'
              ? e.text
              : e.kind === 'text'
                ? e.delta
                : '';
          return [
            e.kind,
            Array.from({ length: s.length }, (_, i) => s.charCodeAt(i)),
          ];
        }),
      );
    const latest = turns.at(-1);
    const offer =
      latest && !pendingFork
        ? prepareOrdinaryResume(turns, contextId, latest.id, null)
        : null;
    const prepared = pendingFork
      ? null
      : prepareOrdinaryResume(turns, contextId, source, session);
    // Match the deterministic object key order of the Rust JSON binding.
    return JSON.stringify([
      offer?.sourceTurnId ?? null,
      prepared && {
        harness: prepared.harness,
        mode: prepared.mode,
        model: prepared.model,
        prompt: prepared.prompt,
        recovered: prepared.recovered,
        sessionId: prepared.sessionId,
        sourceTurnId: prepared.sourceTurnId,
      },
      projection,
      JSON.parse(states),
    ]);
  } catch {
    return '';
  }
}
