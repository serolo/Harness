import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AppContext } from '../context';
import { openDb, type AppDatabase } from '../db';
import { ProjectsRepo } from '../db/repos/projects';
import { WorkspacesRepo } from '../db/repos/workspaces';
import { TurnsRepo } from '../db/repos/turns';
import { EventsRepo } from '../db/repos/events';
import { TurnRecorder } from '../harness/turns';
import { HarnessSupervisor } from '../harness/supervisor';
import { CodexHarness, buildArgs } from '../harness/codex';
import { batchGuard, type BatchTurn } from '../harness/batchPolicy';
import { setUserDataRoot, worktreesDir } from '../paths';
import { removeTestDirectory } from '../test-utils';
import {
  MetaHarnessService,
  type MetaHarnessServiceDeps,
} from '../meta-harness';
import { withSetupClaim } from '../workspace/setupClaim';
import { createBatchChild } from './batchChild';

const state = vi.hoisted(() => ({ root: '', send: vi.fn() }));
vi.mock('electron', () => ({
  app: {
    getPath: () => state.root,
    getName: () => 'test',
    getVersion: () => '0',
  },
  BrowserWindow: {
    getAllWindows: () => [
      { webContents: { send: state.send, isDestroyed: () => false } },
    ],
  },
}));
vi.mock('../harness/executable', () => ({
  providerLaunch: async () => ({
    command: join(state.root, 'codex'),
    env: { HARNESS_TOKEN: 'private' },
  }),
}));

it.each([true, false])(
  'locks the batch profile and rejects untrusted options (read-only %s)',
  (readOnly) => {
    const opts: BatchTurn = {
      workspaceDir: '/demo',
      prompt: '--unsafe',
      mode: 'default',
      attachments: [],
      permissionPolicy: {},
      mcpConfig: [],
      readOnlyMode: readOnly,
      scopedWriteMode: !readOnly,
      metaRunId: 'attempt',
      [batchGuard]: vi.fn(),
    };
    const args = buildArgs(opts);
    expect(args).toContain('approval_policy="never"');
    expect(args).toContain('--ignore-user-config');
    expect(args).toContain('--no-subagents');
    expect(args).toContain('mcp_servers={}');
    expect(args).toContain('features.multi_agent=false');
    expect(args).toContain('permissions.harness_batch.network.enabled=false');
    expect(args).toContain(
      `permissions.harness_batch.filesystem={":minimal"="read",":workspace_roots"="${readOnly ? 'read' : 'write'}"}`,
    );
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(args.slice(-2)).toEqual(['--', '--unsafe']);
    expect(() => buildArgs(opts, 'mcp_servers={}')).toThrow();
    for (const override of [
      { sessionId: 'manual' },
      { mode: 'auto_accept' as const },
      { scopedWriteMode: readOnly },
      { mcpConfig: [{ name: 'other', command: 'other' }] },
    ]) {
      expect(() => buildArgs({ ...opts, ...override })).toThrow();
    }
  },
);

