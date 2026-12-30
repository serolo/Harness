import { afterEach, beforeEach, expect, it, describe, vi } from 'vitest';
import { createConnection } from 'node:net';
import {
  mkdtempSync,
  existsSync,
  statSync,
  symlinkSync,
  readFileSync,
  rmSync,
  mkdirSync,
} from 'node:fs';
import { join } from 'node:path';
import type { BatchChild } from './batches';
import { createControlServer } from './server';

describe.skipIf(process.platform === 'win32')(
  'CLI control profile isolation',
  () => {
    let root: string;
    let dir: string;
    let server: ReturnType<typeof createControlServer>;
    const projects = vi.fn(async () => ({ projectId: 'p', name: 'Example' }));
    beforeEach(() => {
      root = mkdtempSync('/tmp/cli-');
      dir = join(root, '.harness', 'control');
      server = createControlServer({
        dir,
        approve: async () => true,
        projects,
      });
      projects.mockClear();
    });
    afterEach(() => {
      server.close();
      rmSync(root, { force: true, recursive: true });
    });
    async function call(
      method: string,
      params: object,
      token?: string,
      requestId = 'test',
    ) {
      const socket = createConnection(join(dir, 'default.sock'));
      socket.setTimeout(3000, () => socket.destroy(new Error('timeout')));
      socket.write(
        JSON.stringify({
          version: 1,
          requestId,
          method,
          params,
          token,
        }) + '\n',
      );
      let line = '';
      for await (const chunk of socket) line += chunk.toString();
      return JSON.parse(line);
    }
    const pair = () =>
      call('pair', {
        label: 'Agent',
        projectIds: [],
        expiresIn: 60,
        scopes: ['register', 'metadata'],
        code: '123456',
      });
    it('does not create directories while disabled and refuses symlinked profiles', async () => {
      expect(existsSync(dir)).toBe(false);
      mkdirSync(join(root, '.harness'), { mode: 0o700 });
      symlinkSync(root, dir);
      await expect(server.enable()).rejects.toThrow('Unsafe CLI directory');
      expect(existsSync(join(root, 'default.sock'))).toBe(false);
    });
    it('keeps bearer and payload out of persistent storage, and clears grants on disable', async () => {
      await Promise.all([server.enable(), server.enable()]);
      const {
        data: { token },
      } = await pair();
      const path = join(root, 'example-repo');
      expect(await call('project.add', { path }, token)).toMatchObject({
        ok: true,
      });
      const file = join(dir, 'default.electron.json');
      expect(statSync(file).mode & 0o777).toBe(0o600);
      const json = readFileSync(file, 'utf8');
      expect(json).not.toContain(token);
      expect(json).not.toContain(path);
      expect(JSON.parse(json).audit).toContainEqual(
        expect.objectContaining({
          method: 'project.add',
          projectId: 'p',
          outcome: 'ok',
        }),
      );
      server.disable();
      await server.enable();
      expect(await call('project.list', {}, token)).toMatchObject({
        error: { code: 'denied' },
      });
    });
    it('requires project and execution grants over the socket and aborts a running child on revoke', async () => {
      const createWorkspace = vi.fn(async () => 'ws1');
      const child = vi.fn<BatchChild>(
        ({ signal }) =>
          new Promise<never>((_, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new Error('revoked')),
              { once: true },
            );
          }),
      );
      server = createControlServer({
        dir,
        projects,
        approve: async () => true,
        batches: { createWorkspace, child, answered: async () => false },
      });
      await server.enable();
      async function grant(scopes: string[]) {
        const reply = await call('pair', {
          label: 'Agent',
          projectIds: ['p'],
          expiresIn: 60,
          scopes,
          code: '123456',
        });
        expect(reply.ok).toBe(true);
        return reply.data as { token: string; clientId: string };
      }
      const plan = (token: string, projectId = 'p') =>
        call(
          'run.plan',
          {
            manifest: {
              items: [
                {
                  id: 'job',
                  projectId,
                  source: { jira: 'TEST-1' },
                  provider: 'codex',
                  instructions: 'Inspect issue',
                },
              ],
            },
          },
          token,
          'plan',
        );
      const start = (token: string, planId: string) =>
        call('run.start', { planId }, token, 'start');
      const denied = { ok: false, error: { code: 'denied' } };
      const execution = ['workspace', 'chat', 'submit'];
      const actor = await grant(execution);
      expect(await plan(actor.token)).toMatchObject(denied);
      const planner = await grant(['orchestrate']);
      const preview = await plan(planner.token);
      expect(preview.ok).toBe(true);
      expect(await start(planner.token, preview.data.planId)).toMatchObject(
        denied,
      );
      const owner = await grant(['orchestrate', ...execution]);
      expect(await plan(owner.token, 'ungranted')).toMatchObject(denied);
      expect(await start(owner.token, preview.data.planId)).toMatchObject(
        denied,
      );
      const approved = await plan(owner.token);
      expect(approved.ok).toBe(true);
      expect(createWorkspace).not.toHaveBeenCalled();
      const run = await start(owner.token, approved.data.planId);
      expect(run).toMatchObject({ ok: true, data: { status: 'running' } });
      const status = (token: string) =>
        call('run.status', { runId: run.data.runId }, token, 'status');
      expect(await status(planner.token)).toMatchObject(denied);
      expect(await status(owner.token)).toMatchObject({
        ok: true,
        data: { items: [{ workspaceId: 'ws1', status: 'running' }] },
      });
      expect(child).toHaveBeenCalledTimes(1);
      const input = child.mock.calls[0]![0];
      server.revoke(planner.clientId);
      expect(input.signal.aborted).toBe(false);
      expect(() => input.check()).not.toThrow();
      server.revoke(owner.clientId);
      expect(input.signal.aborted).toBe(true);
      expect(() => input.check()).toThrow();
      expect(await status(owner.token)).toMatchObject(denied);
    });
    it('fails closed after an ambiguous project mutation without echoing internal errors', async () => {
      await server.enable();
      const {
        data: { token },
      } = await pair();
      projects.mockRejectedValueOnce(new Error('internal secret'));
      const add = () => call('project.add', { path: root }, token);
      const first = await add();
      expect(first.ok).toBe(false);
      expect(JSON.stringify(first)).not.toContain('internal secret');
      server.close();
      await server.enable();
      expect(await add()).toMatchObject({ error: { code: 'outcome_unknown' } });
      expect(projects).toHaveBeenCalledTimes(1);
    });
  },
);
