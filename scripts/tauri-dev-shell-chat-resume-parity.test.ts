import { describe, expect, it } from 'vitest';
import {
  prepareSessionRecoveryPrompt,
  selectFixtureResume,
  type RecoveryTurn,
} from '../src/shared/sessionRecovery';
describe('offline Resume comparison reference', () => {
  const latest: RecoveryTurn = {
    turnId: 'new',
    contextId: 'tab',
    status: 'interrupted',
    events: [{ kind: 'user_message', text: 'inspect' }],
  };
  const tuple = {
    mode: 'plan',
    harness: 'codex',
    model: 'fixture-model',
    sessionId: 'fixture-only-codex',
  };
  it('ignores stale sessions and unrelated streaming tabs', () => {
    const older = { ...latest, turnId: 'old', ...tuple };
    expect(
      selectFixtureResume('tab', [
        older,
        latest,
        { ...latest, status: 'streaming', contextId: 'sibling' },
      ]),
    ).toStrictEqual({
      sourceTurnId: 'new',
      mode: 'default',
      sessionId: null,
      harness: null,
      model: null,
    });
    expect(selectFixtureResume('tab', [older])).toStrictEqual({
      ...tuple,
      sourceTurnId: 'old',
    });
    expect(selectFixtureResume('tab', [latest], true)).toBeNull();
    expect(
      selectFixtureResume('task:tab', [{ ...latest, contextId: 'task:tab' }]),
    ).toBeNull();
    expect(
      selectFixtureResume('tab', [{ ...latest, status: 'streaming' }, latest]),
    ).toBeNull();
    for (const bad of [
      { status: 'completed' },
      { status: 'error' },
      { status: 'streaming' },
      { events: [] },
      { events: [{ kind: 'user_message' as const, text: '\ufeff \n' }] },
      { sessionId: '' },
      { ...tuple, model: 'foreign' },
      { mode: 'plan' },
      { ...tuple, sessionId: null },
    ])
      expect(
        selectFixtureResume('tab', [older, { ...latest, ...bad }]),
      ).toBeNull();
  });
  it.each([23999, 24000, 24001])(
    'measures the serialized transcript in UTF-16 units at %i',
    (size) => {
      const text =
        'a'.repeat(
          size - JSON.stringify([{ role: 'user', content: '' }]).length - 2,
        ) + '🦉';
      const result = prepareSessionRecoveryPrompt(
        'Continue',
        [{ events: [{ kind: 'user_message', text }] }],
        null,
      );
      const serialized = result.prompt
        .split('<recovered_conversation_json>\n')[1]
        .split('\n</recovered_conversation_json>')[0];
      expect(serialized.length).toBe(Math.min(size, 24000));
      const marker = '…[older content truncated]…';
      expect(JSON.parse(serialized)).toStrictEqual([
        {
          role: 'user',
          content:
            size <= 24000 ? text : marker + text.slice(marker.length + 1),
        },
      ]);
    },
  );
});
