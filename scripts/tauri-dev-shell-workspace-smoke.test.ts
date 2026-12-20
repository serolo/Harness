import { describe, expect, it } from 'vitest';

import { DEV_SHELL_SMOKE_RESULT_FIELDS } from './tauri-dev-shell-smoke.mjs';
import {
  assertDevShellWorkspaceSmokeResult,
  parseWorkspaceSmokeArgs,
} from './tauri-dev-shell-workspace-smoke.mjs';
import { nativeHostTarget } from './tauri-dev-shell-stage.mjs';

function validWorkspaceResult(): Record<string, unknown> {
  return {
    ...Object.fromEntries(
      DEV_SHELL_SMOKE_RESULT_FIELDS.map((field) => [field, true]),
    ),
    schemaVersion: 2,
    status: 'passed',
    routeCount: 25,
    eventCount: 4,
    restartCount: 1,
  };
}

describe('Tauri synthetic workspace lifecycle smoke boundary', () => {
  it('accepts only the complete content-free lifecycle proof', () => {
    const result = validWorkspaceResult();
    expect(assertDevShellWorkspaceSmokeResult(result)).toEqual(result);
  });

  it.each([
    ['missing event proof', { ...validWorkspaceResult(), eventCount: 3 }],
    [
      'failed compensation',
      { ...validWorkspaceResult(), cancellationCompensated: false },
    ],
    [
      'failed restart ownership',
      { ...validWorkspaceResult(), runtimeProfileReused: false },
    ],
    [
      'private path',
      { ...validWorkspaceResult(), runtimeProfile: '/private/profile' },
    ],
    [
      'event payload',
      { ...validWorkspaceResult(), eventPayload: { id: 'workspace-private' } },
    ],
  ])('rejects %s without echoing rejected content', (_label, value) => {
    let thrown: unknown;
    try {
      assertDevShellWorkspaceSmokeResult(value);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ category: 'incomplete-proof' });
    expect(String(thrown)).not.toContain('/private/profile');
    expect(String(thrown)).not.toContain('workspace-private');
  });

  it('accepts no arguments or the native target only', () => {
    const native = nativeHostTarget();
    expect(parseWorkspaceSmokeArgs([])).toEqual({ target: native });
    expect(parseWorkspaceSmokeArgs(['--target', native])).toEqual({
      target: native,
    });
    expect(() => parseWorkspaceSmokeArgs(['--smoke'])).toThrow(
      expect.objectContaining({ category: 'invalid' }),
    );
  });
});
