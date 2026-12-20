import { describe, expect, it } from 'vitest';
import {
  agentConnectionPolicy,
  synchronizeAgentMethod,
} from './agentConnectionPolicy';

describe('Agents method selection', () => {
  it.each(['claude_code', 'codex'] as const)(
    'keeps both methods available for %s when the CLI is missing',
    (provider) => {
      for (const selected of ['cli', 'api_key'] as const) {
        expect(
          agentConnectionPolicy(provider, selected, {
            installed: false,
            authenticated: false,
          }),
        ).toMatchObject({
          installed: false,
          supportsApiKey: true,
          canLogin: true,
          selectedMethodConnected: false,
          isManagedApiKey: selected === 'api_key',
          isManagedCli: selected === 'cli',
        });
      }
    },
  );

  it('never offers managed login to Cursor, even if a key was selected on another tab', () => {
    for (const selected of ['cli', 'api_key'] as const)
      expect(agentConnectionPolicy('cursor', selected)).toMatchObject({
        supportsApiKey: false,
        canLogin: false,
        isManagedCli: false,
        isManagedApiKey: false,
      });
  });

  it('defaults an authenticated detection to CLI but ignores an unauthenticated method hint', () => {
    const connected = { installed: true, authenticated: true };
    expect(agentConnectionPolicy('codex', 'cli', connected)).toMatchObject({
      authMethod: 'cli',
      selectedMethodConnected: true,
      canLogin: false,
    });
    expect(agentConnectionPolicy('codex', 'api_key', connected)).toMatchObject({
      authMethod: 'cli',
      selectedMethodConnected: false,
      canLogin: true,
    });
    expect(
      agentConnectionPolicy('claude_code', 'api_key', {
        ...connected,
        authenticated: false,
        authMethod: 'api_key',
      }),
    ).toMatchObject({
      authMethod: 'none',
      selectedMethodConnected: false,
      canLogin: true,
    });
  });

  it.each([
    ['api_key', 'cli', 'cli', false, 'api_key'],
    ['api_key', 'cli', 'cli', true, 'cli'],
    ['api_key', 'api_key', 'cli', false, 'cli'],
    ['cli', 'none', 'api_key', false, 'api_key'],
    ['api_key', 'cli', 'none', false, 'api_key'],
    ['cli', 'none', 'none', true, 'cli'],
  ] as const)(
    'synchronizes %s for %s → %s (provider changed %s)',
    (selection, previous, current, changed, expected) => {
      expect(
        synchronizeAgentMethod(selection, previous, current, changed),
      ).toBe(expected);
    },
  );
});
