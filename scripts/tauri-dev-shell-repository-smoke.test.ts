import { describe, expect, it } from 'vitest';

import {
  assertNativeRepositoryResult,
  assertRepositorySmokeArgs,
  assertRepositorySmokeResult,
} from './tauri-dev-shell-repository-smoke.mjs';

const repositoryProof = {
  rendererBranchObserved: true,
  mismatchedProjectDenied: true,
  grantRevokedAfterRestart: true,
  readBoundaryPreserved: true,
};
const nativeResult = {
  schemaVersion: 1,
  status: 'passed',
  routeCount: 5,
  projectCount: 2,
  workspaceCount: 3,
  mutationDenied: true,
  streamsDenied: true,
  eventsDisabled: true,
  pathsRedacted: true,
  restartCount: 1,
  deterministicShutdown: true,
  repository: repositoryProof,
};
const result = {
  schemaVersion: 1,
  status: 'passed',
  plainRouteCount: 4,
  grantedRouteCount: 5,
  relaunchRouteCount: 4,
  projectCount: 2,
  workspaceCount: 3,
  restartCount: 1,
  ...repositoryProof,
  sourceUnchanged: true,
  destinationReadOnly: true,
  repositoryUnchanged: true,
  pathsRedacted: true,
  deterministicShutdown: true,
};

describe('Tauri packaged repository smoke', () => {
  it('does not accept any user profile, repository, or application argument', () => {
    for (const extra of [
      ['--profile', 'live'],
      ['--inspect-repository', '/private/checkout'],
      ['--app', '/private/alternate.app'],
      ['--internal-fixture'],
      ['/private/path'],
    ]) {
      expect(() => assertRepositorySmokeArgs(extra)).toThrow(
        expect.objectContaining({ category: 'arguments' }),
      );
    }
  });

  it('requires the opted-in native proof with no nested repository content', () => {
    expect(assertNativeRepositoryResult(nativeResult)).toEqual(nativeResult);
    for (const invalid of [
      { ...nativeResult, routeCount: 4 },
      { ...nativeResult, restartCount: 0 },
      { ...nativeResult, repository: undefined },
      {
        ...nativeResult,
        repository: { ...repositoryProof, mismatchedProjectDenied: false },
      },
      {
        ...nativeResult,
        repository: { ...repositoryProof, branch: 'private-branch' },
      },
      { ...nativeResult, checkoutPath: '/private/checkout' },
    ]) {
      expect(() => assertNativeRepositoryResult(invalid)).toThrow();
    }
  });

  it('requires all three launches with read-only trees and no extra output fields', () => {
    expect(assertRepositorySmokeResult(result)).toEqual(result);
    for (const invalid of [
      { ...result, plainRouteCount: 5 },
      { ...result, relaunchRouteCount: 5 },
      { ...result, sourceUnchanged: false },
      { ...result, destinationReadOnly: false },
      { ...result, repositoryUnchanged: false },
      { ...result, grantRevokedAfterRestart: false },
      { ...result, deterministicShutdown: false },
      { ...result, repositoryHash: 'a'.repeat(64) },
      { ...result, projectId: 'private-project' },
    ]) {
      expect(() => assertRepositorySmokeResult(invalid)).toThrow(
        expect.objectContaining({ category: 'incomplete-proof' }),
      );
    }
  });
});
