import type { ChatContextRecord, TurnRecord } from '@shared/models';
import {
  RESUME_PROMPT,
  prepareSessionRecoveryPrompt,
} from '../../shared/sessionRecovery';
import { fixtureSeed, type FixtureProvider } from './devShellChatActions';
import { projectResumeHistory } from './devShellChatResume';

export interface ForkIntent {
  intent: 'first' | 'send' | 'resume';
  expectedLatestTurnId: string | null;
}

interface Selection extends ForkIntent {
  provider: FixtureProvider;
  tab: ChatContextRecord;
  turns: readonly TurnRecord[];
  prompt: string;
  sessionId: string | null;
  /** Only a successful SQLite compare-and-swap supplies this record. */
  claim: ChatContextRecord | null;
}

export function childSession(contextId: string) {
  return 'fixture-child-' + contextId;
}

// A provider echo is equivalent to a missing handle. An unrelated handle
// cannot be accepted even if it belongs to another valid synthetic tab.
export function captureChildSession(
  contextId: string,
  source: string | null,
  reported: string | null,
) {
  if (!reported || reported === source) return null;
  return reported === childSession(contextId) ? reported : undefined;
}

export function pendingSeed(tab: ChatContextRecord, provider: FixtureProvider) {
  const seed = fixtureSeed(provider);
  return (
    tab.workspaceId === 'dev-workspace' &&
    tab.position === 2 &&
    tab.label === 'Forked chat' &&
    tab.forkSession === true &&
    tab.initialSessionId === seed.sessionId &&
    tab.initialHarness === seed.harness &&
    tab.initialModel === seed.model
  );
}

export function clearedSeed(tab: ChatContextRecord) {
  return (
    tab.forkSession === false &&
    tab.initialSessionId === null &&
    tab.initialHarness === null &&
    tab.initialModel === null
  );
}

// These decisions are also recorded by the offline differential verifier.
// The selector accepts the pre-claim tab but derives fork input only from
// the winning row. Ordinary requests cannot opt into a provider or fork.
export function selectForkInput(input: Selection) {
  const { tab, provider, prompt, sessionId, intent, claim } = input;
  if (
    tab.workspaceId !== 'dev-workspace' ||
    !(
      (tab.position === 1 && tab.label === 'Delivery') ||
      (tab.position === 2 && tab.label === 'Forked chat')
    )
  )
    return null;
  const local = input.turns.filter(
    (turn) => turn.workspaceId === tab.workspaceId && turn.contextId === tab.id,
  );
  const latest = local.at(-1);
  if (
    (latest?.id ?? null) !== input.expectedLatestTurnId ||
    local.some((turn) => turn.status === 'streaming')
  )
    return null;
  if (intent === 'first') {
    if (
      latest ||
      sessionId !== null ||
      !pendingSeed(tab, provider) ||
      !claim ||
      claim.id !== tab.id ||
      !pendingSeed(claim, provider)
    )
      return null;
    return {
      prompt,
      recovered: false,
      sessionId: claim.initialSessionId,
      harness: claim.initialHarness ?? null,
      model: claim.initialModel ?? null,
      forkSession: true,
    };
  }
  if (
    claim !== null ||
    !clearedSeed(tab) ||
    (intent !== 'resume' && intent !== 'send') ||
    (intent === 'resume' &&
      (prompt !== RESUME_PROMPT ||
        latest?.status !== 'interrupted' ||
        !latest.events.some(
          ({ event }) => event.kind === 'user_message' && event.text.trim(),
        ))) ||
    (latest?.sessionId ?? null) !== sessionId
  )
    return null;
  const { harness, model, sessionId: source } = fixtureSeed(provider);
  const inherited = latest?.harness === harness && latest.model === model;
  if (tab.position === 1) {
    if (!inherited || sessionId !== source) return null;
  } else if (
    inherited
      ? sessionId !== null && sessionId !== childSession(tab.id)
      : latest?.harness != null || latest?.model != null || sessionId !== null
  )
    return null;
  return {
    ...prepareSessionRecoveryPrompt(
      prompt,
      projectResumeHistory(local),
      sessionId,
    ),
    sessionId,
    harness: latest?.harness ?? null,
    model: latest?.model ?? null,
    forkSession: false,
  };
}

export type ForkInput = NonNullable<ReturnType<typeof selectForkInput>>;
