import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { evaluateDelegationHook, type DelegationHookState } from './hook';

describe('Claude worker-delegation PreToolUse hook', () => {
  let workspaceDir: string;
  let state: DelegationHookState;

  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), 'harness-delegation-hook-'));
    writeFileSync(join(workspaceDir, 'small.ts'), 'one\ntwo\nthree\n');
    writeFileSync(
      join(workspaceDir, 'large.ts'),
      Array.from({ length: 351 }, (_, index) => `line ${index + 1}`).join('\n'),
    );
    state = { workspaceDir, minLines: 350, degraded: false };
  });

  afterEach(() => {
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  it('allows small and bounded Read calls but redirects a large unbounded Read', () => {
    expect(
      evaluateDelegationHook(
        { tool_name: 'Read', tool_input: { file_path: 'small.ts' } },
        state,
      ),
    ).toBeNull();
    expect(
      evaluateDelegationHook(
        {
          tool_name: 'Read',
          tool_input: { file_path: 'large.ts', offset: 20, limit: 200 },
        },
        state,
      ),
    ).toBeNull();

    const decision = evaluateDelegationHook(
      { tool_name: 'Read', tool_input: { file_path: 'large.ts' } },
      state,
    );
    expect(decision).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
      },
    });
    expect(JSON.stringify(decision)).toContain('bulk_read');
  });

  it('applies the configured threshold and treats reads above 200 lines as broad', () => {
    expect(
      evaluateDelegationHook(
        {
          tool_name: 'Read',
          tool_input: { file_path: 'large.ts', limit: 201 },
        },
        state,
      ),
    ).not.toBeNull();
    expect(
      evaluateDelegationHook(
        { tool_name: 'Read', tool_input: { file_path: 'large.ts' } },
        { ...state, minLines: 400 },
      ),
    ).toBeNull();
  });

  it('redirects direct shell readers while allowing targeted reads and pipelines', () => {
    for (const command of [
      'cat large.ts',
      'less large.ts',
      'more large.ts',
      'head -n 250 large.ts',
      'tail --lines=201 large.ts',
      'cd . && cat large.ts',
      'command cat large.ts',
      'env LC_ALL=C cat large.ts',
      'cat large.ts>/tmp/copied-source',
      'cat large.ts | cat',
      'cat large.ts | tee /tmp/copied-source',
      'cat "$PWD/large.ts"',
      'cat *.ts',
      'head -c 1000 large.ts',
      'tail --follow large.ts',
    ]) {
      expect(
        evaluateDelegationHook(
          { tool_name: 'Bash', tool_input: { command }, cwd: workspaceDir },
          state,
        ),
        command,
      ).not.toBeNull();
    }

    for (const command of [
      'head large.ts',
      'tail -n 200 large.ts',
      'cat large.ts | rg needle',
      'cat large.ts | grep needle',
      'cat large.ts | wc -l',
      'cat large.ts | head -n 20',
      "sed -n '20,80p' large.ts",
    ]) {
      expect(
        evaluateDelegationHook(
          { tool_name: 'Bash', tool_input: { command }, cwd: workspaceDir },
          state,
        ),
        command,
      ).toBeNull();
    }
  });

  it('fails open after broker degradation and for paths outside the workspace', () => {
    expect(
      evaluateDelegationHook(
        { tool_name: 'Read', tool_input: { file_path: 'large.ts' } },
        { ...state, degraded: true },
      ),
    ).toBeNull();
    expect(
      evaluateDelegationHook(
        { tool_name: 'Read', tool_input: { file_path: '/etc/hosts' } },
        state,
      ),
    ).toBeNull();
  });

  it('fails open visibly when the MCP transport is not ready', () => {
    const degradedFile = join(workspaceDir, 'degraded.json');
    expect(
      evaluateDelegationHook(
        { tool_name: 'Read', tool_input: { file_path: 'large.ts' } },
        {
          ...state,
          degradedFile,
          mcpReadyFile: join(workspaceDir, 'missing-ready'),
          mcpHeartbeatFile: join(workspaceDir, 'missing-heartbeat'),
        },
      ),
    ).toBeNull();
    expect(existsSync(degradedFile)).toBe(true);
  });

  it('fails open visibly for a regular file above the worker payload cap', () => {
    writeFileSync(
      join(workspaceDir, 'oversized.ts'),
      `${'line\n'.repeat(60_000)}end\n`,
    );
    const degradedFile = join(workspaceDir, 'degraded.json');

    expect(
      evaluateDelegationHook(
        { tool_name: 'Read', tool_input: { file_path: 'oversized.ts' } },
        { ...state, degradedFile },
      ),
    ).toBeNull();
    expect(existsSync(degradedFile)).toBe(true);
  });
});