describe.runIf(process.platform === 'darwin')(
  'Batch child through supervisor and exec-json',
  () => {
    let db: AppDatabase;
    beforeEach(() => {
      state.root = mkdtempSync(join(tmpdir(), 'harness-batch-'));
      state.send.mockClear();
      mkdirSync(join(state.root, '.harness', 'control'), { recursive: true });
      setUserDataRoot(state.root);
      db = openDb(join(state.root, 'db.sqlite'));
    });
    afterEach(async () => {
      await db.destroy();
      setUserDataRoot(undefined);
      removeTestDirectory(state.root);
    });
    async function setup(script: string) {
      const project = await new ProjectsRepo(db).create({
        name: 'sample',
        originUrl: 'local',
        defaultBranch: 'main',
        repoPath: state.root,
      });
      const worktreePath = join(worktreesDir(project.directoryName), 'child');
      mkdirSync(worktreePath);
      writeFileSync(join(worktreePath, '.git'), 'gitdir: ../managed');
      writeFileSync(
        join(state.root, 'codex'),
        `#!/bin/sh
test -z "$HARNESS_TOKEN" || exit 11
if test "$1" = sandbox; then exit 0; fi
test "$1" = exec || exit 12
if read -r line; then exit 13; fi
echo '{"type":"thread.started","thread_id":"thread"}'
${script}
`,
        { mode: 0o700 },
      );
      const ws = await new WorkspacesRepo(db).create({
        projectId: project.id,
        name: 'child',
        branch: 'feature',
        baseBranch: 'main',
        harness: 'codex',
        status: 'idle',
        worktreePath,
      });
      const get = async () => ws;
      const turns = new TurnsRepo(db);
      const harness = new HarnessSupervisor({
        recorder: new TurnRecorder({ turns, events: new EventsRepo(db) }),
        getWorkspace: get,
        setStatus: vi.fn(),
        emit: vi.fn(),
        notifications: {
          turnDone: vi.fn(),
        } as unknown as AppContext['notifications'],
      });
      harness.register(
        new CodexHarness({ bidirectional: true, spawn: vi.fn() }),
      );
      const metaHarness = new MetaHarnessService({
        harness,
      } as unknown as MetaHarnessServiceDeps);
      const release = vi.fn();
      metaHarness.onClaimsReleased(release);
      const child = createBatchChild({
        db,
        workspaces: { get },
        harness,
        metaHarness,
        turnPreparation: {
          prepareTurn: async (_: unknown, opts: BatchTurn) => opts,
          discard: vi.fn(),
        },
      } as unknown as AppContext);
      const controller = new AbortController();
      const checkpoint = vi.fn();
      const input = {
        workspaceId: ws.id,
        projectId: project.id,
        attemptId: 'attempt',
        access: 'read-only' as const,
        signal: controller.signal,
        check: vi.fn(),
        instructions: 'inspect',
        checkpoint,
      };
      return {
        child,
        input,
        turns,
        release,
        worktreePath,
        controller,
        harness,
      };
    }
    it('checkpoints a durable chat and pauses on its structured question', async () => {
      const { child, input, turns, release } =
        await setup(`echo '{"type":"item.completed","item":{"type":"agent_message","text":"Harness question: Which colour?"}}'
echo '{"type":"turn.completed"}'`);
      const result = await child(input);
      expect(result.questionId).toBeTruthy();
      expect(input.checkpoint).toHaveBeenNthCalledWith(1, {
        chatId: result.chatId,
      });
      expect(input.checkpoint).toHaveBeenNthCalledWith(2, {
        chatId: result.chatId,
        turnId: result.turnId,
      });
      expect(await turns.visibleChatTurn(result.turnId)).toMatchObject({
        status: 'completed',
        contextId: result.chatId,
        harness: 'codex',
      });
      expect(state.send).toHaveBeenCalledWith('control:contextsChanged', {
        workspaceId: input.workspaceId,
      });
      expect(release).toHaveBeenCalledOnce();
    });
    it('rejects project-local config before running the provider and releases its claim', async () => {
      const { child, input, worktreePath, release } = await setup(
        `echo '{"type":"turn.completed"}'`,
      );
      mkdirSync(join(worktreePath, '.codex'));
      writeFileSync(join(worktreePath, '.codex', 'config.toml'), '');
      await expect(child(input)).rejects.toThrow('codex_project_config');
      expect(input.checkpoint).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledOnce();
    });
    it('retains ownership after a terminal frame and force-stops the exact chat on cancellation', async () => {
      const { child, input, release, controller, harness, turns } =
        await setup(`echo '{"type":"item.completed","item":{"type":"agent_message","text":"working"}}'
echo '{"type":"turn.completed"}'
exec /bin/sleep 10`);
      const interrupt = vi.spyOn(harness, 'forceInterruptContext');
      const pending = child(input);
      await vi.waitFor(() =>
        expect(
          state.send.mock.calls.some(
            ([, frame]) => frame.event?.kind === 'text',
          ),
        ).toBe(true),
      );
      const { chatId, turnId } = input.checkpoint.mock.calls[1]![0];
      expect(release).not.toHaveBeenCalled();
      controller.abort();
      await expect(pending).rejects.toThrow();
      expect(interrupt).toHaveBeenCalledExactlyOnceWith(
        input.workspaceId,
        chatId,
      );
      expect(await turns.visibleChatTurn(turnId)).toMatchObject({
        status: 'interrupted',
      });
      expect(release).toHaveBeenCalledOnce();
    });
    it('does not count a sensitive question as success or forward it as an ordinary question', async () => {
      const { child, input } =
        await setup(`echo '{"type":"item.completed","item":{"type":"agent_message","text":"Harness question: What is your token?"}}'
echo '{"type":"turn.completed"}'`);
      await expect(child(input)).rejects.toThrow();
      expect(JSON.stringify(state.send.mock.calls)).not.toContain(
        'What is your token?',
      );
    });
    it('rejects retry of a failed batch chat before provider admission while Setup owns the checkout', async () => {
      const { child, input, worktreePath, release } = await setup('exit 1');
      await expect(child(input)).rejects.toThrow();
      const { chatId } = input.checkpoint.mock.calls[0]![0];
      const retry = {
        ...input,
        chatId,
        attemptId: 'retry',
        checkpoint: vi.fn(),
      };
      await withSetupClaim(input.workspaceId, worktreePath, async () => {
        await expect(child(retry)).rejects.toMatchObject({ code: 'conflict' });
        expect(retry.checkpoint).not.toHaveBeenCalled();
        expect(release).toHaveBeenCalledOnce();
      });
      await expect(child(retry)).rejects.toThrow();
      expect(retry.checkpoint).toHaveBeenCalledWith({ chatId });
      expect(release).toHaveBeenCalledTimes(2);
    });
    it('never treats a missing terminal frame as completion', async () => {
      const { child, input, release } = await setup('exit 0');
      await expect(child(input)).rejects.toThrow();
      expect(release).toHaveBeenCalledOnce();
    });
  },
);
