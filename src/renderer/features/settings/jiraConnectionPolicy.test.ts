import { describe, expect, it } from 'vitest';
import {
  jiraConnectionPolicy,
  offlineJiraStatus,
} from './jiraConnectionPolicy';

describe('Jira Cloud connection controls', () => {
  it.each([
    [null, false, null],
    [{}, false, null],
    [{ available: false, authenticated: false }, false, null],
    [{ available: true }, false, 'Sign in'],
    [{ available: true, authenticated: false }, false, 'Sign in'],
    [{ available: true, authenticated: true }, true, 'Sign in again'],
    [{ available: false, authenticated: true }, true, null],
    [{ authenticated: true }, true, null],
  ] as const)(
    'preserves Electron controls for %j, even while busy',
    (status, connected, signIn) => {
      for (const busy of [false, true])
        expect(jiraConnectionPolicy(status, busy)).toEqual({
          connected,
          signIn,
          logout: connected,
          disabled: busy,
        });
    },
  );
  it.each([
    [0, true, false],
    [1, false, false],
    [2, true, false],
    [3, true, false],
    [4, true, true],
  ] as const)(
    'maps sample %i without provider data',
    (status, available, authenticated) => {
      expect(offlineJiraStatus(status)).toStrictEqual({
        available,
        authenticated,
      });
    },
  );
});
