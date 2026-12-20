import { describe, expect, it } from 'vitest';

import {
  assertDevShellGithubSmokeResult,
  parseGithubSmokeArgs,
} from './tauri-dev-shell-github-smoke.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

function validResult(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    status: 'passed',
    routeCount: 25,
    eventCount: 4,
    rendererBooted: true,
    rendererTerminalOpened: true,
    rendererEventFeedRegistered: true,
    rendererLifecycleObserved: true,
    terminalStartedFirst: true,
    explicitPtyClosed: true,
    unicode: true,
    resize: true,
    backpressure: true,
    abortClosed: true,
    crashFailedOnce: true,
    postRestartTerminalOpened: true,
    secondCrashFailedOnce: true,
    circuitOpenRejected: true,
    restartCount: 1,
    lifecycleReads: true,
    createProgressOrdered: true,
    createdEventBeforeChunk: true,
    updateEventsOrdered: true,
    archivePreviewProtected: true,
    archiveProgressOrdered: true,
    archivedEventBeforeComplete: true,
    restoreObserved: true,
    eventFeedSurvivedRestart: true,
    runtimeProfileReused: true,
    mutationNotReplayed: true,
    cancellationCompensated: true,
    deterministicShutdown: true,
    githubFixtureEnabled: true,
    githubWorkspacePrRead: true,
    githubWorkspaceRead: true,
    githubPrListRead: true,
    githubIssueListRead: true,
    githubActivityPageRead: true,
    githubActivityPageStatus: 'passed',
    credentialReacquiredAfterRestart: true,
  };
}

describe('Tauri GitHub authenticated smoke boundary', () => {
  it('requires explicit bounded repository and pull-request coordinates', () => {
    expect(parseGithubSmokeArgs(['--repo', 'octo/repo', '--pr', '42'])).toEqual(
      {
        target: nativeHostTarget(),
        github: {
          owner: 'octo',
          name: 'repo',
          prNumber: 42,
          branch: 'feature/tauri-dev-shell',
          resolutionMode: 'number',
        },
      },
    );
    expect(
      parseGithubSmokeArgs([
        '--repo',
        'octo/repo',
        '--pr',
        '42',
        '--branch',
        'feature/read',
        '--resolution',
        'branch',
      ]).github,
    ).toMatchObject({
      branch: 'feature/read',
      resolutionMode: 'branch',
    });
    for (const args of [
      [],
      ['--repo', 'octo/repo'],
      ['--pr', '42'],
      ['--repo', 'octo/repo', '--pr', '0'],
      ['--repo', 'https://github.com/octo/repo', '--pr', '42'],
      ['--repo', 'octo/repo', '--pr', '42', '--resolution', 'branch'],
      ['--repo', 'octo/repo', '--pr', '42', '--resolution', 'invalid'],
      ['--repo', 'octo/repo', '--pr', '42', '--unknown'],
    ]) {
      expect(() => parseGithubSmokeArgs(args)).toThrow();
    }

    const privateBranch = 'private-branch-sentinel';
    let thrown: unknown;
    try {
      parseGithubSmokeArgs([
        '--repo',
        'octo/repo',
        '--pr',
        '42',
        '--resolution',
        'branch',
        '--branch',
        privateBranch,
        '--unknown',
      ]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).not.toContain(privateBranch);
  });

  it('accepts only the complete privacy-safe authenticated result schema', () => {
    expect(assertDevShellGithubSmokeResult(validResult())).toEqual(
      validResult(),
    );
    expect(
      assertDevShellGithubSmokeResult({
        ...validResult(),
        githubActivityPageRead: false,
        githubActivityPageStatus: 'fixture-insufficient',
      }),
    ).toMatchObject({ githubActivityPageStatus: 'fixture-insufficient' });
  });

  it.each([
    [
      'missing proof',
      (() => {
        const value = validResult();
        delete value.githubPrListRead;
        return value;
      })(),
    ],
    ['false read', { ...validResult(), githubWorkspaceRead: false }],
    ['activity mismatch', { ...validResult(), githubActivityPageRead: false }],
    [
      'wrong category',
      { ...validResult(), githubActivityPageStatus: 'skipped' },
    ],
    ['extra repository', { ...validResult(), repository: 'octo/repo' }],
    ['extra pull request', { ...validResult(), prNumber: 42 }],
    ['extra cursor', { ...validResult(), cursor: 'opaque' }],
    ['extra URL', { ...validResult(), url: 'https://github.com/octo/repo' }],
    ['credential sentinel', { ...validResult(), token: 'credential-sentinel' }],
  ])('rejects %s without echoing private content', (_label, value) => {
    let thrown: unknown;
    try {
      assertDevShellGithubSmokeResult(value);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ category: 'incomplete-proof' });
    expect(String(thrown)).not.toContain('credential-sentinel');
    expect(String(thrown)).not.toContain('octo/repo');
  });
});
